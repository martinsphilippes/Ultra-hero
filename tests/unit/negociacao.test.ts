import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toDb, type Compensation } from "@/lib/compensation/model";
import {
  NEGOTIATION_ERRORS,
  NEGOTIATION_MAX_FILES,
  NEGOTIATION_NOTE_MAX,
  needsPaymentCondition,
  negotiationActions,
  negotiationEntryArg,
  negotiationErrorCode,
  negotiationFlow,
  negotiationTurn,
  toNegotiationView,
  type NegotiationInput,
  type NegotiationView,
} from "@/lib/deals/negotiation";
import { nextStepHref } from "@/lib/deals/next-step";
import { offerOpen, offerState } from "@/lib/deals/turn-queue";
import { isDocumentsRevalidatePath } from "@/lib/documents/constants";
import { conditionToDraft, conditionToJson, defaultDraft, draftToCondition, toPaymentCondition, type PaymentCondition } from "@/lib/finance/payment-plan";
import { INBOX_KINDS, WORK_PUSH_KINDS, inboxKindWorkPushes } from "@/lib/inbox/kinds";
import { PRIOR_APPROVAL_ACTIONS } from "@/lib/prior-approval/vocab";

// Aba Negociação (0150; Roadmap Belgos + Groscove v2, Fase 3: A14 e D5). Leitura do JSON do banco, o que cada um pode
// fazer, de quem é a vez, a entrada do registro (as mesmas regras de public.deal_negotiation_input) e a condição de
// pagamento (o plano da 0108 sem repasse e notas). Os cenários de permissão estão em supabase/tests/rls_scenarios.sql (S150).

const TODAY = "2026-12-17";
const LOCALES = ["pt-BR", "en", "es"] as const;
const msgs = (locale: string, ns: string) => JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8"));
const SQL = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0150_aba_negociacao.sql"), "utf8");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const docId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const condition = (): PaymentCondition => {
  const c = draftToCondition(defaultDraft(TODAY), TODAY);
  if (!c.ok) throw new Error(c.problem);
  return c.condition;
};
const PAYMENT_JSON = () => conditionToJson(condition());

const BARTER: Compensation = { money: false, barter: { offer: "Kit de produtos", valueCents: 300_000 }, performance: null };
const PERFORMANCE: Compensation = { money: false, barter: null, performance: { kind: "percent", rate: 10, measure: "vendas no cupom", estimateCents: null } };
const MONEY_DB = toDb({ money: true, barter: null, performance: null });

const proposal = (patch: Partial<Extract<NegotiationInput, { kind: "proposal" }>> = {}): NegotiationInput => ({
  kind: "proposal",
  side: "agency",
  amountCents: 500_000,
  valueModel: "fixo",
  maxHeroes: null,
  compensation: MONEY_DB,
  payment: condition(),
  deliverBy: "2027-01-20",
  periodStart: "",
  periodEnd: "",
  note: "",
  documentIds: [],
  ...patch,
});

// JSON como o banco manda (public.deal_negotiation_json) para a Indústria
const entryRow = (seq: number, kind: string, side: "agency" | "brand", extra: Record<string, unknown> = {}) => ({
  id: `e${seq}`,
  seq,
  kind,
  side,
  recorded_side: side,
  actor_label: side === "agency" ? "Ana" : "Bia",
  created_at: `2026-12-1${seq}T12:00:00Z`,
  reply_to: null,
  amount_cents: kind === "comment" || kind === "decline" ? null : 500_000,
  value_model: "fixo",
  max_heroes: null,
  compensation: kind === "comment" ? null : { money: true },
  payment: kind === "comment" || kind === "decline" ? null : PAYMENT_JSON(),
  deliver_by: kind === "comment" || kind === "decline" ? null : "2027-01-20",
  period_start: null,
  period_end: null,
  note: "",
  documents: [],
  ...extra,
});

const agencyRaw = (patch: Record<string, unknown> = {}) => ({
  viewer: "agency",
  values: true,
  role: null,
  has_brand: true,
  brand_visible: true,
  request_id: U2,
  agency_id: U3,
  open: true,
  can_record: true,
  can_comment: true,
  can_answer: true,
  status: "open",
  needs_approval: true,
  pending_approval: null,
  live: { ...entryRow(2, "counter", "brand"), complete: true },
  agreed: null,
  entries: [entryRow(2, "counter", "brand", { documents: [{ id: U1, title: "Proposta.pdf", mime_type: "application/pdf", size_bytes: 2048 }] }), entryRow(1, "proposal", "agency"), entryRow(3, "comment", "agency", { note: "Vamos fechar?" })],
  ...patch,
});

