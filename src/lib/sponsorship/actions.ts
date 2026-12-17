"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireAgency } from "@/lib/agency/server";
import { requireBrand } from "@/lib/brand-portal/server";
import { dispatchWorkEmails } from "@/lib/email/outbox";
import { pendingApprovalMessage, withPriorApproval } from "@/lib/prior-approval/server";
import { createClient } from "@/lib/supabase/server";
import { linkToEvent } from "@/lib/culture/link";
import { compensationArg } from "@/lib/compensation/model";
import { compensationDbSchema } from "@/lib/compensation/schema";
import { PICKER_PAGE_SIZE, heroChoiceToDb, parseOpportunityHeroes, type OpportunityHeroPage } from "./hero-pick";
import { REPLY_ACTIONS, proposalPerksValid, publicSchema, publicToDb, termsAmount } from "./negotiation";
import { SPONSORSHIP_DECISIONS, SPONSORSHIP_RESPONSES, sponsorshipInstants, sponsorshipSchema, type SponsorshipInput } from "./vocab";

// Oportunidade de patrocínio (0085): a agência (gestor+) publica e decide; a marca (dono ou equipe) responde.
// As RPCs conferem tudo de novo e geram os avisos (sino e fila de e-mail, que sai depois da resposta).
// 0095: o Hero (página pública do creator) é o primeiro campo; a oportunidade nasce rascunho ou publicada, e só publicar
// exige o consentimento do Hero.
// 0148: na Indústria com aprovação prévia, publicar às marcas e contrapropor esperam a Presidência (o pedido guarda os
// mesmos dados; aprovado, o banco envia em nome de quem pediu).

export type SponsorshipResult = { ok: true; message: string; id?: string; requestId?: string | null; status?: "draft" | "open" } | { ok: false; error: string };

/** Erro de publicar com texto próprio da oportunidade (consentimento e página do Hero); o resto segue o padrão da agência. */
async function publishFail(error: unknown): Promise<{ ok: false; error: string }> {
  const message = error instanceof Error ? error.message : ((error as { message?: string } | null)?.message ?? "");
  if (message.includes("consent_required")) {
    const t = await getTranslations("sponsorship.agency.form");
    return { ok: false, error: t("consentNotice") };
  }
  return agencyFail(error);
}

export async function saveSponsorshipAction(input: SponsorshipInput): Promise<SponsorshipResult> {
  const ctx = await requireAgency("manager");
  const parsed = sponsorshipSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  const when = sponsorshipInstants(d, ctx.agency.timezone || "America/Sao_Paulo");
  if (!when) return agencyFail("invalid_date");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agency_sponsorship_save", {
      p_agency: ctx.agency.id,
      p_id: d.id,
      p_data: {
        hero: heroChoiceToDb(d.hero),
        publish: d.publish,
        title: d.title,
        description: d.description,
        location: d.location,
        starts_at: when.startsAt,
        ends_at: when.endsAt,
        all_day: d.allDay,
        expected_reach: d.expectedReach,
        perks: d.perks,
        networks: d.networks,
        respond_by: when.respondBy,
        audience: d.audience,
        brand_ids: d.audience === "selected" ? d.brandIds : [],
        // 0088: cotas (o banco ignora o valor de quem não é Adm) e público do evento
        // 0149: forma de pagamento da cota, só do Adm (o banco ignora a do gestor); ausente = mantém a gravada (null
        // zeraria para "só valor"). Sem dinheiro, sem valor pedido (o banco também força).
        tiers: d.tiers.map((x) => ({
          id: x.id,
          name: x.name,
          price_cents: x.compensation && !x.compensation.money ? null : x.priceCents,
          perks: x.perks,
          slots: x.slots,
          value_model: x.valueModel,
          ...(x.compensation ? { compensation: x.compensation } : {}),
        })),
        target_audience: d.public.targetAudience,
        target_age_bands: d.public.targetAgeBands,
        target_states: d.public.targetStates,
        region_note: d.public.regionNote,
      },
    });
    if (error) return publishFail(error);
    if (!data) return agencyFail("generic");
    // 0101: oportunidade a partir de um evento da agenda
    const linkFailed = d.calendarEventId ? !(await linkToEvent("sponsorship", data, d.calendarEventId)).ok : false;
    // 0111: a ideia de estratégia fica ligada à oportunidade (publicada = ideia enviada à marca); falha não desfaz
    if (d.strategyIdeaId) {
      await supabase.rpc("strategy_idea_link", { p_id: d.strategyIdeaId, p_sponsorship: data });
      revalidatePath("/agencia/estrategias", "layout");
    }
    revalidatePath("/agencia/oportunidades", "layout");
    revalidatePath("/agencia/agenda");
    revalidatePath("/agencia/casting");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.agency");
    // criando: publicada ou rascunho; editando: rascunho que publica, rascunho que segue ou aberta que segue
    const message = linkFailed
      ? (await getTranslations("culture.link"))("failed")
      : d.publish
        ? d.id
          ? t("savedPublished")
          : t("published")
        : d.id
          ? t("saved")
          : t("draftSaved");
    return { ok: true, message, id: data, status: d.publish ? "open" : "draft" };
  } catch (error) {
    return agencyFail(error);
  }
}

