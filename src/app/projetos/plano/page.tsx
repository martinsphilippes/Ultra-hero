import type { Metadata } from "next";
import { FolderKanban } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { PlanListView } from "@/components/group-projects/PlanListView";
import { EmptyState, PageHeader } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { isPlanView, isPriority } from "@/lib/group-projects/format";
import { listGroupProjects, myPlanPartner } from "@/lib/group-projects/queries";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groupProjects.meta");
  return { title: t("title") };
}

type Props = { searchParams: Promise<{ prioridade?: string; ver?: string }> };

// Plano de projetos para a organização parceira (0147, ex.: Belgos): só os projetos em que ela tem responsável (no
// projeto ou numa microetapa), com os mesmos alertas de prazo. Quem é da Groscove volta para a porta da equipe.
export default async function PartnerPlanPage({ searchParams }: Props) {
  const [{ prioridade, ver }, t, locale, partner, projects] = await Promise.all([searchParams, getTranslations("groupProjects"), getLocale() as Promise<Locale>, myPlanPartner(), listGroupProjects()]);
  if (!partner) {
    if (projects?.some((p) => p.viewer_side === "groscove")) redirect("/agencia/plano-de-projetos");
    notFound();
  }
  return (
    <div className="flex flex-col gap-5" data-testid="partner-plan">
      <PageHeader title={t("title")} description={t("partnerView.description", { partner: partner.name })} />
      {!projects || projects.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState icon={<FolderKanban />} title={t("partnerView.empty", { partner: partner.name })} description={t("partnerView.emptyHint")} />
        </div>
      ) : (
        <PlanListView projects={projects} basePath="/projetos/plano" priority={isPriority(prioridade) ? prioridade : null} view={isPlanView(ver) ? ver : null} locale={locale} />
      )}
    </div>
  );
}
