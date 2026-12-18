"use client";

import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useRef, useState, type FormEvent } from "react";
import { saveEmailRuleAction, type EmailRuleFormState } from "@/app/agencia/acessos/actions";
import { Badge, Button, Dialog, FormField, Switch, Textarea, useToast } from "@/components/ui";
import { emailRuleChanges, parseDomainList, type EditableEmailRuleProfile, type EmailRule, type EmailRuleProfile } from "@/lib/access/email-rule";

type Props = {
  rule: EmailRule;
  /** Contas de cada perfil que usam outro e-mail hoje (para a confirmação: elas seguem funcionando). */
  outsideByProfile: Record<EmailRuleProfile, number>;
  /** "Alterada por X em Y" já formatado no servidor (ou o texto do valor inicial). */
  updatedLabel: string;
};

const IDLE: EmailRuleFormState = { status: "idle" };

// Regra de e-mail da Groscove Ultra por perfil (A18/D8, 0153). Equipe, marcas e Heros ligam e desligam; a Indústria fica
// fixa (a regra da 0125). Ligar uma regra pede confirmação: cadastros novos com outro e-mail passam a ser recusados.
export function EmailRuleForm({ rule, outsideByProfile, updatedLabel }: Props) {
  const t = useTranslations("accessCenter.email.form");
  const tp = useTranslations("accessCenter.email.report.profiles");
  const locale = useLocale();
  const { toast } = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [profiles, setProfiles] = useState<Record<EditableEmailRuleProfile, boolean>>({ team: rule.profiles.team, brand: rule.profiles.brand, hero: rule.profiles.hero });
  const [domainsText, setDomainsText] = useState(rule.domains.join("\n"));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saved, setSaved] = useState<EmailRule>(rule);

  const [state, formAction, pending] = useActionState(async (prev: EmailRuleFormState, formData: FormData) => {
    const next = await saveEmailRuleAction(prev, formData);
    if (next.status === "saved") {
      setSaved(next.rule);
      setDomainsText(next.rule.domains.join("\n"));
      toast({ title: t("saved"), variant: "success" });
    }
    return next;
  }, IDLE);

  const changes = emailRuleChanges(saved, { profiles, domains: parseDomainList(domainsText).domains });
  const list = (items: string[]) => new Intl.ListFormat(locale, { type: "conjunction" }).format(items);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (changes.turnedOn.length > 0) {
      event.preventDefault();
      setConfirmOpen(true);
    }
  }

  function confirm() {
    setConfirmOpen(false);
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    startTransition(() => formAction(data));
  }

  const error = state.status === "error" ? (state.error === "invalid_domain" ? t("errors.invalid_domain", { domains: (state.invalid ?? []).join(", ") }) : t(`errors.${state.error}`)) : null;

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4" data-testid="email-rule-form" noValidate>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-base font-semibold text-fg">{t("legend")}</legend>
        {(["team", "agency", "brand", "hero"] as const).map((key) =>
          key === "agency" ? (
            <div key={key} className="flex items-start justify-between gap-3 rounded-xl border border-border p-3" data-testid="email-rule-agency">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="type-body-sm font-semibold text-fg">{t("profiles.agency.label")}</span>
                <span className="type-caption text-fg-muted">{t("profiles.agency.help")}</span>
              </div>
              <Badge variant="success" size="sm">
                {t("fixed")}
              </Badge>
            </div>
          ) : (
            <div key={key} className="rounded-xl border border-border p-3">
              <input type="hidden" name={key} value={profiles[key] ? "true" : "false"} />
              <Switch
                checked={profiles[key]}
                onCheckedChange={(on) => setProfiles((p) => ({ ...p, [key]: on }))}
                label={
                  <span className="flex flex-wrap items-center gap-2">
                    {t(`profiles.${key}.label`)}
                    <Badge variant={profiles[key] ? "success" : "neutral"} size="sm">
                      {profiles[key] ? t("on") : t("off")}
                    </Badge>
                  </span>
                }
                description={t(`profiles.${key}.help`)}
                data-testid={`email-rule-${key}`}
              />
            </div>
          ),
        )}
      </fieldset>

      <FormField label={t("domains")} hint={t("domainsHint")}>
        <Textarea name="domains" rows={3} value={domainsText} onChange={(e) => setDomainsText(e.target.value)} spellCheck={false} autoCapitalize="none" data-testid="email-rule-domains" />
      </FormField>
      <p className="type-caption text-fg-muted">{t("appleNote")}</p>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending} data-testid="email-rule-save">
          {pending ? t("saving") : t("save")}
        </Button>
        <span className="type-caption text-fg-muted" data-testid="email-rule-updated">
          {updatedLabel}
        </span>
      </div>
      {error ? (
        <p role="alert" className="type-body-sm font-medium text-danger" data-testid="email-rule-error">
          {error}
        </p>
      ) : null}

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("confirmTitle")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={confirm} data-testid="email-rule-confirm">
              {t("confirm")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 type-body-sm text-fg">
          <p>{t("confirmBody", { profiles: list(changes.turnedOn.map((k) => tp(k))) })}</p>
          <p className="text-fg-muted">{t("confirmOutside", { count: changes.turnedOn.reduce((sum, k) => sum + (outsideByProfile[k] ?? 0), 0) })}</p>
        </div>
      </Dialog>
    </form>
  );
}
