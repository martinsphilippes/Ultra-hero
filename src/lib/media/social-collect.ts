import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";
import { instagramOutcome, instagramUsername, youTubeChannelOutcome, youTubeChannelRef, type CollectOutcome } from "@/lib/talent/public-numbers";
import { chunk } from "./metrics";

// Leitura automática dos números públicos (0154, A15 e D12), chamada pelo cron diário /api/cron/agency com o service role.
// Só API oficial e gratuita, e só quando a chave está no servidor (sem chave nada é inventado):
//   • YouTube: Data API v3, channels.list (part=statistics) — YOUTUBE_API_KEY (a mesma das métricas dos vídeos, 0083).
//     O YouTube arredonda os inscritos a 3 algarismos; canal que esconde o número fica com o motivo "hidden".
//   • Instagram: Graph API, Business Discovery — INSTAGRAM_GRAPH_TOKEN e INSTAGRAM_BUSINESS_ACCOUNT_ID (conta profissional
//     da Groscove ligada a um app da Meta). Só lê contas profissionais (Business/Creator); as outras ficam "not_available".
// TikTok e Spotify não têm API oficial gratuita para esses números: ficam à mão, com data e origem.
// A fila (talent_social_collect_queue) põe na frente as contas nunca lidas e as da página pública; cada rodada tem teto de
// contas e de tempo, e o que sobra fica para o dia seguinte.

type Admin = ReturnType<typeof createAdminClient>;
type QueueRow = { id: string; handle: string; url: string | null };
type Result = { id: string } & CollectOutcome;

const YOUTUBE_LIMIT = 300;
const INSTAGRAM_LIMIT = 150;
const CONCURRENCY = 5;
const NOT_MIGRATED = new Set(["PGRST202", "42883", "PGRST204", "42703"]);

export function youTubeNumbersConfigured(): boolean {
  return Boolean(process.env.YOUTUBE_API_KEY?.trim());
}

export function instagramNumbersConfigured(): boolean {
  return Boolean(process.env.INSTAGRAM_GRAPH_TOKEN?.trim() && /^\d{5,30}$/.test(process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID?.trim() ?? ""));
}

/** Redes com leitura automática ligada neste servidor (a tela do Casting diz quais). */
export function autoReadNetworks(): ("youtube" | "instagram")[] {
  return [...(youTubeNumbersConfigured() ? (["youtube"] as const) : []), ...(instagramNumbersConfigured() ? (["instagram"] as const) : [])];
}

/** Roda `work` em paralelo (no máximo `limit` de cada vez) até acabar a lista ou o tempo. */
async function pool<T>(items: T[], limit: number, deadline: number, work: (item: T) => Promise<boolean>): Promise<void> {
  let next = 0;
  let stopped = false;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!stopped && next < items.length && Date.now() < deadline) {
      const item = items[next++];
      if (!(await work(item))) stopped = true;
    }
  });
  await Promise.all(runners);
}

async function queue(admin: Admin, network: "youtube" | "instagram", limit: number): Promise<QueueRow[] | "not_migrated"> {
  const { data, error } = await admin.rpc("talent_social_collect_queue", { p_network: network, p_limit: limit });
  if (error) {
    if (NOT_MIGRATED.has(error.code ?? "")) return "not_migrated";
    throw new Error(error.message);
  }
  return (data ?? []) as QueueRow[];
}

async function store(admin: Admin, results: Result[]): Promise<number> {
  let stored = 0;
  for (const part of chunk(results, 500)) {
    const { data, error } = await admin.rpc("talent_social_collected", {
      p_rows: part.map((r) => ("followers" in r ? { id: r.id, followers: r.followers } : { id: r.id, error: r.error })),
    });
    if (error) throw new Error(error.message);
    stored += Number(data ?? 0);
  }
  return stored;
}

const YT_API = "https://www.googleapis.com/youtube/v3/channels";

