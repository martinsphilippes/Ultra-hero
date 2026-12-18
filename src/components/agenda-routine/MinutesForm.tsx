"use client";

import { FolderKanban, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, Checkbox, DatePicker, FormField, IconButton, Input, Select, Textarea, useToast } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { saveMinutesAction } from "@/lib/agenda-routine/actions";
import {
  ACTION_TITLE_MAX,
  MINUTES_ACTIONS_MAX,
  MINUTES_DECISIONS_MAX,
  validateMinutes,
  type MinutesActionInput,
  type RoutineAction,
  type RoutineMember,
  type RoutinePlanOptions,
} from "@/lib/agenda-routine/model";
import { STAGE_KEYS } from "@/lib/group-projects/format";
import { PlanDialog } from "./PlanDialog";

type Props = {
  eventId: string;
  decisions: string;
  actions: RoutineAction[];
  members: RoutineMember[];
  /** Gestor+ da Groscove: "Levar ao plano" */
  planOptions: RoutinePlanOptions | null;
  routineTitle: string;
  on: string;
};

type Row = MinutesActionInput & { key: string; plan: RoutineAction["plan"]; ownerLeft: string | null };

let seq = 0;
const nextKey = () => `new-${++seq}`;

function rowsFrom(actions: RoutineAction[]): Row[] {
  return actions.map((a) => ({
    key: a.id,
    id: a.id,
    title: a.title,
    ownerId: a.owner?.id ?? "",
    dueOn: a.dueOn ?? "",
    done: a.status === "done",
    plan: a.plan,
    ownerLeft: a.owner && !a.owner.active ? a.owner.name || "—" : null,
  }));
}

const snapshot = (decisions: string, rows: Row[]) => JSON.stringify([decisions.trim(), rows.map((r) => [r.id, r.title.trim(), r.ownerId, r.dueOn, r.done])]);

