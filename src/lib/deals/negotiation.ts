import { MONEY_ONLY, parseCompensation, type Compensation, type CompensationDb } from "@/lib/compensation/model";
import { conditionToJson, toPaymentCondition, type PaymentCondition } from "@/lib/finance/payment-plan";
import { isValueModel, validateTerms, type ValueModel, type ValueTermsError } from "@/lib/value-model/model";

// Aba Negociação do negócio (0150, Roadmap Belgos + Groscove v2, Fase 3: A14 e D5). Lógica pura, testada em
// tests/unit/negociacao.test.ts; o banco confere tudo de novo (deal_negotiation_input / deal_negotiation_record).
//   • Registram: Adm e Gestor da Indústria (também o que a marca mandou por e-mail ou telefone) e, com o negócio
//     visível para ela, a marca (o dono decide; a equipe comenta). Veem: os participantes do negócio; o Hero escalado
//     vê o que aconteceu e quando, sem valores, condição, comentários e arquivos.
//   • Obrigatórios da proposta (D5): valor (sem dinheiro, a permuta/performance da 0149), condição de pagamento
//     (quando entra dinheiro: valor ou performance) e prazo de entrega.

export const NEGOTIATION_ENTRY_KINDS = ["proposal", "counter", "accept", "decline", "comment"] as const;
export type NegotiationEntryKind = (typeof NEGOTIATION_ENTRY_KINDS)[number];
export type NegotiationSide = "agency" | "brand";
export type NegotiationViewer = "agency" | "brand" | "talent";
export type NegotiationStatus = "open" | "agreed" | "declined" | "empty";
export const NEGOTIATION_MAX_FILES = 10;
export const NEGOTIATION_NOTE_MAX = 2000;

export type NegotiationDocument = { id: string; title: string; mimeType: string; sizeBytes: number };

export type NegotiationTerms = {
  /** null para quem não vê valores (Hero) e na proposta sem dinheiro */
  amountCents: number | null;
  valueModel: ValueModel;
  maxHeroes: number | null;
  compensation: Compensation;
  /** condição de pagamento (null: sem condição ou escondida do Hero) */
  payment: PaymentCondition | null;
  deliverBy: string | null;
  periodStart: string | null;
  periodEnd: string | null;
};

export type NegotiationEntry = NegotiationTerms & {
  id: string;
  seq: number;
  kind: NegotiationEntryKind;
  side: NegotiationSide;
  /** quem registrou: a Indústria registra também o que a marca respondeu fora da plataforma */
  recordedSide: NegotiationSide;
  actorLabel: string;
  createdAt: string;
  replyTo: string | null;
  note: string;
  documents: NegotiationDocument[];
};

/** A proposta em aberto. `id` = "request" para o pedido que a marca mandou pelo portal (sem condição e prazo). */
export type NegotiationLive = NegotiationTerms & { id: string; seq: number; side: NegotiationSide; actorLabel: string; createdAt: string | null; complete: boolean };

export type NegotiationView = {
  viewer: NegotiationViewer;
  values: boolean;
  role: "owner" | "staff" | null;
  hasBrand: boolean;
  brandVisible: boolean;
  requestId: string | null;
  /** Indústria do negócio (só para quem vê valores): os arquivos da negociação são reservados nela. */
  agencyId: string | null;
  open: boolean;
  canRecord: boolean;
  canComment: boolean;
  canAnswer: boolean;
  status: NegotiationStatus;
  needsApproval: boolean;
  pendingApproval: { id: string; requesterLabel: string; createdAt: string; mine: boolean } | null;
  live: NegotiationLive | null;
  agreed: NegotiationEntry | null;
  entries: NegotiationEntry[];
};

// ---------------------------------------------------------------- leitura (deal_negotiation_json)
type Row = Record<string, unknown>;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const day = (v: unknown): string | null => (typeof v === "string" && ISO_DAY.test(v) ? v : null);
const sideOf = (v: unknown): NegotiationSide | null => (v === "agency" || v === "brand" ? v : null);
const obj = (v: unknown): Row | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : null);

function toTerms(r: Row): NegotiationTerms {
  const model: ValueModel = isValueModel(r.value_model) ? r.value_model : "fixo";
  return {
    amountCents: num(r.amount_cents),
    valueModel: model,
    maxHeroes: model === "por_heroi" ? num(r.max_heroes) : null,
    compensation: r.compensation ? parseCompensation(r.compensation) : { ...MONEY_ONLY },
    payment: toPaymentCondition(r.payment),
    deliverBy: day(r.deliver_by),
    periodStart: day(r.period_start),
    periodEnd: day(r.period_end),
  };
}

function toDocuments(v: unknown): NegotiationDocument[] {
  if (!Array.isArray(v)) return [];
  return (v as Row[])
    .filter((d) => typeof d?.id === "string")
    .map((d) => ({ id: String(d.id), title: text(d.title) || "—", mimeType: text(d.mime_type), sizeBytes: num(d.size_bytes) ?? 0 }));
}

