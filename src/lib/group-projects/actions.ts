"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireUser } from "@/lib/auth/session";
import { schedulePushDispatch } from "@/lib/push/schedule";
import { createClient } from "@/lib/supabase/server";
import { PLAN_FIELDS, PLAN_FILE_MAX_BYTES, PRIORITIES, PROJECT_STATUSES, STEP_STATUSES, canBeContract, guessPlanMime } from "./format";

// Plano de projetos da Groscove (0137): gestor+ edita a ficha; responsável, apoio e gestor+ marcam as microetapas.
// 0147: o gestor+ também define valor, prazo e os responsáveis (Groscove e organização parceira) de cada microetapa; quem
// vê o projeto comenta; quem marca anexa. A organização parceira (ex.: Belgos) usa as mesmas ações em /projetos/plano.

type Result = { ok: true; id?: string; path?: string; url?: string } | { ok: false; error: string };
const BASE = "/agencia/plano-de-projetos";
const PARTNER_BASE = "/projetos/plano";
const uuid = z.uuid();
const number = z.number().int().min(1).max(999);
const cents = z.number().int().min(0).max(100_000_000_000).nullable();

/** As duas portas do plano (Groscove e parceira) mostram o mesmo projeto: as duas se atualizam. 0148: os avisos que a
 *  mudança gerou (situação, prazo, responsáveis, comentário, arquivo) saem por push logo depois da resposta. */
function revalidatePlan(n?: number) {
  revalidatePath(BASE);
  revalidatePath(PARTNER_BASE);
  if (n) {
    revalidatePath(`${BASE}/${n}`);
    revalidatePath(`${PARTNER_BASE}/${n}`);
  }
  schedulePushDispatch();
}

const planSchema = z.object(Object.fromEntries(PLAN_FIELDS.map((f) => [f, z.string().trim().max(1000)])) as Record<(typeof PLAN_FIELDS)[number], z.ZodString>).partial();

const saveSchema = z.object({
  id: uuid,
  number,
  data: z
    .object({
      name: z.string().trim().min(2).max(120),
      category: z.string().trim().max(80),
      score: z.number().min(0).max(5),
      priority: z.enum(PRIORITIES),
      status: z.enum(PROJECT_STATUSES),
      objective: z.string().trim().max(1000),
      notes: z.string().trim().max(2000),
      plan: planSchema,
      stage_goals: z.array(z.string().trim().max(300)).length(5),
      due_on: z.union([z.iso.date(), z.literal("")]),
      owner_id: z.union([uuid, z.literal("")]),
      support_ids: z.array(uuid).max(10),
      // 0147
      value_cents: cents,
      partner_id: z.union([uuid, z.literal("")]),
      partner_owner_id: z.union([uuid, z.literal("")]),
    })
    .partial(),
});

export async function saveGroupProjectAction(input: z.input<typeof saveSchema>): Promise<Result> {
  await requireUser(BASE);
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_save", { p_id: parsed.data.id, p_data: parsed.data.data as never });
  if (error) return agencyFail(error);
  revalidatePlan(parsed.data.number);
  return { ok: true };
}

const stepSchema = z.object({
  projectId: uuid,
  number,
  stage: z.number().int().min(1).max(5),
  position: z.number().int().min(1).max(6),
  status: z.enum(STEP_STATUSES),
  note: z.string().trim().max(500),
});

export async function setGroupProjectStepAction(input: z.input<typeof stepSchema>): Promise<Result> {
  await requireUser(BASE);
  const parsed = stepSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_step_set", { p_project: d.projectId, p_stage: d.stage, p_position: d.position, p_status: d.status, p_note: d.note });
  if (error) return agencyFail(error);
  revalidatePlan(d.number);
  return { ok: true };
}

// ---------------------------------------------------------------- microetapa: título, responsáveis, prazo e valor (gestor+)
const stepSaveSchema = z.object({
  stepId: uuid,
  number,
  data: z
    .object({
      title: z.string().trim().min(2).max(160),
      owner_id: z.union([uuid, z.literal("")]),
      partner_id: z.union([uuid, z.literal("")]),
      partner_owner_id: z.union([uuid, z.literal("")]),
      due_on: z.union([z.iso.date(), z.literal("")]),
      value_cents: cents,
    })
    .partial(),
});

export async function saveGroupProjectStepAction(input: z.input<typeof stepSaveSchema>): Promise<Result> {
  await requireUser(BASE);
  const parsed = stepSaveSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_step_save", { p_step: parsed.data.stepId, p_data: parsed.data.data as never });
  if (error) return agencyFail(error);
  revalidatePlan(parsed.data.number);
  return { ok: true };
}

// ---------------------------------------------------------------- comentários (append-only: não há editar nem apagar)
const commentSchema = z.object({
  projectId: uuid,
  number,
  stepId: uuid.nullable(),
  body: z.string().trim().min(1).max(2000),
  internal: z.boolean(),
});

