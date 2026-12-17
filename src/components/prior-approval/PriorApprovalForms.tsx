"use client";

import { useActionState, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Checkbox, Input, Textarea, useToast } from "@/components/ui";
import {
  decidePriorApprovalAction,
  savePriorApprovalRulesAction,
  withdrawPriorApprovalAction,
  type DecideApprovalState,
  type SimpleApprovalState,
} from "@/lib/prior-approval/actions";
import { COMMENT_MAX, COMMENT_MIN, failureKey, type PriorApprovalRules } from "@/lib/prior-approval/vocab";

const DECIDE_IDLE: DecideApprovalState = { status: "idle" };
const SIMPLE_IDLE: SimpleApprovalState = { status: "idle" };

// O aviso (toast) sai quando a ação responde, antes de a tela se redesenhar: decidido, o cartão sai da fila no mesmo
// passo e um efeito do formulário nem chegaria a rodar.

// Decidir: aprovar (envia na hora), pedir ajuste ou recusar — os três pedem comentário (o banco confere de novo).
export function PriorApprovalDecisionForm({ id }: { id: string }) {
  const t = useTranslations("priorApproval");
  const { toast } = useToast();
  const [state, action, pending] = useActionState(async (prev: DecideApprovalState, formData: FormData) => {
    const s = await decidePriorApprovalAction(prev, formData);
    if (s.status === "done") {
      toast({
        title: t(`decide.done.${s.result}`),
        description: s.result === "failed" ? t(`failure.${failureKey(s.failureCode)}`, { code: s.failureCode ?? "" }) : undefined,
        variant: s.result === "approved" ? "success" : s.result === "failed" ? "error" : "info",
      });
    }
    return s;
  }, DECIDE_IDLE);
  // a decisão vai num campo oculto preenchido no clique: o FormData da ação do React nem sempre traz o botão que
  // enviou (visto no E2E: chegavam só id e comentário)
  const decisionRef = useRef<HTMLInputElement>(null);
  const choose = (decision: "approve" | "changes" | "reject") => () => {
    if (decisionRef.current) decisionRef.current.value = decision;
  };

  if (state.status === "done") {
    return (
      <p role="status" className="type-body-sm font-medium text-fg" data-testid="prior-approval-done" data-result={state.result}>
        {t(`decide.done.${state.result}`)}
      </p>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-2" data-testid="prior-approval-decide">
      <input type="hidden" name="id" value={id} />
      <input ref={decisionRef} type="hidden" name="decision" defaultValue="" />
      <label className="flex flex-col gap-1 type-body-sm font-medium text-fg">
        {t("decide.comment")}
        <Textarea name="comment" required minLength={COMMENT_MIN} maxLength={COMMENT_MAX} rows={2} data-testid="prior-approval-comment" />
      </label>
      <p className="type-caption text-fg-muted">{t("decide.commentHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" onClick={choose("approve")} size="sm" loading={pending} data-testid="prior-approval-approve">
          {t("decide.approve")}
        </Button>
        <Button type="submit" onClick={choose("changes")} variant="secondary" size="sm" disabled={pending} data-testid="prior-approval-changes">
          {t("decide.changes")}
        </Button>
        <Button type="submit" onClick={choose("reject")} variant="danger" size="sm" disabled={pending} data-testid="prior-approval-reject">
          {t("decide.reject")}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="type-caption font-medium text-danger" data-testid="prior-approval-error">
          {t(`errors.${state.error}`)}
        </p>
      ) : null}
    </form>
  );
}

// Retirar o próprio pedido que ainda aguarda (fica no histórico como retirado; nada vai para a marca).
export function PriorApprovalWithdrawForm({ id }: { id: string }) {
  const t = useTranslations("priorApproval");
  const { toast } = useToast();
  const [state, action, pending] = useActionState(async (prev: SimpleApprovalState, formData: FormData) => {
    const s = await withdrawPriorApprovalAction(prev, formData);
    if (s.status === "done") toast({ title: t("withdraw.done"), variant: "info" });
    return s;
  }, SIMPLE_IDLE);
  const [confirming, setConfirming] = useState(false);

  if (state.status === "done") {
    return (
      <p role="status" className="type-body-sm font-medium text-fg" data-testid="prior-approval-withdrawn">
        {t("withdraw.done")}
      </p>
    );
  }

  if (!confirming) {
    return (
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)} data-testid="prior-approval-withdraw">
          {t("withdraw.button")}
        </Button>
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-2" data-testid="prior-approval-withdraw-form">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="comment" value="" />
      <p className="type-body-sm text-fg">{t("withdraw.confirm")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" size="sm" loading={pending} data-testid="prior-approval-withdraw-confirm">
          {t("withdraw.button")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
          {t("withdraw.cancel")}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="type-caption font-medium text-danger" data-testid="prior-approval-error">
          {t(`errors.${state.error}`)}
        </p>
      ) : null}
    </form>
  );
}

// A regra da Indústria Groscove (só a Presidência muda): ligada, o que passa por ela e as horas até ir aos ADMs.
export function PriorApprovalRulesForm({ agencyId, rules }: { agencyId: string; rules: PriorApprovalRules }) {
  const t = useTranslations("priorApproval");
  const { toast } = useToast();
  const [state, action, pending] = useActionState(async (prev: SimpleApprovalState, formData: FormData) => {
    const s = await savePriorApprovalRulesAction(prev, formData);
    if (s.status === "done") toast({ title: t("rules.saved"), variant: "success" });
    return s;
  }, SIMPLE_IDLE);

  return (
    <form action={action} className="flex flex-col gap-3" data-testid="prior-approval-rules">
      <input type="hidden" name="agencyId" value={agencyId} />
      <Checkbox name="enabled" defaultChecked={rules.enabled} label={t("rules.enabled")} data-testid="prior-approval-rules-enabled" />
      <fieldset className="flex flex-col gap-1 border-l-2 border-border pl-3">
        <legend className="sr-only">{t("rules.groups")}</legend>
        <Checkbox name="offers" defaultChecked={rules.offers} label={t("rules.offers")} />
        <Checkbox name="materials" defaultChecked={rules.materials} label={t("rules.materials")} />
        <Checkbox name="contracts" defaultChecked={rules.contracts} label={t("rules.contracts")} />
      </fieldset>
      <label className="flex max-w-xs flex-col gap-1 type-body-sm font-medium text-fg">
        {t("rules.hours")}
        <Input type="number" name="hours" min={1} max={168} step={1} required defaultValue={rules.hours} data-testid="prior-approval-rules-hours" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" loading={pending} data-testid="prior-approval-rules-save">
          {t("rules.save")}
        </Button>
        {state.status === "done" ? (
          <span role="status" className="type-caption font-medium text-fg-muted" data-testid="prior-approval-rules-saved">
            {t("rules.saved")}
          </span>
        ) : null}
      </div>
      {state.status === "error" ? (
        <p role="alert" className="type-caption font-medium text-danger" data-testid="prior-approval-error">
          {t(`errors.${state.error}`)}
        </p>
      ) : null}
    </form>
  );
}