const view = (patch: Record<string, unknown> = {}): NegotiationView => {
  const v = toNegotiationView(agencyRaw(patch));
  if (!v) throw new Error("view");
  return v;
};

describe("negociação: leitura do banco", () => {
  it("recusa o que não é visão de participante", () => {
    expect(toNegotiationView(null)).toBeNull();
    expect(toNegotiationView([])).toBeNull();
    expect(toNegotiationView({ viewer: "visitor" })).toBeNull();
  });

  it("lê a visão da Indústria em camelCase, em ordem cronológica, com arquivos, condição e a Indústria do negócio", () => {
    const v = view();
    expect(v).toMatchObject({ viewer: "agency", values: true, hasBrand: true, brandVisible: true, requestId: U2, agencyId: U3, open: true, canRecord: true, status: "open", needsApproval: true });
    expect(v.entries.map((e) => [e.seq, e.kind, e.side])).toEqual([
      [1, "proposal", "agency"],
      [2, "counter", "brand"],
      [3, "comment", "agency"],
    ]);
    expect(v.entries[1].documents).toEqual([{ id: U1, title: "Proposta.pdf", mimeType: "application/pdf", sizeBytes: 2048 }]);
    expect(v.entries[1].payment).toEqual(condition());
    expect(v.entries[2]).toMatchObject({ note: "Vamos fechar?", amountCents: null, payment: null, deliverBy: null });
    expect(v.live).toMatchObject({ id: "e2", side: "brand", complete: true, amountCents: 500_000, deliverBy: "2027-01-20" });
  });

  it("tipo desconhecido vira comentário e pedido pendente de aprovação é lido", () => {
    const v = view({ entries: [entryRow(1, "bogus", "agency")], pending_approval: { id: U1, requester_label: "Ana", created_at: "2026-12-17T10:00:00Z", mine: true } });
    expect(v.entries[0].kind).toBe("comment");
    expect(v.pendingApproval).toEqual({ id: U1, requesterLabel: "Ana", createdAt: "2026-12-17T10:00:00Z", mine: true });
  });

  it("o Hero lê sem valores, condição, comentários e arquivos (o banco já não manda)", () => {
    const raw = agencyRaw({
      viewer: "talent",
      values: false,
      agency_id: null,
      can_record: false,
      can_comment: false,
      can_answer: false,
      needs_approval: false,
      live: { ...entryRow(2, "counter", "brand"), amount_cents: undefined, payment: undefined, complete: true },
      entries: [{ ...entryRow(1, "proposal", "agency"), amount_cents: null, payment: null, note: "", documents: [] }],
    });
    const v = toNegotiationView(raw)!;
    expect(v).toMatchObject({ viewer: "talent", values: false, agencyId: null });
    expect(v.live).toMatchObject({ amountCents: null, payment: null });
    expect(v.entries[0]).toMatchObject({ amountCents: null, payment: null, note: "", documents: [] });
    expect(negotiationActions(v)).toEqual({ propose: false, accept: false, decline: false, incomplete: false, recordBrand: false, recordBrandAccept: false, recordBrandDecline: false, comment: false });
  });
});

