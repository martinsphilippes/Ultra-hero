// Portão do Supabase local dos E2E (scripts/e2e-local/up.sh): faz o papel do Kong numa porta só.
//   /rest/v1    → PostgREST
//   /auth/v1    → Supabase Auth (GoTrue)
//   /storage/v1 → armazenamento em disco. A gravação e a leitura correm no banco com o papel e as claims de quem
//                 chama (como a Storage API real), então as políticas de storage.objects valem de verdade.
// Só para testes locais: nada aqui vai para produção.
import http from "node:http";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";

const PORT = Number(process.env.E2E_GATEWAY_PORT ?? 54321);
const REST = new URL(process.env.E2E_REST_URL ?? "http://127.0.0.1:54330");
const AUTH = new URL(process.env.E2E_AUTH_URL ?? "http://127.0.0.1:54331");
const SECRET = process.env.E2E_JWT_SECRET ?? "";
const FILES = path.resolve(process.env.E2E_FILES_DIR ?? ".e2e-stack/files");
const MAX_BODY = 60 * 1024 * 1024;
const ROLES = new Set(["anon", "authenticated", "service_role"]);

if (!SECRET || !process.env.E2E_DB_URL) {
  console.error("E2E_JWT_SECRET e E2E_DB_URL são obrigatórios");
  process.exit(1);
}
const sql = postgres(process.env.E2E_DB_URL, { max: 6, onnotice: () => {} });

// ---------------------------------------------------------------- JWT (HS256, o mesmo segredo do Auth e do PostgREST)
function signJwt(payload) {
  const head = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

function verifyJwt(token) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const expected = createHmac("sha256", SECRET).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function claimsOf(req) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const claims = verifyJwt(bearer ?? req.headers.apikey);
  return claims && ROLES.has(claims.role) ? claims : null;
}

// ---------------------------------------------------------------- respostas
function cors(req) {
  return {
    "access-control-allow-origin": req.headers.origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD",
    "access-control-allow-headers":
      req.headers["access-control-request-headers"] ??
      "authorization,apikey,content-type,x-client-info,x-upsert,cache-control,prefer,range,accept-profile,content-profile",
    "access-control-expose-headers": "content-range,range,x-total-count,content-length,content-type",
    "access-control-max-age": "600",
  };
}

function send(req, res, status, body, extra = {}) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "content-type": "application/json", "content-length": data.length, ...cors(req), ...extra });
  res.end(data);
}

