"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireAgency } from "@/lib/agency/server";
import { requireBrand } from "@/lib/brand-portal/server";
import { compensationDbSchema } from "@/lib/compensation/schema";
import { conditionInputSchema } from "@/lib/finance/payment-plan";
import { pendingApprovalMessage, withPriorApproval, type Gated } from "@/lib/prior-approval/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_HEROES_LIMIT } from "@/lib/value-model/model";
import { NEGOTIATION_MAX_FILES, NEGOTIATION_NOTE_MAX, negotiationEntryArg, negotiationErrorCode } from "./negotiation";

// Aba Negociação (0150): registrar proposta, contraproposta, aceite, recusa ou comentário, com arquivos do negócio.
// Indústria: Adm e Gestor (também o que a marca respondeu fora da plataforma); marca: o dono decide, a equipe comenta.
// A proposta da Indústria à marca passa pela aprovação prévia da Presidência quando a Indústria liga a regra (0148): o
// pedido guarda os mesmos dados e, aprovado, o banco registra em nome de quem pediu. O banco confere tudo de novo.

export type NegotiationResult = { ok: true; message: string; status: "open" | "agreed" | "declined" | "commented" | "pending_approval" } | { ok: false; error: string };

const day = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);
const side = z.enum(["agency", "brand"]);
const note = z.string().max(NEGOTIATION_NOTE_MAX);
const documentIds = z.array(z.uuid()).max(NEGOTIATION_MAX_FILES);
const entrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("proposal"),
    side,
    amountCents: z.number().int().min(1).max(10_000_000_000).nullable(),
    valueModel: z.enum(["fixo", "por_heroi"]),
    maxHeroes: z.number().int().min(1).max(MAX_HEROES_LIMIT).nullable(),
    compensation: compensationDbSchema.nullable(),
    payment: conditionInputSchema.nullable(),
    deliverBy: day,
    periodStart: day,
    periodEnd: day,
    note,
    documentIds,
  }),
  z.object({ kind: z.enum(["accept", "decline"]), side, target: z.union([z.literal("request"), z.uuid()]), note, documentIds }),
  z.object({ kind: z.literal("comment"), note, documentIds }),
]);
const schema = z.object({ portal: z.enum(["agency", "brand"]), dealId: z.uuid(), requestId: z.uuid().nullable(), entry: entrySchema });
export type RecordNegotiationInput = z.input<typeof schema>;

function refresh(dealId: string, requestId: string | null) {
  revalidatePath(`/agencia/negocios/${dealId}`, "layout");
  revalidatePath("/agencia/pipeline");
  if (requestId) revalidatePath(`/marca/campanhas/${requestId}`);
  revalidatePath("/marca/campanhas");
}

async function fail(error: unknown): Promise<{ ok: false; error: string }> {
  const code = negotiationErrorCode(error);
  if (!code) return agencyFail(error);
  const t = await getTranslations("negotiation.errors");
  return { ok: false, error: t(code) };
}

export async function recordNegotiationAction(input: RecordNegotiationInput): Promise<NegotiationResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    return agencyFail(issues.some((i) => i.path.includes("compensation")) ? "invalid_compensation" : "invalid_input");
  }
  const d = parsed.data;
  if (d.portal === "agency") {
    await requireAgency("manager");
  } else {
    const ctx = await requireBrand();
    // a equipe da marca comenta; proposta, aceite e recusa são do dono
    if (d.entry.kind !== "comment" && (ctx.role !== "owner" || d.entry.side !== "brand")) return agencyFail("forbidden");
  }
  const built = negotiationEntryArg(d.entry);
  if (!built.ok) return fail(built.error);
  try {
    const supabase = await createClient();
    const send = () => supabase.rpc("deal_negotiation_record", { p_deal: d.dealId, p_entry: built.entry as never });
    const gated = d.portal === "agency" && d.entry.kind === "proposal" && d.entry.side === "agency";
    const { data, error, pendingApproval }: Gated<unknown> = gated ? await withPriorApproval(supabase, "deal_negotiation_proposal", { deal: d.dealId, entry: built.entry }, send) : await send();
    if (error) return fail(error);
    refresh(d.dealId, d.requestId);
    if (pendingApproval) return { ok: true, status: "pending_approval", message: await pendingApprovalMessage(pendingApproval.escalated) };
    const out = (data ?? {}) as { status?: unknown; kind?: unknown };
    const status = out.status === "agreed" || out.status === "declined" || out.status === "commented" ? out.status : "open";
    const t = await getTranslations("negotiation.done");
    return { ok: true, status, message: t(status === "open" ? (out.kind === "counter" ? "counter" : "proposal") : status) };
  } catch (error) {
    return fail(error);
  }
}
