import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { CompensationView } from "@/components/compensation/CompensationView";
import { PaymentConditionSummary } from "@/components/finance/PaymentPlan";
import type { Locale } from "@/i18n/config";
import { formatDateTime, formatPlainDate } from "@/i18n/format";
import { compensationKinds, isMoneyOnly, parseCompensation } from "@/lib/compensation/model";
import { formatCents } from "@/lib/deals/schemas";
import { toPaymentCondition } from "@/lib/finance/payment-plan";
import type { PriorApprovalItem } from "@/lib/prior-approval/vocab";

// O que vai para a marca, como o banco guardou no pedido (prior_approval_summary, 0148). Para quem não pode ver valores,
// o banco já tirou valor, total, preço e plano de pagamento; aqui só não mostra o que não veio. 0149: a forma de pagamento
// (permuta e performance) aparece quando não é só valor; sem valores, o banco já tirou a taxa e os valores estimados.

type Row = { key: string; label: string; value: ReactNode };

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null);
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+$/.test(v.trim()) ? Number(v.trim()) : null;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

export async function PriorApprovalSummary({ item }: { item: PriorApprovalItem }) {
  const [t, tk, locale] = await Promise.all([getTranslations("priorApproval.summary"), getTranslations("compensation.kinds"), getLocale() as Promise<Locale>]);
  const s = item.summary;

  const money = (v: unknown) => {
    const n = num(v);
    return n === null ? null : formatCents(n, locale);
  };
  const day = (v: unknown) => {
    const x = text(v);
    if (!x) return null;
    return /^\d{4}-\d{2}-\d{2}$/.test(x) ? formatPlainDate(x, locale) : formatDateTime(x, locale);
  };
  const model = (v: unknown) => {
    const x = text(v);
    return x ? t(`valueModels.${x === "fixo" || x === "por_heroi" ? x : "other"}`) : null;
  };
  const list = (v: unknown) => {
    const xs = strings(v);
    return xs.length > 0 ? xs.join(", ") : null;
  };
  const period = (start: unknown, end: unknown) => {
    const a = day(start);
    const b = day(end);
    if (a && b) return t("periodRange", { start: a, end: b });
    return a ?? b;
  };
  const add = (rows: Row[], key: string, value: ReactNode | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") rows.push({ key, label: t(key), value });
  };
  // 0149: valor, permuta e/ou performance; "só valor" (o caso de sempre) não ganha linha
  const compensation = (v: unknown) => {
    if (!rec(v)) return null;
    const comp = parseCompensation(v);
    return isMoneyOnly(comp) ? null : <CompensationView compensation={comp} canValues={item.valuesVisible} />;
  };
  // 0150: condição de pagamento da proposta da aba Negociação (sem valores, o banco já tirou)
  const condition = (v: unknown) => {
    const cond = toPaymentCondition(v);
    return cond ? <PaymentConditionSummary condition={cond} testId="prior-approval-condition" /> : null;
  };

  // contexto: marca, item e Heros
  const context: Row[] = [];
  add(context, "brand", text(s.brand));
  add(context, "deal", text(s.deal));
  add(context, "call", text(s.call));
  add(context, "opportunity", text(s.opportunity));
  add(context, "hero", text(s.hero));
  add(context, "heroes", list(s.heroes));

  // o que vai para a marca
  const proposal: Row[] = [];
  const current: Row[] = [];
  const p = rec(s.proposal);
  if (p) {
    add(proposal, "amount", money(p.amount_cents));
    add(proposal, "valueModel", model(p.value_model));
    add(proposal, "maxHeroes", text(p.max_heroes));
    add(proposal, "period", period(p.period_start, p.period_end));
    const deliverables = Array.isArray(p.deliverables) ? p.deliverables.length : null;
    add(proposal, "deliverables", deliverables ? t("deliverablesCount", { count: deliverables }) : null);
    add(proposal, "deliverBy", day(p.deliver_by));
    add(proposal, "perks", list(p.perks));
    add(proposal, "compensation", compensation(p.compensation));
    add(proposal, "paymentCondition", condition(p.payment));
    add(proposal, "documents", list(p.documents));
    add(proposal, "note", text(p.note));
  }
  add(proposal, "tier", text(s.tier));
  const c = rec(s.current);
  if (c) {
    const source = text(c.source);
    add(current, "amount", money(c.amount_cents));
    add(current, "valueModel", model(c.value_model));
    add(current, "maxHeroes", text(c.max_heroes));
    add(current, "period", period(c.period_start, c.period_end));
    const deliverables = Array.isArray(c.deliverables) ? c.deliverables.length : null;
    add(current, "deliverables", deliverables ? t("deliverablesCount", { count: deliverables }) : null);
    add(current, "deliverBy", day(c.deliver_by));
    add(current, "perks", list(c.perks));
    add(current, "compensation", compensation(c.compensation));
    add(current, "paymentCondition", condition(c.payment));
    if (source && current.length > 0) add(current, "basis", t(`source.${source === "counter" || source === "request" ? source : "other"}`));
  }

  // oferta de cotas (publicar)
  if (item.action === "sponsorship_publish") {
    add(proposal, "description", text(s.description));
    add(proposal, "location", text(s.location));
    add(proposal, "when", period(s.starts_at, s.ends_at));
    add(proposal, "respondBy", day(s.respond_by));
    add(proposal, "perks", list(s.perks));
    add(proposal, "networks", list(s.networks));
    const tiers = Array.isArray(s.tiers) ? s.tiers.map(rec).filter((x): x is Record<string, unknown> => x !== null) : [];
    add(
      proposal,
      "tiers",
      tiers.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {tiers.map((tier, index) => {
            const price = money(tier.price_cents);
            const slots = num(tier.slots);
            const kinds = rec(tier.compensation) ? compensationKinds(parseCompensation(tier.compensation)) : [];
            return (
              <li key={index}>
                {slots !== null ? t("tierLine", { name: text(tier.name) ?? "—", slots }) : (text(tier.name) ?? "—")}
                {price ? ` · ${price}` : ""}
                {text(tier.value_model) ? ` · ${model(tier.value_model)}` : ""}
                {kinds.length > 0 && !(kinds.length === 1 && kinds[0] === "money") ? ` · ${kinds.map((k) => tk(k)).join(" + ")}` : ""}
              </li>
            );
          })}
        </ul>
      ) : null,
    );
    add(proposal, "targets", list(s.targets));
  }

  // entrega
  if (item.action === "deliverable_submit") {
    add(proposal, "deliverable", text(s.deliverable));
    add(proposal, "network", text(s.network));
    add(proposal, "revision", text(s.revision));
    const url = text(s.url);
    add(
      proposal,
      "url",
      url && /^https?:\/\//i.test(url) ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-accent-text underline underline-offset-2">
          {url}
        </a>
      ) : url,
    );
    add(proposal, "document", text(s.document));
    add(proposal, "note", text(s.note));
  }

  // termos
  const terms = rec(s.terms);
  if (terms) {
    add(proposal, "terms", text(terms.version) ? t("termsVersion", { version: text(terms.version) ?? "" }) : null);
    add(proposal, "termsSummary", text(terms.summary) ? <span className="whitespace-pre-line">{text(terms.summary)}</span> : null);
    add(proposal, "usageRights", text(terms.usage_rights));
    add(proposal, "exclusivity", text(terms.exclusivity));
    add(proposal, "validUntil", day(terms.valid_until));
  }
  const payment = rec(s.payment);
  if (payment) add(proposal, "paymentTotal", money(payment.total_cents));

  if (context.length === 0 && proposal.length === 0 && current.length === 0) {
    return <p className="type-body-sm text-fg-muted">{t("empty")}</p>;
  }

  const list_ = (rows: Row[], testId: string) => (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(8rem,auto)_1fr]" data-testid={testId}>
      {rows.map((row) => (
        <div key={row.key} className="contents">
          <dt className="type-caption font-semibold text-fg-muted">{row.label}</dt>
          <dd className="type-body-sm break-words text-fg">{row.value}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="flex flex-col gap-3" data-testid="prior-approval-summary">
      {context.length > 0 ? list_(context, "prior-approval-summary-context") : null}
      {proposal.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className="type-caption font-semibold uppercase tracking-wide text-fg-muted">{t("proposal")}</h4>
          {list_(proposal, "prior-approval-summary-proposal")}
        </div>
      ) : null}
      {current.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <h4 className="type-caption font-semibold uppercase tracking-wide text-fg-muted">{t("current")}</h4>
          {list_(current, "prior-approval-summary-current")}
        </div>
      ) : null}
    </div>
  );
}
