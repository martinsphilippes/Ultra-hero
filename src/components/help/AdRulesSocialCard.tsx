import { Scale } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { adRulesHref } from "@/lib/help/ad-rules";
import { getMyPortalItems } from "@/lib/portals/server";
import { DismissibleNotice } from "./DismissibleNotice";

// Área Social (Fase 7, A16, D11): quando a área abrir, quem cria ou negocia (Indústria, equipe e Heros) vê no topo do
// feed o lembrete do CONAR, com o link para o guia no portal de cada um. Fecha com o X e não volta neste aparelho.
// Consumidor, marca e organização parceira não veem.
export async function AdRulesSocialCard() {
  const [items, t, tc] = await Promise.all([getMyPortalItems(), getTranslations("adRules.social"), getTranslations("common.actions")]);
  const href = adRulesHref(items.map((item) => item.href));
  if (!href) return null;
  return (
    <DismissibleNotice
      storageKey="uh:social-ad-rules:v1"
      closeLabel={tc("close")}
      testId="social-ad-rules"
      className="mx-gutter flex items-start gap-3 rounded-2xl border border-border bg-surface p-4 md:mx-0"
    >
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-elevated text-accent-text">
        <Scale className="size-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-semibold text-fg">{t("title")}</p>
        <p className="type-caption text-fg-muted">{t("text")}</p>
        <Link href={href} data-testid="social-ad-rules-link" className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          {t("open")}
        </Link>
      </div>
    </DismissibleNotice>
  );
}
