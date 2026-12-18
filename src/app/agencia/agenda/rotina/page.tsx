import type { Metadata } from "next";
import { CalendarDays, ChevronLeft, ChevronRight, Clock, FolderKanban, MapPin, Repeat, UserRound, Users, Video } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { RoutineActionToggle, RoutineStatusControls, RoutineTemplateButton } from "@/components/agenda-routine/RoutineControls";
import { RoutineEditorButton } from "@/components/agenda-routine/RoutineEditor";
import { dayLabel, longDate, modeLabel, personLabel, shortDate, timeLabel } from "@/components/agenda-routine/labels";
import { AgendaTabs } from "@/components/culture/AgendaTabs";
import { Badge, Button, EmptyState, PageHeader, type BadgeVariant } from "@/components/ui";
import { requireAgency } from "@/lib/agency/server";
import { ROUTINE_TEMPLATE_KEYS, addDays, occurrenceState, parseWeekParam, type RoutineAction, type RoutineWeek, type RoutineWeekRoutine } from "@/lib/agenda-routine/model";
import { getRoutineWeek } from "@/lib/agenda-routine/queries";
import { STAGE_KEYS } from "@/lib/group-projects/format";
import type { Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("routine.meta");
  return { title: t("title") };
}

type Props = { searchParams: Promise<{ semana?: string }> };
type T = Awaited<ReturnType<typeof getTranslations>>;

const BASE = "/agencia/agenda/rotina";
const STATE_VARIANT: Record<ReturnType<typeof occurrenceState>, BadgeVariant> = {
  cancelled: "danger",
  recorded: "success",
  today: "accent",
  upcoming: "info",
  missing: "warning",
};

// Rotina semanal da Indústria (0151; Roadmap Belgos + Groscove v2, Fase 4: A9 e seção 3). A semana dia a dia: cada
// rotina com a data da semana (horário ou "a definir", formato previsto ou confirmado, local, responsável e quem
// participa) e a situação da ata; os encaminhamentos que saíram das reuniões da semana (planejados, feitos, pendentes,
// atrasados) e as pendências de semanas anteriores. Gestor+ cria e muda a rotina; a equipe toda vê e registra a ata.
export default async function RoutineWeekPage({ searchParams }: Props) {
  const ctx = await requireAgency("staff");
  const sp = await searchParams;
  const week = parseWeekParam(sp.semana);
  const [t, ts, locale, res] = await Promise.all([
    getTranslations("routine"),
    getTranslations("groupProjects.stages"),
    getLocale() as Promise<Locale>,
    getRoutineWeek(ctx.agency.id, week),
  ]);
  const view = res.view;
  const missingTemplate = view ? ROUTINE_TEMPLATE_KEYS.some((k) => !view.routines.some((r) => r.templateKey === k)) : false;

  return (
    <div className="flex flex-col gap-5" data-testid="routine-week">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          view?.canEdit ? (
            <span className="flex flex-wrap gap-2">
              {missingTemplate && view.routines.length > 0 ? <RoutineTemplateButton /> : null}
              <RoutineEditorButton members={view.members} />
            </span>
          ) : null
        }
      />
      <AgendaTabs base="/agencia/agenda" active="rotina" routine />
      {!res.available ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<Repeat />} title={t("unavailable")} description={t("unavailableHint")} />
        </div>
      ) : !view ? (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState icon={<Repeat />} title={t("loadFailed")} />
        </div>
      ) : (
        <WeekBody view={view} t={t} ts={ts} locale={locale} />
      )}
    </div>
  );
}