function toEntry(r: Row): NegotiationEntry {
  const kind: NegotiationEntryKind = (NEGOTIATION_ENTRY_KINDS as readonly string[]).includes(String(r.kind)) ? (r.kind as NegotiationEntryKind) : "comment";
  const side = sideOf(r.side) ?? "agency";
  return {
    ...toTerms(r),
    id: text(r.id),
    seq: num(r.seq) ?? 0,
    kind,
    side,
    recordedSide: sideOf(r.recorded_side) ?? side,
    actorLabel: text(r.actor_label),
    createdAt: text(r.created_at),
    replyTo: typeof r.reply_to === "string" ? r.reply_to : null,
    note: text(r.note),
    documents: toDocuments(r.documents),
  };
}

/** JSON de public.deal_negotiation_json → visão da tela (tolerante a campos ausentes). */
export function toNegotiationView(raw: unknown): NegotiationView | null {
  const r = obj(raw);
  if (!r) return null;
  const viewer: NegotiationViewer | null = r.viewer === "agency" || r.viewer === "brand" || r.viewer === "talent" ? r.viewer : null;
  if (!viewer) return null;
  const live = obj(r.live);
  const agreed = obj(r.agreed);
  const pending = obj(r.pending_approval);
  const status: NegotiationStatus = r.status === "open" || r.status === "agreed" || r.status === "declined" ? r.status : "empty";
  return {
    viewer,
    values: r.values === true,
    role: r.role === "owner" || r.role === "staff" ? r.role : null,
    hasBrand: r.has_brand === true,
    brandVisible: r.brand_visible === true,
    requestId: typeof r.request_id === "string" ? r.request_id : null,
    agencyId: typeof r.agency_id === "string" ? r.agency_id : null,
    open: r.open === true,
    canRecord: r.can_record === true,
    canComment: r.can_comment === true,
    canAnswer: r.can_answer === true,
    status,
    needsApproval: r.needs_approval === true,
    pendingApproval: pending ? { id: text(pending.id), requesterLabel: text(pending.requester_label), createdAt: text(pending.created_at), mine: pending.mine === true } : null,
    live: live
      ? { ...toTerms(live), id: text(live.id), seq: num(live.seq) ?? 0, side: sideOf(live.side) ?? "brand", actorLabel: text(live.actor_label), createdAt: typeof live.created_at === "string" ? live.created_at : null, complete: live.complete === true }
      : null,
    agreed: agreed ? toEntry(agreed) : null,
    entries: (Array.isArray(r.entries) ? (r.entries as Row[]) : []).map(toEntry).sort((a, b) => a.seq - b.seq),
  };
}

// ---------------------------------------------------------------- o que cada um pode fazer agora
export type NegotiationActions = {
  /** proposta do próprio lado (a primeira, a revisão da própria ou a contraproposta) */
  propose: boolean;
  /** aceitar/recusar a proposta em aberto do outro lado */
  accept: boolean;
  decline: boolean;
  /** a proposta em aberto do outro lado está incompleta: responder com uma proposta completa */
  incomplete: boolean;
  /** Indústria: registrar o que a marca respondeu fora da plataforma (proposta, aceite ou recusa) */
  recordBrand: boolean;
  recordBrandAccept: boolean;
  recordBrandDecline: boolean;
  comment: boolean;
};

export function negotiationActions(v: Pick<NegotiationView, "viewer" | "canRecord" | "canComment" | "live">): NegotiationActions {
  const own: NegotiationSide | null = v.viewer === "agency" ? "agency" : v.viewer === "brand" ? "brand" : null;
  const live = v.live;
  const fromOther = Boolean(own && live && live.side !== own);
  const record = v.canRecord && own !== null;
  return {
    propose: record,
    accept: record && fromOther && live!.complete,
    // o pedido da própria marca não se recusa pela aba (o negócio é que se perde)
    decline: record && fromOther && live!.id !== "request",
    incomplete: record && fromOther && !live!.complete,
    recordBrand: record && own === "agency",
    recordBrandAccept: record && own === "agency" && live !== null && live.side === "agency" && live.complete,
    recordBrandDecline: record && own === "agency" && live !== null && live.side === "agency",
    comment: v.canComment && own !== null,
  };
}

/** De quem é a vez (para o "próximo passo"): a parte que não fez a última proposta; aceite = acordo. */
export function negotiationTurn(v: Pick<NegotiationView, "status" | "live" | "entries">): { turn: NegotiationSide | null; agreed: boolean; started: boolean } {
  if (v.status === "agreed") return { turn: null, agreed: true, started: true };
  if (v.live) return { turn: v.live.side === "agency" ? "brand" : "agency", agreed: false, started: true };
  const last = [...v.entries].reverse().find((e) => e.kind !== "comment");
  if (!last) return { turn: null, agreed: false, started: false };
  // depois de uma recusa, a vez é de quem recebeu a recusa (nova proposta ou encerrar o negócio)
  return { turn: last.side === "agency" ? "brand" : "agency", agreed: false, started: true };
}