// Ata da reunião da rotina (qualquer pessoa da equipe, do dia da reunião em diante): decisões e encaminhamentos com
// responsável e prazo. Quem fica com um encaminhamento é avisado (sino e push). O que foi ao plano segue a microetapa:
// responsável, prazo e situação ficam travados aqui e o encaminhamento não sai da ata.
export function MinutesForm({ eventId, decisions: initialDecisions, actions, members, planOptions, routineTitle, on }: Props) {
  const t = useTranslations("routine.minutes");
  const ts = useTranslations("groupProjects.stages");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [decisions, setDecisions] = useState(initialDecisions);
  const [rows, setRows] = useState<Row[]>(() => rowsFrom(actions));
  const [error, setError] = useState<string | null>(null);
  const [planFor, setPlanFor] = useState<RoutineAction | null>(null);
  const [pending, start] = useTransition();
  const initial = snapshot(initialDecisions, rowsFrom(actions));
  const dirty = snapshot(decisions, rows) !== initial;
  const saved = new Map(actions.map((a) => [a.id, a]));
  const update = (key: string, patch: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function save() {
    const problem = validateMinutes(decisions, rows);
    if (problem) {
      setError(t(`errors.${problem}`));
      return;
    }
    setError(null);
    start(async () => {
      const result = await saveMinutesAction({
        eventId,
        decisions,
        actions: rows.map((r) => ({ id: r.id, title: r.title.trim(), ownerId: r.ownerId, dueOn: r.dueOn, done: r.done })),
      });
      nudge();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ title: result.message, variant: "success" });
    });
  }

  return (
    <>
      <form
        className="flex flex-col gap-4"
        data-testid="routine-minutes"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <FormField label={t("decisions")}>
          <Textarea
            value={decisions}
            rows={5}
            maxLength={MINUTES_DECISIONS_MAX}
            placeholder={t("decisionsPlaceholder")}
            onChange={(e) => setDecisions(e.target.value)}
            disabled={pending}
            data-testid="routine-decisions"
          />
        </FormField>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold text-fg">{t("actions")}</legend>
          {rows.length === 0 ? <p className="type-body-sm text-fg-muted">{t("none")}</p> : null}
          <ol className="flex flex-col gap-3">
            {rows.map((r, i) => {
              const linked = r.plan !== null;
              const savedAction = r.id ? saved.get(r.id) : undefined;
              return (
                <li key={r.key} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3" data-testid="routine-action-row" data-linked={linked ? "true" : undefined}>
                  <div className="flex items-start gap-2">
                    <FormField label={t("actionTitle", { n: i + 1 })} className="flex-1">
                      <Input value={r.title} maxLength={ACTION_TITLE_MAX} onChange={(e) => update(r.key, { title: e.target.value })} disabled={pending} data-testid="routine-action-title" />
                    </FormField>
                    <IconButton
                      type="button"
                      label={t("remove", { n: i + 1 })}
                      icon={<Trash2 />}
                      variant="ghost"
                      className="mt-6"
                      onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))}
                      disabled={pending || linked}
                      data-testid="routine-action-remove"
                    />
                  </div>
                  <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                    <FormField label={t("actionOwner")}>
                      <Select value={r.ownerId} onChange={(e) => update(r.key, { ownerId: e.target.value })} disabled={pending || linked} data-testid="routine-action-owner">
                        <option value="">{t("actionOwnerNone")}</option>
                        {r.ownerLeft && r.ownerId && !members.some((m) => m.id === r.ownerId) ? (
                          <option value={r.ownerId}>{r.ownerLeft}</option>
                        ) : null}
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </Select>
                    </FormField>
                    <FormField label={t("actionDue")}>
                      <DatePicker value={r.dueOn} onChange={(value) => update(r.key, { dueOn: value })} disabled={pending || linked} data-testid="routine-action-due" />
                    </FormField>
                    <Checkbox
                      id={`routine-done-${r.key}`}
                      checked={r.done}
                      onChange={(e) => update(r.key, { done: e.target.checked })}
                      disabled={pending || linked}
                      label={t("actionDone")}
                      data-testid="routine-action-done"
                    />
                  </div>
                  {linked && r.plan ? (
                    <p className="flex flex-wrap items-center gap-2 type-caption text-fg-muted" data-testid="routine-action-plan">
                      <FolderKanban className="size-3.5" aria-hidden="true" />
                      <a href={`/agencia/plano-de-projetos/${r.plan.projectNumber}`} className="font-medium text-accent-text underline-offset-2 hover:underline">
                        {t("linked", { number: r.plan.projectNumber, stage: ts(STAGE_KEYS[Math.min(5, Math.max(1, r.plan.stage)) - 1]), step: r.plan.step })}
                      </a>
                      <span>{t("linkedHint")}</span>
                    </p>
                  ) : planOptions && savedAction ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="button" size="sm" variant="secondary" leadingIcon={<FolderKanban />} onClick={() => setPlanFor(savedAction)} disabled={pending || dirty} data-testid="routine-action-to-plan">
                        {t("toPlan")}
                      </Button>
                      {dirty ? <span className="type-caption text-fg-muted">{t("unsaved")}</span> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              leadingIcon={<Plus />}
              onClick={() => setRows((cur) => [...cur, { key: nextKey(), id: null, title: "", ownerId: "", dueOn: "", done: false, plan: null, ownerLeft: null }])}
              disabled={pending || rows.length >= MINUTES_ACTIONS_MAX}
              data-testid="routine-action-add"
            >
              {t("add")}
            </Button>
            {rows.length >= MINUTES_ACTIONS_MAX ? <span className="type-caption text-fg-muted">{t("max", { max: MINUTES_ACTIONS_MAX })}</span> : null}
          </div>
        </fieldset>
        {error ? (
          <p role="alert" className="type-body-sm text-danger" data-testid="routine-minutes-error">
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit" loading={pending} disabled={!dirty && !pending} data-testid="routine-minutes-save">
            {t("save")}
          </Button>
        </div>
      </form>
      {/* fora do <form>: o <dialog> nativo fica no mesmo lugar do DOM e o Enter dentro dele enviaria a ata */}
      {planFor && planOptions ? (
        <PlanDialog
          open={planFor !== null}
          onOpenChange={(o) => !o && setPlanFor(null)}
          action={planFor}
          members={members}
          options={planOptions}
          routineTitle={routineTitle}
          on={on}
        />
      ) : null}
    </>
  );
}
