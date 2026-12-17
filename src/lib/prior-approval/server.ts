import "server-only";
import { getTranslations } from "next-intl/server";
import { schedulePushDispatch } from "@/lib/push/schedule";
import { createClient } from "@/lib/supabase/server";
import {
  isApprovalRequired,
  isNotRequired,
  parsePriorApprovalList,
  parsePriorApprovalRules,
  type PriorApprovalAction,
  type PriorApprovalItem,
  type PriorApprovalRules,
  type PriorApprovalScope,
} from "./vocab";

// Leitura e envio com aprovação prévia (0148). As RPCs conferem tudo de novo pela identidade do token: quem pede, quem
// decide e o que cada um vê (valores só para quem decide e o Adm da Indústria). Banco ainda sem a 0148 (o site publica
// antes da migração): as leituras devolvem vazio e as funções de envio nunca pedem aprovação.

type Supabase = Awaited<ReturnType<typeof createClient>>;
type RpcError = { message: string; code?: string | null };

export type PriorApprovalQueue = { available: true; role: "presidency" | "admin"; items: PriorApprovalItem[] } | { available: false };

/** Fila de quem decide (a Presidência vê tudo; o ADM, o que passou do prazo) ou os decididos (mais recentes primeiro). */
export async function getPriorApprovalQueue(view: "pending" | "decided"): Promise<PriorApprovalQueue> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prior_approvals_queue", { p_view: view });
  if (error) return { available: false };
  const role = (data as { role?: unknown } | null)?.role;
  return { available: true, role: role === "presidency" ? "presidency" : "admin", items: parsePriorApprovalList(data) };
}

/** Pedidos de um item (negócio, pedido da marca, patrocínio ou entrega), para quem acompanha o item. */
export async function getPriorApprovalsFor(scope: PriorApprovalScope, id: string): Promise<PriorApprovalItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prior_approvals_for", { p_scope: scope, p_id: id });
  return error ? [] : parsePriorApprovalList(data);
}

/** A regra da Indústria para quem lê; sem Indústria, a da Groscove (null sem a 0148). */
export async function getPriorApprovalRules(agencyId?: string | null): Promise<PriorApprovalRules | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prior_approval_rules", agencyId ? { p_agency: agencyId } : {});
  return error ? null : parsePriorApprovalRules(data);
}

/** Quantos envios esperam a decisão de quem lê (cartão do painel). Null para quem não decide ou sem a 0148. */
export async function getPriorApprovalPendingCount(): Promise<number | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("prior_approvals_pending_count");
  return error || typeof data !== "number" ? null : data;
}

export type Gated<T> = { data: T | null; error: RpcError | null; pendingApproval?: { id: string; escalated: boolean } };

/**
 * Envia para a marca; se o banco disser que o envio precisa da aprovação prévia (approval_required), guarda o pedido
 * com os mesmos dados (o banco valida a seco, avisa a Presidência e, aprovado, envia em nome de quem pediu). Regra
 * desligada entre um passo e outro (not_required): envia de novo uma vez. Os outros erros voltam como vieram.
 */
export async function withPriorApproval<T>(
  supabase: Supabase,
  action: PriorApprovalAction,
  args: Record<string, unknown>,
  send: () => PromiseLike<{ data: T | null; error: RpcError | null }>,
): Promise<Gated<T>> {
  const first = await send();
  if (!first.error || !isApprovalRequired(first.error)) return { data: first.data, error: first.error };
  const { data, error } = await supabase.rpc("prior_approval_request", { p_action: action, p_args: args as never, p_note: null as never });
  if (error) {
    if (!isNotRequired(error)) return { data: null, error };
    const again = await send();
    return { data: again.data, error: again.error };
  }
  const out = (data ?? {}) as { id?: unknown; escalated?: unknown };
  schedulePushDispatch();
  return { data: null, error: null, pendingApproval: { id: typeof out.id === "string" ? out.id : "", escalated: out.escalated === true } };
}

/** Mensagem de "foi para a aprovação" (no lugar de "enviado à marca"). */
export async function pendingApprovalMessage(escalated: boolean): Promise<string> {
  const t = await getTranslations("priorApproval.sent");
  return escalated ? t("escalated") : t("pending");
}
