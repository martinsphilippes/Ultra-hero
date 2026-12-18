"use server";

import { revalidatePath } from "next/cache";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireAgency } from "@/lib/agency/server";
import { loadGroupProject } from "@/lib/group-projects/queries";
import { schedulePushDispatch } from "@/lib/push/schedule";
import { createClient } from "@/lib/supabase/server";
import { formatPlainDate } from "@/i18n/format";
import type { Locale } from "@/i18n/config";
import {
  ACTION_TITLE_MAX,
  MINUTES_ACTIONS_MAX,
  MINUTES_DECISIONS_MAX,
  PLAN_NOTE_MAX,
  ROUTINE_FOCUS_MAX,
  ROUTINE_LOCATION_MAX,
  ROUTINE_MODES,
  ROUTINE_OUTPUT_MAX,
  ROUTINE_PARTICIPANTS_MAX,
  ROUTINE_REASON_MAX,
  ROUTINE_REMINDERS,
  ROUTINE_TEMPLATE_KEYS,
  ROUTINE_TITLE_MAX,
  minutesSaveArg,
  occurrenceSaveArg,
  routineErrorCode,
  routineSaveArg,
} from "./model";

// Rotina semanal da agenda (0151). Gestor+ cria e muda a rotina e aplica o modelo de segunda a sexta (D10); o
// responsável da rotina e o Gestor+ mudam ou cancelam uma data; qualquer pessoa da equipe registra a ata e marca os
// encaminhamentos; "Levar ao plano" segue a regra do Plano de projetos (Gestor+ da Groscove). O banco confere tudo de
// novo. Os avisos que a mudança gerou saem por push logo depois da resposta.

export type RoutineResult = { ok: true; message: string; id?: string } | { ok: false; error: string };

const uuid = z.uuid();
const time = z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]);
const day = z.union([z.literal(""), z.iso.date()]);
const duration = z.number().int().min(15).max(720).nullable();
const mode = z.union([z.literal(""), z.enum(ROUTINE_MODES)]);

function refresh(extra: string[] = []) {
  revalidatePath("/agencia/agenda/rotina", "layout");
  revalidatePath("/agencia/agenda");
  for (const p of extra) revalidatePath(p);
  schedulePushDispatch();
}

async function fail(error: unknown): Promise<{ ok: false; error: string }> {
  const code = routineErrorCode(error);
  if (!code) return agencyFail(error);
  const t = await getTranslations("routine.errors");
  return { ok: false, error: t(code) };
}

async function done(key: string, id?: string): Promise<RoutineResult> {
  const t = await getTranslations("routine.done");
  return { ok: true, message: t(key), ...(id ? { id } : {}) };
}

// ---------------------------------------------------------------- a rotina (Gestor+)
const routineSchema = z.object({
  id: uuid.nullable(),
  values: z.object({
    title: z.string().trim().min(2).max(ROUTINE_TITLE_MAX),
    focus: z.string().max(ROUTINE_FOCUS_MAX + 50),
    expectedOutput: z.string().max(ROUTINE_OUTPUT_MAX + 50),
    weekday: z.number().int().min(1).max(7),
    startTime: time,
    durationMin: duration,
    mode,
    modeConfirmed: z.boolean(),
    location: z.string().max(ROUTINE_LOCATION_MAX + 50),
    ownerId: z.union([z.literal(""), uuid]),
    participantIds: z.array(uuid).max(ROUTINE_PARTICIPANTS_MAX + 1),
    reminder: z.enum(ROUTINE_REMINDERS),
  }),
});

export async function saveRoutineAction(input: z.input<typeof routineSchema>): Promise<RoutineResult> {
  const parsed = routineSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  const ctx = await requireAgency("manager");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agenda_routine_save", {
      p_agency: ctx.agency.id,
      p_id: parsed.data.id,
      p_data: routineSaveArg(parsed.data.values) as never,
    });
    if (error) return fail(error);
    refresh();
    return done(parsed.data.id ? "saved" : "created", typeof data === "string" ? data : undefined);
  } catch (error) {
    return fail(error);
  }
}

