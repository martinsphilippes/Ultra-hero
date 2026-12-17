import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PartnerAdmin } from "@/components/group-projects/PartnerAdmin";
import { EmptyState, PageHeader } from "@/components/ui";
import { agencyCan } from "@/lib/agency/roles";
import { requireAgency } from "@/lib/agency/server";
import { listPlanPartners } from "@/lib/group-projects/queries";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groupProjects.partners");
  return { title: t("title") };
}

// Organizações parceiras do plano (0147): a equipe Groscove vê quem é de cada organização; o Adm (e o admin geral)
// cadastra a organização e as pessoas pela conta que já existe. A pessoa da parceira vê só os projetos em que a
// organização tem responsável, em /projetos/plano.
export default async function PlanPartnersPage() {
  const ctx = await requireAgency("staff");
  if (ctx.agency.slug !== "groscove" && !ctx.platformAdmin) notFound();
  const [t, partners] = await Promise.all([getTranslations("groupProjects.partners"), listPlanPartners()]);
  return (
    <div className="flex flex-col gap-5" data-testid="plan-partners-page">
      <PageHeader title={t("title")} description={t("description")} backHref="/agencia/plano-de-projetos" backLabel={t("back")} />
      {partners === null ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<Building2 />} title={t("unavailable")} />
        </div>
      ) : (
        <PartnerAdmin
          partners={partners.map((p) => ({ id: p.id, name: p.name, status: p.status, projects: p.projects, members: p.members.map((m) => ({ userId: m.userId, name: m.name, email: m.email })) }))}
          canManage={agencyCan(ctx.role, "admin", ctx.platformAdmin)}
        />
      )}
    </div>
  );
}
