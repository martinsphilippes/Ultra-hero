import type { Metadata } from "next";
import { ArrowLeft, Ban, ChevronLeft, ChevronRight, ClipboardList, Info, Repeat, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { MinutesForm } from "@/components/agenda-routine/MinutesForm";
import { OccurrenceControls } from "@/components/agenda-routine/OccurrenceControls";
import { longDate, modeLabel, personLabel, timeLabel } from "@/components/agenda-routine/labels";
import { AgendaTabs } from "@/components/culture/AgendaTabs";
import { Badge, Button, EmptyState, PageHeader } from "@/components/ui";
import { requireAgency } from "@/lib/agency/server";
import { isoWeekday, mondayOf, occurrenceFormValues, weekdayKey, type RoutineOccurrence } from "@/lib/agenda-routine/model";
import { getRoutineOccurrence, getRoutinePlanOptions } from "@/lib/agenda-routine/queries";
import { formatDateTime } from "@/i18n/format";
import type { Locale } from "@/i18n/config";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("routine.meta");
  return { title: t("occurrence") };
}

type Props = { params: Promise<{ id: string }> };

const BASE = "/agencia/agenda/rotina";

/** Muda quando a ata ou um encaminhamento muda no banco: a ata da tela recomeça do que foi salvo. */
function minutesKey(o: RoutineOccurrence): string {
  const m = o.minutes;
  if (!m) return "none";
  return [m.id, m.updatedAt ?? "", ...m.actions.map((a) => `${a.id}.${a.plan?.stepId ?? ""}.${a.status}.${a.owner?.id ?? ""}.${a.dueOn ?? ""}.${a.title}`)].join("|");
}

