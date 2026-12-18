// Rotina semanal da agenda da Indústria (0151, Roadmap Belgos + Groscove v2, Fase 4: A9 e seção 3). Lógica pura,
// testada em tests/unit/rotina.test.ts; o banco confere tudo de novo (agenda_routine_*).
//   • A rotina é a série (dia da semana, horário ou "a definir", formato previsto ou confirmado, local, responsável,
//     participantes e lembrete); cada semana vira uma data na agenda (calendar_events) e pode mudar à parte.
//   • D10: a rotina de segunda a sexta entra como modelo editável, sem horário nem local inventados.
//   • Ata de cada reunião: decisões e encaminhamentos (a mesma ata da 0138); o encaminhamento pode ir ao Plano de
//     projetos (Groscove) e passa a seguir a microetapa.

export const ROUTINE_MODES = ["in_person", "remote", "hybrid"] as const;
export type RoutineMode = (typeof ROUTINE_MODES)[number];
export const ROUTINE_REMINDERS = ["same_day", "day_before", "off"] as const;
export type RoutineReminder = (typeof ROUTINE_REMINDERS)[number];
export const ROUTINE_STATUSES = ["active", "paused", "archived"] as const;
export type RoutineStatus = (typeof ROUTINE_STATUSES)[number];
export const ROUTINE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];
export const ROUTINE_DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240] as const;
export const ROUTINE_TEMPLATE_KEYS = ["mon_planning", "tue_execution", "wed_finance", "thu_execution", "fri_materials"] as const;
export type RoutineTemplateKey = (typeof ROUTINE_TEMPLATE_KEYS)[number];

// limites (os mesmos do banco)
export const ROUTINE_TITLE_MAX = 120;
export const ROUTINE_FOCUS_MAX = 1000;
export const ROUTINE_OUTPUT_MAX = 500;
export const ROUTINE_LOCATION_MAX = 200;
export const ROUTINE_PARTICIPANTS_MAX = 30;
export const ROUTINE_REASON_MAX = 300;
export const MINUTES_DECISIONS_MAX = 4000;
export const MINUTES_ACTIONS_MAX = 20;
export const ACTION_TITLE_MAX = 200;
export const PLAN_NOTE_MAX = 2000;

/** Erros próprios da rotina (o resto cai nos erros da Indústria). A busca é por trecho da mensagem do banco. */
export const ROUTINE_ERRORS = ["not_yet", "linked_to_plan", "rate_limited", "sensitive_data", "invalid_state"] as const;
export type RoutineError = (typeof ROUTINE_ERRORS)[number];

export function routineErrorCode(error: unknown): RoutineError | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? "");
  return ROUTINE_ERRORS.find((c) => message.includes(c)) ?? null;
}

export type RoutinePerson = { id: string; name: string; active: boolean };
export type RoutineMember = { id: string; name: string; role: string };

export type RoutineMinutesSummary = { id: string; decisions: boolean; actionsTotal: number; actionsDone: number };

export type RoutineOccurrenceSummary = {
  id: string;
  on: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  status: "published" | "cancelled";
  cancelReason: string;
  custom: boolean;
  mode: RoutineMode | null;
  location: string;
  minutes: RoutineMinutesSummary | null;
};

export type Routine = {
  id: string;
  title: string;
  focus: string;
  expectedOutput: string;
  weekday: number;
  startTime: string | null;
  durationMin: number | null;
  mode: RoutineMode | null;
  modeConfirmed: boolean;
  location: string;
  owner: RoutinePerson | null;
  participants: RoutinePerson[];
  reminder: RoutineReminder;
  status: RoutineStatus;
  templateKey: string | null;
};

export type RoutineWeekRoutine = Routine & { occurrences: RoutineOccurrenceSummary[] };

export type RoutineActionStatus = "pending" | "doing" | "done";
export type RoutinePlanLink = {
  stepId: string;
  projectNumber: number;
  project: string;
  stage: number;
  position: number;
  step: string;
  status: "todo" | "doing" | "done";
  partner: string | null;
  partnerOwner: string | null;
};
export type RoutineAction = {
  id: string;
  title: string;
  owner: RoutinePerson | null;
  dueOn: string | null;
  status: RoutineActionStatus;
  late: boolean;
  eventId: string;
  on: string;
  routineId: string | null;
  routine: string;
  position: number;
  plan: RoutinePlanLink | null;
};

