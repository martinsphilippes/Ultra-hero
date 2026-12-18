// Lista dos Heros para a Presidência e os ADMs (A5, 0153). Lógica pura (testável): o banco (hero_access_list) devolve
// uma linha por página de Hero de pessoa real e uma por conta de Hero sem página, com a situação da ativação; aqui ficam
// a leitura, os filtros da tela (pela URL, em português), o resumo, a paginação e as linhas da exportação.

import { planNameKey } from "@/lib/group-projects/import";
import type { SheetCell } from "@/lib/spreadsheet/write";

export const HERO_ACCESS_STATES = ["active", "never_signed_in", "awaiting_approval", "rejected", "suspended", "invited", "invite_expired", "no_access"] as const;
export type HeroAccessState = (typeof HERO_ACCESS_STATES)[number];

/** Situação na URL (?situacao=…), em português como as outras telas do portal. */
export const HERO_STATE_SLUGS: Record<HeroAccessState, string> = {
  active: "entrou",
  never_signed_in: "nunca-entrou",
  awaiting_approval: "aguardando",
  rejected: "recusado",
  suspended: "suspenso",
  invited: "convidado",
  invite_expired: "convite-vencido",
  no_access: "sem-acesso",
};

/** Último acesso (?acesso=…): nos últimos 7 dias, nos últimos 30, há mais de 30 ou nunca. */
export const HERO_ACCESS_WINDOWS = ["7d", "30d", "mais-30d", "nunca"] as const;
export type HeroAccessWindow = (typeof HERO_ACCESS_WINDOWS)[number];

export const HERO_ACCESS_PAGE_SIZE = 50;

export type HeroAppPlatform = "ios" | "android";
export type HeroPageStatus = "active" | "pending" | "suspended";

export type HeroAccessRow = {
  key: string;
  name: string;
  slug: string | null;
  pageStatus: HeroPageStatus | null;
  agencies: string[];
  hasAccount: boolean;
  state: HeroAccessState;
  /** Mascarado pelo banco (x•••@dominio). */
  email: string | null;
  domain: string | null;
  accountCreatedAt: string | null;
  lastSignInAt: string | null;
  appPlatforms: HeroAppPlatform[];
  appSeenAt: string | null;
  inviteExpiresAt: string | null;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

function isState(v: unknown): v is HeroAccessState {
  return typeof v === "string" && (HERO_ACCESS_STATES as readonly string[]).includes(v);
}

/** Linhas do banco; o que vier estranho fica de fora (nunca derruba a tela). */
export function parseHeroAccessList(data: unknown): HeroAccessRow[] {
  if (!Array.isArray(data)) return [];
  const rows: HeroAccessRow[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const key = str(r.key);
    if (!key || !isState(r.state)) continue;
    const page = r.page_status;
    rows.push({
      key,
      name: str(r.name) ?? str(r.slug) ?? "—",
      slug: str(r.slug),
      pageStatus: page === "active" || page === "pending" || page === "suspended" ? page : null,
      agencies: strList(r.agencies),
      hasAccount: r.has_account === true,
      state: r.state,
      email: str(r.email),
      domain: str(r.domain),
      accountCreatedAt: str(r.account_created_at),
      lastSignInAt: str(r.last_sign_in_at),
      appPlatforms: strList(r.app_platforms).filter((p): p is HeroAppPlatform => p === "ios" || p === "android"),
      appSeenAt: str(r.app_seen_at),
      inviteExpiresAt: str(r.invite_expires_at),
    });
  }
  return rows;
}

export type HeroAccessFilters = {
  q: string;
  state: HeroAccessState | null;
  access: HeroAccessWindow | null;
  app: "sim" | "nao" | null;
  agency: string | null;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? "")).trim();

