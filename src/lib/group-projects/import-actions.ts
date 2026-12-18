"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireUser } from "@/lib/auth/session";
import { schedulePushDispatch } from "@/lib/push/schedule";
import { SHEET_MAX_COLS, SHEET_MAX_ROW_NUMBER, readSpreadsheet } from "@/lib/spreadsheet/read";
import { createClient } from "@/lib/supabase/server";
import { PRIORITIES, todayKey } from "./format";
import {
  type AppliedRow,
  COLUMN_TARGETS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  buildPreview,
  importMime,
  parseAppliedRows,
  parseImportContext,
  planImportErrorCode,
  settingsRecord,
  sheetHeaders,
  toApplyPayload,
} from "./import";

// Importação do Plano de projetos (0152): reserva → envio do navegador para o Storage → aplicar. Para aplicar, o
// servidor relê o arquivo guardado, refaz a prévia com as escolhas da pessoa (colunas, prioridade padrão, linhas tiradas)
// e manda o lote ao banco: o que entra é sempre o que está no arquivo original, e o navegador não monta o lote.
// Projeto novo pela tela usa a mesma regra (Gestor+ da Groscove). Os avisos saem por push logo depois da resposta.

const BASE = "/agencia/plano-de-projetos";
const IMPORT_PATH = `${BASE}/importar`;
const uuid = z.uuid();

type Fail = { ok: false; error: string };
export type ReserveResult = { ok: true; id: string; path: string; mime: string } | Fail;
export type ApplyResult = { ok: true; id: string; created: number; skipped: number; rows: AppliedRow[] } | Fail;
export type CreateResult = { ok: true; id: string; number: number } | Fail;
export type UrlResult = { ok: true; url: string } | Fail;

async function fail(error: unknown): Promise<Fail> {
  const code = planImportErrorCode(error);
  if (!code) return agencyFail(error);
  const t = await getTranslations("planImport.errors");
  return { ok: false, error: t(code) };
}

async function failKey(key: string): Promise<Fail> {
  const t = await getTranslations("planImport.errors");
  return { ok: false, error: t(key) };
}

function revalidatePlan() {
  revalidatePath(BASE);
  revalidatePath("/projetos/plano");
  revalidatePath(IMPORT_PATH);
  schedulePushDispatch();
}

// ---------------------------------------------------------------- reserva (o banco escolhe o caminho; até 5 MB)
const reserveSchema = z.object({ name: z.string().trim().min(1).max(255), type: z.string().max(200), size: z.number().int().min(1) });

export async function reservePlanImportAction(input: z.input<typeof reserveSchema>): Promise<ReserveResult> {
  await requireUser(IMPORT_PATH);
  const parsed = reserveSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  if (d.size > IMPORT_MAX_BYTES) return fail("file_too_large");
  const mime = importMime(d.name, d.type);
  if (!mime) return fail("invalid_file_type");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_import_reserve", { p_meta: { mime_type: mime, size_bytes: d.size, name: d.name.slice(0, 120) } });
  if (error) return fail(error);
  const row = (data ?? {}) as { id?: string; path?: string };
  if (!row.id || !row.path) return agencyFail("generic");
  return { ok: true, id: row.id, path: row.path, mime };
}

// ---------------------------------------------------------------- aplicar
const settingsSchema = z.object({
  sheet: z.number().int().min(0).max(255),
  headerRow: z.number().int().min(1).max(SHEET_MAX_ROW_NUMBER),
  mapping: z.array(z.enum(COLUMN_TARGETS)).max(SHEET_MAX_COLS),
  defaultPriority: z.enum(PRIORITIES).nullable(),
  priorityMap: z.record(z.string().max(120), z.union([z.enum(PRIORITIES), z.literal("default")])).refine((m) => Object.keys(m).length <= 200),
  excluded: z.array(z.number().int().min(1).max(SHEET_MAX_ROW_NUMBER)).max(IMPORT_MAX_ROWS + 1),
});
const applySchema = z.object({ importId: uuid, path: z.string().max(200), settings: settingsSchema });