const publishSchema = z.object({ id: z.uuid() });

/** Publica um rascunho às marcas (gestor+): o banco confere consentimento, página do Hero ativa e prazo. */
export async function publishSponsorshipAction(input: z.input<typeof publishSchema>): Promise<SponsorshipResult> {
  await requireAgency("manager");
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error, pendingApproval } = await withPriorApproval(supabase, "sponsorship_publish", { opportunity: parsed.data.id }, () =>
      supabase.rpc("agency_sponsorship_publish", { p_id: parsed.data.id }),
    );
    if (error) return publishFail(error);
    revalidatePath("/agencia/oportunidades", "layout");
    revalidatePath("/agencia/agenda");
    // esperando a Presidência: continua rascunho até a decisão
    if (pendingApproval) return { ok: true, message: await pendingApprovalMessage(pendingApproval.escalated), id: parsed.data.id, status: "draft" };
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.agency");
    return { ok: true, message: t("published"), id: parsed.data.id, status: "open" };
  } catch (error) {
    return agencyFail(error);
  }
}

/** Descarta um rascunho (cancela, sem avisar ninguém: ninguém viu). */
export async function discardSponsorshipDraftAction(input: z.input<typeof publishSchema>): Promise<SponsorshipResult> {
  await requireAgency("manager");
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agency_sponsorship_decide", { p_id: parsed.data.id, p_action: "cancel", p_brands: [], p_note: "" });
    if (error) return agencyFail(error);
    revalidatePath("/agencia/oportunidades", "layout");
    revalidatePath("/agencia/agenda");
    const t = await getTranslations("sponsorship.agency");
    return { ok: true, message: t("draftDiscarded") };
  } catch (error) {
    return agencyFail(error);
  }
}

export type OpportunityHeroSearchResult = ({ ok: true } & OpportunityHeroPage) | { ok: false; error: string };

/** Busca no servidor dos Heros para a caixa "Hero" (20 por página): casting, fora do casting e indisponíveis. */
export async function searchOpportunityHeroesAction(input: { q: string; offset?: number }): Promise<OpportunityHeroSearchResult> {
  const ctx = await requireAgency("manager");
  const parsed = z.object({ q: z.string().max(200), offset: z.number().int().min(0).max(5000).optional() }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agency_opportunity_hero_search", { p_agency: ctx.agency.id, p_q: parsed.data.q, p_limit: PICKER_PAGE_SIZE, p_offset: parsed.data.offset ?? 0 });
    if (error) return agencyFail(error);
    return { ok: true, ...parseOpportunityHeroes(data) };
  } catch (error) {
    return agencyFail(error);
  }
}

const decideSchema = z.object({
  id: z.uuid(),
  action: z.enum(SPONSORSHIP_DECISIONS),
  brandIds: z.array(z.uuid()).max(200),
  note: z.string().trim().max(500),
});

