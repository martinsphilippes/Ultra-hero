"use client";

import { Ban, CalendarClock, RotateCcw, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, Dialog, FormField, Input, Select, Textarea, useToast } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { formatDuration } from "@/i18n/format";
import { saveOccurrenceAction } from "@/lib/agenda-routine/actions";
import { ROUTINE_DURATIONS, ROUTINE_LOCATION_MAX, ROUTINE_MODES, ROUTINE_REASON_MAX, ROUTINE_TIMES, type OccurrenceFormValues } from "@/lib/agenda-routine/model";

type Props = {
  eventId: string;
  /** data por extenso, para os títulos dos diálogos */
  dateLabel: string;
  cancelled: boolean;
  custom: boolean;
  initial: OccurrenceFormValues;
};

type Change = { kind: "details" } | { kind: "cancel" } | { kind: "uncancel" } | { kind: "reset" };

// Uma data da rotina (responsável da rotina ou Gestor+): mudar horário, local ou formato só desta vez, cancelar (com
// motivo opcional), desfazer o cancelamento ou voltar ao padrão da rotina. Quem participa é avisado de cada mudança.
export function OccurrenceControls({ eventId, dateLabel, cancelled, custom, initial }: Props) {
  const t = useTranslations("routine");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [dialog, setDialog] = useState<"details" | "cancel" | null>(null);
  const [v, setV] = useState<OccurrenceFormValues>(initial);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<OccurrenceFormValues>) => setV((cur) => ({ ...cur, ...patch }));
  const durations = v.durationMin != null && !(ROUTINE_DURATIONS as readonly number[]).includes(v.durationMin) ? [...ROUTINE_DURATIONS, v.durationMin].sort((a, b) => a - b) : [...ROUTINE_DURATIONS];

  function run(change: Change) {
    setError(null);
    start(async () => {
      const result = await saveOccurrenceAction({
        eventId,
        change: change.kind === "details" ? { kind: "details", ...v } : change.kind === "cancel" ? { kind: "cancel", reason } : change,
      });
      nudge();
      if (!result.ok) {
        if (dialog) setError(result.error);
        else toast({ title: result.error, variant: "error" });
        return;
      }
      setDialog(null);
      toast({ title: result.message, variant: "success" });
    });
  }

  function openDialog(kind: "details" | "cancel") {
    setV(initial);
    setReason("");
    setError(null);
    setDialog(kind);
  }

  const back = (
    <Button type="button" variant="secondary" onClick={() => setDialog(null)} disabled={pending}>
      {t("occurrence.back2")}
    </Button>
  );

  return (
    <div className="flex flex-wrap gap-2" data-testid="occurrence-controls">
      {cancelled ? (
        <Button type="button" size="sm" variant="secondary" leadingIcon={<Undo2 />} onClick={() => run({ kind: "uncancel" })} loading={pending} data-testid="occurrence-uncancel">
          {t("occurrence.uncancel")}
        </Button>
      ) : (
        <>
          <Button type="button" size="sm" variant="secondary" leadingIcon={<CalendarClock />} onClick={() => openDialog("details")} disabled={pending} data-testid="occurrence-change">
            {t("occurrence.change")}
          </Button>
          <Button type="button" size="sm" variant="ghost" leadingIcon={<Ban />} onClick={() => openDialog("cancel")} disabled={pending} data-testid="occurrence-cancel">
            {t("occurrence.cancel")}
          </Button>
        </>
      )}
      {custom && !cancelled ? (
        <Button type="button" size="sm" variant="ghost" leadingIcon={<RotateCcw />} onClick={() => run({ kind: "reset" })} loading={pending} data-testid="occurrence-reset">
          {t("occurrence.reset")}
        </Button>
      ) : null}

      <Dialog
        open={dialog === "details"}
        onOpenChange={(o) => !o && !pending && setDialog(null)}
        title={t("occurrence.changeTitle", { date: dateLabel })}
        description={t("occurrence.changeHint")}
        footer={
          <>
            {back}
            <Button type="button" onClick={() => run({ kind: "details" })} loading={pending} data-testid="occurrence-save">
              {t("occurrence.save")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4" data-testid="occurrence-form">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t("editor.time")}>
              <Select value={v.startTime} onChange={(e) => set({ startTime: e.target.value, durationMin: e.target.value ? (v.durationMin ?? 60) : null })} disabled={pending} data-testid="occurrence-time">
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
                data-testid="occurrence-duration"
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
            <FormField label={t("editor.mode")}>
              <Select value={v.mode} onChange={(e) => set({ mode: e.target.value as OccurrenceFormValues["mode"] })} disabled={pending} data-testid="occurrence-mode">
                <option value="">{t("editor.modeTbd")}</option>
                {ROUTINE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`modes.${m}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("editor.location")} hint={t("editor.locationHint")}>
              <Input value={v.location} maxLength={ROUTINE_LOCATION_MAX} onChange={(e) => set({ location: e.target.value })} disabled={pending} data-testid="occurrence-location" />
            </FormField>
          </div>
          {error ? (
            <p role="alert" className="type-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={dialog === "cancel"}
        onOpenChange={(o) => !o && !pending && setDialog(null)}
        title={t("occurrence.cancelTitle", { date: dateLabel })}
        description={t("occurrence.cancelHint")}
        size="sm"
        footer={
          <>
            {back}
            <Button type="button" variant="danger" onClick={() => run({ kind: "cancel" })} loading={pending} data-testid="occurrence-cancel-confirm">
              {t("occurrence.cancelConfirm")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <FormField label={t("occurrence.reason")}>
            <Textarea value={reason} rows={2} maxLength={ROUTINE_REASON_MAX} onChange={(e) => setReason(e.target.value)} disabled={pending} data-testid="occurrence-reason" />
          </FormField>
          {error ? (
            <p role="alert" className="type-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
