import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
const scheduled = vi.fn();
vi.mock("@/lib/push/schedule", () => ({ schedulePushDispatch: () => scheduled() }));

import { INBOX_KINDS, WORK_PUSH_KINDS, inboxKindWorkPushes } from "@/lib/inbox/kinds";
import { pushAllowedFor } from "@/lib/push/consent";
import { buildPushMessage } from "@/lib/push/message";
import { withPriorApproval } from "@/lib/prior-approval/server";
import {
  KNOWN_FAILURES,
  PRIOR_APPROVAL_ACTIONS,
  PRIOR_APPROVAL_ERRORS,
  PRIOR_APPROVAL_EVENTS,
  PRIOR_APPROVAL_STATUSES,
  failureKey,
  isApprovalRequired,
  isNotRequired,
  isOverdue,
  parsePriorApproval,
  parsePriorApprovalList,
  parsePriorApprovalRules,
  priorApprovalError,
} from "@/lib/prior-approval/vocab";

const LOCALES = ["pt-BR", "en", "es"] as const;
const msgs = (locale: string, ns: string) => JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8"));
const MIGRATIONS = path.join(process.cwd(), "supabase", "migrations");
const migration = (file: string) => readFileSync(path.join(MIGRATIONS, file), "utf8");
const SQL = migration("0148_aprovacao_previa_avisos.sql");
// cada fase acrescenta as ações dela na própria migração (0149: forma de pagamento; 0150: proposta da aba Negociação)
const SQL_ALL = [SQL, migration("0149_forma_de_pagamento.sql"), migration("0150_aba_negociacao.sql")].join("\n");
/** Corpo da definição mais recente de uma função (a última migração que a recria). */
function latestFunction(name: string): string {
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort().reverse()) {
    const sql = migration(file);
    const at = sql.indexOf(`create or replace function public.${name}(`);
    if (at < 0) continue;
    const body = sql.slice(at);
    return body.slice(0, body.indexOf("$$;"));
  }
  throw new Error(`função ${name} não encontrada`);
}

const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  agency_id: "22222222-2222-4222-8222-222222222222",
  category: "offers",
  action: "deal_offer_counter",
  scope_type: "deal",
  scope_id: "33333333-3333-4333-8333-333333333333",
  deal_id: "33333333-3333-4333-8333-333333333333",
  title: "Negócio X",
  summary: { brand: "Marca", proposal: { amount_cents: 150000 } },
  values_visible: true,
  requester_label: "Ana",
  requester_side: "agency",
  mine: false,
  request_note: "",
  status: "pending",
  created_at: "2026-12-17T10:00:00Z",
  escalate_at: "2026-12-18T10:00:00Z",
  escalated_at: null,
  decided_label: null,
  decided_role: null,
  decided_at: null,
  decision_comment: null,
  executed_at: null,
  failure_code: null,
  previous_id: null,
  link: "/agencia/negocios/33333333-3333-4333-8333-333333333333#deal-offer",
  can_decide: true,
  can_withdraw: false,
  events: [{ event: "requested", actor: "Ana", comment: "", at: "2026-12-17T10:00:00Z" }, { event: "bogus", at: "x" }],
};

