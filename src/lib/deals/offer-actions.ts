"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireAgency } from "@/lib/agency/server";
import { requireBrand } from "@/lib/brand-portal/server";
import { compensationDbSchema } from "@/lib/compensation/schema";
import { pendingApprovalMessage, withPriorApproval, type Gated } from "@/lib/prior-approval/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_HEROES_LIMIT } from "@/lib/value-model/model";
import { offerReplyArgs } from "./offer";

// Proposta da marca no negócio (0106): a agência (só Adm) aceita ou contrapropõe; a marca (só o dono) aceita,
// contrapropõe ou recusa a contraproposta. As RPCs conferem papel, vez e etapa de novo; aqui só a forma.
// 0149: a contraproposta leva a forma de pagamento (valor, permuta e/ou performance); sem dinheiro, vai sem valor.
// 0148: na Indústria com aprovação prévia, a contraproposta da agência espera a Presidência (o pedido guarda os mesmos
// dados e, aprovado, o banco envia em nome de quem pediu).

export type OfferResult = { ok: true; message: string; status: string } | { ok: false; error: string };

const day = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const schema = z.object({
  dealId: z.uuid(),
  requestId: z.uuid().nullable(),
  action: z.enum(["accept", "counter", "decline"]),
  amountCents: z.number().int().min(1).max(10_000_000_000).nullable(),
  valueModel: z.enum(["fixo", "por_heroi"]),
  maxHeroes: z.number().int().min(1).max(MAX_HEROES_LIMIT).nullable(),
  periodStart: day,
  periodEnd: day,
  note: z.string().trim().max(500),
  /** 0149: obrigatória na contraproposta (null no banco = só valor); o banco confere de novo (compensation_valid). */
  compensation: compensationDbSchema.nullable().default(null),
});
type Input = z.input<typeof schema>;

function refresh(dealId: string, requestId: string | null) {
  revalidatePath(`/agencia/negocios/${dealId}`, "layout");
  revalidatePath("/agencia/pipeline");
  if (requestId) revalidatePath(`/marca/campanhas/${requestId}`);
  revalidatePath("/marca/campanhas");
}

async function run(side: "agency" | "brand", input: Input): Promise<OfferResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return agencyFail(parsed.error.issues.some((i) => i.path[0] === "compensation") ? "invalid_compensation" : "invalid_input");
  const d = parsed.data;
  if (side === "agency" && d.action === "decline") return agencyFail("invalid_input");
  const built = offerReplyArgs(d);
  if (!built.ok) return agencyFail(built.error);
  try {
    const supabase = await createClient();
    const args = built.args;
    const send = () => supabase.rpc(side === "agency" ? "agency_deal_offer_reply" : "brand_deal_offer_reply", args);
    const { data, error, pendingApproval }: Gated<unknown> =
      side === "agency" && d.action === "counter"
        ? await withPriorApproval(
            supabase,
            "deal_offer_counter",
            {
              deal: args.p_deal,
              amount_cents: args.p_amount_cents,
              value_model: args.p_value_model,
              max_heroes: args.p_max_heroes,
              period_start: args.p_period_start,
              period_end: args.p_period_end,
              note: args.p_note,
              // 0149: a forma de pagamento vai junto (só quando não é "só valor": o banco antigo não conhece o campo)
              ...(args.p_compensation ? { compensation: args.p_compensation } : {}),
            },
            send,
          )
        : await send();
    if (error) return agencyFail(error);
    refresh(d.dealId, d.requestId);
    if (pendingApproval) return { ok: true, status: "pending_approval", message: await pendingApprovalMessage(pendingApproval.escalated) };
    const status = String(data ?? "");
    const t = await getTranslations("dealOffer.done");
    return { ok: true, status, message: t(status === "agreed" ? "agreed" : status === "declined" ? "declined" : "countered") };
  } catch (error) {
    return agencyFail(error);
  }
}

/** Agência (Adm): aceitar os termos atuais da marca ou contrapropor. */
export async function agencyOfferReplyAction(input: Input): Promise<OfferResult> {
  await requireAgency("admin");
  return run("agency", input);
}

/** Marca (dono): aceitar, contrapropor ou recusar a contraproposta da agência. */
export async function brandOfferReplyAction(input: Input): Promise<OfferResult> {
  const ctx = await requireBrand();
  if (ctx.role !== "owner") return agencyFail("forbidden");
  return run("brand", input);
}
