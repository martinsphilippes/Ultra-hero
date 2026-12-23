"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import type { HeroExists } from "@/lib/casting-open/create-hero";
import { ClaimCandidates } from "./ClaimCandidates";

// A pessoa tentou criar um Hero com o nome (ou o e-mail) de um perfil que já existe (0157): antes de nascer uma segunda
// página, a tela pergunta. Com perfil sem conta: "Sou eu". Com Hero que já tem conta: pode ser o segundo cadastro dela.
export function HeroExistsPanel({ exists, name, pending, onCreateAnyway, onBack }: { exists: HeroExists; name: string; pending: boolean; onCreateAnyway: () => void; onBack: () => void }) {
  const t = useTranslations("heroClaim");
  const free = exists.code === "profile_exists";
  return (
    <div className="flex flex-col gap-4" role="status" data-testid={free ? "hero-exists-profile" : "hero-exists-account"}>
      <div className="flex flex-col gap-1">
        <h2 className="type-h3 text-fg">{free ? t("existsTitle") : t("takenTitle", { name })}</h2>
        <p className="type-body-sm text-fg-muted">{free ? t("existsBody") : t("takenBody")}</p>
      </div>
      {exists.candidates.length > 0 ? <ClaimCandidates items={exists.candidates} disabled={pending} /> : null}
      <div className="flex flex-col gap-2">
        <Button type="button" variant="secondary" block loading={pending} onClick={onCreateAnyway} data-testid="hero-create-anyway">
          {t("createAnyway")}
        </Button>
        <Button type="button" variant="ghost" block disabled={pending} onClick={onBack} leadingIcon={<ArrowLeft />}>
          {t("changeName")}
        </Button>
      </div>
    </div>
  );
}