describe("aprovação prévia: leitura do banco", () => {
  it("lê o pedido em camelCase e ignora evento desconhecido", () => {
    const item = parsePriorApproval(ROW);
    expect(item).toMatchObject({ id: ROW.id, action: "deal_offer_counter", status: "pending", scopeType: "deal", canDecide: true, valuesVisible: true });
    expect(item?.events).toEqual([{ event: "requested", actor: "Ana", comment: "", at: "2026-12-17T10:00:00Z" }]);
  });

  it("recusa o pedido sem o essencial e filtra a lista", () => {
    expect(parsePriorApproval({ ...ROW, action: "outra" })).toBeNull();
    expect(parsePriorApproval({ ...ROW, status: undefined })).toBeNull();
    expect(parsePriorApproval(null)).toBeNull();
    expect(parsePriorApprovalList({ items: [ROW, { id: "x" }] })).toHaveLength(1);
    expect(parsePriorApprovalList(null)).toEqual([]);
  });

  it("permissões ausentes contam como não", () => {
    const item = parsePriorApproval({ ...ROW, can_decide: null, can_withdraw: "true", values_visible: undefined });
    expect(item).toMatchObject({ canDecide: false, canWithdraw: false, valuesVisible: false });
  });

  it("regra: padrões seguros e a Indústria quando vem", () => {
    expect(parsePriorApprovalRules({})).toMatchObject({ agencyId: null, enabled: false, hours: 24, appliesToMe: false, canEdit: false });
    expect(parsePriorApprovalRules({ agency_id: ROW.agency_id, enabled: true, hours: 12, can_edit: true })).toMatchObject({ agencyId: ROW.agency_id, enabled: true, hours: 12, canEdit: true });
    expect(parsePriorApprovalRules("x")).toBeNull();
  });

  it("passou do prazo só quando ainda aguarda", () => {
    const now = new Date("2026-12-18T10:00:01Z");
    expect(isOverdue({ status: "pending", escalateAt: "2026-12-18T10:00:00Z" }, now)).toBe(true);
    expect(isOverdue({ status: "pending", escalateAt: "2026-12-19T10:00:00Z" }, now)).toBe(false);
    expect(isOverdue({ status: "approved", escalateAt: "2026-12-18T10:00:00Z" }, now)).toBe(false);
  });
});

describe("aprovação prévia: erros", () => {
  it("reconhece a trava e o 'não precisa mais' só como palavra inteira", () => {
    expect(isApprovalRequired({ message: "approval_required" })).toBe(true);
    expect(isApprovalRequired({ message: "x: approval_required (P0001)" })).toBe(true);
    expect(isApprovalRequired({ message: "brand_approval_required_x" })).toBe(false);
    expect(isApprovalRequired(null)).toBe(false);
    expect(isNotRequired({ message: "not_required" })).toBe(true);
    expect(isNotRequired({ message: "approval_not_required_yet" })).toBe(false);
  });

  it("mapeia os códigos da decisão e cai em 'generic' no resto", () => {
    for (const code of PRIOR_APPROVAL_ERRORS) expect(priorApprovalError(`erro: ${code}`)).toBe(code);
    expect(priorApprovalError("boom")).toBe("generic");
    expect(priorApprovalError(null)).toBe("generic");
    expect(failureKey("changed_after_request")).toBe("changed_after_request");
    expect(failureKey("invalid_stage")).toBe("other");
    expect(failureKey(null)).toBe("other");
  });
});

