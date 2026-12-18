import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AdRulesGuide } from "@/components/help/AdRulesGuide";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adRules.meta");
  return { title: t("title") };
}

// Publicidade e CONAR (Fase 7, A16, D11) no "Como trabalhamos" do Hero: todo Hero do portal lê (com ou sem casting). O
// layout de /heroi já barra quem não é Hero.
export default async function HeroAdRulesPage() {
  const t = await getTranslations("adRules");
  return <AdRulesGuide backHref="/heroi/como-trabalhamos" backLabel={t("back")} />;
}