function WeekBody({ view, t, ts, locale }: { view: RoutineWeek; t: T; ts: T; locale: Locale }) {
  const end = addDays(view.week, 6);
  const thisWeek = view.today >= view.week && view.today <= end;
  const days = [1, 2, 3, 4, 5, 6, 7]
    .map((weekday) => ({ weekday, key: addDays(view.week, weekday - 1), routines: view.routines.filter((r) => r.weekday === weekday) }))
    .filter((d) => d.routines.length > 0);
  const counts = [
    { key: "planned", value: view.counts.planned, tone: "text-fg" },
    { key: "done", value: view.counts.done, tone: "text-success" },
    { key: "pending", value: view.counts.pending, tone: "text-fg" },
    { key: "late", value: view.counts.late, tone: view.counts.late > 0 ? "text-danger" : "text-fg" },
  ] as const;

  return (
    <>
      <nav aria-label={t("week.nav")} className="flex flex-wrap items-center justify-between gap-2" data-testid="routine-week-nav">
        <Button asChild size="sm" variant="ghost" leadingIcon={<ChevronLeft />}>
          <Link href={`${BASE}?semana=${addDays(view.week, -7)}`} data-testid="routine-week-prev">
            {t("week.prev")}
          </Link>
        </Button>
        <p className="flex items-center gap-2 text-sm font-semibold text-fg" data-testid="routine-week-label" data-week={view.week}>
          <CalendarDays className="size-4 text-fg-muted" aria-hidden="true" />
          {t("week.label", { start: shortDate(view.week, locale), end: longDate(end, locale) })}
          {thisWeek ? null : (
            <Link href={BASE} className="text-xs font-medium text-accent-text underline-offset-2 hover:underline">
              {t("week.current")}
            </Link>
          )}
        </p>
        <Button asChild size="sm" variant="ghost" trailingIcon={<ChevronRight />}>
          <Link href={`${BASE}?semana=${addDays(view.week, 7)}`} data-testid="routine-week-next">
            {t("week.next")}
          </Link>
        </Button>
      </nav>

      <section aria-label={t("counts.label")} className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="routine-counts">
        {counts.map((c) => (
          <div key={c.key} className="flex flex-col rounded-2xl border border-border bg-surface px-4 py-3" data-testid={`routine-count-${c.key}`}>
            <span className={cn("text-2xl font-semibold tabular-nums", c.tone)}>{c.value}</span>
            <span className="type-caption text-fg-muted">{t(`counts.${c.key}`)}</span>
          </div>
        ))}
      </section>

      {view.routines.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="routine-empty">
          <EmptyState
            icon={<Repeat />}
            title={t("empty.title")}
            description={view.canEdit ? t("empty.hint") : t("empty.hintStaff")}
            action={
              view.canEdit ? (
                <span className="flex flex-wrap justify-center gap-2">
                  <RoutineTemplateButton variant="primary" />
                  <RoutineEditorButton members={view.members} variant="secondary" />
                </span>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {days.map((d) => (
            <section key={d.weekday} aria-labelledby={`routine-day-${d.weekday}`} className="flex flex-col gap-2" data-testid="routine-day" data-weekday={d.weekday}>
              <h2 id={`routine-day-${d.weekday}`} className="flex items-center gap-2 text-base font-semibold text-fg">
                {dayLabel(t, d.key, d.weekday, locale)}
                {d.key === view.today ? <Badge variant="accent">{t("day.today")}</Badge> : null}
              </h2>
              <ul className="flex flex-col gap-3">
                {d.routines.map((r) => (
                  <RoutineCard key={r.id} r={r} view={view} t={t} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <section aria-labelledby="routine-work-title" className="flex flex-col gap-2" data-testid="routine-work">
        <div>
          <h2 id="routine-work-title" className="type-h3 text-fg">
            {t("work.title")}
          </h2>
          <p className="type-body-sm text-fg-muted">{t("work.hint")}</p>
        </div>
        {view.work.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-3 type-body-sm text-fg-muted">{t("work.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface">
            {view.work.map((a) => (
              <ActionRow key={a.id} a={a} t={t} ts={ts} locale={locale} />
            ))}
          </ul>
        )}
      </section>

      {view.backlog.length > 0 ? (
        <section aria-labelledby="routine-backlog-title" className="flex flex-col gap-2" data-testid="routine-backlog">
          <div>
            <h2 id="routine-backlog-title" className="type-h3 text-fg">
              {t("work.backlog")}
            </h2>
            <p className="type-body-sm text-fg-muted">{t("work.backlogHint")}</p>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface">
            {view.backlog.map((a) => (
              <ActionRow key={a.id} a={a} t={t} ts={ts} locale={locale} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function RoutineCard({ r, view, t }: { r: RoutineWeekRoutine; view: RoutineWeek; t: T }) {
  const o = r.occurrences[0] ?? null;
  const state = o ? occurrenceState(o, view.today) : null;
  const mode = o ? o.mode : r.mode;
  const location = (o ? o.location : r.location).trim();
  const people = r.participants.filter((p) => p.id !== r.owner?.id);
  const paused = r.status === "paused";
  return (
    <li
      className={cn("flex flex-col gap-3 rounded-2xl border bg-surface p-4", o?.status === "cancelled" ? "border-danger/30" : "border-border", paused && "opacity-80")}
      data-testid="routine-card"
      data-routine={r.id}
      data-status={r.status}
      data-state={state ?? "none"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className={cn("type-body font-semibold text-fg", o?.status === "cancelled" && "line-through decoration-danger/60")}>{r.title}</h3>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-fg-muted">
            <span className="inline-flex items-center gap-1" data-testid="routine-card-time">
              <Clock className="size-3.5" aria-hidden="true" />
              {timeLabel(t, o, r, view.timezone)}
            </span>
            <span className="inline-flex items-center gap-1" data-testid="routine-card-mode">
              <Video className="size-3.5" aria-hidden="true" />
              {modeLabel(t, mode, r)}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden="true" />
              {location || t("card.locationTbd")}
            </span>
          </p>
        </div>
        <span className="flex flex-wrap gap-1.5">
          {paused ? <Badge variant="warning">{t("card.paused")}</Badge> : null}
          {o && state ? (
            <Badge variant={STATE_VARIANT[state]} data-testid="routine-card-state">
              {t(`state.${state}`)}
            </Badge>
          ) : null}
          {o?.custom && o.status !== "cancelled" ? <Badge variant="neutral">{t("state.custom")}</Badge> : null}
        </span>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 type-caption text-fg-muted">
        <span className="inline-flex items-center gap-1">
          <UserRound className="size-3.5" aria-hidden="true" />
          {r.owner ? t("card.owner", { name: personLabel(t, r.owner, "") }) : t("card.ownerNone")}
        </span>
        <span className="inline-flex items-center gap-1" title={people.map((p) => personLabel(t, p, "")).join(", ") || undefined}>
          <Users className="size-3.5" aria-hidden="true" />
          {t("card.participants", { count: people.length })}
        </span>
        <span>{t("card.reminder", { value: t(`reminders.${r.reminder}`) })}</span>
      </p>
      {r.focus ? (
        <p className="line-clamp-2 type-body-sm text-fg">
          <span className="font-medium">{t("card.focus")}:</span> {r.focus}
        </p>
      ) : null}
      {o?.minutes ? <p className="type-caption text-fg-muted">{t("minutesSummary", { done: o.minutes.actionsDone, total: o.minutes.actionsTotal })}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {o ? (
          <Button asChild size="sm" variant={state === "today" ? "primary" : "secondary"}>
            <Link href={`${BASE}/${o.id}`} data-testid="routine-open">
              {t("card.open")}
            </Link>
          </Button>
        ) : (
          <span className="type-caption text-fg-muted">{t("card.noOccurrence")}</span>
        )}
        {view.canEdit ? (
          <>
            {r.status !== "archived" ? <RoutineEditorButton routine={r} members={view.members} variant="ghost" /> : null}
            <RoutineStatusControls id={r.id} title={r.title} status={r.status} />
          </>
        ) : null}
      </div>
    </li>
  );
}

function ActionRow({ a, t, ts, locale }: { a: RoutineAction; t: T; ts: T; locale: Locale }) {
  const done = a.status === "done";
  return (
    <li className="flex items-start gap-2 px-2 py-2" data-testid="routine-work-item" data-status={a.status} data-late={a.late ? "true" : undefined}>
      {a.plan ? (
        <span className="flex size-11 shrink-0 items-center justify-center text-fg-muted" aria-hidden="true">
          <FolderKanban className="size-4" />
        </span>
      ) : (
        <RoutineActionToggle key={`${a.id}:${a.status}`} id={a.id} title={a.title} done={done} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5">
        <p className={cn("type-body-sm font-medium", done ? "text-fg-muted line-through" : "text-fg")}>{a.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 type-caption text-fg-muted">
          <span>{personLabel(t, a.owner, t("work.ownerNone"))}</span>
          <span aria-hidden="true">·</span>
          {a.late ? (
            <span className="font-medium text-danger">{t("work.late", { date: shortDate(a.dueOn ?? "", locale) })}</span>
          ) : (
            <span>{a.dueOn ? t("work.due", { date: shortDate(a.dueOn, locale) }) : t("work.dueNone")}</span>
          )}
          <Badge size="sm" variant={done ? "success" : a.status === "doing" ? "info" : "neutral"}>
            {t(`work.status.${a.status}`)}
          </Badge>
        </p>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 type-caption">
          <Link href={`${BASE}/${a.eventId}`} className="text-accent-text underline-offset-2 hover:underline" aria-label={t("work.openMeeting", { date: shortDate(a.on, locale) })}>
            {t("work.from", { routine: a.routine, date: shortDate(a.on, locale) })}
          </Link>
          {a.plan ? (
            <Link href={`/agencia/plano-de-projetos/${a.plan.projectNumber}`} className="text-accent-text underline-offset-2 hover:underline" data-testid="routine-work-plan">
              {t("work.inPlan", { number: a.plan.projectNumber, stage: ts(STAGE_KEYS[Math.min(5, Math.max(1, a.plan.stage)) - 1]), step: a.plan.step })}
            </Link>
          ) : null}
        </p>
      </div>
    </li>
  );
}
