import { readFileSync } from "node:fs";
import path from "node:path";
import IntlMessageFormat from "intl-messageformat";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Rotina semanal da agenda (0151; Roadmap Belgos + Groscove v2, Fase 4: A9 e seção 3). Leitura do JSON do banco, datas
// e horários, o que vai ao banco (rotina, data, ata), os rótulos da tela, as ações do servidor e a paridade com a
// migração (modelo de segunda a sexta, limites, erros e avisos). Os cenários de permissão estão em
// supabase/tests/rls_scenarios.sql (S151).

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const scheduled = vi.fn();
vi.mock("@/lib/push/schedule", () => ({ schedulePushDispatch: () => scheduled() }));
const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
const requireAgency = vi.fn();
vi.mock("@/lib/agency/server", () => ({ requireAgency: (min: string) => requireAgency(min) }));
const loadGroupProject = vi.fn();
vi.mock("@/lib/group-projects/queries", () => ({ loadGroupProject: (n: number) => loadGroupProject(n) }));
// traduções de verdade (pt-BR), para conferir o texto que a pessoa lê
vi.mock("next-intl/server", () => ({
  getLocale: async () => "pt-BR",
  getTranslations: async (ns: string) => translator("pt-BR", ns),
}));

import { revalidatePath } from "next/cache";
import {
  applyRoutineTemplateAction,
  routineActionToPlanAction,
  routinePlanStepsAction,
  saveMinutesAction,
  saveOccurrenceAction,
  saveRoutineAction,
  setRoutineActionStatusAction,
} from "@/lib/agenda-routine/actions";
import { dayLabel, modeLabel, personLabel, timeLabel } from "@/components/agenda-routine/labels";
import { INBOX_KINDS, INBOX_TOKENS, WORK_PUSH_KINDS, inboxKindWorkPushes, inboxParams, inboxValues } from "@/lib/inbox/kinds";
import {
  ACTION_TITLE_MAX,
  MINUTES_ACTIONS_MAX,
  MINUTES_DECISIONS_MAX,
  PLAN_NOTE_MAX,
  ROUTINE_DURATIONS,
  ROUTINE_ERRORS,
  ROUTINE_FOCUS_MAX,
  ROUTINE_LOCATION_MAX,
  ROUTINE_MODES,
  ROUTINE_OUTPUT_MAX,
  ROUTINE_PARTICIPANTS_MAX,
  ROUTINE_REASON_MAX,
  ROUTINE_REMINDERS,
  ROUTINE_STATUSES,
  ROUTINE_TEMPLATE_KEYS,
  ROUTINE_TIMES,
  ROUTINE_TITLE_MAX,
  WEEKDAY_KEYS,
  addDays,
  addMinutes,
  isRoutineEventKey,
  isTentativeMode,
  isoWeekday,
  minutesSaveArg,
  mondayOf,
  occurrenceFormValues,
  occurrenceSaveArg,
  occurrenceState,
  occurrenceTimes,
  parseWeekParam,
  routineErrorCode,
  routineFormValues,
  routineSaveArg,
  toRoutineAction,
  toRoutineOccurrence,
  toRoutineWeek,
  validateMinutes,
  validateRoutineForm,
  weekdayKey,
  zonedTime,
  type MinutesActionInput,
  type Routine,
  type RoutineFormValues,
  type RoutineOccurrenceSummary,
} from "@/lib/agenda-routine/model";

const LOCALES = ["pt-BR", "en", "es"] as const;
type Messages = Record<string, unknown>;
const msgs = (locale: string, ns: string): Messages => JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8"));
const SQL = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0151_rotina_semanal.sql"), "utf8");
// 0155: a sugestão de horários da Groscove (decisão de 18/12/2026), que também tira a Belgos da pauta da segunda
const SUGGEST_SQL = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0155_rotina_sugestao_groscove.sql"), "utf8");
const TZ = "America/Sao_Paulo";

function lookup(tree: Messages, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Messages)[part] : undefined), tree);
}

/** Tradutor com os textos de verdade: "routine.errors" → t("not_yet"). Chave que não existe quebra o teste. */
function translator(locale: string, ns: string) {
  const [file, ...rest] = ns.split(".");
  const root = msgs(locale, file);
  const base = rest.length > 0 ? lookup(root, rest.join(".")) : root;
  return (key: string, values?: Record<string, string | number>) => {
    const text = lookup(base as Messages, key);
    if (typeof text !== "string") throw new Error(`sem texto: ${ns}.${key}`);
    return String(new IntlMessageFormat(text, locale).format(values));
  };
}

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const R1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const S1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const P1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const routineRow = (patch: Record<string, unknown> = {}) => ({
  id: R1,
  title: "Planejamento geral",
  focus: "Revisar prioridades",
  expected_output: "Planejamento semanal",
  weekday: 1,
  start_time: "09:00",
  duration_min: 90,
  mode: "in_person",
  mode_confirmed: false,
  location: "Sala 1",
  owner: { id: U1, name: "Ana", active: true },
  participants: [
    { id: U2, name: "Bruno", active: true },
    { id: U3, name: "Carla", active: false },
  ],
  reminder: "day_before",
  status: "active",
  template_key: "mon_planning",
  ...patch,
});

