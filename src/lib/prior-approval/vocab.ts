// Aprovação prévia pela Presidência (0148): vocabulário e leitura do que o banco devolve (lógica pura, testável).
// O que a Indústria Groscove manda para a marca (contraproposta, proposta, oferta de cotas, entrega e termos) espera a
// Presidência; em 24 h vai também aos ADMs. O banco decide tudo (quem pede, quem decide, o envio); aqui só a forma.

export const PRIOR_APPROVAL_ACTIONS = [
  "deal_offer_counter",
  "brand_call_counter",
  "sponsorship_counter",
  "brand_call_proposal_send",
  "sponsorship_publish",
  "deliverable_submit",
  "terms_send",
  // 0150: proposta da Indústria à marca pela aba Negociação
  "deal_negotiation_proposal",
] as const;
export type PriorApprovalAction = (typeof PRIOR_APPROVAL_ACTIONS)[number];

export const PRIOR_APPROVAL_STATUSES = ["pending", "approved", "rejected", "changes_requested", "withdrawn", "superseded", "failed"] as const;
export type PriorApprovalStatus = (typeof PRIOR_APPROVAL_STATUSES)[number];

export const PRIOR_APPROVAL_EVENTS = ["requested", "escalated", "approved", "rejected", "changes_requested", "withdrawn", "superseded", "sent", "send_failed"] as const;
export type PriorApprovalEvent = (typeof PRIOR_APPROVAL_EVENTS)[number];

/** Decisões de quem aprova: aprovar, recusar ou pedir ajuste — sempre com comentário. */
export const PRIOR_APPROVAL_DECISIONS = ["approve", "reject", "changes"] as const;
export type PriorApprovalDecision = (typeof PRIOR_APPROVAL_DECISIONS)[number];

/** Onde um painel de pedidos aparece (negócio, pedido da marca, patrocínio ou a entrega do Hero). */
export const PRIOR_APPROVAL_SCOPES = ["deal", "brand_call", "sponsorship", "deliverable"] as const;
export type PriorApprovalScope = (typeof PRIOR_APPROVAL_SCOPES)[number];

export const COMMENT_MIN = 2;
export const COMMENT_MAX = 1000;

export type PriorApprovalHistoryEntry = { event: PriorApprovalEvent; actor: string; comment: string; at: string };

export type PriorApprovalItem = {
  id: string;
  agencyId: string;
  category: "offers" | "materials" | "contracts";
  action: PriorApprovalAction;
  scopeType: "deal" | "brand_call" | "sponsorship";
  scopeId: string;
  dealId: string | null;
  title: string;
  /** Resumo do que vai para a marca; sem valores quando valuesVisible é falso (o banco já tirou). */
  summary: Record<string, unknown>;
  valuesVisible: boolean;
  requesterLabel: string;
  requesterSide: "agency" | "talent";
  mine: boolean;
  requestNote: string;
  status: PriorApprovalStatus;
  createdAt: string;
  escalateAt: string;
  escalatedAt: string | null;
  decidedLabel: string | null;
  decidedRole: "presidency" | "admin" | null;
  decidedAt: string | null;
  decisionComment: string | null;
  executedAt: string | null;
  failureCode: string | null;
  previousId: string | null;
  link: string;
  canDecide: boolean;
  canWithdraw: boolean;
  events: PriorApprovalHistoryEntry[];
};

export type PriorApprovalRules = {
  /** Indústria da regra (a Groscove quando a leitura não diz qual); null para quem não vê a regra. */
  agencyId: string | null;
  enabled: boolean;
  offers: boolean;
  materials: boolean;
  contracts: boolean;
  hours: number;
  /** A regra vale para quem lê (ligada e não é a Presidência). */
  appliesToMe: boolean;
  /** Só a Presidência muda a regra, e só a da Groscove. */
  canEdit: boolean;
  updatedAt: string | null;
};

const obj = (raw: unknown): Record<string, unknown> | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const bool = (v: unknown): boolean => v === true;
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

export function isPriorApprovalAction(value: unknown): value is PriorApprovalAction {
  return oneOf(PRIOR_APPROVAL_ACTIONS, value) !== null;
}

function parseEvent(raw: unknown): PriorApprovalHistoryEntry | null {
  const e = obj(raw);
  const event = oneOf(PRIOR_APPROVAL_EVENTS, e?.event);
  const at = str(e?.at);
  if (!e || !event || !at) return null;
  return { event, actor: str(e.actor) ?? "", comment: str(e.comment) ?? "", at };
}