export async function decideSponsorshipAction(input: z.input<typeof decideSchema>): Promise<SponsorshipResult> {
  await requireAgency("manager");
  const parsed = decideSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  if (d.action === "sponsor" && d.brandIds.length === 0) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agency_sponsorship_decide", {
      p_id: d.id,
      p_action: d.action,
      p_brands: d.action === "sponsor" ? d.brandIds : [],
      p_note: d.note,
    });
    if (error) return agencyFail(error);
    revalidatePath("/agencia/oportunidades", "layout");
    revalidatePath("/agencia/agenda");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.agency.decide");
    return { ok: true, message: t(`done.${d.action}`) };
  } catch (error) {
    return agencyFail(error);
  }
}

const respondSchema = z.object({ id: z.uuid(), response: z.enum(SPONSORSHIP_RESPONSES), message: z.string().trim().max(500) });

export async function respondSponsorshipAction(input: z.input<typeof respondSchema>): Promise<SponsorshipResult> {
  const ctx = await requireBrand();
  if (!ctx.role) return agencyFail("forbidden");
  const parsed = respondSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("brand_sponsorship_respond", {
      p_id: d.id,
      p_brand: ctx.brand.id,
      p_response: d.response,
      p_message: d.message,
    });
    if (error) return agencyFail(error);
    revalidatePath("/marca", "layout");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.brand");
    return { ok: true, message: d.response === "interested" ? t("interestSent") : t("declineSent"), requestId: data ?? null };
  } catch (error) {
    return agencyFail(error);
  }
}

// ---------------------------------------------------------------- negociação (0088)
const termsSchema = z.object({
  amountCents: z.number().int().nullable(),
  perks: z.array(z.string().trim()).max(10),
  note: z.string().trim().max(500),
  public: publicSchema.nullable(),
  // 0149: forma de pagamento proposta; null = a da cota (proposta) ou a atual da proposta (contraproposta)
  compensation: compensationDbSchema.nullable().default(null),
});
type Terms = z.infer<typeof termsSchema>;

/** Valor que vai à RPC: só com dinheiro (sem forma informada, vale a regra antiga: valor obrigatório). undefined = inválido. */
const termsCents = (d: Pick<Terms, "amountCents" | "compensation">) => termsAmount(d.compensation?.money ?? true, d.amountCents);

const proposeSchema = termsSchema.extend({ id: z.uuid(), tierId: z.uuid(), action: z.enum(["accept_asked", "propose"]) });

/** Marca: aceitar a cota como está (pelo valor pedido, ou sem dinheiro) ou fazer proposta. Equipe: vai para o dono aprovar. */
export async function proposeSponsorshipAction(input: z.input<typeof proposeSchema>): Promise<SponsorshipResult> {
  const ctx = await requireBrand();
  if (!ctx.role) return agencyFail("forbidden");
  const parsed = proposeSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  const amount = d.action === "propose" ? termsCents(d) : null;
  if (d.action === "propose" && (amount === undefined || !proposalPerksValid(d.perks))) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("brand_sponsorship_propose", {
      p_id: d.id,
      p_brand: ctx.brand.id,
      p_tier: d.tierId,
      p_action: d.action,
      p_amount_cents: d.action === "propose" ? (amount ?? null) : null,
      p_perks: d.action === "propose" ? d.perks : null,
      p_note: d.note,
      p_audience: d.action === "propose" ? publicToDb(d.public) : null,
      // aceitar como está = a forma da cota (o banco ignora a enviada)
      ...(d.action === "propose" ? compensationArg(d.compensation) : {}),
    });
    if (error) return agencyFail(error);
    revalidatePath("/marca", "layout");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.negotiation.done");
    return { ok: true, message: ctx.role === "owner" ? t(d.action === "accept_asked" ? "agreed" : "sent") : t("toOwner") };
  } catch (error) {
    return agencyFail(error);
  }
}

const replySchema = termsSchema.extend({ proposalId: z.uuid(), action: z.enum(REPLY_ACTIONS) });

/** Contraproposta: valor só com dinheiro (0149: sem dinheiro, nenhum) e ao menos uma contrapartida. */
function replyValid(d: z.infer<typeof replySchema>): boolean {
  if (d.action !== "counter") return true;
  return termsCents(d) !== undefined && proposalPerksValid(d.perks);
}