const actionRow = (patch: Record<string, unknown> = {}) => ({
  id: A1,
  title: "Mandar o briefing à Belgos",
  owner: { id: U2, name: "Bruno", active: true },
  due_on: "2026-12-23",
  status: "pending",
  late: false,
  event_id: E1,
  on: "2026-12-21",
  routine_id: R1,
  routine: "Planejamento geral",
  position: 1,
  plan: null,
  ...patch,
});

const summary = (patch: Partial<RoutineOccurrenceSummary> = {}): RoutineOccurrenceSummary => ({
  id: E1,
  on: "2026-12-21",
  startsAt: "2026-12-21T12:00:00.000Z",
  endsAt: "2026-12-21T13:30:00.000Z",
  allDay: false,
  status: "published",
  cancelReason: "",
  custom: false,
  mode: "in_person",
  location: "Sala 1",
  minutes: null,
  ...patch,
});

const formValues = (patch: Partial<RoutineFormValues> = {}): RoutineFormValues => ({
  title: "Planejamento geral",
  focus: "",
  expectedOutput: "",
  weekday: 1,
  startTime: "",
  durationMin: null,
  mode: "",
  modeConfirmed: false,
  location: "",
  ownerId: "",
  participantIds: [],
  reminder: "same_day",
  ...patch,
});

const action = (patch: Partial<MinutesActionInput> = {}): MinutesActionInput => ({ id: null, title: "Revisar contrato", ownerId: "", dueOn: "", done: false, ...patch });

describe("rotina: leitura do banco", () => {
  it("semana sem hoje ou sem segunda é recusada", () => {
    expect(toRoutineWeek(null)).toBeNull();
    expect(toRoutineWeek({ today: "2026-12-18" })).toBeNull();
    expect(toRoutineWeek({ week: "2026-12-14" })).toBeNull();
  });

  it("lê a semana em camelCase: rotinas com datas e ata, trabalho, atrasados, contagem e equipe", () => {
    const week = toRoutineWeek({
      today: "2026-12-18",
      week: "2026-12-14",
      timezone: TZ,
      can_edit: true,
      plan: true,
      routines: [
        {
          ...routineRow(),
          occurrences: [
            {
              id: E1,
              on: "2026-12-14",
              starts_at: "2026-12-14T12:00:00+00:00",
              ends_at: "2026-12-14T13:30:00+00:00",
              all_day: false,
              status: "published",
              cancel_reason: "",
              custom: true,
              mode: "remote",
              location: "",
              minutes: { id: "m1", decisions: true, actions_total: 3, actions_done: 1 },
            },
            { id: "sem-data", on: "x" },
          ],
        },
        { ...routineRow({ id: "rotina-sem-dia", weekday: 9 }), occurrences: [] },
      ],
      work: [actionRow(), { id: "sem-evento" }],
      backlog: [actionRow({ id: "a2", late: true, due_on: "2026-12-10", plan: { step_id: S1, project_number: 7, project: "Marca X", stage: 2, position: 3, step: "Roteiro", status: "doing", partner: "Belgos", partner_owner: "Dani" } })],
      counts: { planned: 4, done: "2", pending: 2, late: 1 },
      members: [{ id: U1, name: "Ana", role: "admin" }, { id: U2, role: "staff" }, { name: "sem id" }],
    });
    expect(week).not.toBeNull();
    expect(week?.canEdit).toBe(true);
    expect(week?.plan).toBe(true);
    expect(week?.routines).toHaveLength(1);
    const r = week!.routines[0];
    expect(r).toMatchObject({ id: R1, weekday: 1, startTime: "09:00", durationMin: 90, mode: "in_person", modeConfirmed: false, reminder: "day_before", templateKey: "mon_planning" });
    expect(r.participants.map((p) => [p.name, p.active])).toEqual([
      ["Bruno", true],
      ["Carla", false],
    ]);
    expect(r.occurrences).toHaveLength(1);
    expect(r.occurrences[0]).toMatchObject({ on: "2026-12-14", custom: true, mode: "remote", minutes: { id: "m1", decisions: true, actionsTotal: 3, actionsDone: 1 } });
    expect(week?.work.map((a) => a.id)).toEqual([A1]);
    expect(week?.backlog[0]).toMatchObject({ late: true, dueOn: "2026-12-10", plan: { stepId: S1, projectNumber: 7, stage: 2, position: 3, status: "doing", partner: "Belgos", partnerOwner: "Dani" } });
    expect(week?.counts).toEqual({ planned: 4, done: 2, pending: 2, late: 1 });
    expect(week?.members).toEqual([
      { id: U1, name: "Ana", role: "admin" },
      { id: U2, name: "—", role: "staff" },
    ]);
  });

  it("rotina: formato sem valor não fica confirmado; horário fora do formato vira 'a definir'; o resto tem padrão", () => {
    const week = toRoutineWeek({
      today: "2026-12-18",
      week: "2026-12-14",
      routines: [{ ...routineRow({ mode: null, mode_confirmed: true, start_time: "9h", duration_min: null, reminder: "x", status: "y", template_key: "" }), occurrences: [] }],
    });
    expect(week?.timezone).toBe(TZ);
    expect(week?.routines[0]).toMatchObject({ mode: null, modeConfirmed: false, startTime: null, durationMin: null, reminder: "same_day", status: "active", templateKey: null });
  });

  it("encaminhamento: situação, prazo inválido e microetapa sem situação conhecida", () => {
    expect(toRoutineAction({ id: A1 })).toBeNull();
    expect(toRoutineAction(actionRow({ status: "doing" }))?.status).toBe("doing");
    expect(toRoutineAction(actionRow({ status: "done" }))?.status).toBe("done");
    expect(toRoutineAction(actionRow({ status: "cancelled" }))?.status).toBe("pending");
    expect(toRoutineAction(actionRow({ due_on: "amanhã" }))?.dueOn).toBeNull();
    expect(toRoutineAction(actionRow({ plan: { step_id: S1, status: "x" } }))?.plan).toMatchObject({ stepId: S1, status: "todo", partner: null, partnerOwner: null });
    expect(toRoutineAction(actionRow({ plan: { status: "done" } }))?.plan).toBeNull();
  });

  it("reunião: sem rotina não abre; ata em ordem de posição; navegação e permissões", () => {
    expect(toRoutineOccurrence({ id: E1, on: "2026-12-21", today: "2026-12-18" })).toBeNull();
    const o = toRoutineOccurrence({
      id: E1,
      on: "2026-12-21",
      today: "2026-12-18",
      starts_at: "2026-12-21T12:00:00+00:00",
      ends_at: "2026-12-21T13:30:00+00:00",
      all_day: false,
      status: "cancelled",
      cancel_reason: "Feriado",
      custom: false,
      mode: "hybrid",
      location: "",
      timezone: TZ,
      routine: routineRow(),
      prev_id: "",
      next_id: E1,
      minutes: { id: "m1", decisions: "Fechar a pauta", updated_at: "2026-12-21T14:00:00Z", updated_by: { id: U1, name: "Ana" }, actions: [actionRow({ id: "b", position: 2 }), actionRow({ id: "a", position: 1 })] },
      can_edit: true,
      can_record: false,
      can_plan: true,
      members: [{ id: U1, name: "Ana", role: "admin" }],
    });
    expect(o).toMatchObject({ status: "cancelled", cancelReason: "Feriado", mode: "hybrid", prevId: null, nextId: E1, canEdit: true, canRecord: false, canPlan: true });
    expect(o?.minutes?.decisions).toBe("Fechar a pauta");
    expect(o?.minutes?.updatedBy).toEqual({ id: U1, name: "Ana", active: true });
    expect(o?.minutes?.actions.map((a) => a.id)).toEqual(["a", "b"]);
  });
});