/** Um pedido como o banco devolve (prior_approval_view); nulo quando falta o essencial. */
export function parsePriorApproval(raw: unknown): PriorApprovalItem | null {
  const r = obj(raw);
  if (!r) return null;
  const id = str(r.id);
  const action = oneOf(PRIOR_APPROVAL_ACTIONS, r.action);
  const status = oneOf(PRIOR_APPROVAL_STATUSES, r.status);
  const category = oneOf(["offers", "materials", "contracts"] as const, r.category);
  const scopeType = oneOf(["deal", "brand_call", "sponsorship"] as const, r.scope_type);
  const createdAt = str(r.created_at);
  if (!id || !action || !status || !category || !scopeType || !createdAt) return null;
  return {
    id,
    agencyId: str(r.agency_id) ?? "",
    category,
    action,
    scopeType,
    scopeId: str(r.scope_id) ?? "",
    dealId: str(r.deal_id),
    title: str(r.title) ?? "",
    summary: obj(r.summary) ?? {},
    valuesVisible: bool(r.values_visible),
    requesterLabel: str(r.requester_label) ?? "",
    requesterSide: r.requester_side === "talent" ? "talent" : "agency",
    mine: bool(r.mine),
    requestNote: str(r.request_note) ?? "",
    status,
    createdAt,
    escalateAt: str(r.escalate_at) ?? createdAt,
    escalatedAt: str(r.escalated_at),
    decidedLabel: str(r.decided_label),
    decidedRole: oneOf(["presidency", "admin"] as const, r.decided_role),
    decidedAt: str(r.decided_at),
    decisionComment: str(r.decision_comment),
    executedAt: str(r.executed_at),
    failureCode: str(r.failure_code),
    previousId: str(r.previous_id),
    link: str(r.link) ?? "/agencia",
    canDecide: bool(r.can_decide),
    canWithdraw: bool(r.can_withdraw),
    events: Array.isArray(r.events) ? r.events.map(parseEvent).filter((e): e is PriorApprovalHistoryEntry => e !== null) : [],
  };
}

export function parsePriorApprovalList(raw: unknown): PriorApprovalItem[] {
  const items = obj(raw)?.items;
  return Array.isArray(items) ? items.map(parsePriorApproval).filter((x): x is PriorApprovalItem => x !== null) : [];
}

export function parsePriorApprovalRules(raw: unknown): PriorApprovalRules | null {
  const r = obj(raw);
  if (!r) return null;
  const hours = typeof r.hours === "number" && Number.isFinite(r.hours) ? r.hours : 24;
  return {
    agencyId: str(r.agency_id),
    enabled: bool(r.enabled),
    offers: bool(r.offers),
    materials: bool(r.materials),
    contracts: bool(r.contracts),
    hours,
    appliesToMe: bool(r.applies_to_me),
    canEdit: bool(r.can_edit),
    updatedAt: str(r.updated_at),
  };
}

/** Pedido aguardando que passou do prazo da Presidência (já pode ser decidido pelos ADMs). */
export function isOverdue(item: Pick<PriorApprovalItem, "status" | "escalateAt">, now: Date = new Date()): boolean {
  return item.status === "pending" && new Date(item.escalateAt).getTime() <= now.getTime();
}

/** O banco recusou o envio porque ele precisa da aprovação prévia (a função de envio, 0148). */
export function isApprovalRequired(error: { message?: string | null } | null | undefined): boolean {
  return Boolean(error?.message && /(^|\W)approval_required(\W|$)/.test(error.message));
}

/** O pedido não se aplica (a regra foi desligada entre o envio e o pedido): basta enviar de novo. */
export function isNotRequired(error: { message?: string | null } | null | undefined): boolean {
  return Boolean(error?.message && /(^|\W)not_required(\W|$)/.test(error.message));
}

// Erros das telas de decisão e da regra (priorApproval.errors). O resto cai em "generic".
export const PRIOR_APPROVAL_ERRORS = [
  "comment_required",
  "already_decided",
  "not_yet",
  "approval_pending",
  "not_supported",
  "forbidden",
  "not_found",
  "invalid_input",
  "unauthenticated",
] as const;
export type PriorApprovalError = (typeof PRIOR_APPROVAL_ERRORS)[number] | "generic" | "unavailable";

export function priorApprovalError(message: string | null | undefined): PriorApprovalError {
  const text = message ?? "";
  return PRIOR_APPROVAL_ERRORS.find((code) => text.includes(code)) ?? "generic";
}

/** Códigos de falha do envio aprovado que têm texto próprio; os demais aparecem como "outro motivo". */
export const KNOWN_FAILURES = ["changed_after_request", "requester_inactive"] as const;
export function failureKey(code: string | null): (typeof KNOWN_FAILURES)[number] | "other" {
  return (KNOWN_FAILURES as readonly string[]).includes(code ?? "") ? (code as (typeof KNOWN_FAILURES)[number]) : "other";
}
