import { formatPlainDate } from "@/i18n/format";
import type { Locale } from "@/i18n/config";
import { isTentativeMode, occurrenceTimes, weekdayKey, type Routine, type RoutineMode } from "@/lib/agenda-routine/model";

// Rótulos da rotina usados pelas telas da semana e da reunião (o tradutor vem de getTranslations("routine")).
type T = (key: string, values?: Record<string, string | number>) => string;

const SHORT: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit" };

export function shortDate(key: string, locale: Locale): string {
  return formatPlainDate(key, locale, SHORT);
}

export function longDate(key: string, locale: Locale): string {
  return formatPlainDate(key, locale, { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** "Segunda, 21/12" */
export function dayLabel(t: T, key: string, weekday: number, locale: Locale): string {
  return t("day.heading", { weekday: t(`weekdays.${weekdayKey(weekday)}`), date: shortDate(key, locale) });
}

/** Horário de uma data (ou o da rotina, sem data na semana): "09:00–10:00" ou "Horário a definir". */
export function timeLabel(t: T, o: { allDay: boolean; startsAt: string; endsAt: string } | null, routine: Pick<Routine, "startTime" | "durationMin">, timeZone: string): string {
  if (o) {
    const times = occurrenceTimes(o, timeZone);
    return times ? t("card.time", { start: times.start, end: times.end }) : t("card.timeTbd");
  }
  if (!routine.startTime) return t("card.timeTbd");
  const [h, m] = routine.startTime.split(":").map(Number);
  const end = h * 60 + m + (routine.durationMin ?? 60);
  const hh = String(Math.floor(end / 60) % 24).padStart(2, "0");
  const mm = String(end % 60).padStart(2, "0");
  return t("card.time", { start: routine.startTime, end: `${hh}:${mm}` });
}

/** Formato: "Presencial", "Presencial (previsto)" ou "Formato a definir". */
export function modeLabel(t: T, mode: RoutineMode | null, routine: Pick<Routine, "mode" | "modeConfirmed">): string {
  if (!mode) return t("card.modeTbd");
  const label = t(`modes.${mode}`);
  return isTentativeMode(mode, routine) ? t("card.tentative", { mode: label }) : label;
}

export function personLabel(t: T, p: { name: string; active: boolean } | null, none: string): string {
  if (!p) return none;
  return p.active ? p.name || "—" : t("card.left", { name: p.name || "—" });
}