export type RoutineWeek = {
  today: string;
  week: string;
  timezone: string;
  canEdit: boolean;
  /** a Indústria é a Groscove: os encaminhamentos podem ir ao Plano de projetos */
  plan: boolean;
  routines: RoutineWeekRoutine[];
  work: RoutineAction[];
  counts: { planned: number; done: number; pending: number; late: number };
  backlog: RoutineAction[];
  members: RoutineMember[];
};

export type RoutineOccurrence = {
  id: string;
  on: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  status: "published" | "cancelled";
  cancelReason: string;
  custom: boolean;
  mode: RoutineMode | null;
  location: string;
  timezone: string;
  today: string;
  routine: Routine;
  prevId: string | null;
  nextId: string | null;
  minutes: { id: string; decisions: string; updatedAt: string | null; updatedBy: RoutinePerson | null; actions: RoutineAction[] } | null;
  canEdit: boolean;
  canRecord: boolean;
  canPlan: boolean;
  members: RoutineMember[];
};

/** Projetos e organizações parceiras do "Levar ao plano" (as microetapas vêm sob demanda, do projeto escolhido). */
export type RoutinePlanOptions = {
  projects: { number: number; name: string; status: string }[];
  partners: { id: string; name: string; members: { id: string; name: string }[] }[];
};

// ------------------------------------------------------------------------------------------------ leitura do JSON do banco
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const int = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null => {
  const s = str(v).slice(0, 10);
  return DAY.test(s) ? s : null;
};

export const isRoutineMode = (v: unknown): v is RoutineMode => typeof v === "string" && (ROUTINE_MODES as readonly string[]).includes(v);
export const isRoutineReminder = (v: unknown): v is RoutineReminder => typeof v === "string" && (ROUTINE_REMINDERS as readonly string[]).includes(v);
export const isRoutineStatus = (v: unknown): v is RoutineStatus => typeof v === "string" && (ROUTINE_STATUSES as readonly string[]).includes(v);

function toPerson(raw: unknown): RoutinePerson | null {
  const o = obj(raw);
  const id = str(o.id);
  if (!id) return null;
  return { id, name: str(o.name), active: o.active !== false };
}

function toMember(raw: unknown): RoutineMember | null {
  const o = obj(raw);
  const id = str(o.id);
  return id ? { id, name: str(o.name) || "—", role: str(o.role) } : null;
}

function toRoutine(raw: unknown): Routine | null {
  const o = obj(raw);
  const id = str(o.id);
  const weekday = int(o.weekday);
  if (!id || weekday < 1 || weekday > 7) return null;
  const mode = isRoutineMode(o.mode) ? o.mode : null;
  return {
    id,
    title: str(o.title),
    focus: str(o.focus),
    expectedOutput: str(o.expected_output),
    weekday,
    startTime: /^\d{2}:\d{2}$/.test(str(o.start_time)) ? str(o.start_time) : null,
    durationMin: o.duration_min == null ? null : int(o.duration_min) || null,
    mode,
    modeConfirmed: mode !== null && o.mode_confirmed === true,
    location: str(o.location),
    owner: toPerson(o.owner),
    participants: arr(o.participants).map(toPerson).filter((p): p is RoutinePerson => p !== null),
    reminder: isRoutineReminder(o.reminder) ? o.reminder : "same_day",
    status: isRoutineStatus(o.status) ? o.status : "active",
    templateKey: strOrNull(o.template_key),
  };
}

function toOccurrenceSummary(raw: unknown): RoutineOccurrenceSummary | null {
  const o = obj(raw);
  const id = str(o.id);
  const on = day(o.on);
  if (!id || !on) return null;
  const m = o.minutes == null ? null : obj(o.minutes);
  return {
    id,
    on,
    startsAt: str(o.starts_at),
    endsAt: str(o.ends_at),
    allDay: o.all_day === true,
    status: o.status === "cancelled" ? "cancelled" : "published",
    cancelReason: str(o.cancel_reason),
    custom: o.custom === true,
    mode: isRoutineMode(o.mode) ? o.mode : null,
    location: str(o.location),
    minutes: m && str(m.id) ? { id: str(m.id), decisions: m.decisions === true, actionsTotal: int(m.actions_total), actionsDone: int(m.actions_done) } : null,
  };
}

