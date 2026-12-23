"use client";

import { BadgeCheck, UserRoundCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Avatar, Button } from "@/components/ui";
import { claimProfileAction, type ClaimCandidate } from "@/lib/casting-open/actions";

// Perfis que a Groscove já criou, com "Sou eu": o pedido vai para quem aprova os cadastros, que confere e liga a conta.
export function ClaimCandidates({ items, disabled = false }: { items: ClaimCandidate[]; disabled?: boolean }) {
  const t = useTranslations("heroClaim");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <ul className="flex flex-col gap-2">
        {items.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3" data-testid="hero-claim-candidate">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar src={c.photo} name={c.name} size="md" alt="" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-fg">{c.name}</p>
                <p className="line-clamp-2 type-caption text-fg-muted">{[c.category, [c.city, c.state].filter(Boolean).join(" · "), c.agency].filter(Boolean).join(" · ")}</p>
                {c.email_matches ? (
                  <p className="inline-flex items-center gap-1 type-caption text-success">
                    <BadgeCheck className="size-3.5" aria-hidden="true" />
                    {t("emailMatches")}
                  </p>
                ) : null}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              leadingIcon={<UserRoundCheck />}
              disabled={pending || disabled}
              loading={pending && chosen === c.id}
              onClick={() => {
                setChosen(c.id);
                setError(null);
                start(async () => {
                  const r = await claimProfileAction(c.id);
                  if (!r.ok) return setError(r.error);
                  router.refresh();
                });
              }}
              data-testid="hero-claim-me"
            >
              {t("itsMe")}
              <span className="sr-only">: {c.name}</span>
            </Button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="type-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
