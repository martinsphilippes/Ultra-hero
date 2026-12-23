"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseProfileCards, profileLinkError, type ProfileCard, type ProfileLinkError } from "@/lib/access/profiles";
import { presidencyError, REQUESTED_PROFILES, type PresidencyError } from "@/lib/access/status";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export type DecideState = { status: "idle" } | { status: "done"; decision: "approved" | "rejected" } | { status: "error"; error: PresidencyError };

const schema = z.object({
  userId: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(500).optional(),
  // o perfil que a tela mostrou: se a pessoa trocou o pedido depois, o banco recusa (profile_changed)
  expectedProfile: z.enum(REQUESTED_PROFILES).optional(),
  // a situação que a tela mostrou (fila = pendente, "Decididos" = recusada): se outro aprovador decidiu nesse meio-tempo,
  // o banco recusa (already_decided) em vez de sobrescrever a decisão dele (0146)
  expectedStatus: z.enum(["pending", "rejected"]).optional(),
});

/**
 * Aprova ou recusa um cadastro. Quem decide é o banco (presidency_access_decide confere a identidade do token: a
 * Presidência e os ADMs); aqui só valida a entrada e redesenha a fila e os painéis.
 */
export async function decideAccessAction(_prev: DecideState, formData: FormData): Promise<DecideState> {
  const text = (name: string) => (typeof formData.get(name) === "string" ? formData.get(name) : undefined);
  const parsed = schema.safeParse({
    userId: formData.get("userId"),
    decision: formData.get("decision"),
    note: text("note"),
    expectedProfile: text("expectedProfile"),
    expectedStatus: text("expectedStatus"),
  });
  if (!parsed.success) return { status: "error", error: "invalid_input" };
  await requireUser("/agencia/aprovacoes");
  const supabase = await createClient();
  const args = {
    p_user: parsed.data.userId,
    p_decision: parsed.data.decision,
    p_note: parsed.data.note ? parsed.data.note : null,
    p_expected_profile: parsed.data.expectedProfile ?? null,
  };
  let { error } = await supabase.rpc("presidency_access_decide", { ...args, p_expected_status: parsed.data.expectedStatus ?? null });
  // banco ainda sem a 0146 (publicação antes da migração): a mesma decisão, sem a trava de "já decidido"
  if (error?.code === "PGRST202") ({ error } = await supabase.rpc("presidency_access_decide", args));
  if (error) return { status: "error", error: presidencyError(error.message) };
  refreshQueues();
  return { status: "done", decision: parsed.data.decision };
}

function refreshQueues() {
  revalidatePath("/agencia/aprovacoes");
  revalidatePath("/agencia");
  revalidatePath("/admin");
}

// 0157: a conta que chega e o perfil que a Groscove já criou. Quem decide é o banco (can_approve_access em cada RPC).

export type LinkResult = { ok: true } | { ok: false; error: ProfileLinkError };

const linkSchema = z.object({
  userId: z.uuid(),
  profileId: z.uuid(),
  /** a situação que a tela mostrou: pendente ou recusada → aprova e liga; aprovada → só liga */
  status: z.enum(["pending", "rejected", "approved"]),
  requestedProfile: z.enum(REQUESTED_PROFILES).optional(),
});

/** "Aprovar e ligar a este perfil" (tudo ou nada) ou, para conta já aprovada, só "Ligar a este perfil". */
export async function linkProfileAction(input: z.input<typeof linkSchema>): Promise<LinkResult> {
  await requireUser("/agencia/aprovacoes");
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const { userId, profileId, status, requestedProfile } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("access_profile_link", {
    p_user: userId,
    p_profile: profileId,
    p_expected_profile: requestedProfile ?? null,
    p_expected_status: status,
  });
  if (error) return { ok: false, error: profileLinkError(error.message) };
  refreshQueues();
  return { ok: true };
}

/** "Não é a mesma pessoa": o perfil deixa de ser sugerido para esta conta. */
export async function dismissProfileAction(input: { userId: string; profileId: string }): Promise<LinkResult> {
  await requireUser("/agencia/aprovacoes");
  const parsed = z.object({ userId: z.uuid(), profileId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("access_profile_dismiss", { p_user: parsed.data.userId, p_profile: parsed.data.profileId });
  if (error) return { ok: false, error: profileLinkError(error.message) };
  refreshQueues();
  return { ok: true };
}

/** Pedido "Sou eu" feito pela própria pessoa: ligar ou recusar. */
export async function decideClaimAction(input: { claimId: string; approve: boolean }): Promise<LinkResult> {
  await requireUser("/agencia/aprovacoes?aba=perfis");
  const parsed = z.object({ claimId: z.uuid(), approve: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("profile_claim_decide", { p_claim: parsed.data.claimId, p_approve: parsed.data.approve });
  if (error) return { ok: false, error: profileLinkError(error.message) };
  refreshQueues();
  return { ok: true };
}

/** Ligou a conta errada: ela sai do perfil na hora. O motivo fica no histórico. */
export async function unlinkProfileAction(input: { userId: string; reason: string }): Promise<LinkResult> {
  await requireUser("/agencia/aprovacoes?aba=decididos");
  const parsed = z.object({ userId: z.uuid(), reason: z.string().trim().min(5).max(500) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "justification_required" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("access_profile_unlink", { p_user: parsed.data.userId, p_reason: parsed.data.reason });
  if (error) return { ok: false, error: profileLinkError(error.message) };
  refreshQueues();
  return { ok: true };
}

/** Procura um perfil pelo nome, quando a sugestão não achou. */
export async function searchProfilesAction(query: string): Promise<{ ok: true; items: ProfileCard[] } | { ok: false; error: ProfileLinkError }> {
  await requireUser("/agencia/aprovacoes");
  const parsed = z.string().trim().min(2).max(80).safeParse(query);
  if (!parsed.success) return { ok: true, items: [] };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("access_profile_search", { p_query: parsed.data });
  if (error) return { ok: false, error: profileLinkError(error.message) };
  return { ok: true, items: parseProfileCards(data) };
}