const storageError = (status, error, message) => ({ statusCode: String(status), error, message });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("payload too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

// ---------------------------------------------------------------- proxy (PostgREST e Auth)
function proxy(req, res, target, prefix) {
  const upstreamPath = req.url.slice(prefix.length) || "/";
  const headers = { ...req.headers, host: target.host };
  const up = http.request(
    { hostname: target.hostname, port: target.port, method: req.method, path: upstreamPath.startsWith("/") ? upstreamPath : `/${upstreamPath}`, headers },
    (upRes) => {
      const h = { ...upRes.headers };
      for (const k of Object.keys(h)) if (k.startsWith("access-control-")) delete h[k];
      res.writeHead(upRes.statusCode ?? 502, { ...h, ...cors(req) });
      upRes.pipe(res);
    },
  );
  up.on("error", (e) => send(req, res, 502, { message: `upstream: ${e.message}` }));
  req.pipe(up);
}

// ---------------------------------------------------------------- armazenamento
async function asCaller(claims, fn) {
  if (!ROLES.has(claims.role)) throw Object.assign(new Error("invalid role"), { status: 403 });
  return sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true),
                    set_config('request.jwt.claim.sub', ${claims.sub ?? ""}, true),
                    set_config('request.jwt.claim.role', ${claims.role}, true)`;
    await tx.unsafe(`set local role ${claims.role}`);
    return fn(tx);
  });
}

function filePath(bucket, name) {
  const full = path.resolve(FILES, bucket, name);
  if (!full.startsWith(`${FILES}${path.sep}`)) throw Object.assign(new Error("invalid path"), { status: 400 });
  return full;
}

function mimeAllowed(mime, allowed) {
  return allowed.some((a) => a === mime || (a.endsWith("/*") && mime.startsWith(a.slice(0, -1))));
}

async function upload(req, res, claims, bucket, name, upsert) {
  const raw = await readBody(req);
  const type = req.headers["content-type"] ?? "";
  let bytes = raw;
  let mime = type || "application/octet-stream";
  let cacheControl = "3600";
  if (type.startsWith("multipart/form-data")) {
    // como a Storage API: o tipo vem da parte do arquivo (no navegador, o File.type), não da opção contentType
    const form = await new Response(raw, { headers: { "content-type": type } }).formData();
    let file = null;
    for (const [key, value] of form) {
      if (typeof value === "string") {
        if (key === "cacheControl") cacheControl = value;
      } else file = value;
    }
    if (!file) return send(req, res, 400, storageError(400, "InvalidRequest", "No file in the form"));
    bytes = Buffer.from(await file.arrayBuffer());
    mime = file.type || "application/octet-stream";
  }
  const [bucketRow] = await sql`select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = ${bucket}`;
  if (!bucketRow) return send(req, res, 404, storageError(404, "Bucket not found", "Bucket not found"));
  if (bucketRow.file_size_limit && bytes.length > Number(bucketRow.file_size_limit)) {
    return send(req, res, 413, storageError(413, "Payload too large", "The object exceeded the maximum allowed size"));
  }
  if (bucketRow.allowed_mime_types?.length && !mimeAllowed(mime, bucketRow.allowed_mime_types)) {
    return send(req, res, 415, storageError(415, "invalid_mime_type", `mime type ${mime} is not supported`));
  }
  const metadata = {
    eTag: `"${createHash("md5").update(bytes).digest("hex")}"`,
    size: bytes.length,
    mimetype: mime,
    cacheControl: `max-age=${cacheControl}`,
    lastModified: new Date().toISOString(),
    contentLength: bytes.length,
    httpStatusCode: 200,
  };
  const id = randomUUID();
  try {
    await asCaller(claims, (tx) =>
      upsert
        ? tx`insert into storage.objects (id, bucket_id, name, owner_id, metadata)
             values (${id}, ${bucket}, ${name}, ${claims.sub ?? null}, ${tx.json(metadata)})
             on conflict (bucket_id, name) do update set metadata = excluded.metadata, owner_id = excluded.owner_id`
        : // sem RETURNING: subir arquivo novo pede só a política de INSERT (a de SELECT vale para ler e assinar)
          tx`insert into storage.objects (id, bucket_id, name, owner_id, metadata)
             values (${id}, ${bucket}, ${name}, ${claims.sub ?? null}, ${tx.json(metadata)})`,
    );
  } catch (e) {
    if (e.code === "23505") return send(req, res, 409, storageError(409, "Duplicate", "The resource already exists"));
    if (e.code === "42501") return send(req, res, 403, storageError(403, "Unauthorized", "new row violates row-level security policy"));
    throw e;
  }
  const target = filePath(bucket, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return send(req, res, 200, { Id: id, Key: `${bucket}/${name}` });
}

async function readableObject(claims, bucket, name) {
  const rows = await asCaller(claims, (tx) => tx`select metadata from storage.objects where bucket_id = ${bucket} and name = ${name}`);
  return rows[0] ?? null;
}

async function serveFile(req, res, bucket, name, metadata, downloadAs = null) {
  let bytes;
  try {
    bytes = await readFile(filePath(bucket, name));
  } catch {
    return send(req, res, 404, storageError(404, "not_found", "Object not found"));
  }
  const headers = {
    "content-type": metadata?.mimetype ?? "application/octet-stream",
    "content-length": bytes.length,
    "cache-control": "no-store",
    ...cors(req),
  };
  // como a Storage API: ?download (vazio = nome do objeto) manda baixar com o nome pedido
  if (downloadAs !== null) {
    const fileName = downloadAs || name.split("/").pop();
    headers["content-disposition"] = `attachment; filename="${fileName.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
  }
  res.writeHead(200, headers);
  res.end(bytes);
}

async function sign(req, res, claims, bucket, name) {
  const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
  const expiresIn = Math.max(1, Math.min(Number(body.expiresIn) || 60, 7 * 24 * 3600));
  // como a Storage API: só assina o que quem pede consegue ler (política de SELECT)
  if (!(await readableObject(claims, bucket, name))) return send(req, res, 400, storageError(404, "not_found", "Object not found"));
  const now = Math.floor(Date.now() / 1000);
  const token = signJwt({ url: `${bucket}/${name}`, iat: now, exp: now + expiresIn });
  const encoded = name.split("/").map(encodeURIComponent).join("/");
  return send(req, res, 200, { signedURL: `/object/sign/${bucket}/${encoded}?token=${token}` });
}

async function serveSigned(req, res, url, bucket, name) {
  const payload = verifyJwt(url.searchParams.get("token"));
  if (!payload || payload.url !== `${bucket}/${name}`) return send(req, res, 400, storageError(400, "InvalidSignature", "Invalid signature"));
  const [row] = await sql`select metadata from storage.objects where bucket_id = ${bucket} and name = ${name}`;
  if (!row) return send(req, res, 404, storageError(404, "not_found", "Object not found"));
  return serveFile(req, res, bucket, name, row.metadata, url.searchParams.get("download"));
}

