"use client";

import { Pencil, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, Checkbox, Dialog, FormField, Input, Select, Textarea, useToast } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { formatDuration } from "@/i18n/format";
import { saveRoutineAction } from "@/lib/agenda-routine/actions";
import {
  ROUTINE_DURATIONS,
  ROUTINE_FOCUS_MAX,
  ROUTINE_LOCATION_MAX,
  ROUTINE_MODES,
  ROUTINE_OUTPUT_MAX,
  ROUTINE_REMINDERS,
  ROUTINE_TIMES,
  ROUTINE_TITLE_MAX,
  ROUTINE_WEEKDAYS,
  routineFormValues,
  validateRoutineForm,
  weekdayKey,
  type Routine,
  type RoutineFormValues,
  type RoutineMember,
} from "@/lib/agenda-routine/model";

type Props = {
  /** sem rotina: cria uma nova */
  routine?: Routine | null;
  members: RoutineMember[];
  defaultWeekday?: number;
  /** botão de destaque (cabeçalho) ou discreto (cartão da rotina) */
  variant?: "primary" | "secondary" | "ghost";
};

// Criar ou editar uma rotina (Gestor+): nome, dia da semana, horário (ou "a definir", D10), duração, formato previsto ou
// confirmado, local, responsável, participantes da equipe, lembrete, pauta e entrega esperada. Quem participa é avisado.
export function RoutineEditorButton({ routine = null, members, defaultWeekday, variant = "primary" }: Props) {
  const t = useTranslations("routine");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<RoutineFormValues>(() => routineFormValues(routine, { weekday: defaultWeekday }));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<RoutineFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const editing = routine !== null;
  const idPrefix = `routine-${routine?.id ?? "new"}`;
  const durations = v.durationMin != null && !(ROUTINE_DURATIONS as readonly number[]).includes(v.durationMin) ? [...ROUTINE_DURATIONS, v.durationMin].sort((a, b) => a - b) : [...ROUTINE_DURATIONS];

  function openEditor() {
    setV(routineFormValues(routine, { weekday: defaultWeekday }));
    setError(null);
    setOpen(true);
  }

  function submit() {
    const problem = validateRoutineForm(v);
    if (problem) {
      setError(t(`editor.errors.${problem}`));
      return;
    }
    setError(null);
    start(async () => {
      const result = await saveRoutineAction({ id: routine?.id ?? null, values: v });
      nudge();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      toast({ title: result.message, variant: "success" });
    });
  }

  const participantSet = new Set(v.participantIds);
  return (
    <>
      {editing ? (
        <Button type="button" size="sm" variant={variant} leadingIcon={<Pencil />} onClick={openEditor} aria-label={t("editor.editLabel", { title: routine.title })} data-testid="routine-edit">
          {t("editor.edit")}
        </Button>
      ) : (
        <Button type="button" size="sm" variant={variant} leadingIcon={<Plus />} onClick={openEditor} data-testid="routine-new">
          {t("editor.new")}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(o) => !pending && setOpen(o)}
        title={editing ? t("editor.titleEdit") : t("editor.titleNew")}
        description={t("editor.hint")}
        size="lg"
        footer={
          open ? (
            <>
              <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={pending}>
                {t("editor.back")}
              </Button>
              <Button type="button" onClick={submit} loading={pending} data-testid="routine-save">
                {editing ? t("editor.save") : t("editor.create")}
              </Button>
            </>
          ) : null
        }
      >
        {/* cada cartão tem o seu editor: o formulário (com a lista da equipe) só existe enquanto a caixa está aberta */}
        {open ? (
          <form
            className="flex flex-col gap-4"
            data-testid="routine-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <FormField label={t("editor.name")} required>
              <Input value={v.title} maxLength={ROUTINE_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} disabled={pending} data-testid="routine-title" />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField label={t("editor.weekday")} required>
                <Select value={String(v.weekday)} onChange={(e) => set({ weekday: Number(e.target.value) })} disabled={pending} data-testid="routine-weekday">
                  {ROUTINE_WEEKDAYS.map((d) => (
                    <option key={d} value={d}>
                      {t(`weekdays.${weekdayKey(d)}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t("editor.time")}>
                <Select
                  value={v.startTime}
                  onChange={(e) => set({ startTime: e.target.value, durationMin: e.target.value ? (v.durationMin ?? 60) : null })}
                  disabled={pending}
                  data-testid="routine-time"
                >
                  <option value="">{t("editor.timeTbd")}</option>
                  {ROUTINE_TIMES.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t("editor.duration")}>
                <Select
                  value={v.durationMin == null ? "" : String(v.durationMin)}
                  onChange={(e) => set({ durationMin: e.target.value ? Number(e.target.value) : null })}
                  disabled={pending || !v.startTime}
                  data-testid="routine-duration"
                >
                  {v.startTime ? null : <option value="">—</option>}
                  {durations.map((m) => (
                    <option key={m} value={m}>
                      {formatDuration(m)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <FormField label={t("editor.mode")}>
                  <Select
                    value={v.mode}
                    onChange={(e) => set({ mode: e.target.value as RoutineFormValues["mode"], modeConfirmed: e.target.value ? v.modeConfirmed : false })}
                    disabled={pending}
                    data-testid="routine-mode"
                  >
                    <option value="">{t("editor.modeTbd")}</option>
                    {ROUTINE_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`modes.${m}`)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <Checkbox
                  id={`${idPrefix}-confirmed`}
                  checked={v.modeConfirmed}
                  onChange={(e) => set({ modeConfirmed: e.target.checked })}
                  disabled={pending || !v.mode}
                  label={t("editor.modeConfirmed")}
                  description={t("editor.modeConfirmedHint")}
                  data-testid="routine-mode-confirmed"
                />
              </div>
              <FormField label={t("editor.location")} hint={t("editor.locationHint")}>
                <Input value={v.location} maxLength={ROUTINE_LOCATION_MAX} onChange={(e) => set({ location: e.target.value })} disabled={pending} data-testid="routine-location" />
              </FormField>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t("editor.owner")} hint={t("editor.ownerHint")}>
                <Select value={v.ownerId} onChange={(e) => set({ ownerId: e.target.value })} disabled={pending} data-testid="routine-owner">
                  <option value="">{t("editor.ownerNone")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t("editor.reminder")} hint={t("editor.reminderHint")}>
                <Select value={v.reminder} onChange={(e) => set({ reminder: e.target.value as RoutineFormValues["reminder"] })} disabled={pending} data-testid="routine-reminder">
                  {ROUTINE_REMINDERS.map((r) => (
                    <option key={r} value={r}>
                      {t(`reminders.${r}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <fieldset className="flex flex-col gap-1" data-testid="routine-participants">
              <legend className="text-sm font-medium text-fg">{t("editor.participants")}</legend>
              <p className="type-caption text-fg-muted">{t("editor.participantsHint")}</p>
              <div className="mt-1 grid max-h-56 gap-x-4 overflow-y-auto sm:grid-cols-2">
                {/* só quem está na equipe (o banco recusa quem saiu); o responsável já participa */}
                {members
                  .filter((m) => m.id !== v.ownerId)
                  .map((m) => (
                    <Checkbox
                      key={m.id}
                      id={`${idPrefix}-p-${m.id}`}
                      checked={participantSet.has(m.id)}
                      onChange={(e) => set({ participantIds: e.target.checked ? [...v.participantIds, m.id] : v.participantIds.filter((x) => x !== m.id) })}
                      disabled={pending}
                      label={m.name}
                    />
                  ))}
              </div>
            </fieldset>
            <FormField label={t("editor.focus")}>
              <Textarea value={v.focus} rows={3} maxLength={ROUTINE_FOCUS_MAX} onChange={(e) => set({ focus: e.target.value })} disabled={pending} data-testid="routine-focus" />
            </FormField>
            <FormField label={t("editor.output")}>
              <Textarea value={v.expectedOutput} rows={2} maxLength={ROUTINE_OUTPUT_MAX} onChange={(e) => set({ expectedOutput: e.target.value })} disabled={pending} data-testid="routine-output" />
            </FormField>
            {error ? (
              <p role="alert" className="type-body-sm text-danger" data-testid="routine-error">
                {error}
              </p>
            ) : null}
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