const statusSchema = z.object({ id: uuid, status: z.enum(["active", "paused", "archived"]) });

export async function setRoutineStatusAction(input: z.input<typeof statusSchema>): Promise<RoutineResult> {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  await requireAgency("manager");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agenda_routine_set_status", { p_id: parsed.data.id, p_status: parsed.data.status });
    if (error) return fail(error);
    refresh();
    return done(parsed.data.status === "active" ? "resumed" : parsed.data.status);
  } catch (error) {
    return fail(error);
  }
}

/** Modelo de segunda a sexta (D10): títulos, pauta e entrega esperada no idioma de quem cria; sem horário nem local; o
 *  formato das segundas e sextas entra como previsto (presencial), a confirmar. Só cria o que ainda não existe. */
export async function applyRoutineTemplateAction(): Promise<RoutineResult> {
  const ctx = await requireAgency("manager");
  const t = await getTranslations("routine.template");
  const items = ROUTINE_TEMPLATE_KEYS.map((key) => ({ title: t(`${key}.title`), focus: t(`${key}.focus`), expected_output: t(`${key}.output`) }));
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agenda_routine_template_apply", { p_agency: ctx.agency.id, p_items: items as never });
    if (error) return fail(error);
    refresh();
    const tt = await getTranslations("routine.done");
    const n = Number(data ?? 0);
    return { ok: true, message: n > 0 ? tt("template", { count: n }) : tt("templateNone") };
  } catch (error) {
    return fail(error);
  }
}

// ---------------------------------------------------------------- uma data (responsável da rotina ou Gestor+)
const occurrenceSchema = z.object({
  eventId: uuid,
  change: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("details"), startTime: time, durationMin: duration, mode, location: z.string().max(ROUTINE_LOCATION_MAX + 50) }),
    z.object({ kind: z.literal("cancel"), reason: z.string().max(ROUTINE_REASON_MAX + 20) }),
    z.object({ kind: z.literal("uncancel") }),
    z.object({ kind: z.literal("reset") }),
  ]),
});

export async function saveOccurrenceAction(input: z.input<typeof occurrenceSchema>): Promise<RoutineResult> {
  const parsed = occurrenceSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  await requireAgency("staff");
  const c = parsed.data.change;
  const data =
    c.kind === "details"
      ? occurrenceSaveArg(c)
      : c.kind === "cancel"
        ? { cancel: true, reason: c.reason.trim() }
        : c.kind === "uncancel"
          ? { cancel: false }
          : { reset: "true" };
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agenda_routine_occurrence_save", { p_event: parsed.data.eventId, p_data: data as never });
    if (error) return fail(error);
    refresh();
    return done(c.kind === "details" ? "occurrenceSaved" : c.kind === "cancel" ? "cancelled" : c.kind === "uncancel" ? "uncancelled" : "restored");
  } catch (error) {
    return fail(error);
  }
}

// ---------------------------------------------------------------- ata: decisões e encaminhamentos (equipe)
const minutesSchema = z.object({
  eventId: uuid,
  decisions: z.string().max(MINUTES_DECISIONS_MAX + 50),
  actions: z
    .array(
      z.object({
        id: uuid.nullable(),
        title: z.string().trim().min(2).max(ACTION_TITLE_MAX),
        ownerId: z.union([z.literal(""), uuid]),
        dueOn: day,
        done: z.boolean(),
      }),
    )
    .max(MINUTES_ACTIONS_MAX),
});

export async function saveMinutesAction(input: z.input<typeof minutesSchema>): Promise<RoutineResult> {
  const parsed = minutesSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  await requireAgency("staff");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agenda_routine_minutes_save", {
      p_event: parsed.data.eventId,
      p_data: minutesSaveArg(parsed.data.decisions, parsed.data.actions) as never,
    });
    if (error) return fail(error);
    refresh();
    return done("minutesSaved", typeof data === "string" ? data : undefined);
  } catch (error) {
    return fail(error);
  }
}