export async function applyPlanImportAction(input: z.input<typeof applySchema>): Promise<ApplyResult> {
  await requireUser(IMPORT_PATH);
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const { importId, path, settings } = parsed.data;
  // o caminho é o da própria reserva (<agência>/plan-imports/<id>.<ext>); o Storage só deixa ler a reserva de quem a fez
  if (!new RegExp(`^[0-9a-f-]{36}/plan-imports/${importId}\\.(xlsx|csv)$`).test(path)) return agencyFail("invalid_input");
  const supabase = await createClient();
  const download = await supabase.storage.from("agency-docs").download(path);
  if (download.error || !download.data) return fail("file_missing");
  const bytes = new Uint8Array(await download.data.arrayBuffer());
  if (bytes.length === 0 || bytes.length > IMPORT_MAX_BYTES) return fail("file_too_large");
  const read = readSpreadsheet(bytes, path);
  if (!read.ok) return failKey(`read.${read.error}`);
  const sheet = read.workbook.sheets[settings.sheet];
  if (!sheet) return agencyFail("invalid_input");

  const { data: rawContext, error: contextError } = await supabase.rpc("group_project_import_context");
  if (contextError) return fail(contextError);
  const context = parseImportContext(rawContext);
  if (!context) return agencyFail("generic");
  const preview = buildPreview(sheet, settings, context, todayKey());
  if (preview.missingName) return failKey("missingName");
  if (preview.tooMany) return failKey("tooMany");
  const projects = toApplyPayload(preview);
  if (projects.length === 0) return failKey("nothing");

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const { data, error } = await supabase.rpc("group_project_import_apply", {
    p_import: importId,
    p_data: {
      sha256,
      sheet: read.workbook.kind === "xlsx" ? sheet.name.slice(0, 120) : "",
      settings: settingsRecord(settings, sheetHeaders(sheet, settings.headerRow), preview),
      rows_total: Math.min(preview.rowsTotal, 5000),
      projects,
    } as never,
  });
  if (error) return fail(error);
  const result = (data ?? {}) as { id?: string; created?: number; skipped?: number; result?: unknown };
  revalidatePlan();
  return { ok: true, id: String(result.id ?? importId), created: Number(result.created) || 0, skipped: Number(result.skipped) || 0, rows: parseAppliedRows(result.result) };
}

/** Original de uma importação feita (Gestor+): URL assinada de 60 s, para baixar com o nome do arquivo. */
export async function planImportFileUrlAction(input: { importId: string }): Promise<UrlResult> {
  await requireUser(IMPORT_PATH);
  const parsed = z.object({ importId: uuid }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_import_open", { p_import: parsed.data.importId });
  if (error) return fail(error);
  const file = (data ?? {}) as { path?: string; name?: string };
  if (!file.path) return agencyFail("not_found");
  const signed = await supabase.storage.from("agency-docs").createSignedUrl(file.path, 60, { download: file.name || true });
  if (signed.error || !signed.data?.signedUrl) return agencyFail("not_found");
  return { ok: true, url: signed.data.signedUrl };
}

// ---------------------------------------------------------------- projeto novo pela tela (um de cada vez)
const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  priority: z.enum(PRIORITIES),
  number: z.number().int().min(1).max(999).nullable(),
  category: z.string().trim().max(80),
  owner_id: z.union([uuid, z.literal("")]),
  due_on: z.union([z.iso.date(), z.literal("")]),
});

export async function createGroupProjectAction(input: z.input<typeof createSchema>): Promise<CreateResult> {
  await requireUser(BASE);
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  const payload: Record<string, unknown> = { name: d.name, priority: d.priority };
  if (d.number !== null) payload.number = d.number;
  if (d.category) payload.category = d.category;
  if (d.owner_id) payload.owner_id = d.owner_id;
  if (d.due_on) payload.due_on = d.due_on;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_create", { p_data: payload as never });
  if (error) return fail(error);
  const created = (data ?? {}) as { id?: string; number?: number };
  if (!created.id || !Number.isInteger(Number(created.number))) return agencyFail("generic");
  revalidatePlan();
  revalidatePath(`${BASE}/${created.number}`);
  return { ok: true, id: created.id, number: Number(created.number) };
}
