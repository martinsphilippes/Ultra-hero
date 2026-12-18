// E-mail da Groscove Ultra por perfil (A18/D8, 0153). Lógica pura (testável): a regra gravada em app_settings
// ('email_rule'), o relatório das contas fora do padrão e a validação dos domínios digitados na tela.
// Equipe e Indústria ligadas; marcas e Heros desligadas até a Groscove decidir. A Indústria não desliga: é a regra da 0125
// (domínio de cada Indústria), que também encaminha o pedido de acesso. Contas que já existem ficam só no relatório.

import type { SheetCell } from "@/lib/spreadsheet/write";

export const EMAIL_RULE_PROFILES = ["team", "agency", "brand", "hero"] as const;
export type EmailRuleProfile = (typeof EMAIL_RULE_PROFILES)[number];

/** O que a tela liga e desliga (a Indústria fica fixa). */
export const EDITABLE_EMAIL_RULE_PROFILES = ["team", "brand", "hero"] as const;
export type EditableEmailRuleProfile = (typeof EDITABLE_EMAIL_RULE_PROFILES)[number];

export const MAX_EMAIL_DOMAINS = 10;

/** O mesmo padrão do banco (email_rule_save). */
export const EMAIL_DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const DEFAULT_EMAIL_RULE_PROFILES: Record<EmailRuleProfile, boolean> = { team: true, agency: true, brand: false, hero: false };

export type EmailRule = {
  profiles: Record<EmailRuleProfile, boolean>;
  domains: string[];
  updatedAt: string | null;
  /** Nome de quem mudou por último (nunca o e-mail). */
  updatedBy: string | null;
};

export type EmailRuleCount = { total: number; outside: number; on: boolean };
export type EmailRuleApproval = "pending" | "approved" | "rejected";

export type EmailRuleOutsideRow = {
  profile: EmailRuleProfile;
  name: string;
  /** Mascarado pelo banco (x•••@dominio). */
  email: string | null;
  domain: string | null;
  createdAt: string | null;
  lastSignInAt: string | null;
  approval: EmailRuleApproval | null;
};

export type EmailRuleReport = {
  rule: EmailRule;
  counts: Record<EmailRuleProfile, EmailRuleCount>;
  outside: EmailRuleOutsideRow[];
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : 0);

function isProfile(v: unknown): v is EmailRuleProfile {
  return typeof v === "string" && (EMAIL_RULE_PROFILES as readonly string[]).includes(v);
}

/** A regra como o banco devolve; valor estranho cai no padrão da D8 (a Indústria fica sempre ligada). */
export function parseEmailRule(data: unknown): EmailRule | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const p = d.profiles && typeof d.profiles === "object" && !Array.isArray(d.profiles) ? (d.profiles as Record<string, unknown>) : {};
  const flag = (k: EmailRuleProfile) => (typeof p[k] === "boolean" ? (p[k] as boolean) : DEFAULT_EMAIL_RULE_PROFILES[k]);
  const domains = Array.isArray(d.domains) ? [...new Set(d.domains.map((x) => (typeof x === "string" ? normalizeDomain(x) : "")).filter(isValidDomain))].sort() : [];
  return {
    profiles: { team: flag("team"), agency: true, brand: flag("brand"), hero: flag("hero") },
    domains,
    updatedAt: str(d.updated_at),
    updatedBy: str(d.updated_by),
  };
}

/** Relatório (email_rule_report); nulo se a resposta não tiver a forma esperada. */
export function parseEmailRuleReport(data: unknown): EmailRuleReport | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  const rule = parseEmailRule(d.rule);
  if (!rule) return null;
  const rawCounts = d.profiles && typeof d.profiles === "object" ? (d.profiles as Record<string, unknown>) : {};
  const counts = Object.fromEntries(
    EMAIL_RULE_PROFILES.map((k) => {
      const c = rawCounts[k] && typeof rawCounts[k] === "object" ? (rawCounts[k] as Record<string, unknown>) : {};
      return [k, { total: num(c.total), outside: num(c.outside), on: rule.profiles[k] }];
    }),
  ) as Record<EmailRuleProfile, EmailRuleCount>;
  const outside: EmailRuleOutsideRow[] = [];
  for (const raw of Array.isArray(d.outside) ? d.outside : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (!isProfile(r.profile)) continue;
    const approval = r.approval;
    outside.push({
      profile: r.profile,
      name: str(r.name) ?? "—",
      email: str(r.email),
      domain: str(r.domain),
      createdAt: str(r.created_at),
      lastSignInAt: str(r.last_sign_in_at),
      approval: approval === "pending" || approval === "approved" || approval === "rejected" ? approval : null,
    });
  }
  return { rule, counts, outside };
}

