import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PlanDetailView } from "@/components/group-projects/PlanDetailView";
import type { Locale } from "@/i18n/config";
import { requireAgency } from "@/lib/agency/server";
import { listGroupMembers, listPlanPartners, loadGroupProject } from "@/lib/group-projects/queries";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ number: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  const t = await getTranslations("groupProjects.meta");
  return { title: `${t("title")} · ${number.padStart(2, "0")}` };
}

// Ficha do projeto (0137) para a equipe Groscove: gestor+ edita a ficha e as microetapas (0147: responsáveis dos dois
// lados, prazo e valor); responsável, apoio e responsável da microetapa marcam; todos comentam e veem os anexos.
export default async function GroupProjectPage({ params }: Props) {
  const { number: raw } = await params;
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1 || number > 999) notFound();
  const ctx = await requireAgency("staff");
  if (ctx.agency.slug !== "groscove" && !ctx.platformAdmin) notFound();
  const [locale, project, members, partners] = await Promise.all([getLocale() as Promise<Locale>, loadGroupProject(number), listGroupMembers(), listPlanPartners()]);
  if (!project) notFound();
  const partnerOptions = (partners ?? [])
    .filter((p) => p.status === "active")
    .map((p) => ({ id: p.id, name: p.name, members: p.members.map((m) => ({ id: m.userId, name: m.name })) }));
  return <PlanDetailView project={project} basePath="/agencia/plano-de-projetos" locale={locale} members={members} partners={partnerOptions} />;
}
