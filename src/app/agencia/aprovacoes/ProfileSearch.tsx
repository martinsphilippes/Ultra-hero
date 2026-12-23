"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { Button, Input } from "@/components/ui";
import type { ProfileCard, ProfileLinkError } from "@/lib/access/profiles";
import { searchProfilesAction } from "./actions";
import { ProfileOption, type LinkAccount } from "./ProfileOption";

// Quando a sugestão não acha (nome artístico bem diferente do civil): quem aprova procura o perfil pelo nome.
export function ProfileSearch({ account, label }: { account: LinkAccount; label: string }) {
  const t = useTranslations("access.link");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ProfileCard[] | null>(null);
  const [error, setError] = useState<ProfileLinkError | null>(null);
  const [pending, start] = useTransition();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    start(async () => {
      const result = await searchProfilesAction(query);
      if (!result.ok) return setError(result.error);
      setItems(result.items);
    });
  };
  return (
    <details className="flex flex-col gap-3" data-testid="profile-search">
      <summary className="w-fit cursor-pointer py-1 text-sm font-semibold text-accent-text underline-offset-2 hover:underline">{label}</summary>
      <div className="mt-2 flex flex-col gap-3">
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-muted" aria-hidden="true" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={80} className="pl-9" aria-label={t("searchLabel")} placeholder={t("searchLabel")} data-testid="profile-search-input" />
          </div>
          <Button type="submit" variant="secondary" loading={pending} data-testid="profile-search-submit">
            {t("search")}
          </Button>
        </form>
        <div role="status">
          {items && items.length === 0 ? <p className="type-body-sm text-fg-muted">{t("searchNone")}</p> : null}
          {error ? <p className="type-caption font-medium text-danger">{t(`errors.${error}`)}</p> : null}
        </div>
        {items && items.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {items.map((card) => (
              <ProfileOption key={card.id} account={account} card={card} dismissible={false} />
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