function toPlanLink(raw: unknown): RoutinePlanLink | null {
  if (raw == null) return null;
  const o = obj(raw);
  const stepId = str(o.step_id);
  if (!stepId) return null;
  const status = o.status === "done" || o.status === "doing" ? o.status : "todo";
  return {
    stepId,
    projectNumber: int(o.project_number),
    project: str(o.project),
    stage: int(o.stage),
    position: int(o.position),
    step: str(o.step),
    status,
    partner: strOrNull(o.partner),
    partnerOwner: strOrNull(o.partner_owner),
  };
}

export function toRoutineAction(raw: unknown): RoutineAction | null {
  const o = obj(raw);
  const id = str(o.id);
  const eventId = str(o.event_id);
  const on = day(o.on);
  if (!id || !eventId || !on) return null;
  const status: RoutineActionStatus = o.status === "done" ? "done" : o.status === "doing" ? "doing" : "pending";
  return {
    id,
    title: str(o.title),
    owner: toPerson(o.owner),
    dueOn: day(o.due_on),
    status,
    late: o.late === true,
    eventId,
    on,
    routineId: strOrNull(o.routine_id),
    routine: str(o.routine),
    position: int(o.position),
    plan: toPlanLink(o.plan),
  };
}

const list = <T>(v: unknown, f: (x: unknown) => T | null): T[] => arr(v).map(f).filter((x): x is T => x !== null);

export function toRoutineWeek(raw: unknown): RoutineWeek | null {
  const o = obj(raw);
  const today = day(o.today);
  const week = day(o.week);
  if (!today || !week) return null;
  const counts = obj(o.counts);
  return {
    today,
    week,
    timezone: str(o.timezone) || "America/Sao_Paulo",
    canEdit: o.can_edit === true,
    plan: o.plan === true,
    routines: arr(o.routines)
      .map((r) => {
        const routine = toRoutine(r);
        return routine ? { ...routine, occurrences: list(obj(r).occurrences, toOccurrenceSummary) } : null;
      })
      .filter((r): r is RoutineWeekRoutine => r !== null),
    work: list(o.work, toRoutineAction),
    counts: { planned: int(counts.planned), done: int(counts.done), pending: int(counts.pending), late: int(counts.late) },
    backlog: list(o.backlog, toRoutineAction),
    members: list(o.members, toMember),
  };
}

export function toRoutineOccurrence(raw: unknown): RoutineOccurrence | null {
  const o = obj(raw);
  const id = str(o.id);
  const on = day(o.on);
  const today = day(o.today);
  const routine = toRoutine(o.routine);
  if (!id || !on || !today || !routine) return null;
  const m = o.minutes == null ? null : obj(o.minutes);
  return {
    id,
    on,
    startsAt: str(o.starts_at),
    endsAt: str(o.ends_at),
    allDay: o.all_day === true,
    status: o.status === "cancelled" ? "cancelled" : "published",
    cancelReason: str(o.cancel_reason),
    custom: o.custom === true,
    mode: isRoutineMode(o.mode) ? o.mode : null,
    location: str(o.location),
    timezone: str(o.timezone) || "America/Sao_Paulo",
    today,
    routine,
    prevId: strOrNull(o.prev_id),
    nextId: strOrNull(o.next_id),
    minutes:
      m && str(m.id)
        ? {
            id: str(m.id),
            decisions: str(m.decisions),
            updatedAt: strOrNull(m.updated_at),
            updatedBy: toPerson(m.updated_by),
            actions: list(m.actions, toRoutineAction).sort((a, b) => a.position - b.position),
          }
        : null,
    canEdit: o.can_edit === true,
    canRecord: o.can_record === true,
    canPlan: o.can_plan === true,
    members: list(o.members, toMember),
  };
}

// ------------------------------------------------------------------------------------------------ datas e horários
/** "YYYY-MM-DD" + n dias (sem fuso: é data de calendário). */
export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** ISO 1 (segunda) … 7 (domingo) de uma data "YYYY-MM-DD". */
export function isoWeekday(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}