export async function addGroupProjectCommentAction(input: z.input<typeof commentSchema>): Promise<Result> {
  await requireUser();
  const parsed = commentSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_comment_add", { p_project: d.projectId, p_step: d.stepId, p_body: d.body, p_internal: d.internal });
  if (error) return agencyFail(error);
  revalidatePlan(d.number);
  return { ok: true, id: typeof data === "string" ? data : undefined };
}

// ---------------------------------------------------------------- anexos: reserva → envio do navegador → publicação
const reserveSchema = z.object({
  projectId: uuid,
  stepId: uuid.nullable(),
  name: z.string().trim().min(1).max(255),
  type: z.string().max(200),
  size: z.number().int().min(1).max(PLAN_FILE_MAX_BYTES),
  contract: z.boolean(),
  internal: z.boolean(),
});

/** O banco escolhe o caminho (agency-docs/<groscove>/plan/<projeto>/<id>.<ext>) e confere quem pode anexar. */
export async function reservePlanFileAction(input: z.input<typeof reserveSchema>): Promise<Result> {
  await requireUser();
  const parsed = reserveSchema.safeParse(input);
  if (!parsed.success) return agencyFail(typeof input?.size === "number" && input.size > PLAN_FILE_MAX_BYTES ? "file_too_large" : "invalid_input");
  const d = parsed.data;
  const mime = guessPlanMime(d.name, d.type);
  if (!mime) return agencyFail("invalid_file_type");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_file_reserve", {
    p_project: d.projectId,
    p_step: d.stepId,
    p_meta: { mime_type: mime, size_bytes: d.size, name: d.name.slice(0, 120), contract: d.contract && canBeContract(mime), internal: d.internal },
  });
  if (error) return agencyFail(error);
  const row = (data ?? {}) as { id?: string; path?: string };
  if (!row.id || !row.path) return agencyFail("generic");
  return { ok: true, id: row.id, path: row.path };
}

export async function publishPlanFileAction(input: { fileId: string; number: number }): Promise<Result> {
  await requireUser();
  const parsed = z.object({ fileId: uuid, number }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_file_publish", { p_file: parsed.data.fileId });
  if (error) return agencyFail(error);
  revalidatePlan(parsed.data.number);
  return { ok: true };
}

/** URL assinada de 60 s com o cliente da pessoa (a política do Storage repete a regra de group_project_file_open). */
export async function planFileUrlAction(input: { fileId: string }): Promise<Result> {
  await requireUser();
  const parsed = z.object({ fileId: uuid }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_file_open", { p_file: parsed.data.fileId });
  if (error) return agencyFail(error);
  const path = (data as { path?: string } | null)?.path;
  if (!path) return agencyFail("not_found");
  const signed = await supabase.storage.from("agency-docs").createSignedUrl(path, 60);
  if (signed.error || !signed.data?.signedUrl) return agencyFail("not_found");
  return { ok: true, url: signed.data.signedUrl };
}

export async function removePlanFileAction(input: { fileId: string; number: number }): Promise<Result> {
  await requireUser();
  const parsed = z.object({ fileId: uuid, number }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_file_remove", { p_file: parsed.data.fileId });
  if (error) return agencyFail(error);
  revalidatePlan(parsed.data.number);
  return { ok: true };
}

// ---------------------------------------------------------------- organizações parceiras (Adm da Groscove)
const PARTNERS_PATH = `${BASE}/parceiros`;

export async function savePlanPartnerAction(input: { id: string | null; name: string; status: "active" | "archived" }): Promise<Result> {
  await requireUser(PARTNERS_PATH);
  const parsed = z.object({ id: uuid.nullable(), name: z.string().trim().min(2).max(80), status: z.enum(["active", "archived"]) }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_partner_save", { p_id: parsed.data.id, p_name: parsed.data.name, p_status: parsed.data.status });
  if (error) return agencyFail(error);
  revalidatePath(PARTNERS_PATH);
  revalidatePlan();
  return { ok: true, id: typeof data === "string" ? data : undefined };
}

export async function addPlanPartnerMemberAction(input: { partnerId: string; email: string; name: string }): Promise<Result> {
  await requireUser(PARTNERS_PATH);
  const parsed = z.object({ partnerId: uuid, email: z.email().max(254), name: z.string().trim().max(80) }).safeParse({ ...input, email: input.email?.trim().toLowerCase() });
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_partner_member_add", { p_partner: parsed.data.partnerId, p_email: parsed.data.email, p_name: parsed.data.name || null });
  if (error) return agencyFail(error);
  revalidatePath(PARTNERS_PATH);
  schedulePushDispatch();
  return { ok: true };
}

export async function removePlanPartnerMemberAction(input: { partnerId: string; userId: string }): Promise<Result> {
  await requireUser(PARTNERS_PATH);
  const parsed = z.object({ partnerId: uuid, userId: uuid }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const supabase = await createClient();
  const { error } = await supabase.rpc("group_project_partner_member_remove", { p_partner: parsed.data.partnerId, p_user: parsed.data.userId });
  if (error) return agencyFail(error);
  revalidatePath(PARTNERS_PATH);
  revalidatePlan();
  return { ok: true };
}