async function removeMany(req, res, claims, bucket) {
  const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
  const prefixes = Array.isArray(body.prefixes) ? body.prefixes.map(String) : [];
  const deleted = await asCaller(claims, (tx) =>
    tx`delete from storage.objects where bucket_id = ${bucket} and name = any(${prefixes}) returning id, name, bucket_id, metadata`,
  );
  for (const row of deleted) await rm(filePath(bucket, row.name), { force: true });
  return send(req, res, 200, deleted);
}

async function list(req, res, claims, bucket) {
  const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
  const prefix = String(body.prefix ?? "").replace(/^\/+|\/+$/g, "");
  const limit = Math.min(Number(body.limit) || 100, 1000);
  const offset = Number(body.offset) || 0;
  const like = prefix ? `${prefix}/%` : "%";
  const rows = await asCaller(claims, (tx) =>
    tx`select id, name, metadata, created_at from storage.objects where bucket_id = ${bucket} and name like ${like}
       order by name limit ${limit} offset ${offset}`,
  );
  return send(
    req,
    res,
    200,
    rows.map((r) => ({ id: r.id, name: prefix ? r.name.slice(prefix.length + 1) : r.name, metadata: r.metadata, created_at: r.created_at })),
  );
}

async function storage(req, res, url) {
  const rest = url.pathname.slice("/storage/v1".length);
  const segs = rest.split("/").filter(Boolean).map(decodeURIComponent);
  if (segs[0] !== "object") return send(req, res, 404, storageError(404, "not_found", "Route not found"));
  const [, first, ...tail] = segs;
  // URL assinada: quem tem o token lê, sem login
  if (req.method === "GET" && first === "sign") return serveSigned(req, res, url, tail[0], tail.slice(1).join("/"));
  if (req.method === "GET" && first === "public") {
    const [bucket, ...p] = tail;
    const [b] = await sql`select public from storage.buckets where id = ${bucket}`;
    if (!b?.public) return send(req, res, 400, storageError(404, "not_found", "Bucket not found"));
    const [row] = await sql`select metadata from storage.objects where bucket_id = ${bucket} and name = ${p.join("/")}`;
    return row ? serveFile(req, res, bucket, p.join("/"), row.metadata) : send(req, res, 400, storageError(404, "not_found", "Object not found"));
  }
  const claims = claimsOf(req);
  if (!claims) return send(req, res, 400, storageError(403, "Unauthorized", "Invalid JWT"));
  if (req.method === "POST" && first === "sign") return sign(req, res, claims, tail[0], tail.slice(1).join("/"));
  if (req.method === "POST" && first === "list") return list(req, res, claims, tail[0]);
  if (req.method === "DELETE" && tail.length === 0) return removeMany(req, res, claims, first);
  if (req.method === "GET") {
    const [bucket, ...p] = first === "authenticated" ? tail : [first, ...tail];
    const row = await readableObject(claims, bucket, p.join("/"));
    return row ? serveFile(req, res, bucket, p.join("/"), row.metadata) : send(req, res, 400, storageError(404, "not_found", "Object not found"));
  }
  if (req.method === "POST" || req.method === "PUT") {
    const upsert = req.method === "PUT" || String(req.headers["x-upsert"]) === "true";
    return upload(req, res, claims, first, tail.join("/"), upsert);
  }
  return send(req, res, 405, storageError(405, "MethodNotAllowed", "Method not allowed"));
}

// ---------------------------------------------------------------- servidor
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors(req));
      return res.end();
    }
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname === "/health") return send(req, res, 200, { ok: true });
    if (url.pathname === "/rest/v1" || url.pathname.startsWith("/rest/v1/")) return proxy(req, res, REST, "/rest/v1");
    if (url.pathname.startsWith("/auth/v1/")) return proxy(req, res, AUTH, "/auth/v1");
    if (url.pathname.startsWith("/storage/v1/")) return await storage(req, res, url);
    return send(req, res, 404, { message: "not found" });
  } catch (e) {
    console.error(`[gateway] ${req.method} ${req.url}:`, e);
    if (!res.headersSent) send(req, res, e.status ?? 500, storageError(e.status ?? 500, "internal", String(e.message ?? e)));
    else res.end();
  }
});

server.listen(PORT, "127.0.0.1", () => console.log(`[gateway] http://127.0.0.1:${PORT}`));