describe("rotina: datas e horários", () => {
  it("soma dias atravessando mês e ano; dia da semana ISO (domingo = 7); segunda da semana", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(isoWeekday("2026-12-21")).toBe(1);
    expect(isoWeekday("2026-12-20")).toBe(7);
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });

  it("?semana= aceita qualquer dia válido (vira a segunda) e recusa o resto", () => {
    expect(parseWeekParam("2026-12-18")).toBe("2026-12-14");
    expect(parseWeekParam("2026-12-20")).toBe("2026-12-14");
    expect(parseWeekParam("2026-02-30")).toBeNull();
    expect(parseWeekParam("2026-13-01")).toBeNull();
    expect(parseWeekParam("18/12/2026")).toBeNull();
    expect(parseWeekParam("")).toBeNull();
    expect(parseWeekParam(undefined)).toBeNull();
  });

  it("chave do dia da semana fica entre segunda e domingo", () => {
    expect(weekdayKey(1)).toBe("mon");
    expect(weekdayKey(7)).toBe("sun");
    expect(weekdayKey(0)).toBe("mon");
    expect(weekdayKey(12)).toBe("sun");
    expect(WEEKDAY_KEYS).toHaveLength(7);
  });

  it("horários de 15 em 15 minutos; somar minutos dá a volta na meia-noite", () => {
    expect(ROUTINE_TIMES).toHaveLength(96);
    expect(ROUTINE_TIMES[0]).toBe("00:00");
    expect(ROUTINE_TIMES[37]).toBe("09:15");
    expect(ROUTINE_TIMES.at(-1)).toBe("23:45");
    expect(addMinutes("09:00", 90)).toBe("10:30");
    expect(addMinutes("23:30", 45)).toBe("00:15");
  });

  it("hora local no fuso da Indústria; data sem horário não tem hora", () => {
    expect(zonedTime("2026-12-21T12:00:00Z", TZ)).toBe("09:00");
    expect(zonedTime("x", TZ)).toBeNull();
    expect(occurrenceTimes({ allDay: false, startsAt: "2026-12-21T12:00:00Z", endsAt: "2026-12-21T13:30:00Z" }, TZ)).toEqual({ start: "09:00", end: "10:30", minutes: 90 });
    expect(occurrenceTimes({ allDay: true, startsAt: "2026-12-21T03:00:00Z", endsAt: "2026-12-22T03:00:00Z" }, TZ)).toBeNull();
  });

  it("evento da agenda é data da rotina só com a chave routine:<rotina>:<data>", () => {
    expect(isRoutineEventKey(`routine:${R1}:2026-12-21`)).toBe(true);
    expect(isRoutineEventKey(`deal:${R1}`)).toBe(false);
    expect(isRoutineEventKey(`routine:${R1}`)).toBe(false);
    expect(isRoutineEventKey(null)).toBe(false);
    expect(isRoutineEventKey(undefined)).toBe(false);
  });
});

