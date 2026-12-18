import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AdRulesGuide } from "@/components/help/AdRulesGuide";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adRules.meta");
  return { title: t("title") };
}

// Publicidade e CONAR (Fase 7, A16, D11) no portal da Indústria: todo membro lê, e a equipe também (a Presidência é membro;
// o admin geral supervisiona por aqui). O layout de /agencia já barra quem não é da Indústria.
export default function AgencyAdRulesPage() {
  return <AdRulesGuide />;
}