describe("negociação: o que cada um pode fazer agora", () => {
  it("Indústria (Adm/Gestor) diante da proposta completa da marca: aceita, recusa, contrapropõe e registra o que a marca respondeu", () => {
    expect(negotiationActions(view())).toEqual({ propose: true, accept: true, decline: true, incomplete: false, recordBrand: true, recordBrandAccept: false, recordBrandDecline: false, comment: true });
  });

  it("Indústria com a própria proposta em aberto: revisa e registra o aceite ou a recusa da marca", () => {
    const a = negotiationActions(view({ live: { ...entryRow(2, "counter", "agency"), complete: true } }));
    expect(a).toMatchObject({ propose: true, accept: false, decline: false, recordBrand: true, recordBrandAccept: true, recordBrandDecline: true });
  });

  it("pedido da marca pelo portal (incompleto): não se aceita como está nem se recusa pela aba — responde-se com proposta", () => {
    const a = negotiationActions(view({ live: { id: "request", seq: 0, side: "brand", amount_cents: 500_000, value_model: "fixo", compensation: { money: true }, complete: false } }));
    expect(a).toMatchObject({ propose: true, accept: false, decline: false, incomplete: true });
  });

  it("dono da marca decide; a equipe da marca só comenta", () => {
    const owner = view({ viewer: "brand", role: "owner", live: { ...entryRow(2, "counter", "agency"), complete: true } });
    expect(negotiationActions(owner)).toMatchObject({ propose: true, accept: true, decline: true, recordBrand: false, comment: true });
    const staff = view({ viewer: "brand", role: "staff", can_record: false, can_answer: false, live: { ...entryRow(2, "counter", "agency"), complete: true } });
    expect(negotiationActions(staff)).toEqual({ propose: false, accept: false, decline: false, incomplete: false, recordBrand: false, recordBrandAccept: false, recordBrandDecline: false, comment: true });
  });

  it("Colaborador e negócio encerrado só consultam", () => {
    const readOnly = view({ can_record: false, can_comment: false, can_answer: false });
    expect(Object.values(negotiationActions(readOnly)).some(Boolean)).toBe(false);
  });
});

describe("negociação: de quem é a vez (próximo passo)", () => {
  it("sem registros ainda não começou", () => {
    const v = view({ status: "empty", live: null, entries: [] });
    expect(negotiationTurn(v)).toEqual({ turn: null, agreed: false, started: false });
    expect(negotiationFlow(v)).toBeNull();
  });

  it("proposta em aberto passa a vez ao outro lado; comentários não mudam a vez", () => {
    expect(negotiationTurn(view())).toEqual({ turn: "agency", agreed: false, started: true });
    expect(negotiationTurn(view({ live: { ...entryRow(2, "counter", "agency"), complete: true } }))).toEqual({ turn: "brand", agreed: false, started: true });
    expect(negotiationFlow(view())).toEqual({ open: true, turn: "agency", agreed: false });
  });

  it("aceite = acordo; recusa devolve a vez a quem foi recusado", () => {
    expect(negotiationTurn(view({ status: "agreed", live: null }))).toEqual({ turn: null, agreed: true, started: true });
    const declined = view({ status: "declined", live: null, entries: [entryRow(1, "proposal", "agency"), entryRow(2, "decline", "brand"), entryRow(3, "comment", "brand")] });
    expect(negotiationTurn(declined)).toEqual({ turn: "agency", agreed: false, started: true });
  });

  it("negócio fechado não tem vez de ninguém", () => {
    expect(negotiationFlow(view({ open: false }))).toEqual({ open: false, turn: null, agreed: false });
  });

  it("a fila de vez (0106) ignora comentários e passa a contar negócios da Indústria que já têm rodadas", () => {
    expect(offerState([{ dealId: "d", seq: 1, side: "agency", action: "comment" }])).toEqual({ turn: "agency", agreed: false, hasRounds: false });
    expect(offerState([{ dealId: "d", seq: 1, side: "agency", action: "propose" }, { dealId: "d", seq: 2, side: "brand", action: "comment" }])).toEqual({ turn: "brand", agreed: false, hasRounds: true });
    const deal = { stage: "proposal_sent", outcome: null, origin: "agency", brandVisible: false } as const;
    expect(offerOpen(deal)).toBe(false);
    expect(offerOpen(deal, true)).toBe(true);
    expect(offerOpen({ ...deal, stage: "closed" }, true)).toBe(false);
  });

  it("o próximo passo leva à aba (Indústria) e à seção da campanha (marca)", () => {
    expect(nextStepHref("agency", "offer", { dealId: "D" })).toBe("/agencia/negocios/D/negociacao");
    expect(nextStepHref("brand", "offer", { dealId: "D", requestId: "R" })).toBe("/marca/campanhas/R#negociacao");
  });
});