describe("rotina: formato previsto e situação da data", () => {
  it("formato é previsto enquanto ninguém confirma; a data que mudou de formato já está decidida", () => {
    const friday = { mode: "in_person" as const, modeConfirmed: false };
    expect(isTentativeMode("in_person", friday)).toBe(true);
    expect(isTentativeMode("remote", friday)).toBe(false);
    expect(isTentativeMode(null, friday)).toBe(false);
    expect(isTentativeMode("in_person", { mode: "in_person", modeConfirmed: true })).toBe(false);
  });

  it("cancelada > ata registrada > hoje > agendada > sem ata", () => {
    const today = "2026-12-18";
    expect(occurrenceState(summary({ status: "cancelled", minutes: { id: "m", decisions: true, actionsTotal: 0, actionsDone: 0 } }), today)).toBe("cancelled");
    expect(occurrenceState(summary({ on: "2026-12-14", minutes: { id: "m", decisions: false, actionsTotal: 1, actionsDone: 0 } }), today)).toBe("recorded");
    expect(occurrenceState(summary({ on: today }), today)).toBe("today");
    expect(occurrenceState(summary({ on: "2026-12-21" }), today)).toBe("upcoming");
    expect(occurrenceState(summary({ on: "2026-12-14" }), today)).toBe("missing");
  });
});