/** Segunda-feira da semana da data. */
export function mondayOf(key: string): string {
  return addDays(key, 1 - isoWeekday(key));
}

/** O parâmetro ?semana= da tela: uma data válida (qualquer dia da semana) ou nada. */
export function parseWeekParam(value: string | undefined | null): string | null {
  if (!value || !DAY.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return mondayOf(value);
}

export const weekdayKey = (weekday: number): WeekdayKey => WEEKDAY_KEYS[Math.min(7, Math.max(1, Math.trunc(weekday))) - 1];

/** Horários da rotina de 15 em 15 minutos (o vazio é "horário a definir"). */
export const ROUTINE_TIMES: readonly string[] = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

/** "HH:MM" + minutos → "HH:MM" (passa da meia-noite: volta ao início do dia). */
export function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Hora local "HH:MM" de um instante, no fuso da Indústria. */
export function zonedTime(iso: string, timeZone: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t));
  const h = parts.find((p) => p.type === "hour")?.value;
  const m = parts.find((p) => p.type === "minute")?.value;
  return h && m ? `${h}:${m}` : null;
}

/** Horário de uma data da rotina para a tela: null = horário a definir. */
export function occurrenceTimes(o: { allDay: boolean; startsAt: string; endsAt: string }, timeZone: string): { start: string; end: string; minutes: number } | null {
  if (o.allDay) return null;
  const start = zonedTime(o.startsAt, timeZone);
  const end = zonedTime(o.endsAt, timeZone);
  if (!start || !end) return null;
  const minutes = Math.max(0, Math.round((Date.parse(o.endsAt) - Date.parse(o.startsAt)) / 60000));
  return { start, end, minutes };
}

/** Data da rotina na agenda da Indústria: evento de sistema com a chave "routine:<rotina>:<data>" (0151). */
export function isRoutineEventKey(sourceKey: string | null | undefined): boolean {
  return typeof sourceKey === "string" && /^routine:[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}$/i.test(sourceKey);
}

/** O formato da data ainda é só previsão: é o da rotina, que ninguém confirmou (ex.: sexta presencial até a Groscove
 *  confirmar; B5). Uma data que mudou o formato à parte já tem o formato decidido. */
export function isTentativeMode(mode: RoutineMode | null, routine: Pick<Routine, "mode" | "modeConfirmed">): boolean {
  return mode !== null && !routine.modeConfirmed && mode === routine.mode;
}

/** Situação da data para a tela da semana. */
export type OccurrenceState = "cancelled" | "recorded" | "today" | "upcoming" | "missing";
export function occurrenceState(o: RoutineOccurrenceSummary, today: string): OccurrenceState {
  if (o.status === "cancelled") return "cancelled";
  if (o.minutes) return "recorded";
  if (o.on === today) return "today";
  if (o.on > today) return "upcoming";
  return "missing";
}

// ------------------------------------------------------------------------------------------------ o que vai ao banco
export type RoutineFormValues = {
  title: string;
  focus: string;
  expectedOutput: string;
  weekday: number;
  startTime: string;
  durationMin: number | null;
  mode: RoutineMode | "";
  modeConfirmed: boolean;
  location: string;
  ownerId: string;
  participantIds: string[];
  reminder: RoutineReminder;
};

/** Valores iniciais do editor: os da rotina; responsável e participantes que saíram da equipe ficam de fora (o banco só
 *  aceita quem está na equipe). */
export function routineFormValues(r: Routine | null, defaults: { weekday?: number } = {}): RoutineFormValues {
  if (!r) {
    return { title: "", focus: "", expectedOutput: "", weekday: defaults.weekday ?? 1, startTime: "", durationMin: null, mode: "", modeConfirmed: false, location: "", ownerId: "", participantIds: [], reminder: "same_day" };
  }
  return {
    title: r.title,
    focus: r.focus,
    expectedOutput: r.expectedOutput,
    weekday: r.weekday,
    startTime: r.startTime ?? "",
    durationMin: r.startTime ? (r.durationMin ?? 60) : null,
    mode: r.mode ?? "",
    modeConfirmed: r.modeConfirmed,
    location: r.location,
    ownerId: r.owner?.active ? r.owner.id : "",
    participantIds: r.participants.filter((p) => p.active).map((p) => p.id),
    reminder: r.reminder,
  };
}

