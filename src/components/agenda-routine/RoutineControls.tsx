"use client";

import { Archive, CalendarSync, Pause, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, Checkbox, Dialog, useToast } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { applyRoutineTemplateAction, setRoutineActionStatusAction, setRoutineStatusAction } from "@/lib/agenda-routine/actions";
import type { RoutineStatus } from "@/lib/agenda-routine/model";

/** Pausar, retomar e encerrar uma rotina (Gestor+). Encerrar pede confirmação: não tem volta. */
export function RoutineStatusControls({ id, title, status }: { id: string; title: string; status: RoutineStatus }) {
  const t = useTranslations("routine.status");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();

  function run(next: RoutineStatus) {
    start(async () => {
      const result = await setRoutineStatusAction({ id, status: next });
      nudge();
      setConfirm(false);
      toast({ title: result.ok ? result.message : result.error, variant: result.ok ? "success" : "error" });
    });
  }

  if (status === "archived") return null;
  return (
    <>
      {status === "active" ? (
        <Button type="button" size="sm" variant="ghost" leadingIcon={<Pause />} onClick={() => run("paused")} loading={pending} aria-label={t("pauseLabel", { title })} data-testid="routine-pause">
          {t("pause")}
        </Button>
      ) : (
        <Button type="button" size="sm" variant="ghost" leadingIcon={<Play />} onClick={() => run("active")} loading={pending} aria-label={t("resumeLabel", { title })} data-testid="routine-resume">
          {t("resume")}
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" leadingIcon={<Archive />} onClick={() => setConfirm(true)} disabled={pending} aria-label={t("archiveLabel", { title })} data-testid="routine-archive">
        {t("archive")}
      </Button>
      <Dialog
        open={confirm}
        onOpenChange={(o) => !pending && setConfirm(o)}
        title={t("archiveTitle", { title })}
        description={t("archiveHint")}
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setConfirm(false)} disabled={pending}>
              {t("back")}
            </Button>
            <Button type="button" variant="danger" onClick={() => run("archived")} loading={pending} data-testid="routine-archive-confirm">
              {t("archiveConfirm")}
            </Button>
          </>
        }
      />
    </>
  );
}

/** D10: cria as cinco reuniões de segunda a sexta (sem horário nem local) na Indústria; só o que ainda não existe. */
export function RoutineTemplateButton({ variant = "secondary" }: { variant?: "primary" | "secondary" }) {
  const t = useTranslations("routine.template");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      leadingIcon={<CalendarSync />}
      loading={pending}
      title={t("hint")}
      data-testid="routine-template"
      onClick={() =>
        start(async () => {
          const result = await applyRoutineTemplateAction();
          nudge();
          toast({ title: result.ok ? result.message : result.error, variant: result.ok ? "success" : "error" });
        })
      }
    >
      {t("apply")}
    </Button>
  );
}

/** Marcar um encaminhamento fora do plano como feito (ou reabrir). O que foi ao plano segue a microetapa. */
export function RoutineActionToggle({ id, title, done }: { id: string; title: string; done: boolean }) {
  const t = useTranslations("routine.work");
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [checked, setChecked] = useState(done);
  const [pending, start] = useTransition();
  return (
    <Checkbox
      id={`routine-action-${id}`}
      checked={checked}
      disabled={pending}
      aria-label={checked ? t("reopen", { title }) : t("markDone", { title })}
      data-testid="routine-action-toggle"
      onChange={(e) => {
        const next = e.target.checked;
        setChecked(next);
        start(async () => {
          const result = await setRoutineActionStatusAction({ actionId: id, done: next });
          nudge();
          if (!result.ok) setChecked(!next);
          // o retorno também confirma a mudança para quem usa leitor de tela ("Encaminhamento feito." / "reaberto.")
          toast({ title: result.ok ? result.message : result.error, variant: result.ok ? "success" : "error" });
        });
      }}
    />
  );
}