describe("negociação: entrada do registro (as regras de public.deal_negotiation_input)", () => {
  it("comentário precisa de texto ou arquivo", () => {
    expect(negotiationEntryArg({ kind: "comment", note: "  ", documentIds: [] })).toEqual({ ok: false, error: "note_required" });
    expect(negotiationEntryArg({ kind: "comment", note: "", documentIds: [U1] })).toEqual({ ok: true, entry: { kind: "comment", note: "", document_ids: [U1] } });
    expect(negotiationEntryArg({ kind: "comment", note: " Ok ", documentIds: [] })).toEqual({ ok: true, entry: { kind: "comment", note: "Ok", document_ids: [] } });
  });

  it("arquivos: no máximo 10 (repetidos contam uma vez) e só ids válidos; texto até 2000", () => {
    const many = Array.from({ length: NEGOTIATION_MAX_FILES + 1 }, (_, i) => docId(i + 1));
    expect(negotiationEntryArg({ kind: "comment", note: "x", documentIds: many })).toEqual({ ok: false, error: "too_many_files" });
    const repeated = [...many.slice(0, NEGOTIATION_MAX_FILES), many[0]];
    expect(negotiationEntryArg({ kind: "comment", note: "x", documentIds: repeated }).ok).toBe(true);
    expect(negotiationEntryArg({ kind: "comment", note: "x", documentIds: ["nope"] })).toEqual({ ok: false, error: "invalid_input" });
    expect(negotiationEntryArg({ kind: "comment", note: "x".repeat(NEGOTIATION_NOTE_MAX + 1), documentIds: [] })).toEqual({ ok: false, error: "invalid_input" });
  });

  it("aceite e recusa apontam a proposta em aberto (ou o pedido da marca)", () => {
    expect(negotiationEntryArg({ kind: "accept", side: "brand", target: U1, note: "", documentIds: [] })).toEqual({ ok: true, entry: { kind: "accept", side: "brand", target: U1, note: "", document_ids: [] } });
    expect(negotiationEntryArg({ kind: "decline", side: "agency", target: "request", note: "Sem verba", documentIds: [] })).toMatchObject({ ok: true, entry: { kind: "decline", target: "request", note: "Sem verba" } });
    expect(negotiationEntryArg({ kind: "accept", side: "brand", target: "x", note: "", documentIds: [] })).toEqual({ ok: false, error: "invalid_input" });
  });

  it("proposta com dinheiro: valor, condição de pagamento e prazo são obrigatórios (D5)", () => {
    expect(negotiationEntryArg(proposal({ amountCents: null }))).toEqual({ ok: false, error: "amount_required" });
    expect(negotiationEntryArg(proposal({ amountCents: 0 }))).toEqual({ ok: false, error: "amount_required" });
    expect(negotiationEntryArg(proposal({ payment: null }))).toEqual({ ok: false, error: "payment_required" });
    expect(negotiationEntryArg(proposal({ deliverBy: "" }))).toEqual({ ok: false, error: "deadline_required" });
    expect(negotiationEntryArg(proposal({ compensation: null }))).toEqual({ ok: false, error: "invalid_compensation" });
    expect(negotiationEntryArg(proposal({ valueModel: "por_heroi", maxHeroes: null }))).toEqual({ ok: false, error: "max_heroes_required" });
  });

  it("monta o p_entry do banco: condição sem repasse e notas, período com fim padrão = início", () => {
    const r = negotiationEntryArg(proposal({ periodStart: "2027-01-10", note: " Proposta inicial ", documentIds: [U1, U1] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry).toMatchObject({ kind: "proposal", side: "agency", amount_cents: 500_000, value_model: "fixo", max_heroes: null, deliver_by: "2027-01-20", period_start: "2027-01-10", period_end: "2027-01-10", note: "Proposta inicial", document_ids: [U1] });
    const payment = r.entry.payment as Record<string, unknown>;
    for (const key of ["payout_rule", "payout_days", "payout_on", "payout_method", "invoice_talent", "invoice_agency"]) expect(payment).not.toHaveProperty(key);
    expect(payment).toMatchObject({ method: "pix", structure: "single" });
  });

  it("período inválido é recusado", () => {
    expect(negotiationEntryArg(proposal({ periodStart: "2027-01-10", periodEnd: "2027-01-05" }))).toEqual({ ok: false, error: "invalid_input" });
    expect(negotiationEntryArg(proposal({ periodEnd: "2027-01-05" }))).toEqual({ ok: false, error: "invalid_input" });
  });

  it("sem dinheiro: permuta pura dispensa valor e condição; performance pede condição", () => {
    const barter = negotiationEntryArg(proposal({ amountCents: null, valueModel: "por_heroi", maxHeroes: 3, compensation: toDb(BARTER), payment: null }));
    expect(barter).toMatchObject({ ok: true, entry: { amount_cents: null, value_model: "fixo", max_heroes: null, payment: null } });
    expect(negotiationEntryArg(proposal({ amountCents: null, compensation: toDb(PERFORMANCE), payment: null }))).toEqual({ ok: false, error: "payment_required" });
    expect(needsPaymentCondition({ money: false, performance: null })).toBe(false);
    expect(needsPaymentCondition({ money: true, performance: null })).toBe(true);
  });
});

describe("negociação: condição de pagamento (plano da 0108 sem repasse e notas)", () => {
  it("ida e volta pelo jsonb do banco", () => {
    const c = condition();
    expect(toPaymentCondition(conditionToJson(c))).toEqual(c);
    expect(toPaymentCondition(null)).toBeNull();
  });

  it("mesmas regras do plano (ex.: entrada fora de 1–99%, outra forma sem descrição)", () => {
    expect(draftToCondition({ ...defaultDraft(TODAY), structure: "down_payment", downPaymentPct: 100 }, TODAY)).toEqual({ ok: false, problem: "downPayment" });
    expect(draftToCondition({ ...defaultDraft(TODAY), method: "other", methodNote: "" }, TODAY)).toEqual({ ok: false, problem: "methodNote" });
    // o repasse do rascunho não conta na condição da marca
    expect(draftToCondition({ ...defaultDraft(TODAY), payoutRule: "fixed_date", payoutOn: "" }, TODAY).ok).toBe(true);
  });

  it("o rascunho volta da condição combinada (o plano do negócio nasce dela) com repasse e notas no padrão", () => {
    const c = { ...condition(), structure: "installments" as const, installments: 3, interval: "monthly" as const };
    const d = conditionToDraft(c, TODAY);
    expect(d).toMatchObject({ structure: "installments", installments: 3, interval: "monthly", payoutRule: "after_receipt", payoutDays: 10, invoiceTalent: true });
    expect(conditionToDraft(null, TODAY)).toEqual(defaultDraft(TODAY));
  });
});

describe("negociação: o banco e o site falam da mesma coisa", () => {
  it("todo erro explicado pela aba existe na 0150 e tem texto nos três idiomas", () => {
    for (const code of NEGOTIATION_ERRORS) {
      expect(SQL, code).toContain(`'${code}'`);
      for (const locale of LOCALES) expect(msgs(locale, "negotiation").errors[code], `${locale} errors.${code}`).toBeTruthy();
    }
    expect(negotiationErrorCode({ message: "negotiation_changed" })).toBe("negotiation_changed");
    expect(negotiationErrorCode(new Error("payment_required"))).toBe("payment_required");
    expect(negotiationErrorCode("forbidden")).toBeNull();
  });

  it("aviso do sino e push de trabalho para o registro; proposta da Indústria passa pela aprovação prévia", () => {
    expect(INBOX_KINDS).toContain("deal_negotiation");
    expect(WORK_PUSH_KINDS).toContain("deal_negotiation");
    expect(inboxKindWorkPushes("deal_negotiation")).toBe(true);
    expect(PRIOR_APPROVAL_ACTIONS).toContain("deal_negotiation_proposal");
    expect(SQL).toContain("'deal_negotiation_proposal'");
    for (const locale of LOCALES) {
      expect(msgs(locale, "inbox").kinds.deal_negotiation.title).toBeTruthy();
      expect(msgs(locale, "priorApproval").actions.deal_negotiation_proposal).toBeTruthy();
      expect(msgs(locale, "agency").deal.tabs.negotiation).toBeTruthy();
      for (const k of ["proposal", "counter", "agreed", "declined", "commented"]) expect(msgs(locale, "negotiation").done[k], `${locale} done.${k}`).toBeTruthy();
    }
  });

  it("anexar pela aba revalida a própria aba", () => {
    expect(isDocumentsRevalidatePath(`/agencia/negocios/${U1}/negociacao`)).toBe(true);
    expect(isDocumentsRevalidatePath(`/agencia/negocios/${U1}/negociacao/x`)).toBe(false);
  });
});