describe("rotina: o que vai ao banco", () => {
  const routine: Routine = {
    id: R1,
    title: "Força-tarefa",
    focus: "Materiais",
    expectedOutput: "Enviados",
    weekday: 5,
    startTime: "14:00",
    durationMin: null,
    mode: "in_person",
    modeConfirmed: false,
    location: "",
    owner: { id: U1, name: "Ana", active: false },
    participants: [
      { id: U2, name: "Bruno", active: true },
      { id: U3, name: "Carla", active: false },
    ],
    reminder: "same_day",
    status: "active",
    templateKey: "fri_materials",
  };

  it("valores do editor: nova rotina no dia escolhido; quem saiu da equipe fica de fora; horário sem duração = 1 h", () => {
    expect(routineFormValues(null, { weekday: 3 })).toMatchObject({ weekday: 3, startTime: "", durationMin: null, mode: "", ownerId: "", participantIds: [], reminder: "same_day" });
    expect(routineFormValues(routine)).toMatchObject({ weekday: 5, startTime: "14:00", durationMin: 60, mode: "in_person", modeConfirmed: false, ownerId: "", participantIds: [U2] });
    expect(routineFormValues({ ...routine, startTime: null }).durationMin).toBeNull();
  });

  it("confere nome, dia, duração, participantes e tamanho dos textos", () => {
    expect(validateRoutineForm(formValues())).toBeNull();
    expect(validateRoutineForm(formValues({ title: " a " }))).toBe("title");
    expect(validateRoutineForm(formValues({ title: "x".repeat(ROUTINE_TITLE_MAX + 1) }))).toBe("title");
    expect(validateRoutineForm(formValues({ weekday: 8 }))).toBe("weekday");
    expect(validateRoutineForm(formValues({ startTime: "09:00", durationMin: 10 }))).toBe("duration");
    expect(validateRoutineForm(formValues({ startTime: "", durationMin: 10 }))).toBeNull();
    expect(validateRoutineForm(formValues({ participantIds: Array.from({ length: ROUTINE_PARTICIPANTS_MAX + 1 }, (_, i) => `p${i}`) }))).toBe("participants");
    expect(validateRoutineForm(formValues({ focus: "x".repeat(ROUTINE_FOCUS_MAX + 1) }))).toBe("too_long");
    expect(validateRoutineForm(formValues({ location: "x".repeat(ROUTINE_LOCATION_MAX + 1) }))).toBe("too_long");
  });

  it("p_data da rotina: sem horário não há duração; sem formato não há confirmação; o responsável não repete como participante", () => {
    expect(routineSaveArg(formValues({ title: "  Financeiro ", durationMin: 90, mode: "", modeConfirmed: true }))).toMatchObject({
      title: "Financeiro",
      start_time: "",
      duration_min: "",
      mode: "",
      mode_confirmed: false,
    });
    expect(routineSaveArg(formValues({ startTime: "09:07", durationMin: 30 }))).toMatchObject({ start_time: "", duration_min: "" });
    expect(routineSaveArg(formValues({ startTime: "09:15", durationMin: null, mode: "remote", modeConfirmed: true }))).toMatchObject({ start_time: "09:15", duration_min: 60, mode: "remote", mode_confirmed: true });
    const many = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    const arg = routineSaveArg(formValues({ ownerId: U1, participantIds: [U2, U1, U2, ...many] }));
    expect(arg.owner_id).toBe(U1);
    expect((arg.participant_ids as string[])[0]).toBe(U2);
    expect(arg.participant_ids).not.toContain(U1);
    expect(arg.participant_ids).toHaveLength(ROUTINE_PARTICIPANTS_MAX);
  });

  it("mudar uma data: começa do que ela tem hoje e manda horário, duração, formato e local", () => {
    expect(occurrenceFormValues({ allDay: true, startsAt: "2026-12-21T03:00:00Z", endsAt: "2026-12-22T03:00:00Z", mode: null, location: "", timezone: TZ })).toEqual({ startTime: "", durationMin: null, mode: "", location: "" });
    expect(occurrenceFormValues({ allDay: false, startsAt: "2026-12-21T12:00:00Z", endsAt: "2026-12-21T12:45:00Z", mode: "remote", location: "Meet", timezone: TZ })).toEqual({ startTime: "09:00", durationMin: 45, mode: "remote", location: "Meet" });
    expect(occurrenceSaveArg({ startTime: "", durationMin: 45, mode: "", location: " Sala 2 " })).toEqual({ start_time: "", duration_min: "", mode: "", location: "Sala 2" });
    expect(occurrenceSaveArg({ startTime: "10:30", durationMin: null, mode: "hybrid", location: "" })).toEqual({ start_time: "10:30", duration_min: 60, mode: "hybrid", location: "" });
  });

  it("ata: decisões até 4.000, até 20 encaminhamentos de 2 a 200 letras; a ordem da lista é a ordem do banco", () => {
    expect(validateMinutes("", [])).toBeNull();
    expect(validateMinutes("x".repeat(MINUTES_DECISIONS_MAX + 1), [])).toBe("too_long");
    expect(validateMinutes("", Array.from({ length: MINUTES_ACTIONS_MAX + 1 }, () => action()))).toBe("too_many");
    expect(validateMinutes("", [action({ title: " a " })])).toBe("action_title");
    expect(validateMinutes("", [action({ title: "x".repeat(ACTION_TITLE_MAX + 1) })])).toBe("action_title");
    expect(minutesSaveArg("  Decidido  ", [action({ id: A1, title: " Briefing ", ownerId: U2, dueOn: "2026-12-23", done: true }), action({ dueOn: "23/12" })])).toEqual({
      decisions: "Decidido",
      actions: [
        { id: A1, title: "Briefing", owner_id: U2, due_on: "2026-12-23", status: "done" },
        { title: "Revisar contrato", owner_id: "", due_on: "", status: "pending" },
      ],
    });
  });

  it("erro do banco vira código da rotina; o resto fica com os erros da Indústria", () => {
    expect(routineErrorCode(new Error("linked_to_plan"))).toBe("linked_to_plan");
    expect(routineErrorCode({ message: "not_yet", code: "P0001" })).toBe("not_yet");
    expect(routineErrorCode("rate_limited")).toBe("rate_limited");
    expect(routineErrorCode({ message: "forbidden" })).toBeNull();
    expect(routineErrorCode(null)).toBeNull();
  });
});

describe("rotina: rótulos da tela (textos de verdade)", () => {
  const t = translator("pt-BR", "routine");

  it("dia com data curta; horário da data, o da rotina ou 'a definir'", () => {
    expect(dayLabel(t, "2026-12-21", 1, "pt-BR")).toBe("Segunda, 21/12");
    expect(timeLabel(t, { allDay: false, startsAt: "2026-12-21T12:00:00Z", endsAt: "2026-12-21T13:30:00Z" }, { startTime: null, durationMin: null }, TZ)).toBe("09:00–10:30");
    expect(timeLabel(t, { allDay: true, startsAt: "2026-12-21T03:00:00Z", endsAt: "2026-12-22T03:00:00Z" }, { startTime: "09:00", durationMin: 60 }, TZ)).toBe("Horário a definir");
    expect(timeLabel(t, null, { startTime: "23:30", durationMin: 60 }, TZ)).toBe("23:30–00:30");
    expect(timeLabel(t, null, { startTime: null, durationMin: null }, TZ)).toBe("Horário a definir");
  });

  it("formato previsto aparece como tal até a confirmação (B5)", () => {
    expect(modeLabel(t, "in_person", { mode: "in_person", modeConfirmed: false })).toBe("Presencial (previsto)");
    expect(modeLabel(t, "in_person", { mode: "in_person", modeConfirmed: true })).toBe("Presencial");
    expect(modeLabel(t, "remote", { mode: "in_person", modeConfirmed: false })).toBe("Remota");
    expect(modeLabel(t, null, { mode: null, modeConfirmed: false })).toBe("Formato a definir");
  });

  it("quem saiu da equipe aparece marcado; ninguém = texto de vazio", () => {
    expect(personLabel(t, { name: "Ana", active: true }, "—")).toBe("Ana");
    expect(personLabel(t, { name: "Carla", active: false }, "—")).toBe("Carla (saiu da equipe)");
    expect(personLabel(t, null, "Responsável a definir")).toBe("Responsável a definir");
  });
});

