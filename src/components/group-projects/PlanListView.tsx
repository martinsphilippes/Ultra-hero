import { AlertTriangle, Clock, UserCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Badge, ProgressBar } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatCurrency, formatPlainDate } from "@/i18n/format";
import { PRIORITIES, type PlanView, type Priority, countByPriority, formatScore, matchesView, progressPercent } from "@/lib/group-projects/format";
import type { ProjectRow } from "@/lib/group-projects/queries";
import { cn } from "@/lib/utils";
import { PRIORITY_CLASS } from "./priority";

// Lista do plano (0137), a mesma para a equipe Groscove (/agencia/plano-de-projetos) e para a organização parceira
// (/projetos/plano): legenda e filtro das prioridades (cores D6), progresso, responsáveis dos dois lados e, com a 0147,
// os alertas de prazo (atrasadas, vencendo em até 3 dias e o que está com quem olha).

const chip = "inline-flex min-h-9 items-center rounded-full border px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

function listHref(base: string, priority: Priority | null, view: PlanView | null): string {
  const q = new URLSearchParams();
  if (priority) q.set("prioridade", priority);
  if (view) q.set("ver", view);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}

export async function PlanListView({ projects, basePath, priority, view, locale }: { projects: ProjectRow[]; basePath: string; priority: Priority | null; view: PlanView | null; locale: Locale }) {
  const t = await getTranslations("groupProjects");
  const extended = projects.some((p) => p.extended);
  const byPriority = priority ? projects.filter((p) => p.priority === priority) : projects;
  const shown = byPriority.filter((p) => matchesView(p, view));
  const counts = countByPriority(projects);
  const done = projects.reduce((s, p) => s + p.done, 0);
  const total = projects.reduce((s, p) => s + p.total, 0);
  const late = projects.reduce((s, p) => s + p.overdue, 0);
  const soon = projects.reduce((s, p) => s + p.due_soon, 0);
  const mine = projects.reduce((s, p) => s + p.mine_open, 0);
  const side = projects[0]?.viewer_side ?? "groscove";
  const views: Array<{ key: PlanView; n: number; Icon: typeof Clock; tone: string }> = [
    { key: "late", n: projects.filter((p) => p.overdue > 0).length, Icon: AlertTriangle, tone: "border-danger/40 text-danger" },
    { key: "soon", n: projects.filter((p) => p.due_soon > 0).length, Icon: Clock, tone: "border-warning/50 text-warning" },
    { key: "mine", n: projects.filter((p) => p.mine_open > 0).length, Icon: UserCheck, tone: "border-border-strong text-fg" },
  ];

  return (
    <>
      <p className="type-body-sm font-semibold text-fg">{t("summary", { count: projects.length, percent: progressPercent(done, total) })}</p>

      {extended && (late > 0 || soon > 0 || mine > 0) ? (
        <section aria-labelledby="gp-deadlines" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4" data-testid="plan-deadlines">
          <h2 id="gp-deadlines" className="text-base font-semibold text-fg">
            {t("deadlines.title")}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {late > 0 ? (
              <li>
                <Link href={listHref(basePath, priority, "late")} className={cn(chip, "border-danger/40 bg-danger-soft text-danger")} data-testid="plan-late">
                  <AlertTriangle className="mr-1.5 size-4" aria-hidden="true" />
                  {t("deadlines.late", { count: late })}
                </Link>
              </li>
            ) : null}
            {soon > 0 ? (
              <li>
                <Link href={listHref(basePath, priority, "soon")} className={cn(chip, "border-warning/50 bg-warning-soft text-warning")} data-testid="plan-soon">
                  <Clock className="mr-1.5 size-4" aria-hidden="true" />
                  {t("deadlines.soon", { count: soon })}
                </Link>
              </li>
            ) : null}
            {mine > 0 ? (
              <li>
                <Link href={listHref(basePath, priority, "mine")} className={cn(chip, "border-border-strong bg-surface text-fg")} data-testid="plan-mine">
                  <UserCheck className="mr-1.5 size-4" aria-hidden="true" />
                  {t(`deadlines.mine.${side}`, { count: mine })}
                </Link>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label={t("legend")}>
        {PRIORITIES.map((p) => (
          <div key={p} className={cn("flex flex-col gap-0.5 rounded-xl border px-3 py-2", PRIORITY_CLASS[p])}>
            <dt className="text-sm font-bold uppercase tracking-wide">{t(`priorities.${p}.label`)}</dt>
            <dd className="type-caption text-fg">{t(`priorities.${p}.hint`)}</dd>
          </div>
        ))}
      </dl>

      <nav aria-label={t("filters.label")} className="flex flex-wrap gap-2">
        <Link href={listHref(basePath, null, view)} aria-current={priority === null ? "page" : undefined} className={cn(chip, priority === null ? "border-accent bg-accent text-accent-fg" : "border-border-strong bg-surface text-fg")}>
          {t("filters.all", { count: projects.length })}
        </Link>
        {PRIORITIES.map((p) => (
          <Link
            key={p}
            href={listHref(basePath, p, view)}
            aria-current={priority === p ? "page" : undefined}
            className={cn(chip, priority === p ? "border-accent bg-accent text-accent-fg" : "border-border-strong bg-surface text-fg")}
          >
            {`${t(`priorities.${p}.label`)} (${counts[p]})`}
          </Link>
        ))}
      </nav>
      {extended ? (
        <nav aria-label={t("filters.deadlines")} className="flex flex-wrap gap-2" data-testid="plan-views">
          {views.map(({ key, n, Icon, tone }) => (
            <Link
              key={key}
              href={listHref(basePath, priority, view === key ? null : key)}
              aria-current={view === key ? "page" : undefined}
              className={cn(chip, view === key ? "border-accent bg-accent text-accent-fg" : cn("bg-surface", tone))}
            >
              <Icon className="mr-1.5 size-4" aria-hidden="true" />
              {`${t(`filters.views.${key === "mine" ? `mine_${side}` : key}`)} (${n})`}
            </Link>
          ))}
        </nav>
      ) : null}

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted">{view ? t("emptyView") : t("empty")}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {shown.map((p) => {
            const pct = progressPercent(p.done, p.total);
            const partnerLine = p.partner
              ? p.partner_owner
                ? t("partnerLine", { partner: p.partner, name: p.partner_owner })
                : t("partnerLineOrg", { partner: p.partner })
              : p.step_partners.length > 0
                ? t("partnerSteps", { partners: p.step_partners.join(", ") })
                : null;
            return (
              <li key={p.id}>
                <Link
                  href={`${basePath}/${p.number}`}
                  className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:p-4"
                  data-testid="group-project-row"
                  data-overdue={extended ? p.overdue : undefined}
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 shrink-0 font-mono text-sm font-semibold text-fg-muted">{String(p.number).padStart(2, "0")}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-fg">{p.name}</p>
                      <p className="type-caption text-fg-muted">{p.category}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className={cn("rounded-full border px-2 py-0.5 text-xs font-bold uppercase", PRIORITY_CLASS[p.priority])}>{t(`priorities.${p.priority}.label`)}</span>
                      <span className="type-caption tabular-nums text-fg-muted">{t("score", { score: formatScore(p.score, locale) })}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-8">
                    <ProgressBar value={pct} size="sm" className="w-32" label={t("progress", { done: p.done, total: p.total, percent: pct })} />
                    <span className="type-caption tabular-nums text-fg-muted">{t("progress", { done: p.done, total: p.total, percent: pct })}</span>
                    <span className="type-caption text-fg-muted">{p.owner ? t(extended ? "ownerGroscove" : "owner", { name: p.owner }) : t("ownerNone")}</span>
                    {partnerLine ? <span className="type-caption text-fg-muted">{partnerLine}</span> : null}
                    {p.status !== "active" ? (
                      <Badge size="sm" variant={p.status === "done" ? "success" : "neutral"}>
                        {t(`statuses.${p.status}`)}
                      </Badge>
                    ) : null}
                  </div>
                  {extended && (p.overdue > 0 || p.due_soon > 0 || p.next_due || p.value_cents) ? (
                    <div className="flex flex-wrap items-center gap-2 pl-8">
                      {p.overdue > 0 ? (
                        <Badge size="sm" variant="danger">
                          {t("rowLate", { count: p.overdue })}
                        </Badge>
                      ) : null}
                      {p.due_soon > 0 ? (
                        <Badge size="sm" variant="warning">
                          {t("rowSoon", { count: p.due_soon })}
                        </Badge>
                      ) : null}
                      {p.next_due ? <span className="type-caption text-fg-muted">{t("nextDue", { date: formatPlainDate(p.next_due, locale) })}</span> : null}
                      {p.value_cents ? <span className="type-caption tabular-nums text-fg-muted">{t("value", { value: formatCurrency(p.value_cents / 100, locale) })}</span> : null}
                    </div>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