/** Situação para o "próximo passo" (mesmo formato da 0106): só quando a negociação começou. */
export function negotiationFlow(v: NegotiationView): { open: boolean; turn: NegotiationSide | null; agreed: boolean } | null {
  const st = negotiationTurn(v);
  if (!st.started) return null;
  return { open: v.open, turn: v.open ? st.turn : null, agreed: st.agreed };
}

// ---------------------------------------------------------------- registro (deal_negotiation_record)
export type NegotiationProposalInput = {
  side: NegotiationSide;
  amountCents: number | null;
  valueModel: ValueModel;
  maxHeroes: number | null;
  /** obrigatória (sem ela o banco entenderia "só valor") */
  compensation: CompensationDb | null;
  payment: PaymentCondition | null;
  deliverBy: string;
  /** "" = sem período */
  periodStart: string;
  periodEnd: string;
  note: string;
  documentIds: string[];
};

export type NegotiationInput =
  | ({ kind: "proposal" } & NegotiationProposalInput)
  | { kind: "accept" | "decline"; side: NegotiationSide; target: string; note: string; documentIds: string[] }
  | { kind: "comment"; note: string; documentIds: string[] };

export type NegotiationInputError =
  | ValueTermsError
  | "invalid_compensation"
  | "amount_required"
  | "payment_required"
  | "deadline_required"
  | "note_required"
  | "too_many_files";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Precisa de condição de pagamento: quando entra dinheiro (valor ou performance); permuta pura, não. */
export function needsPaymentCondition(c: Pick<CompensationDb, "money" | "performance">): boolean {
  return c.money || c.performance !== null;
}

/**
 * O que vai para o banco (p_entry), com as mesmas regras de public.deal_negotiation_input. Proposta: valor quando
 * entra dinheiro (por Hero, também o máximo), condição de pagamento quando entra dinheiro e prazo de entrega.
 */
export function negotiationEntryArg(input: NegotiationInput): { ok: true; entry: Record<string, unknown> } | { ok: false; error: NegotiationInputError } {
  const docs = [...new Set(input.documentIds)];
  if (docs.length > NEGOTIATION_MAX_FILES) return { ok: false, error: "too_many_files" };
  if (docs.some((id) => !UUID.test(id))) return { ok: false, error: "invalid_input" };
  const note = input.note.trim();
  if (note.length > NEGOTIATION_NOTE_MAX) return { ok: false, error: "invalid_input" };
  if (input.kind === "comment") {
    if (!note && docs.length === 0) return { ok: false, error: "note_required" };
    return { ok: true, entry: { kind: "comment", note, document_ids: docs } };
  }
  if (input.kind !== "proposal") {
    if (input.target !== "request" && !UUID.test(input.target)) return { ok: false, error: "invalid_input" };
    return { ok: true, entry: { kind: input.kind, side: input.side, target: input.target, note, document_ids: docs } };
  }
  const c = input.compensation;
  if (!c) return { ok: false, error: "invalid_compensation" };
  const money = c.money;
  if (money) {
    if (input.amountCents === null || input.amountCents < 1) return { ok: false, error: "amount_required" };
    const problem = validateTerms({ model: input.valueModel, amountCents: input.amountCents, maxHeroes: input.valueModel === "por_heroi" ? input.maxHeroes : null }, { requireAmount: true });
    if (problem) return { ok: false, error: problem };
  }
  if (!input.payment && needsPaymentCondition(c)) return { ok: false, error: "payment_required" };
  if (!ISO_DAY.test(input.deliverBy)) return { ok: false, error: "deadline_required" };
  const start = input.periodStart && ISO_DAY.test(input.periodStart) ? input.periodStart : null;
  const end = start ? (input.periodEnd && ISO_DAY.test(input.periodEnd) ? input.periodEnd : start) : null;
  if ((input.periodEnd && !start) || (start && end! < start)) return { ok: false, error: "invalid_input" };
  return {
    ok: true,
    entry: {
      kind: "proposal",
      side: input.side,
      amount_cents: money ? input.amountCents : null,
      value_model: money ? input.valueModel : "fixo",
      max_heroes: money && input.valueModel === "por_heroi" ? input.maxHeroes : null,
      compensation: c,
      payment: input.payment ? conditionToJson(input.payment) : null,
      deliver_by: input.deliverBy,
      period_start: start,
      period_end: end,
      note,
      document_ids: docs,
    },
  };
}

/** Erros do banco que a aba explica com texto próprio (os demais seguem o mapa geral do módulo). */
export const NEGOTIATION_ERRORS = [
  "incomplete_terms",
  "negotiation_changed",
  "nothing_to_answer",
  "invalid_document",
  "too_many_files",
  "payment_required",
  "deadline_required",
  "invalid_payment",
  "amount_required",
  "note_required",
  "no_brand",
] as const;
export type NegotiationError = (typeof NEGOTIATION_ERRORS)[number];

export function negotiationErrorCode(error: unknown): NegotiationError | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? "");
  return NEGOTIATION_ERRORS.find((c) => message.includes(c)) ?? null;
}