const actionStatusSchema = z.object({ actionId: uuid, done: z.boolean() });

export async function setRoutineActionStatusAction(input: z.input<typeof actionStatusSchema>): Promise<RoutineResult> {
  const parsed = actionStatusSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  await requireAgency("staff");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agenda_routine_action_set", { p_action: parsed.data.actionId, p_status: parsed.data.done ? "done" : "pending" });
    if (error) return fail(error);
    refresh();
    return done(parsed.data.done ? "actionDone" : "actionReopened");
  } catch (error) {
    return fail(error);
  }
}

// ---------------------------------------------------------------- levar ao Plano de projetos (Gestor+ da Groscove)
export type RoutinePlanStep = {
  id: string;
  stage: number;
  position: number;
  title: string;
  status: "todo" | "doing" | "done";
  ownerId: string | null;
  partnerId: string | null;
  partnerOwnerId: string | null;
  dueOn: string | null;
};

/** As microetapas do projeto escolhido no "Levar ao plano" (a parceira de cada uma cai na do projeto quando vazia). */
export async function routinePlanStepsAction(number: number): Promise<{ ok: true; steps: RoutinePlanStep[] } | { ok: false; error: string }> {
  if (!Number.isInteger(number) || number < 1 || number > 999) return agencyFail("invalid_input");
  await requireAgency("staff");
  const project = await loadGroupProject(number);
  if (!project || !project.canEdit) return agencyFail("not_found");
  return {
    ok: true,
    steps: project.steps
      .filter((s): s is typeof s & { id: string } => typeof s.id === "string")
      .map((s) => ({
        id: s.id,
        stage: s.stage,
        position: s.position,
        title: s.title,
        status: s.status,
        ownerId: s.owner_id,
        partnerId: s.partner_id ?? project.partnerId,
        partnerOwnerId: s.partner_owner_id ?? (s.partner_id ? null : project.partnerOwnerId),
        dueOn: s.due_on,
      })),
  };
}

const planSchema = z.object({
  actionId: uuid,
  stepId: uuid,
  projectNumber: z.number().int().min(1).max(999),
  ownerId: z.union([z.literal(""), uuid]),
  partnerId: z.union([z.literal(""), uuid]),
  partnerOwnerId: z.union([z.literal(""), uuid]),
  dueOn: day,
  note: z.string().max(PLAN_NOTE_MAX - 300),
  source: z.object({ action: z.string().max(ACTION_TITLE_MAX), routine: z.string().max(ROUTINE_TITLE_MAX), on: z.iso.date() }),
});

export async function routineActionToPlanAction(input: z.input<typeof planSchema>): Promise<RoutineResult> {
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  await requireAgency("manager");
  const d = parsed.data;
  // o comentário no plano registra a origem (no idioma de quem leva) + a nota opcional
  const [t, locale] = await Promise.all([getTranslations("routine.plan"), getLocale() as Promise<Locale>]);
  const origin = t("commentOrigin", { action: d.source.action, routine: d.source.routine, date: formatPlainDate(d.source.on, locale) });
  const note = [origin, d.note.trim()].filter(Boolean).join("\n\n").slice(0, PLAN_NOTE_MAX);
  const data = { owner_id: d.ownerId, partner_id: d.partnerId, partner_owner_id: d.partnerId ? d.partnerOwnerId : "", due_on: d.dueOn };
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("agenda_routine_action_to_plan", { p_action: d.actionId, p_step: d.stepId, p_data: data as never, p_note: note });
    if (error) return fail(error);
    refresh(["/agencia/plano-de-projetos", `/agencia/plano-de-projetos/${d.projectNumber}`, "/projetos/plano", `/projetos/plano/${d.projectNumber}`]);
    return done("planned");
  } catch (error) {
    return fail(error);
  }
}
