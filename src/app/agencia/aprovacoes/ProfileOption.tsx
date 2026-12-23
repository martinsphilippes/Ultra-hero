"use client";

import { Link2, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Avatar, Badge, Button, useToast } from "@/components/ui";
import type { ProfileCard, ProfileLinkError } from "@/lib/access/profiles";
import type { RequestedProfile } from "@/lib/access/status";
import { decideClaimAction, dismissProfileAction, linkProfileAction, type LinkResult } from "./actions";

/** A conta que está chegando, como a tela a mostrou. */
export type LinkAccount = {
  userId: string;
  email: string | null;
  emailVerified: boolean;
  status: "pending" | "rejected" | "approved";
  requestedProfile?: RequestedProfile;
  /** a página que a própria conta criou: sai do ar ou passa a ser a do perfil */
  page?: string | null;
};

type Props = {
  account: LinkAccount;
  card: ProfileCard;
  /** pedido "Sou eu" feito pela própria pessoa: ligar e recusar respondem ao pedido */
  claimId?: string;
  /** resultado de busca não tem "não é a mesma pessoa" */
  dismissible?: boolean;
};

// Um perfil que a Groscove já criou e pode ser da pessoa (0157). Ligar dá à conta as propostas, os valores e os documentos
// do perfil: por isso pede confirmação, dizendo o que acontece. Perfil que já tem conta não se liga: só orienta.
export function ProfileOption({ account, card, claimId, dismissible = true }: Props) {
  const t = useTranslations("access.link");
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<ProfileLinkError | null>(null);
  const [pending, start] = useTransition();
  const email = account.email ?? "—";
  const place = [card.city, card.state].filter(Boolean).join("/");
  const meta = [card.category, place, card.slug ? null : t("noPage")].filter(Boolean).join(" · ");
  const proven = account.emailVerified && card.match === "email";
  // para conferir antes de ligar: a ficha do casting ou, sem ficha, a página no ar
  const href = card.talentId ? `/agencia/casting/${card.talentId}` : card.slug && card.live ? `/personalities/${card.slug}` : null;

  const run = (action: () => Promise<LinkResult>, done: string) => {
    setError(null);
    start(async () => {
      const result = await action();
      if (!result.ok) return setError(result.error);
      setConfirming(false);
      toast({ title: done, variant: "success" });
    });
  };
  const link = () =>
    run(
      () =>
        claimId
          ? decideClaimAction({ claimId, approve: true })
          : linkProfileAction({ userId: account.userId, profileId: card.id, status: account.status, requestedProfile: account.requestedProfile }),
      t("linkedToast", { email, name: card.name }),
    );
  const dismiss = () =>
    run(() => (claimId ? decideClaimAction({ claimId, approve: false }) : dismissProfileAction({ userId: account.userId, profileId: card.id })), t("dismissedToast", { name: card.name }));

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-bg p-3" data-testid="profile-option" data-profile={card.id}>
      <div className="flex min-w-0 items-center gap-3">
        <Avatar src={card.photo} name={card.name} size="lg" alt="" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            {href ? (
              <Link href={href} className="font-semibold text-fg underline-offset-2 hover:underline">
                {card.name}
              </Link>
            ) : (
              <span className="font-semibold text-fg">{card.name}</span>
            )}
            {card.match ? (
              <Badge size="sm" variant={card.match === "partial" ? "neutral" : "accent"} data-testid="profile-match">
                {t(`match.${card.match}`)}
              </Badge>
            ) : null}
          </span>
          {meta ? <span className="type-caption text-fg-muted">{meta}</span> : null}
          {card.contact ? <span className="break-all type-caption text-fg-muted">{t("contact", { email: card.contact })}</span> : null}
        </div>
      </div>

      {card.account ? (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 type-body-sm text-fg" data-testid="profile-taken">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          {account.status === "approved" ? t("takenApproved", { email: card.account }) : t("taken", { email: card.account })}
        </p>
      ) : null}

      {confirming ? (
        <div className="flex flex-col gap-3 rounded-lg border-2 border-accent bg-accent-soft p-3" role="group" aria-label={t("confirmTitle", { email, name: card.name })} data-testid="profile-confirm">
          <p className="font-semibold text-fg [overflow-wrap:anywhere]">{t("confirmTitle", { email, name: card.name })}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5 type-body-sm text-fg">
            <li>{t("confirmAccess")}</li>
            {account.page ? <li>{card.slug ? t("confirmPageRetired", { page: account.page }) : t("confirmPageKept", { page: account.page })}</li> : null}
            <li>{proven ? t("confirmProven") : t("confirmPerson")}</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" loading={pending} onClick={link} data-testid="profile-link-confirm">
              {t("confirm")}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {card.account ? null : (
            <Button type="button" size="sm" leadingIcon={<Link2 />} disabled={pending} onClick={() => setConfirming(true)} data-testid="profile-link">
              {claimId || account.status === "approved" ? t("link") : t("approveAndLink")}
              <span className="sr-only">: {card.name}</span>
            </Button>
          )}
          {dismissible ? (
            <Button type="button" size="sm" variant="secondary" loading={pending} onClick={dismiss} data-testid="profile-dismiss">
              {t("dismiss")}
              <span className="sr-only">: {card.name}</span>
            </Button>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="type-caption font-medium text-danger" data-testid="profile-error">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </li>
  );
}
