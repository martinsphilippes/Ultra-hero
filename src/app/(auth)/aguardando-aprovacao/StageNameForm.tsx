"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { AuthAlert } from "@/components/auth/AuthAlert";
import { Button, FormField, Input } from "@/components/ui";
import { saveStageNameAction, type StageNameState } from "./actions";

const INITIAL: StageNameState = { status: "idle" };

// Nome artístico de quem pediu a conta de Hero (0157): com ele, quem aprova acha o perfil que a Groscove já criou e liga a
// conta, em vez de nascer uma segunda página.
export function StageNameForm({ initial }: { initial: string }) {
  const t = useTranslations("access");
  const [name, setName] = useState(initial);
  const [state, action, pending] = useActionState(saveStageNameAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-3" noValidate data-testid="pending-stage-name">
      <FormField label={t("pending.stageName")} hint={t("pending.stageNameHint")} error={state.status === "error" ? t(`pending.errors.${state.error}`) : undefined}>
        <Input name="stageName" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" autoCapitalize="words" maxLength={80} data-testid="pending-stage-name-input" />
      </FormField>
      {state.status === "saved" ? (
        <AuthAlert tone="info">
          <span data-testid="pending-stage-name-saved">{t("pending.stageNameSaved")}</span>
        </AuthAlert>
      ) : null}
      <Button type="submit" variant="secondary" loading={pending} data-testid="pending-stage-name-save">
        {t("pending.stageNameSave")}
      </Button>
    </form>
  );
}
