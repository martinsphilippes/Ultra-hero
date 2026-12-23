"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, FormField, Textarea, useToast } from "@/components/ui";
import type { ProfileLinkError } from "@/lib/access/profiles";
import { unlinkProfileAction } from "./actions";

// "Desfazer a ligação" (0157): a conta errada sai do perfil na hora. Pede o motivo, que fica no histórico.
export function UnlinkForm({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations("access.link");
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<ProfileLinkError | null>(null);
  const [pending, start] = useTransition();
  const submit = () => {
    if (reason.trim().length < 5) return setError("justification_required");
    setError(null);
    start(async () => {
      const result = await unlinkProfileAction({ userId, reason });
      if (!result.ok) return setError(result.error);
      toast({ title: t("undoneToast", { name }), variant: "success" });
    });
  };
  return (
    <div className="flex flex-col gap-2" data-testid="profile-linked">
      <p className="type-body-sm font-medium text-fg">{t("linkedTo", { name })}</p>
      {open ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-bg p-3">
          <p className="type-body-sm text-fg">{t("undoText")}</p>
          <FormField label={t("undoReason")} required error={error ? t(`errors.${error}`) : undefined}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} data-testid="profile-undo-reason" />
          </FormField>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="danger" loading={pending} onClick={submit} data-testid="profile-undo-confirm">
              {t("undoConfirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" size="sm" variant="secondary" className="w-fit" onClick={() => setOpen(true)} data-testid="profile-undo">
          {t("undo")}
        </Button>
      )}
    </div>
  );
}