describe("aprovação prévia: envio com a trava (withPriorApproval)", () => {
  const ok = { data: { id: "z" }, error: null };
  const required = { data: null, error: { message: "approval_required" } };

  it("sem trava: envia e não pede nada", async () => {
    const rpc = vi.fn();
    const send = vi.fn().mockResolvedValue(ok);
    const out = await withPriorApproval({ rpc } as never, "terms_send", { terms: "t" }, send);
    expect(out).toEqual({ data: { id: "z" }, error: null });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("com trava: guarda o pedido com os mesmos dados e avisa (push)", async () => {
    scheduled.mockClear();
    const rpc = vi.fn().mockResolvedValue({ data: { id: "p1", escalated: false }, error: null });
    const send = vi.fn().mockResolvedValue(required);
    const out = await withPriorApproval({ rpc } as never, "terms_send", { terms: "t" }, send);
    expect(rpc).toHaveBeenCalledWith("prior_approval_request", { p_action: "terms_send", p_args: { terms: "t" }, p_note: null });
    expect(out).toEqual({ data: null, error: null, pendingApproval: { id: "p1", escalated: false } });
    expect(scheduled).toHaveBeenCalledTimes(1);
  });

  it("regra desligada no meio do caminho: envia de novo uma vez", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "not_required" } });
    const send = vi.fn().mockResolvedValueOnce(required).mockResolvedValueOnce(ok);
    const out = await withPriorApproval({ rpc } as never, "deliverable_submit", { deliverable: "d" }, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ data: { id: "z" }, error: null });
  });

  it("outro erro do pedido volta como veio (ex.: outra pessoa já pediu)", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "approval_pending" } });
    const send = vi.fn().mockResolvedValue(required);
    const out = await withPriorApproval({ rpc } as never, "deal_offer_counter", { deal: "d" }, send);
    expect(out).toEqual({ data: null, error: { message: "approval_pending" } });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("erro comum do envio não vira pedido", async () => {
    const rpc = vi.fn();
    const out = await withPriorApproval({ rpc } as never, "terms_send", {}, async () => ({ data: null, error: { message: "invalid_stage" } }));
    expect(out.error?.message).toBe("invalid_stage");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("aprovação prévia: o banco e o site falam da mesma coisa", () => {
  it("as ações, situações e eventos são os mesmos do banco", () => {
    for (const action of PRIOR_APPROVAL_ACTIONS) expect(SQL_ALL).toContain(`'${action}'`);
    for (const status of PRIOR_APPROVAL_STATUSES) expect(SQL).toContain(`'${status}'`);
    for (const event of PRIOR_APPROVAL_EVENTS) expect(SQL).toContain(`'${event}'`);
  });

  it("todo envio, situação, evento, falha e erro tem texto nos três idiomas", () => {
    for (const locale of LOCALES) {
      const m = msgs(locale, "priorApproval");
      for (const action of PRIOR_APPROVAL_ACTIONS) expect(m.actions[action], `${locale} actions.${action}`).toBeTruthy();
      for (const status of PRIOR_APPROVAL_STATUSES) expect(m.status[status], `${locale} status.${status}`).toBeTruthy();
      for (const event of PRIOR_APPROVAL_EVENTS) expect(m.history.events[event], `${locale} events.${event}`).toBeTruthy();
      for (const code of [...KNOWN_FAILURES, "other"]) expect(m.failure[code], `${locale} failure.${code}`).toBeTruthy();
      for (const code of [...PRIOR_APPROVAL_ERRORS, "generic", "unavailable"]) expect(m.errors[code], `${locale} errors.${code}`).toBeTruthy();
    }
  });

  it("o envio que espera a decisão aparece como erro traduzido onde a tela usa agency.errors e talent.errors", () => {
    for (const locale of LOCALES) {
      expect(msgs(locale, "agency").errors.approval_pending).toBeTruthy();
      expect(msgs(locale, "talent").errors.approval_pending).toBeTruthy();
    }
  });
});

describe("push de trabalho", () => {
  it("a lista do site é a mesma de public.inbox_kind_work_pushes (0148; 0150: + negociação)", () => {
    const list = latestFunction("inbox_kind_work_pushes");
    const inSql = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect([...WORK_PUSH_KINDS].sort()).toEqual(inSql);
    for (const kind of WORK_PUSH_KINDS) expect(INBOX_KINDS).toContain(kind);
    expect(inboxKindWorkPushes("prior_approval_decided")).toBe(true);
    expect(inboxKindWorkPushes("member_joined")).toBe(false);
  });

  it("sai só com o canal Push e os avisos de trabalho ligados", () => {
    expect(pushAllowedFor({ channel_push: true, work_updates: true }, "work")).toBe(true);
    expect(pushAllowedFor({ channel_push: false, work_updates: true }, "work")).toBe(false);
    expect(pushAllowedFor({ channel_push: true, work_updates: false }, "work")).toBe(false);
    expect(pushAllowedFor({ channel_push: true }, "work")).toBe(false);
  });

  it("usa o texto do sino nos três idiomas, com o link do aviso", () => {
    for (const locale of LOCALES) {
      const messages = { ...msgs(locale, "push"), inbox: msgs(locale, "inbox") };
      const decided = buildPushMessage(
        { kind: "work", inboxKind: "prior_approval_decided", params: { title: "Negócio X", action: "terms_send", decision: "approved", name: "Jon" }, link: "/agencia/negocios/1/termos" },
        locale,
        messages,
      );
      expect(decided.url).toBe("/agencia/negocios/1/termos");
      expect(decided.title).not.toContain("inbox.kinds");
      expect(decided.body).toContain("Negócio X");
      const due = buildPushMessage({ kind: "work", inboxKind: "group_project_due", params: { scope: "step", project: "P1", step: "S1", status: "late", date: "2026-12-20" }, link: "/projetos/plano/1" }, locale, messages);
      expect(due.body).toContain("P1");
      expect(due.title).not.toContain("inbox.kinds");
    }
  });
});
