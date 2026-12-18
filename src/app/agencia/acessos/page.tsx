import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, Download, KeyRound, Search, UserRound } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { DataTable, type Column } from "@/components/admin";
import { EmailRuleForm } from "@/components/access/EmailRuleForm";
import { Badge, Button, EmptyState, Input, PageHeader, Select, type BadgeVariant } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDate, formatDateTime } from "@/i18n/format";
import { EMAIL_RULE_PROFILES, type EmailRuleOutsideRow, type EmailRuleProfile } from "@/lib/access/email-rule";
import { loadEmailRuleReport } from "@/lib/access/email-rule-server";
import { isCreatorAppOnlyEnabled } from "@/lib/access/gate";
import {
  HERO_ACCESS_STATES,
  HERO_STATE_SLUGS,
  filterHeroAccess,
  hasHeroAccessFilters,
  heroAccessAgencies,
  heroAccessQuery,
  heroAccessSummary,
  paginate,
  parseHeroAccessFilters,
  type HeroAccessRow,
  type HeroAccessState,
} from "@/lib/access/heroes";
import { loadHeroAccessList } from "@/lib/access/heroes-server";
import { canApproveAccess } from "@/lib/access/presidency";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("accessCenter.meta");
  return { title: t("title") };
}

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

const pill = (active: boolean) =>
  cn(
    "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold",
    active ? "border-accent bg-accent-soft text-accent-text" : "border-border bg-surface text-fg-muted hover:text-fg",
  );

const linkButton =
  "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-fg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

const STATE_VARIANT: Record<HeroAccessState, BadgeVariant> = {
  active: "success",
  never_signed_in: "warning",
  awaiting_approval: "info",
  rejected: "danger",
  suspended: "danger",
  invited: "info",
  invite_expired: "warning",
  no_access: "neutral",
};

// Acessos (A5 + A18, 0153): a mesma gente que aprova cadastros (Presidência e ADMs) vê aqui quais Heros já entram na
// plataforma (data do último acesso e situação da ativação) e muda a regra do e-mail da Groscove Ultra por perfil, com
// o relatório das contas que usam outro e-mail. O banco confere a identidade de novo em cada leitura e em cada mudança.
export default async function AccessCenterPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (!(await canApproveAccess())) redirect("/agencia");
  const params = await searchParams;
  const tab = one(params.aba) === "email" ? "email" : "heroes";
  const t = await getTranslations("accessCenter");

  return (
    <div className="flex flex-col gap-5" data-testid="access-center">
      <PageHeader title={t("title")} description={t("description")} />
      <nav aria-label={t("tabs.label")} className="flex flex-wrap gap-2" data-testid="access-tabs">
        <Link href="/agencia/acessos" aria-current={tab === "heroes" ? "page" : undefined} className={pill(tab === "heroes")} data-testid="access-tab-heroes">
          {t("tabs.heroes")}
        </Link>
        <Link href="/agencia/acessos?aba=email" aria-current={tab === "email" ? "page" : undefined} className={pill(tab === "email")} data-testid="access-tab-email">
          {t("tabs.email")}
        </Link>
      </nav>
      {tab === "email" ? <EmailSection params={params} /> : <HeroesSection params={params} />}
    </div>
  );
}

type PagerLabels = { label: string; page: string; previous: string; next: string };

/** Anterior/próxima por links (funciona sem JS e mantém os filtros). */
function Pager({ page, pages, href, labels, testId }: { page: number; pages: number; href: (n: number) => string; labels: PagerLabels; testId: string }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={labels.label} className="flex flex-wrap items-center justify-between gap-3" data-testid={testId}>
      <p className="type-caption text-fg-muted">{labels.page}</p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} rel="prev" className={linkButton}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            {labels.previous}
          </Link>
        ) : null}
        {page < pages ? (
          <Link href={href(page + 1)} rel="next" className={linkButton} data-testid={`${testId}-next`}>
            {labels.next}
            <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </nav>
  );
}