/** "  @GroscoveUltra.com. " → "groscoveultra.com"; também aceita o e-mail inteiro ou um endereço de site. */
export function normalizeDomain(raw: string): string {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, "");
  if (d.includes("@")) d = d.slice(d.lastIndexOf("@") + 1);
  d = d.split(/[/?#]/)[0] ?? "";
  return d.replace(/\.+$/, "");
}

export function isValidDomain(d: string): boolean {
  return d.length > 0 && d.length <= 253 && EMAIL_DOMAIN_PATTERN.test(d);
}

export type DomainListResult = { domains: string[]; invalid: string[]; tooMany: boolean };

/** Domínios digitados (um por linha, ou separados por vírgula, ponto e vírgula ou espaço), sem repetidos. */
export function parseDomainList(text: string): DomainListResult {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    const d = normalizeDomain(part);
    if (!isValidDomain(d)) {
      if (!invalid.includes(part)) invalid.push(part);
    } else if (!domains.includes(d)) domains.push(d);
  }
  return { domains, invalid, tooMany: domains.length > MAX_EMAIL_DOMAINS };
}

/** O que muda ao salvar (para a confirmação: ligar uma regra recusa cadastros novos). */
export function emailRuleChanges(before: Pick<EmailRule, "profiles" | "domains">, after: { profiles: Record<EditableEmailRuleProfile, boolean>; domains: string[] }) {
  const turnedOn = EDITABLE_EMAIL_RULE_PROFILES.filter((k) => !before.profiles[k] && after.profiles[k]);
  const turnedOff = EDITABLE_EMAIL_RULE_PROFILES.filter((k) => before.profiles[k] && !after.profiles[k]);
  const a = [...before.domains].sort().join(",");
  const b = [...after.domains].sort().join(",");
  return { turnedOn, turnedOff, domainsChanged: a !== b, removedDomains: before.domains.filter((d) => !after.domains.includes(d)) };
}

/** Domínios que a tela de cadastro mostra como orientação (só com a regra do perfil ligada). */
export function emailRuleHintDomains(rule: EmailRule | null, profile: "hero" | "brand"): string[] | null {
  if (!rule || !rule.profiles[profile] || rule.domains.length === 0) return null;
  return rule.domains;
}

export const EMAIL_RULE_SAVE_ERRORS = ["forbidden", "invalid_domain", "agency_rule_fixed", "domains_required", "invalid_input"] as const;
export type EmailRuleSaveError = (typeof EMAIL_RULE_SAVE_ERRORS)[number] | "too_many_domains" | "unavailable" | "unknown";

export function emailRuleSaveError(message: string | null | undefined): EmailRuleSaveError {
  const m = message ?? "";
  return EMAIL_RULE_SAVE_ERRORS.find((code) => m.includes(code)) ?? "unknown";
}

export type EmailRuleExportLabels = {
  columns: Record<"profile" | "name" | "email" | "domain" | "createdAt" | "lastSignInAt" | "approval", string>;
  profiles: Record<EmailRuleProfile, string>;
  approvals: Record<EmailRuleApproval, string>;
};

/** Cabeçalho + uma linha por conta fora do padrão (datas já no idioma de quem baixa). */
export function emailRuleExportRows(rows: EmailRuleOutsideRow[], labels: EmailRuleExportLabels, formatDate: (iso: string) => string): SheetCell[][] {
  const date = (v: string | null) => (v ? formatDate(v) : null);
  return [
    (["profile", "name", "email", "domain", "createdAt", "lastSignInAt", "approval"] as const).map((c) => labels.columns[c]),
    ...rows.map((r) => [labels.profiles[r.profile], r.name, r.email, r.domain, date(r.createdAt), date(r.lastSignInAt), r.approval ? labels.approvals[r.approval] : null]),
  ];
}