export async function collectYouTubeNumbers(admin: Admin, fetchImpl: typeof fetch = fetch, budgetMs = 15_000): Promise<Record<string, unknown>> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) return { youtube_numbers: "not_configured" };
  const rows = await queue(admin, "youtube", YOUTUBE_LIMIT);
  if (rows === "not_migrated") return { youtube_numbers: "not_migrated" };
  const deadline = Date.now() + budgetMs;
  const results: Result[] = [];
  const refs = rows.map((r) => ({ id: r.id, ref: youTubeChannelRef(r.handle, r.url) }));
  for (const r of refs) if (!r.ref) results.push({ id: r.id, error: "not_found" });
  // 403 = cota do dia ou chave recusada; qualquer erro HTTP para a rodada (o resto fica para amanhã)
  const state: { stop: string | null } = { stop: null };
  const call = async (params: string) => {
    const res = await fetchImpl(`${YT_API}?part=id,statistics&${params}&key=${encodeURIComponent(key)}`, { headers: { accept: "application/json" }, cache: "no-store" });
    if (!res.ok) {
      state.stop = res.status === 403 ? "quota_or_key" : `http_${res.status}`;
      return null;
    }
    return ((await res.json()) as { items?: unknown[] }).items ?? [];
  };
  // canais com id: 50 por chamada
  const byId = refs.filter((r) => r.ref?.kind === "id");
  for (const batch of chunk(byId, 50)) {
    if (state.stop || Date.now() >= deadline) break;
    const items = await call(`id=${batch.map((b) => encodeURIComponent(b.ref!.value)).join(",")}`);
    if (!items) break;
    const found = new Map(items.map(youTubeChannelOutcome).filter((x) => x !== null).map((x) => [x.id, x.outcome]));
    for (const b of batch) results.push({ id: b.id, ...(found.get(b.ref!.value) ?? { error: "not_found" as const }) });
  }
  // @handle e usuário antigo: uma chamada por canal
  const single = refs.filter((r) => r.ref && r.ref.kind !== "id");
  await pool(single, CONCURRENCY, deadline, async (r) => {
    if (state.stop) return false;
    const param = r.ref!.kind === "handle" ? `forHandle=${encodeURIComponent(r.ref!.value)}` : `forUsername=${encodeURIComponent(r.ref!.value)}`;
    const items = await call(param);
    if (!items) return false;
    const first = items.map(youTubeChannelOutcome).find((x) => x !== null);
    results.push({ id: r.id, ...(first?.outcome ?? { error: "not_found" as const }) });
    return true;
  });
  const stored = await store(admin, results);
  return { youtube_numbers: { queued: rows.length, read: results.length, stored, ...(state.stop ? { stopped: state.stop } : {}) } };
}

export async function collectInstagramNumbers(admin: Admin, fetchImpl: typeof fetch = fetch, budgetMs = 10_000): Promise<Record<string, unknown>> {
  if (!instagramNumbersConfigured()) return { instagram_numbers: "not_configured" };
  const token = process.env.INSTAGRAM_GRAPH_TOKEN!.trim();
  const account = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID!.trim();
  const version = /^v\d{1,3}\.\d$/.test(process.env.INSTAGRAM_GRAPH_VERSION?.trim() ?? "") ? process.env.INSTAGRAM_GRAPH_VERSION!.trim() : "v25.0";
  const rows = await queue(admin, "instagram", INSTAGRAM_LIMIT);
  if (rows === "not_migrated") return { instagram_numbers: "not_migrated" };
  const deadline = Date.now() + budgetMs;
  const results: Result[] = [];
  const state = { stopped: false };
  await pool(rows, CONCURRENCY, deadline, async (r) => {
    if (state.stopped) return false;
    const username = instagramUsername(r.handle, r.url);
    if (!username) {
      results.push({ id: r.id, error: "not_found" });
      return true;
    }
    const fields = `business_discovery.username(${username}){followers_count}`;
    const res = await fetchImpl(`https://graph.facebook.com/${version}/${account}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    const outcome = instagramOutcome(res.status, await res.json().catch(() => null));
    if (outcome === "stop") {
      state.stopped = true;
      return false;
    }
    results.push({ id: r.id, ...outcome });
    return true;
  });
  const stored = await store(admin, results);
  return { instagram_numbers: { queued: rows.length, read: results.length, stored, ...(state.stopped ? { stopped: "token_or_limit" } : {}) } };
}