describe("rotina: ações do servidor", () => {
  beforeEach(() => {
    rpc.mockReset();
    requireAgency.mockReset();
    loadGroupProject.mockReset();
    scheduled.mockReset();
    vi.mocked(revalidatePath).mockReset();
    requireAgency.mockResolvedValue({ agency: { id: P1 } });
  });

  it("criar a rotina: Gestor+, na própria Indústria, com o p_data montado; avisa por push logo depois", async () => {
    rpc.mockResolvedValue({ data: R1, error: null });
    const res = await saveRoutineAction({ id: null, values: formValues({ ownerId: U1, participantIds: [U1, U2] }) });
    expect(res).toEqual({ ok: true, message: translator("pt-BR", "routine.done")("created"), id: R1 });
    expect(requireAgency).toHaveBeenCalledWith("manager");
    expect(rpc).toHaveBeenCalledWith("agenda_routine_save", { p_agency: P1, p_id: null, p_data: expect.objectContaining({ owner_id: U1, participant_ids: [U2] }) });
    expect(revalidatePath).toHaveBeenCalledWith("/agencia/agenda/rotina", "layout");
    expect(scheduled).toHaveBeenCalledTimes(1);
  });

  it("entrada inválida não chega ao banco nem pede login", async () => {
    const res = await saveRoutineAction({ id: null, values: formValues({ title: "x" }) });
    expect(res.ok).toBe(false);
    expect(requireAgency).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("erro próprio da rotina tem texto próprio; os outros, o da Indústria", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "rate_limited", code: "P0001" } });
    expect(await saveRoutineAction({ id: null, values: formValues() })).toEqual({ ok: false, error: translator("pt-BR", "routine.errors")("rate_limited") });
    rpc.mockResolvedValue({ data: null, error: { message: "forbidden", code: "42501" } });
    const other = await saveRoutineAction({ id: R1, values: formValues() });
    expect(other.ok).toBe(false);
    expect(scheduled).not.toHaveBeenCalled();
  });

  it("modelo de segunda a sexta: 5 itens na ordem das chaves, com os textos do idioma de quem cria", async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    const res = await applyRoutineTemplateAction();
    expect(res).toMatchObject({ ok: true });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("agenda_routine_template_apply");
    expect(args.p_agency).toBe(P1);
    const tr = translator("pt-BR", "routine.template");
    expect(args.p_items).toEqual(ROUTINE_TEMPLATE_KEYS.map((k) => ({ title: tr(`${k}.title`), focus: tr(`${k}.focus`), expected_output: tr(`${k}.output`) })));
    rpc.mockResolvedValue({ data: 0, error: null });
    expect(await applyRoutineTemplateAction()).toEqual({ ok: true, message: translator("pt-BR", "routine.done")("templateNone") });
  });

  it("uma data: mudar, cancelar (motivo aparado), desfazer e voltar ao padrão — qualquer pessoa da equipe chega ao banco, que decide", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await saveOccurrenceAction({ eventId: E1, change: { kind: "details", startTime: "10:00", durationMin: 30, mode: "remote", location: "" } });
    await saveOccurrenceAction({ eventId: E1, change: { kind: "cancel", reason: "  Feriado " } });
    await saveOccurrenceAction({ eventId: E1, change: { kind: "uncancel" } });
    await saveOccurrenceAction({ eventId: E1, change: { kind: "reset" } });
    expect(requireAgency).toHaveBeenCalledWith("staff");
    expect(rpc.mock.calls.map((c) => c[1].p_data)).toEqual([
      { start_time: "10:00", duration_min: 30, mode: "remote", location: "" },
      { cancel: true, reason: "Feriado" },
      { cancel: false },
      { reset: "true" },
    ]);
  });

  it("ata e encaminhamento: a ata vai inteira; marcar feito manda done/pending", async () => {
    rpc.mockResolvedValue({ data: "m1", error: null });
    expect(await saveMinutesAction({ eventId: E1, decisions: "ok", actions: [action({ id: A1 })] })).toMatchObject({ ok: true, id: "m1" });
    expect(rpc).toHaveBeenLastCalledWith("agenda_routine_minutes_save", { p_event: E1, p_data: { decisions: "ok", actions: [{ id: A1, title: "Revisar contrato", owner_id: "", due_on: "", status: "pending" }] } });
    rpc.mockResolvedValue({ data: null, error: { message: "not_yet" } });
    expect(await saveMinutesAction({ eventId: E1, decisions: "", actions: [] })).toEqual({ ok: false, error: "A ata abre no dia da reunião." });
    rpc.mockResolvedValue({ data: null, error: null });
    await setRoutineActionStatusAction({ actionId: A1, done: true });
    expect(rpc).toHaveBeenLastCalledWith("agenda_routine_action_set", { p_action: A1, p_status: "done" });
  });

  it("levar ao plano: microetapas do projeto (parceira cai na do projeto) e comentário com a origem", async () => {
    loadGroupProject.mockResolvedValue({
      canEdit: true,
      partnerId: "parceira-do-projeto",
      partnerOwnerId: "dono-da-parceira",
      steps: [
        { id: S1, stage: 1, position: 1, title: "Briefing", status: "todo", owner_id: U1, partner_id: null, partner_owner_id: null, due_on: null },
        { id: null, stage: 1, position: 2, title: "Sem linha", status: "todo", owner_id: null, partner_id: null, partner_owner_id: null, due_on: null },
        { id: "s2", stage: 2, position: 1, title: "Roteiro", status: "doing", owner_id: null, partner_id: "outra", partner_owner_id: null, due_on: "2026-12-30" },
      ],
    });
    const steps = await routinePlanStepsAction(7);
    expect(steps.ok && steps.steps.map((s) => [s.id, s.partnerId, s.partnerOwnerId])).toEqual([
      [S1, "parceira-do-projeto", "dono-da-parceira"],
      ["s2", "outra", null],
    ]);
    loadGroupProject.mockResolvedValue({ canEdit: false, steps: [] });
    expect((await routinePlanStepsAction(7)).ok).toBe(false);
    expect((await routinePlanStepsAction(0)).ok).toBe(false);

    rpc.mockResolvedValue({ data: null, error: null });
    const res = await routineActionToPlanAction({
      actionId: A1,
      stepId: S1,
      projectNumber: 7,
      ownerId: U1,
      partnerId: "",
      partnerOwnerId: U2,
      dueOn: "2026-12-30",
      note: "  Ver anexo ",
      source: { action: "Mandar o briefing", routine: "Planejamento geral", on: "2026-12-21" },
    });
    expect(res).toMatchObject({ ok: true });
    expect(requireAgency).toHaveBeenLastCalledWith("manager");
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("agenda_routine_action_to_plan");
    // sem parceira não vai responsável da parceira
    expect(args.p_data).toEqual({ owner_id: U1, partner_id: "", partner_owner_id: "", due_on: "2026-12-30" });
    expect(args.p_note).toContain("Mandar o briefing");
    expect(args.p_note).toContain("Planejamento geral");
    expect(args.p_note).toContain("21/12/2026");
    expect(args.p_note.endsWith("\n\nVer anexo")).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/agencia/plano-de-projetos/7");
    expect(revalidatePath).toHaveBeenCalledWith("/projetos/plano/7");
  });
});