/** Filtros a partir da URL; valor desconhecido = sem filtro. */
export function parseHeroAccessFilters(params: Params): HeroAccessFilters {
  const slug = one(params.situacao);
  const state = (Object.entries(HERO_STATE_SLUGS).find(([, s]) => s === slug)?.[0] ?? null) as HeroAccessState | null;
  const access = one(params.acesso);
  const app = one(params.app);
  const page = Number.parseInt(one(params.pagina), 10);
  return {
    q: one(params.q).slice(0, 120),
    state,
    access: (HERO_ACCESS_WINDOWS as readonly string[]).includes(access) ? (access as HeroAccessWindow) : null,
    app: app === "sim" || app === "nao" ? app : null,
    agency: one(params.industria).slice(0, 200) || null,
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

/** Os filtros de volta para a URL (links de página e da exportação). Sem os vazios; página 1 não aparece. */
export function heroAccessQuery(filters: HeroAccessFilters, overrides: Partial<HeroAccessFilters> = {}): URLSearchParams {
  const f = { ...filters, ...overrides };
  const sp = new URLSearchParams();
  if (f.q) sp.set("q", f.q);
  if (f.state) sp.set("situacao", HERO_STATE_SLUGS[f.state]);
  if (f.access) sp.set("acesso", f.access);
  if (f.app) sp.set("app", f.app);
  if (f.agency) sp.set("industria", f.agency);
  if (f.page > 1) sp.set("pagina", String(f.page));
  return sp;
}

export function hasHeroAccessFilters(f: HeroAccessFilters): boolean {
  return Boolean(f.q || f.state || f.access || f.app || f.agency);
}

const DAY = 24 * 60 * 60 * 1000;

function inWindow(row: HeroAccessRow, window: HeroAccessWindow, now: number): boolean {
  if (window === "nunca") return !row.lastSignInAt;
  if (!row.lastSignInAt) return false;
  const age = now - new Date(row.lastSignInAt).getTime();
  if (window === "7d") return age <= 7 * DAY;
  if (window === "30d") return age <= 30 * DAY;
  return age > 30 * DAY;
}

/** Busca sem acento nem maiúscula, pelo nome, pelo endereço da página ou pela Indústria. */
export function filterHeroAccess(rows: HeroAccessRow[], f: HeroAccessFilters, now: Date = new Date()): HeroAccessRow[] {
  const q = planNameKey(f.q);
  const t = now.getTime();
  return rows.filter((r) => {
    if (f.state && r.state !== f.state) return false;
    if (f.access && !inWindow(r, f.access, t)) return false;
    if (f.app === "sim" && r.appPlatforms.length === 0) return false;
    if (f.app === "nao" && r.appPlatforms.length > 0) return false;
    if (f.agency && !r.agencies.includes(f.agency)) return false;
    if (q) {
      const hay = planNameKey([r.name, r.slug ?? "", ...r.agencies].join(" "));
      if (!q.split(" ").every((word) => hay.includes(word))) return false;
    }
    return true;
  });
}

export type HeroAccessSummary = {
  total: number;
  /** Já entraram alguma vez (com data do último acesso). */
  signedIn: number;
  /** Têm conta e nunca entraram. */
  neverSignedIn: number;
  /** Página sem conta: convite enviado, vencido ou nada. */
  noAccount: number;
  /** Aparelho com o app registrado para avisos. */
  app: number;
  awaitingApproval: number;
};

export function heroAccessSummary(rows: HeroAccessRow[]): HeroAccessSummary {
  return {
    total: rows.length,
    signedIn: rows.filter((r) => r.lastSignInAt).length,
    neverSignedIn: rows.filter((r) => r.hasAccount && !r.lastSignInAt).length,
    noAccount: rows.filter((r) => !r.hasAccount).length,
    app: rows.filter((r) => r.appPlatforms.length > 0).length,
    awaitingApproval: rows.filter((r) => r.state === "awaiting_approval").length,
  };
}

/** Indústrias que aparecem na lista (para o filtro), em ordem alfabética. */
export function heroAccessAgencies(rows: HeroAccessRow[]): string[] {
  return [...new Set(rows.flatMap((r) => r.agencies))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export function paginate<T>(rows: T[], page: number, size = HERO_ACCESS_PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return { items: rows.slice((current - 1) * size, current * size), page: current, pages };
}

export type HeroAccessExportLabels = {
  columns: Record<"name" | "page" | "pageStatus" | "agencies" | "account" | "state" | "email" | "domain" | "accountCreatedAt" | "lastSignInAt" | "app" | "appSeenAt" | "inviteExpiresAt", string>;
  states: Record<HeroAccessState, string>;
  pageStatuses: Record<HeroPageStatus, string>;
  yes: string;
  no: string;
  platforms: Record<HeroAppPlatform, string>;
};

const EXPORT_COLUMNS = ["name", "page", "pageStatus", "agencies", "account", "state", "email", "domain", "accountCreatedAt", "lastSignInAt", "app", "appSeenAt", "inviteExpiresAt"] as const;

/** Cabeçalho + uma linha por Hero, como está na tela (datas já no idioma de quem baixa). */
export function heroAccessExportRows(rows: HeroAccessRow[], labels: HeroAccessExportLabels, formatDate: (iso: string) => string, pageUrl: (slug: string) => string): SheetCell[][] {
  const date = (v: string | null) => (v ? formatDate(v) : null);
  return [
    EXPORT_COLUMNS.map((c) => labels.columns[c]),
    ...rows.map((r) => [
      r.name,
      r.slug ? pageUrl(r.slug) : null,
      r.pageStatus ? labels.pageStatuses[r.pageStatus] : null,
      r.agencies.join(", ") || null,
      r.hasAccount ? labels.yes : labels.no,
      labels.states[r.state],
      r.email,
      r.domain,
      date(r.accountCreatedAt),
      date(r.lastSignInAt),
      r.appPlatforms.map((p) => labels.platforms[p]).join(", ") || labels.no,
      date(r.appSeenAt),
      date(r.inviteExpiresAt),
    ]),
  ];
}

/** Nome do arquivo baixado: lista-de-heros-2026-12-18.csv (a data do dia em Brasília). */
export function exportFileName(base: string, format: "csv" | "xlsx", now: Date = new Date()): string {
  const safe = planNameKey(base).replace(/ /g, "-") || "export";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return `${safe}-${day}.${format}`;
}