/** Linha de várias informações numa célula (no celular fica à direita do rótulo da coluna). */
function Stack({ children, ...props }: { children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <span className="flex min-w-0 flex-col items-end gap-0.5 text-right md:items-start md:text-left" {...props}>
      {children}
    </span>
  );
}

const muted = (text: string) => <span className="type-caption text-fg-muted">{text}</span>;

// Heros (A5): uma linha por página de Hero de pessoa real (com ou sem conta) e uma por conta de Hero sem página.
// Os filtros vão na URL (o link pode ser mandado para outra pessoa da equipe) e a exportação baixa o que está filtrado.
async function HeroesSection({ params }: { params: Params }) {
  const [t, locale, load] = await Promise.all([getTranslations("accessCenter.heroes"), getLocale() as Promise<Locale>, loadHeroAccessList()]);
  if (load.state === "forbidden") redirect("/agencia");
  const appOnly = isCreatorAppOnlyEnabled();
  const note = (
    <p className="rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted" data-testid="access-app-only" data-on={appOnly ? "true" : "false"}>
      {appOnly ? t("appOnlyOn") : t("appOnlyOff")}
    </p>
  );
  if (load.state !== "ok") {
    return (
      <>
        {note}
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<UserRound />} title={t("unavailable")} />
        </div>
      </>
    );
  }

  const rows = load.rows;
  const filters = parseHeroAccessFilters(params);
  const filtering = hasHeroAccessFilters(filters);
  const filtered = filterHeroAccess(rows, filters);
  const summary = heroAccessSummary(rows);
  const agencies = heroAccessAgencies(rows);
  const { items, page, pages } = paginate(filtered, filters.page);
  const exportHref = (format: "xlsx" | "csv") => {
    const sp = heroAccessQuery(filters, { page: 1 });
    sp.set("formato", format);
    return `/agencia/acessos/heros/exportar?${sp.toString()}`;
  };
  const pageHref = (n: number) => {
    const qs = heroAccessQuery(filters, { page: n }).toString();
    return qs ? `/agencia/acessos?${qs}` : "/agencia/acessos";
  };

  const columns: Column<HeroAccessRow>[] = [
    {
      key: "hero",
      header: t("columns.hero"),
      cell: (r) => (
        <Stack data-testid="hero-access-row" data-key={r.key} data-state={r.state}>
          {r.slug && r.pageStatus === "active" ? (
            <Link href={`/personalities/${r.slug}`} aria-label={t("openPage", { name: r.name })} className="font-semibold text-fg underline-offset-2 hover:underline">
              {r.name}
            </Link>
          ) : (
            <span className="font-semibold text-fg">{r.name}</span>
          )}
          {r.agencies.length > 0 ? muted(r.agencies.join(", ")) : null}
          {!r.slug ? muted(t("orphan")) : r.pageStatus && r.pageStatus !== "active" ? muted(t(`pageStatus.${r.pageStatus}`)) : null}
        </Stack>
      ),
    },
    {
      key: "state",
      header: t("columns.state"),
      cell: (r) => (
        <Badge variant={STATE_VARIANT[r.state]} size="sm" data-testid="hero-access-state">
          {t(`states.${r.state}`)}
        </Badge>
      ),
    },
    {
      key: "lastSignIn",
      header: t("columns.lastSignIn"),
      cell: (r) =>
        r.lastSignInAt ? (
          <time dateTime={r.lastSignInAt} data-testid="hero-access-last">
            {formatDateTime(r.lastSignInAt, locale)}
          </time>
        ) : (
          <span className="text-fg-muted" data-testid="hero-access-last">
            {t("never")}
          </span>
        ),
    },
    {
      key: "app",
      header: t("columns.app"),
      cell: (r) =>
        r.appPlatforms.length > 0 ? (
          <Stack data-testid="hero-access-app">
            <span>{r.appPlatforms.map((p) => t(`platforms.${p}`)).join(", ")}</span>
            {r.appSeenAt ? muted(t("appSeen", { date: formatDateTime(r.appSeenAt, locale) })) : null}
          </Stack>
        ) : (
          <span className="text-fg-muted" data-testid="hero-access-app">
            {t("noApp")}
          </span>
        ),
    },
    {
      key: "account",
      header: t("columns.account"),
      cell: (r) =>
        r.hasAccount ? (
          <Stack>
            <span className="break-all">{r.email ?? "—"}</span>
            {r.accountCreatedAt ? muted(t("accountCreated", { date: formatDate(r.accountCreatedAt, locale) })) : null}
          </Stack>
        ) : (
          <Stack>
            <span className="text-fg-muted">{t("noAccount")}</span>
            {r.inviteExpiresAt
              ? muted(r.state === "invite_expired" ? t("inviteExpiredOn", { date: formatDate(r.inviteExpiresAt, locale) }) : t("inviteUntil", { date: formatDate(r.inviteExpiresAt, locale) }))
              : null}
          </Stack>
        ),
    },
  ];

  return (
    <>
      {note}
      <section aria-label={t("summaryLabel")} data-testid="hero-access-summary">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {(["total", "signedIn", "neverSignedIn", "noAccount", "app"] as const).map((k) => (
            <div key={k} className="flex flex-col gap-1 rounded-2xl border border-border bg-surface p-4">
              <dt className="type-caption text-fg-muted">{t(`summary.${k}`)}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-fg" data-testid={`hero-access-summary-${k}`}>
                {summary[k]}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <form
        method="get"
        action="/agencia/acessos"
        role="search"
        aria-label={t("filters.label")}
        className="grid gap-3 rounded-2xl border border-border bg-surface p-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
        data-testid="hero-access-filters"
      >
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-fg sm:col-span-2 lg:col-span-2">
          {t("filters.q")}
          <Input name="q" type="search" defaultValue={filters.q} placeholder={t("filters.qPlaceholder")} leadingIcon={<Search />} maxLength={120} data-testid="hero-access-q" />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-fg">
          {t("filters.state")}
          <Select name="situacao" defaultValue={filters.state ? HERO_STATE_SLUGS[filters.state] : ""} data-testid="hero-access-filter-state">
            <option value="">{t("filters.stateAll")}</option>
            {HERO_ACCESS_STATES.map((s) => (
              <option key={s} value={HERO_STATE_SLUGS[s]}>
                {t(`states.${s}`)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-fg">
          {t("filters.access")}
          <Select name="acesso" defaultValue={filters.access ?? ""} data-testid="hero-access-filter-access">
            <option value="">{t("filters.accessAll")}</option>
            <option value="7d">{t("filters.access7d")}</option>
            <option value="30d">{t("filters.access30d")}</option>
            <option value="mais-30d">{t("filters.accessOlder")}</option>
            <option value="nunca">{t("filters.accessNever")}</option>
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-fg">
          {t("filters.app")}
          <Select name="app" defaultValue={filters.app ?? ""} data-testid="hero-access-filter-app">
            <option value="">{t("filters.appAll")}</option>
            <option value="sim">{t("filters.appYes")}</option>
            <option value="nao">{t("filters.appNo")}</option>
          </Select>
        </label>
        {agencies.length > 0 ? (
          <label className="flex flex-col gap-1.5 text-sm font-semibold text-fg">
            {t("filters.agency")}
            <Select name="industria" defaultValue={filters.agency ?? ""} data-testid="hero-access-filter-agency">
              <option value="">{t("filters.agencyAll")}</option>
              {agencies.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-6">
          <Button type="submit" variant="secondary" data-testid="hero-access-apply">
            {t("filters.apply")}
          </Button>
          {filtering ? (
            <Button asChild variant="ghost">
              <Link href="/agencia/acessos" data-testid="hero-access-clear">
                {t("filters.clear")}
              </Link>
            </Button>
          ) : null}
        </div>
      </form>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="type-body-sm font-medium text-fg" aria-live="polite" data-testid="hero-access-count">
            {filtering ? t("countFiltered", { count: filtered.length, total: rows.length }) : t("count", { count: rows.length })}
          </p>
          {filtered.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="hero-access-export">
              <span className="type-caption font-semibold text-fg-muted">{t("export.label")}</span>
              {/* <a> comum (não <Link>): o download fica na auditoria e não pode ser pré-carregado. */}
              <a href={exportHref("xlsx")} className={linkButton} data-testid="hero-access-export-xlsx">
                <Download className="size-4" aria-hidden="true" />
                {t("export.xlsx")}
              </a>
              <a href={exportHref("csv")} className={linkButton} data-testid="hero-access-export-csv">
                <Download className="size-4" aria-hidden="true" />
                {t("export.csv")}
              </a>
            </div>
          ) : null}
        </div>
        {filtered.length > 0 ? <p className="type-caption text-fg-muted">{t("export.note")}</p> : null}
      </div>

      <div data-testid="hero-access-list">
        <DataTable columns={columns} rows={items} rowKey={(r) => r.key} caption={t("caption")} emptyTitle={rows.length === 0 ? t("emptyAll") : t("empty")} />
      </div>
      <Pager
        page={page}
        pages={pages}
        href={pageHref}
        labels={{ label: t("pagination.label"), page: t("pagination.page", { page, pages }), previous: t("pagination.previous"), next: t("pagination.next") }}
        testId="hero-access-pages"
      />
    </>
  );
}

type CountRow = { profile: EmailRuleProfile; total: number; outside: number; on: boolean };
type OutsideRow = EmailRuleOutsideRow & { key: string };

// E-mail da Groscove Ultra (A18/D8): a regra por perfil (equipe, marcas e Heros ligam e desligam; a Indústria fica fixa)
// e o relatório das contas que já existem com outro e-mail. Contas existentes nunca são bloqueadas.
async function EmailSection({ params }: { params: Params }) {
  const [t, th, locale, load] = await Promise.all([getTranslations("accessCenter.email"), getTranslations("accessCenter.heroes"), getLocale() as Promise<Locale>, loadEmailRuleReport()]);
  if (load.state === "forbidden") redirect("/agencia");
  if (load.state !== "ok") {
    return (
      <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
        <EmptyState icon={<KeyRound />} title={t("unavailable")} />
      </div>
    );
  }

  const { rule, counts, outside } = load.report;
  const outsideByProfile = Object.fromEntries(EMAIL_RULE_PROFILES.map((k) => [k, counts[k].outside])) as Record<EmailRuleProfile, number>;
  const updatedLabel = rule.updatedAt ? t("form.updated", { name: rule.updatedBy ?? "—", date: formatDateTime(rule.updatedAt, locale) }) : t("form.neverUpdated");
  const requested = Number.parseInt(one(params.pagina), 10);
  const { items, page, pages } = paginate(outside, Number.isFinite(requested) ? requested : 1);
  const rowsWithKey: OutsideRow[] = items.map((r, i) => ({ ...r, key: `${page}-${i}` }));
  const pageHref = (n: number) => (n > 1 ? `/agencia/acessos?aba=email&pagina=${n}` : "/agencia/acessos?aba=email");

  const countColumns: Column<CountRow>[] = [
    { key: "profile", header: t("report.columns.profile"), cell: (r) => <span className="font-semibold">{t(`report.profiles.${r.profile}`)}</span> },
    {
      key: "rule",
      header: t("report.columns.rule"),
      cell: (r) => (
        <Badge variant={r.on ? "success" : "neutral"} size="sm" data-testid={`email-report-rule-${r.profile}`} data-on={r.on ? "true" : "false"}>
          {r.profile === "agency" ? t("form.fixed") : r.on ? t("form.on") : t("form.off")}
        </Badge>
      ),
    },
    { key: "total", header: t("report.columns.total"), align: "right", cell: (r) => <span className="tabular-nums" data-testid={`email-report-total-${r.profile}`}>{r.total}</span> },
    {
      key: "outside",
      header: t("report.columns.outside"),
      align: "right",
      cell: (r) => (
        <span className="tabular-nums" data-testid={`email-report-outside-${r.profile}`}>
          {r.outside}
        </span>
      ),
    },
  ];

  const outsideColumns: Column<OutsideRow>[] = [
    { key: "profile", header: t("report.outsideColumns.profile"), cell: (r) => <Badge size="sm">{t(`report.profiles.${r.profile}`)}</Badge> },
    { key: "name", header: t("report.outsideColumns.name"), cell: (r) => <span className="font-semibold" data-testid="email-outside-row" data-profile={r.profile}>{r.name}</span> },
    {
      key: "email",
      header: t("report.outsideColumns.email"),
      cell: (r) => (
        <Stack>
          <span className="break-all">{r.email ?? "—"}</span>
          {r.createdAt ? muted(th("accountCreated", { date: formatDate(r.createdAt, locale) })) : null}
        </Stack>
      ),
    },
    {
      key: "lastSignIn",
      header: t("report.outsideColumns.lastSignIn"),
      cell: (r) => (r.lastSignInAt ? <time dateTime={r.lastSignInAt}>{formatDateTime(r.lastSignInAt, locale)}</time> : <span className="text-fg-muted">{t("report.never")}</span>),
    },
    {
      key: "approval",
      header: t("report.outsideColumns.approval"),
      cell: (r) =>
        r.approval ? (
          <Badge size="sm" variant={r.approval === "approved" ? "success" : r.approval === "rejected" ? "danger" : "info"}>
            {t(`report.approvals.${r.approval}`)}
          </Badge>
        ) : (
          <span className="text-fg-muted">—</span>
        ),
    },
  ];

  return (
    <>
      <div className="flex flex-col gap-2 type-body-sm">
        <p className="text-fg">{t("intro")}</p>
        <p className="text-fg-muted">{t("existing")}</p>
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <EmailRuleForm rule={rule} outsideByProfile={outsideByProfile} updatedLabel={updatedLabel} />
      </div>

      <section aria-labelledby="email-report-title" className="flex flex-col gap-3" data-testid="email-rule-report">
        <div className="flex flex-col gap-1">
          <h2 id="email-report-title" className="text-lg font-semibold text-fg">
            {t("report.title")}
          </h2>
          <p className="type-body-sm text-fg-muted">{t("report.description")}</p>
        </div>
        <DataTable columns={countColumns} rows={EMAIL_RULE_PROFILES.map((k) => ({ profile: k, ...counts[k] }))} rowKey={(r) => r.profile} caption={t("report.caption")} emptyTitle={t("report.outsideEmpty")} />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <h3 className="text-base font-semibold text-fg">{t("report.outsideTitle")}</h3>
          {outside.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2" data-testid="email-report-export">
              <span className="type-caption font-semibold text-fg-muted">{t("report.export.label")}</span>
              {/* <a> comum (não <Link>): o download fica na auditoria e não pode ser pré-carregado. */}
              <a href="/agencia/acessos/email/exportar?formato=xlsx" className={linkButton} data-testid="email-report-export-xlsx">
                <Download className="size-4" aria-hidden="true" />
                {t("report.export.xlsx")}
              </a>
              <a href="/agencia/acessos/email/exportar?formato=csv" className={linkButton} data-testid="email-report-export-csv">
                <Download className="size-4" aria-hidden="true" />
                {t("report.export.csv")}
              </a>
            </div>
          ) : null}
        </div>
        <div data-testid="email-outside-list">
          <DataTable columns={outsideColumns} rows={rowsWithKey} rowKey={(r) => r.key} caption={t("report.outsideCaption")} emptyTitle={t("report.outsideEmpty")} />
        </div>
        <Pager
          page={page}
          pages={pages}
          href={pageHref}
          labels={{ label: th("pagination.label"), page: th("pagination.page", { page, pages }), previous: th("pagination.previous"), next: th("pagination.next") }}
          testId="email-outside-pages"
        />
      </section>
    </>
  );
}
