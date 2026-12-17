"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { dispatchWorkEmails } from "@/lib/email/outbox";
import { schedulePushDispatch } from "@/lib/push/schedule";
import { createClient } from "@/lib/supabase/server";
import { COMMENT_MAX, COMMENT_MIN, PRIOR_APPROVAL_DECISIONS, priorApprovalError, type PriorApprovalError } from "./vocab";

// Decidir, retirar e mudar a regra da aprovação prévia (0148). O banco confere quem pode (Presidência; ADMs depois do
// prazo; quem pediu retira; só a Presidência muda a regra) e grava o histórico; aqui só a forma e o redesenho das telas.

export type DecideApprovalState =
  | { status: "idle" }
  | { status: "done"; result: "approved" | "failed" | "rejected" | "changes_requested"; failureCode: string | null }
  | { status: "error"; error: PriorApprovalError };

export type SimpleApprovalState = { status: "idle" } | { status: "done" } | { status: "error"; error: PriorApprovalError };

/** Telas que mostram pedidos ou o que o envio mudou (fila, negócio, pedidos da marca, patrocínio, marca e Hero). */
function refresh() {
  revalidatePath("/agencia", "layout");
  revalidatePath("/marca", "layout");
  revalidatePath("/heroi", "layout");
}

const text = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v : undefined;
};

const decideSchema = z.object({
  id: z.uuid(),
  decision: z.enum(PRIOR_APPROVAL_DECISIONS),
  comment: z.string().trim().max(COMMENT_MAX),
});

/** Aprovar (o envio sai na hora, em nome de quem pediu), recusar ou pedir ajuste — sempre com comentário. */
export async function decidePriorApprovalAction(_prev: DecideApprovalState, formData: FormData): Promise<DecideApprovalState> {
  const parsed = decideSchema.safeParse({ id: text(formData, "id"), decision: text(formData, "decision"), comment: text(formData, "comment") ?? "" });
  if (!parsed.success) return { status: "error", error: "invalid_input" };
  if (parsed.data.comment.length < COMMENT_MIN) return { status: "error", error: "comment_required" };
  await requireUser("/agencia/aprovacoes?aba=envios");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prior_approval_decide", { p_id: parsed.data.id, p_decision: parsed.data.decision, p_comment: parsed.data.comment });
  if (error) return { status: "error", error: priorApprovalError(error.message) };
  const out = (data ?? {}) as { status?: unknown; failure_code?: unknown };
  const result = out.status === "approved" || out.status === "failed" || out.status === "rejected" || out.status === "changes_requested" ? out.status : "rejected";
  refresh();
  // aprovado: o envio gerou avisos à marca (sino, e-mail e push); a decisão avisa quem pediu
  await dispatchWorkEmails();
  schedulePushDispatch();
  return { status: "done", result, failureCode: typeof out.failure_code === "string" ? out.failure_code : null };
}

const withdrawSchema = z.object({ id: z.uuid(), comment: z.string().trim().max(COMMENT_MAX) });

/** Quem pediu retira o pedido que ainda aguarda (fica no histórico como "retirado"). */
export async function withdrawPriorApprovalAction(_prev: SimpleApprovalState, formData: FormData): Promise<SimpleApprovalState> {
  const parsed = withdrawSchema.safeParse({ id: text(formData, "id"), comment: text(formData, "comment") ?? "" });
  if (!parsed.success) return { status: "error", error: "invalid_input" };
  await requireUser("/agencia");
  const supabase = await createClient();
  const { error } = await supabase.rpc("prior_approval_withdraw", { p_id: parsed.data.id, p_comment: parsed.data.comment });
  if (error) return { status: "error", error: priorApprovalError(error.message) };
  refresh();
  return { status: "done" };
}

const rulesSchema = z.object({
  agencyId: z.uuid(),
  enabled: z.boolean(),
  offers: z.boolean(),
  materials: z.boolean(),
  contracts: z.boolean(),
  hours: z.coerce.number().int().min(1).max(168),
});

/** A Presidência liga ou desliga a regra e escolhe o que passa por ela e o prazo antes dos ADMs. */
export async function savePriorApprovalRulesAction(_prev: SimpleApprovalState, formData: FormData): Promise<SimpleApprovalState> {
  const on = (name: string) => formData.get(name) === "on";
  const parsed = rulesSchema.safeParse({
    agencyId: text(formData, "agencyId"),
    enabled: on("enabled"),
    offers: on("offers"),
    materials: on("materials"),
    contracts: on("contracts"),
    hours: text(formData, "hours"),
  });
  if (!parsed.success) return { status: "error", error: "invalid_input" };
  await requireUser("/agencia/aprovacoes?aba=envios");
  const { agencyId, ...rules } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("prior_approval_settings_save", { p_agency: agencyId, p_data: rules });
  if (error) return { status: "error", error: priorApprovalError(error.message) };
  refresh();
  return { status: "done" };
}
