"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, DatePicker, Dialog, FormField, Select, Textarea, useToast } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { routineActionToPlanAction, routinePlanStepsAction, type RoutinePlanStep } from "@/lib/agenda-routine/actions";
import { PLAN_NOTE_MAX, type RoutineAction, type RoutineMember, type RoutinePlanOptions } from "@/lib/agenda-routine/model";
import { STAGE_KEYS, STAGES } from "@/lib/group-projects/format";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: RoutineAction;
  members: RoutineMember[];
  options: RoutinePlanOptions;
  routineTitle: string;
  on: string;
};

// "Levar ao plano" (Gestor+ da Groscove): o encaminhamento vira a microetapa escolhida, já com o responsável da
// Groscove, a organização parceira (ex.: Belgos) e o responsável dela, e o prazo. A origem vai num comentário da
// microetapa (para todos que veem o projeto); depois disso, o encaminhamento segue a situação da microetapa.
export function PlanDialog({ open, onOpenChange, action, members, options, routineTitle, on }: Props) {
  const t = useTranslations("routine.plan");
  const ts = useTranslations("groupProjects.stages");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [project, setProject] = useState("");
  const [steps, setSteps] = useState<RoutinePlanStep[] | null>(null);
  const [stepId, setStepId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [partnerOwnerId, setPartnerOwnerId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [pending, start] = useTransition();
  const memberIds = new Set(members.map((m) => m.id));
  const partner = options.partners.find((p) => p.id === partnerId) ?? null;

  function pickProject(value: string) {
    setProject(value);
    setSteps(null);
    setStepId("");
    setError(null);
    if (!value) return;
    startLoading(async () => {
      const result = await routinePlanStepsAction(Number(value));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSteps(result.steps);
    });
  }

  function pickStep(value: string) {
    setStepId(value);
    const step = steps?.find((s) => s.id === value);
    if (!step) return;
    // o que a microetapa já tem vale; sem isso, o responsável e o prazo do encaminhamento
    const actionOwner = action.owner && memberIds.has(action.owner.id) ? action.owner.id : "";
    setOwnerId(step.ownerId && memberIds.has(step.ownerId) ? step.ownerId : actionOwner);
    const pid = step.partnerId && options.partners.some((p) => p.id === step.partnerId) ? step.partnerId : "";
    setPartnerId(pid);
    setPartnerOwnerId(pid && step.partnerOwnerId ? step.partnerOwnerId : "");
    setDueOn(step.dueOn ?? action.dueOn ?? "");
  }

  function submit() {
    if (!project || !stepId) {
      setError(t("pickFirst"));
      return;
    }
    setError(null);
    start(async () => {
      const result = await routineActionToPlanAction({
        actionId: action.id,
        stepId,
        projectNumber: Number(project),
        ownerId,
        partnerId,
        partnerOwnerId: partnerId ? partnerOwnerId : "",
        dueOn,
        note,
        source: { action: action.title, routine: routineTitle, on },
      });
      nudge();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
      toast({ title: result.message, variant: "success" });
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !pending && onOpenChange(o)}
      title={t("title")}
      description={t("hint")}
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
            {t("back")}
          </Button>
          <Button type="button" onClick={submit} loading={pending} disabled={loading} data-testid="routine-plan-confirm">
            {t("confirm")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="routine-plan-form">
        <p className="rounded-xl border border-border bg-surface-hover px-3 py-2 type-body-sm text-fg">
          <span className="font-medium">{t("action")}:</span> {action.title}
        </p>
        <FormField label={t("project")} required>
          <Select value={project} onChange={(e) => pickProject(e.target.value)} disabled={pending} data-testid="routine-plan-project">
            <option value="">{options.projects.length > 0 ? t("projectPick") : t("noProjects")}</option>
            {options.projects.map((p) => (
              <option key={p.number} value={p.number}>
                {t("projectOption", { number: p.number, name: p.name })}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("step")} required hint={loading ? t("stepsLoading") : undefined}>
          <Select value={stepId} onChange={(e) => pickStep(e.target.value)} disabled={pending || loading || !steps} data-testid="routine-plan-step">
            <option value="">{t("stepPick")}</option>
            {STAGES.map((stage) => {
              const inStage = (steps ?? []).filter((s) => s.stage === stage).sort((a, b) => a.position - b.position);
              if (inStage.length === 0) return null;
              return (
                <optgroup key={stage} label={t("stageGroup", { n: stage, stage: ts(STAGE_KEYS[stage - 1]) })}>
                  {inStage.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t("stepOption", { stage: s.stage, position: s.position, title: s.title, status: t(`stepStatus.${s.status}`) })}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </Select>
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t("owner")}>
            <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} disabled={pending || !stepId} data-testid="routine-plan-owner">
              <option value="">{t("ownerNone")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("due")}>
            <DatePicker value={dueOn} onChange={setDueOn} disabled={pending || !stepId} data-testid="routine-plan-due" />
          </FormField>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t("partner")}>
            <Select
              value={partnerId}
              onChange={(e) => {
                setPartnerId(e.target.value);
                setPartnerOwnerId("");
              }}
              disabled={pending || !stepId}
              data-testid="routine-plan-partner"
            >
              <option value="">{t("partnerNone")}</option>
              {options.partners.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("partnerOwner")}>
            <Select value={partnerOwnerId} onChange={(e) => setPartnerOwnerId(e.target.value)} disabled={pending || !stepId || !partner} data-testid="routine-plan-partner-owner">
              <option value="">{t("partnerOwnerNone")}</option>
              {(partner?.members ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <FormField label={t("note")} hint={t("noteHint")}>
          <Textarea value={note} rows={2} maxLength={PLAN_NOTE_MAX - 300} onChange={(e) => setNote(e.target.value)} disabled={pending} data-testid="routine-plan-note" />
        </FormField>
        {error ? (
          <p role="alert" className="type-body-sm text-danger" data-testid="routine-plan-error">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
