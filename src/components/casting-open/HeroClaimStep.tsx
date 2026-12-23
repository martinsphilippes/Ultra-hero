"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { searchClaimCandidatesAction, type ClaimCandidate } from "@/lib/casting-open/actions";
import { Button, Input } from "@/components/ui";
import { ClaimCandidates } from "./ClaimCandidates";

// "É você?" (reunião Groscove): antes de criar um Hero do zero, o cadastro mostra os perfis do casting com nome
// parecido. "Sou eu" envia o pedido a quem aprova os cadastros (0157; perfil de outra indústria, ao Adm dela); "Não sou
// nenhum deles" segue para criar o Hero novo (children), que ainda confere se o nome já existe.
export function HeroClaimStep({ initial, initialName, children }: { initial: ClaimCandidate[]; initialName: string; children: ReactNode }) {
  const t = useTranslations("heroClaim");
  const [items, setItems] = useState(initial);
  const [name, setName] = useState(initialName);
  const [skip, setSkip] = useState(initial.length === 0);
  const [pending, start] = useTransition();

  if (skip) {
    return (
      <div className="flex flex-col gap-4">
        {children}
        <button type="button" onClick={() => setSkip(false)} className="w-fit text-sm font-semibold text-accent-text underline">
          {t("searchAgain")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="hero-claim">
      <div className="flex flex-col gap-1">
        <h2 className="type-h3 text-fg">{t("title")}</h2>
        <p className="type-body-sm text-fg-muted">{t("body")}</p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => setItems(await searchClaimCandidatesAction(name)));
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-muted" aria-hidden="true" />
          <Input value={name} onChange={(e) => setName(e.target.value)} className="pl-9" aria-label={t("searchLabel")} placeholder={t("searchLabel")} />
        </div>
        <Button type="submit" variant="secondary" loading={pending}>
          {t("search")}
        </Button>
      </form>
      {items.length === 0 ? <p className="type-body-sm text-fg-muted">{t("none")}</p> : null}
      <ClaimCandidates items={items} disabled={pending} />
      <Button type="button" variant="ghost" onClick={() => setSkip(true)} data-testid="hero-claim-skip">
        {t("notMe")}
      </Button>
    </div>
  );
}