export type RoutineFormError = "title" | "weekday" | "duration" | "participants" | "too_long";

/** Confere o formulário antes de mandar (o banco confere de novo). */
export function validateRoutineForm(v: RoutineFormValues): RoutineFormError | null {
  const title = v.title.trim();
  if (title.length < 2 || title.length > ROUTINE_TITLE_MAX) return "title";
  if (!Number.isInteger(v.weekday) || v.weekday < 1 || v.weekday > 7) return "weekday";
  if (v.startTime && v.durationMin != null && (v.durationMin < 15 || v.durationMin > 720)) return "duration";
  if (new Set(v.participantIds).size > ROUTINE_PARTICIPANTS_MAX) return "participants";
  if (v.focus.trim().length > ROUTINE_FOCUS_MAX || v.expectedOutput.trim().length > ROUTINE_OUTPUT_MAX || v.location.trim().length > ROUTINE_LOCATION_MAX) return "too_long";
  return null;
}

/** p_data de agenda_routine_save: sem horário não há duração; sem formato não há confirmação; o responsável não entra
 *  de novo como participante. */
export function routineSaveArg(v: RoutineFormValues): Record<string, unknown> {
  const time = v.startTime && ROUTINE_TIMES.includes(v.startTime) ? v.startTime : "";
  const owner = v.ownerId || "";
  return {
    title: v.title.trim(),
    focus: v.focus.trim(),
    expected_output: v.expectedOutput.trim(),
    weekday: v.weekday,
    start_time: time,
    duration_min: time ? (v.durationMin ?? 60) : "",
    mode: v.mode || "",
    mode_confirmed: v.mode ? v.modeConfirmed : false,
    location: v.location.trim(),
    owner_id: owner,
    participant_ids: [...new Set(v.participantIds)].filter((id) => id && id !== owner).slice(0, ROUTINE_PARTICIPANTS_MAX),
    reminder: v.reminder,
  };
}

export type OccurrenceFormValues = { startTime: string; durationMin: number | null; mode: RoutineMode | ""; location: string };

/** Valores iniciais para mudar uma data: o que ela tem hoje. */
export function occurrenceFormValues(o: Pick<RoutineOccurrence, "allDay" | "startsAt" | "endsAt" | "mode" | "location" | "timezone">): OccurrenceFormValues {
  const times = occurrenceTimes(o, o.timezone);
  return { startTime: times?.start ?? "", durationMin: times ? times.minutes || 60 : null, mode: o.mode ?? "", location: o.location };
}

/** p_data de agenda_routine_occurrence_save para mudar horário, local ou formato de uma data. */
export function occurrenceSaveArg(v: OccurrenceFormValues): Record<string, unknown> {
  const time = v.startTime && ROUTINE_TIMES.includes(v.startTime) ? v.startTime : "";
  return { start_time: time, duration_min: time ? (v.durationMin ?? 60) : "", mode: v.mode || "", location: v.location.trim() };
}

export type MinutesActionInput = { id: string | null; title: string; ownerId: string; dueOn: string; done: boolean };

export type MinutesError = "action_title" | "too_many" | "too_long";

export function validateMinutes(decisions: string, actions: MinutesActionInput[]): MinutesError | null {
  if (decisions.trim().length > MINUTES_DECISIONS_MAX) return "too_long";
  if (actions.length > MINUTES_ACTIONS_MAX) return "too_many";
  for (const a of actions) {
    const t = a.title.trim();
    if (t.length < 2 || t.length > ACTION_TITLE_MAX) return "action_title";
  }
  return null;
}

/** p_data de agenda_routine_minutes_save (a ordem da lista é a ordem dos encaminhamentos). */
export function minutesSaveArg(decisions: string, actions: MinutesActionInput[]): Record<string, unknown> {
  return {
    decisions: decisions.trim(),
    actions: actions.map((a) => ({
      ...(a.id ? { id: a.id } : {}),
      title: a.title.trim(),
      owner_id: a.ownerId || "",
      due_on: DAY.test(a.dueOn) ? a.dueOn : "",
      status: a.done ? "done" : "pending",
    })),
  };
}