// Uma reunião da rotina (0151): a data com horário, formato e local (desta vez ou da rotina), pauta e entrega esperada,
// quem participa, mudar ou cancelar só esta data (responsável da rotina ou Gestor+) e a ata com decisões e
// encaminhamentos (equipe toda, do dia da reunião em diante). Na Groscove, o Gestor+ leva um encaminhamento ao Plano de
// projetos, com os responsáveis da Groscove e da Belgos.
export default async function RoutineOccurrencePage({ params }: Props) {
  await requireAgency("staff");
  const { id } = await params;
  const [t, locale, res] = await Promise.all([getTranslations("routine"), getLocale() as Promise<Locale>, getRoutineOccurrence(id)]);
  if (res.available && !res.view) notFound();
  const o = res.view;
  const planOptions = o && o.canPlan && o.canRecord && o.minutes ? await getRoutinePlanOptions() : null;

  if (!o) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={t("meta.occurrence")} />
        <AgendaTabs base="/agencia/agenda" active="rotina" routine />
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<Repeat />} title={t("unavailable")} description={t("unavailableHint")} />
        </div>
      </div>
    );
  }

  const r = o.routine;
  const dateFull = t("day.heading", { weekday: t(`weekdays.${weekdayKey(isoWeekday(o.on))}`), date: longDate(o.on, locale) });
  const cancelled = o.status === "cancelled";
  const location = o.location.trim();
  const people = r.participants.filter((p) => p.id !== r.owner?.id);
  const upcoming = o.on >= o.today && r.status === "active";

  return (
    <div className="flex flex-col gap-5" data-testid="routine-occurrence" data-status={o.status} data-custom={o.custom ? "true" : undefined}>
      <Link
        href={`${BASE}?semana=${mondayOf(o.on)}`}
        className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md pr-2 text-sm font-medium text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        data-testid="routine-occurrence-back"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("occurrence.back")}
      </Link>
      <PageHeader
        title={r.title}
        description={[dateFull, timeLabel(t, o, r, o.timezone), modeLabel(t, o.mode, r), location || t("card.locationTbd")].join(" · ")}
      />
      <nav aria-label={t("week.nav")} className="flex flex-wrap justify-between gap-2">
        {o.prevId ? (
          <Button asChild size="sm" variant="ghost" leadingIcon={<ChevronLeft />}>
            <Link href={`${BASE}/${o.prevId}`} data-testid="routine-occurrence-prev">
              {t("occurrence.prev")}
            </Link>
          </Button>
        ) : (
          <span />
        )}
        {o.nextId ? (
          <Button asChild size="sm" variant="ghost" trailingIcon={<ChevronRight />}>
            <Link href={`${BASE}/${o.nextId}`} data-testid="routine-occurrence-next">
              {t("occurrence.next")}
            </Link>
          </Button>
        ) : null}
      </nav>

      {cancelled ? (
        <p className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 type-body-sm text-fg" data-testid="routine-occurrence-cancelled">
          <Ban className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          <span>
            {t("occurrence.cancelledBanner")}
            {o.cancelReason ? ` ${t("occurrence.cancelledReason", { reason: o.cancelReason })}` : ""}
          </span>
        </p>
      ) : o.custom ? (
        <p className="flex items-start gap-2 rounded-xl border border-info/40 bg-info-soft px-3 py-2 type-body-sm text-fg" data-testid="routine-occurrence-custom">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("occurrence.customBanner")}
        </p>
      ) : null}

      {o.canEdit ? (
        <OccurrenceControls eventId={o.id} dateLabel={dateFull} cancelled={cancelled} custom={o.custom} initial={occurrenceFormValues(o)} />
      ) : upcoming ? (
        <p className="type-caption text-fg-muted">{t("occurrence.readOnly")}</p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby="routine-agenda-title" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4">
          <h2 id="routine-agenda-title" className="flex items-center gap-2 text-base font-semibold text-fg">
            <ClipboardList className="size-4 text-fg-muted" aria-hidden="true" />
            {t("occurrence.agenda")}
          </h2>
          {r.focus ? <p className="whitespace-pre-line type-body-sm text-fg">{r.focus}</p> : <p className="type-body-sm text-fg-muted">{t("occurrence.noFocus")}</p>}
          {r.expectedOutput ? (
            <p className="type-body-sm text-fg">
              <span className="font-medium">{t("card.output")}:</span> {r.expectedOutput}
            </p>
          ) : null}
        </section>
        <section aria-labelledby="routine-people-title" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4" data-testid="routine-occurrence-people">
          <h2 id="routine-people-title" className="flex items-center gap-2 text-base font-semibold text-fg">
            <Users className="size-4 text-fg-muted" aria-hidden="true" />
            {t("occurrence.people")}
          </h2>
          <ul className="flex flex-col gap-1 type-body-sm text-fg">
            <li className="flex items-center gap-2">
              <UserRound className="size-3.5 text-fg-muted" aria-hidden="true" />
              {personLabel(t, r.owner, t("card.ownerNone"))}
              {r.owner ? <Badge size="sm">{t("occurrence.ownerRole")}</Badge> : null}
            </li>
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-2 pl-5.5">
                {personLabel(t, p, "")}
              </li>
            ))}
          </ul>
          {people.length === 0 ? <p className="type-caption text-fg-muted">{t("card.participants", { count: 0 })}</p> : null}
        </section>
      </div>

      <section aria-labelledby="routine-minutes-title" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5" data-testid="routine-minutes-section">
        <div>
          <h2 id="routine-minutes-title" className="type-h3 text-fg">
            {t("minutes.title")}
          </h2>
          <p className="type-body-sm text-fg-muted">{t("minutes.hint")}</p>
          {o.minutes?.updatedAt ? (
            <p className="type-caption text-fg-subtle" data-testid="routine-minutes-updated">
              {t("minutes.updated", { when: formatDateTime(o.minutes.updatedAt, locale, o.timezone), name: personLabel(t, o.minutes.updatedBy, "—") })}
            </p>
          ) : null}
        </div>
        {cancelled ? (
          <p className="type-body-sm text-fg-muted" data-testid="routine-minutes-cancelled">
            {t("minutes.cancelled")}
          </p>
        ) : !o.canRecord ? (
          <p className="type-body-sm text-fg-muted" data-testid="routine-minutes-future">
            {t("minutes.future", { date: longDate(o.on, locale) })}
          </p>
        ) : (
          <MinutesForm
            key={minutesKey(o)}
            eventId={o.id}
            decisions={o.minutes?.decisions ?? ""}
            actions={o.minutes?.actions ?? []}
            members={o.members}
            planOptions={planOptions}
            routineTitle={r.title}
            on={o.on}
          />
        )}
      </section>
    </div>
  );
}
