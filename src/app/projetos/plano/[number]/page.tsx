import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { PlanDetailView } from "@/components/group-projects/PlanDetailView";
import type { Locale } from "@/i18n/config";
import { loadGroupProject } from "@/lib/group-projects/queries";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ number: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  const t = await getTranslations("groupProjects.meta");
  return { title: `${t("title")} · ${number.padStart(2, "0")}` };
}

// Ficha do projeto para a organização parceira (0147): o banco devolve o projeto só se ela tem responsável nele, sem
// e-mails e sem o que a Groscove marcou como "só equipe". Ela marca e anexa no que é dela e comenta no projeto.
export default async function PartnerPlanProjectPage({ params }: Props) {
  const { number: raw } = await params;
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1 || number > 999) notFound();
  const [locale, project] = await Promise.all([getLocale() as Promise<Locale>, loadGroupProject(number)]);
  if (!project) notFound();
  if (project.viewerSide === "groscove") redirect(`/agencia/plano-de-projetos/${number}`);
  return <PlanDetailView project={project} basePath="/projetos/plano" locale={locale} members={[]} partners={[]} />;
}