/** O que a contraproposta leva à RPC (aceitar e recusar não levam termos: valem os da proposta). */
function replyTerms(d: z.infer<typeof replySchema>) {
  const counter = d.action === "counter";
  return {
    p_amount_cents: counter ? (termsCents(d) ?? null) : null,
    p_perks: counter ? d.perks : null,
    ...(counter ? compensationArg(d.compensation) : {}),
  };
}

/** Marca responde à contraproposta da agência. */
export async function brandReplySponsorshipAction(input: z.input<typeof replySchema>): Promise<SponsorshipResult> {
  const ctx = await requireBrand();
  if (!ctx.role) return agencyFail("forbidden");
  const parsed = replySchema.safeParse(input);
  if (!parsed.success || !replyValid(parsed.data)) return agencyFail("invalid_input");
  const d = parsed.data;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("brand_sponsorship_reply", {
      p_proposal: d.proposalId,
      p_action: d.action,
      ...replyTerms(d),
      p_note: d.note,
      p_audience: d.action === "counter" ? publicToDb(d.public) : null,
    });
    if (error) return agencyFail(error);
    revalidatePath("/marca", "layout");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.negotiation.done");
    return { ok: true, message: data === "pending_owner" ? t("toOwner") : t(data === "agreed" ? "agreed" : data === "declined" ? "declined" : "sent") };
  } catch (error) {
    return agencyFail(error);
  }
}

const reviewSchema = z.object({ roundId: z.uuid(), decision: z.enum(["approve", "return"]), note: z.string().trim().max(500) });

/** Dono da marca aprova (envia à agência) ou devolve a rodada da equipe. */
export async function reviewSponsorshipRoundAction(input: z.input<typeof reviewSchema>): Promise<SponsorshipResult> {
  const ctx = await requireBrand();
  if (ctx.role !== "owner") return agencyFail("forbidden");
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const d = parsed.data;
  if (d.decision === "return" && d.note.length < 3) return agencyFail("note_required");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("brand_sponsorship_round_review", { p_round: d.roundId, p_decision: d.decision, p_note: d.note });
    if (error) return agencyFail(error);
    revalidatePath("/marca", "layout");
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.negotiation.done");
    return { ok: true, message: d.decision === "return" ? t("returned") : t(data === "agreed" ? "agreed" : "sent") };
  } catch (error) {
    return agencyFail(error);
  }
}

/** Agência (só Adm): aceitar, recusar (com nota) ou contrapropor. */
export async function agencyReplySponsorshipAction(input: z.input<typeof replySchema>): Promise<SponsorshipResult> {
  await requireAgency("admin");
  const parsed = replySchema.safeParse(input);
  if (!parsed.success || !replyValid(parsed.data)) return agencyFail("invalid_input");
  const d = parsed.data;
  if (d.action === "decline" && d.note.length < 3) return agencyFail("note_required");
  try {
    const supabase = await createClient();
    const terms = replyTerms(d);
    const send = () => supabase.rpc("agency_sponsorship_reply", { p_proposal: d.proposalId, p_action: d.action, ...terms, p_note: d.note });
    const { data, error, pendingApproval } =
      d.action === "counter"
        ? await withPriorApproval(
            supabase,
            "sponsorship_counter",
            {
              proposal: d.proposalId,
              amount_cents: terms.p_amount_cents,
              perks: terms.p_perks,
              note: d.note,
              // 0149: a forma de pagamento vai junto (só quando não é "só valor")
              ...(terms.p_compensation ? { compensation: terms.p_compensation } : {}),
            },
            send,
          )
        : { ...(await send()), pendingApproval: undefined };
    if (error) return agencyFail(error);
    revalidatePath("/agencia/oportunidades", "layout");
    if (pendingApproval) return { ok: true, message: await pendingApprovalMessage(pendingApproval.escalated) };
    await dispatchWorkEmails();
    const t = await getTranslations("sponsorship.negotiation.done");
    return { ok: true, message: t(data === "agreed" ? "agreed" : data === "declined" ? "declined" : "sent") };
  } catch (error) {
    return agencyFail(error);
  }
}