describe("rotina: o banco e o site falam da mesma coisa", () => {
  const sqlList = (pattern: RegExp): string[] => {
    const m = pattern.exec(SQL);
    if (!m) throw new Error(`não achei ${pattern}`);
    return [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
  };

  it("formatos, lembretes, situações e chaves do modelo são os da 0151", () => {
    expect(sqlList(/agenda_routines_mode_check check \(mode is null or mode in \(([^)]*)\)\)/)).toEqual([...ROUTINE_MODES]);
    expect(sqlList(/agenda_routines_reminder_check check \(reminder in \(([^)]*)\)\)/)).toEqual([...ROUTINE_REMINDERS]);
    expect(sqlList(/agenda_routines_status_check check \(status in \(([^)]*)\)\)/)).toEqual([...ROUTINE_STATUSES]);
    expect(sqlList(/v_keys text\[\] := array\[([^\]]*)\]/)).toEqual([...ROUTINE_TEMPLATE_KEYS]);
  });

  it("limites do site = limites do banco", () => {
    expect(SQL).toContain(`char_length(btrim(title)) between 2 and ${ROUTINE_TITLE_MAX}`);
    expect(SQL).toContain(`char_length(focus) <= ${ROUTINE_FOCUS_MAX}`);
    expect(SQL).toContain(`char_length(expected_output) <= ${ROUTINE_OUTPUT_MAX}`);
    expect(SQL).toContain(`char_length(location) <= ${ROUTINE_LOCATION_MAX}`);
    expect(SQL).toContain(`cardinality(participant_ids) <= ${ROUTINE_PARTICIPANTS_MAX}`);
    expect(SQL).toContain(`char_length(v_reason) > ${ROUTINE_REASON_MAX}`);
    expect(SQL).toContain(`char_length(v_decisions) > ${MINUTES_DECISIONS_MAX}`);
    expect(SQL).toContain(`jsonb_array_length(v_actions) > ${MINUTES_ACTIONS_MAX}`);
    expect(SQL).toContain(`char_length(v_title) not between 2 and ${ACTION_TITLE_MAX}`);
    expect(SQL).toContain(`char_length(v_note) > ${PLAN_NOTE_MAX}`);
    expect(SQL).toContain("duration_min between 15 and 720");
    expect(ROUTINE_DURATIONS.every((d) => d >= 15 && d <= 720)).toBe(true);
  });

  it("todo erro próprio da rotina existe na 0151 e tem texto nos três idiomas", () => {
    for (const code of ROUTINE_ERRORS) {
      expect(SQL, code).toContain(`raise exception '${code}'`);
      for (const locale of LOCALES) expect(lookup(msgs(locale, "routine"), `errors.${code}`), `${locale} ${code}`).toEqual(expect.any(String));
    }
  });

  it("D10: o modelo em pt-BR é o que a Groscove tem (0151, com a pauta da segunda da 0155), e cabe nos limites em todos os idiomas", () => {
    const seed = SQL.slice(SQL.indexOf("-- 13) a rotina da Groscove"), SQL.indexOf("-- 14) permissões"));
    const rows = [...seed.matchAll(/jsonb_build_object\('title', '([^']*)',\s*'focus', '([^']*)',\s*'expected_output', '([^']*)'\)/g)].map((m) => ({ title: m[1], focus: m[2], output: m[3] }));
    expect(rows).toHaveLength(ROUTINE_TEMPLATE_KEYS.length);
    // a 0155 troca a pauta da segunda só quando ela é a da 0151 (o texto com a Belgos)
    const oldFocus = SUGGEST_SQL.match(/v_old_focus constant text := '([^']*)'/)?.[1];
    const newFocus = SUGGEST_SQL.match(/v_new_focus constant text := '([^']*)'/)?.[1];
    expect(oldFocus).toBe(rows[0].focus);
    expect(newFocus).toEqual(expect.any(String));
    const groscove = rows.map((r, i) => (i === 0 ? { ...r, focus: newFocus } : r));
    const pt = msgs("pt-BR", "routine");
    ROUTINE_TEMPLATE_KEYS.forEach((key, i) => expect(lookup(pt, `template.${key}`), key).toEqual(groscove[i]));
    // a pauta das reuniões não cita a Belgos em nenhum idioma (decisão de 18/12/2026: as reuniões são da equipe da Indústria)
    for (const locale of LOCALES) expect(JSON.stringify(lookup(msgs(locale, "routine"), "template")), locale).not.toMatch(/belgos/i);
    // sem horário nem local inventados: só o formato das segundas e sextas, como previsto (B5)
    expect(SQL).toContain("case when i in (1, 5) then 'in_person' end, false, v_keys[i]");
    for (const locale of LOCALES) {
      for (const key of ROUTINE_TEMPLATE_KEYS) {
        const tpl = lookup(msgs(locale, "routine"), `template.${key}`) as { title: string; focus: string; output: string };
        expect(tpl.title.trim().length, `${locale} ${key}`).toBeGreaterThanOrEqual(2);
        expect(tpl.title.length).toBeLessThanOrEqual(ROUTINE_TITLE_MAX);
        expect(tpl.focus.length).toBeLessThanOrEqual(ROUTINE_FOCUS_MAX);
        expect(tpl.output.length).toBeLessThanOrEqual(ROUTINE_OUTPUT_MAX);
      }
    }
  });

  it("avisos da rotina: estão no banco, no sino e no push de trabalho, com texto nos três idiomas", () => {
    const kinds = ["routine_added", "routine_changed", "routine_reminder", "routine_action", "routine_action_due"] as const;
    const check = SQL.slice(SQL.indexOf("inbox_notifications_kind_check check (kind in ("), SQL.indexOf("inbox_notifications_entity_check"));
    for (const kind of kinds) {
      expect(INBOX_KINDS, kind).toContain(kind);
      expect(WORK_PUSH_KINDS, kind).toContain(kind);
      expect(inboxKindWorkPushes(kind)).toBe(true);
      expect(check, kind).toContain(`'${kind}'`);
      for (const locale of LOCALES) {
        const text = lookup(msgs(locale, "inbox"), `kinds.${kind}`) as { title?: string; body?: string };
        expect(text?.title, `${locale} ${kind}`).toEqual(expect.any(String));
        expect(text?.body, `${locale} ${kind}`).toEqual(expect.any(String));
      }
    }
    for (const token of ["weekday", "time", "when", "mode", "tentative", "location", "due", "state"]) expect(INBOX_TOKENS).toContain(token);
  });

  it("lembrete diz 'previsto' quando o formato ainda não foi confirmado, e nunca cai na chave", () => {
    const body = (params: Record<string, unknown>, locale = "pt-BR") => {
      const text = (lookup(msgs(locale, "inbox"), "kinds.routine_reminder.body") as string) ?? "";
      return String(new IntlMessageFormat(text, locale).format(inboxValues(inboxParams(params))));
    };
    const base = { title: "Força-tarefa", weekday: "fri", time: "none", scope: "routine", date: "none", when: "today", location: "none" };
    expect(body({ ...base, mode: "in_person", tentative: "yes" })).toBe("Horário a definir · presencial (previsto). Pauta e ata na rotina da agenda.");
    expect(body({ ...base, mode: "in_person", tentative: "no", time: "09:00", location: "Sala 1" })).toBe("Às 09:00 · presencial · Sala 1. Pauta e ata na rotina da agenda.");
    expect(body({ ...base, mode: "none", tentative: "no" })).toBe("Horário a definir. Pauta e ata na rotina da agenda.");
    for (const locale of LOCALES) expect(body({ ...base, mode: "hybrid", tentative: "yes" }, locale)).not.toMatch(/\{|\}/);
  });
});
