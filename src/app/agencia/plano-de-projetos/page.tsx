import type { Metadata } from "next";
import { Building2, FileSpreadsheet } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NewProjectDialog } from "@/components/group-projects/NewProjectDialog";
import { PlanListView } from "@/components/group-projects/PlanListView";
import { PageHeader, buttonBase, buttonSizes, buttonVariants } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { agencyCan } from "@/lib/agency/roles";
import { requireAgency } from "@/lib/agency/server";
import { isPlanView, isPriority } from "@/lib/group-projects/format";
import { loadPlanImportContext } from "@/lib/group-projects/import-queries";
import { listGroupProjects } from "@/lib/group-projects/queries";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("groupProjects.meta");
  return { title: t("title") };
}

type Props = { searchParams: Promise<{ prioridade?: string; ver?: string }> };

// Plano de projetos (0137): os 25 projetos da Groscove na ordem oficial, com nota, prioridade (cores D6), responsável e o
// progresso das 30 microetapas. Só a equipe da Groscove vê esta porta; a organização parceira (0147) usa /projetos/plano.
// Com a 0152, o Gestor+ cria projeto novo e importa planilha daqui (os botões só aparecem com a migração no banco).
export default async function GroupProjectsPage({ searchParams }: Props) {
  const ctx = await requireAgency("staff");
  if (ctx.agency.slug !== "groscove" && !ctx.platformAdmin) notFound();
  const canManage = agencyCan(ctx.role, "manager", ctx.platformAdmin);
  const [{ prioridade, ver }, t, ti, locale, projects, importState] = await Promise.all([
    searchParams,
    getTranslations("groupProjects"),
    getTranslations("planImport"),
    getLocale() as Promise<Locale>,
    listGroupProjects(),
    canManage ? loadPlanImportContext() : null,
  ]);
  if (!projects) notFound();
  const extended = projects.some((p) => p.extended);
  const members = importState?.state === "ok" ? importState.context.members.map((m) => ({ id: m.id, name: m.name })) : null;
  const secondary = cn(buttonBase, buttonVariants.secondary, buttonSizes.sm);

  return (
    <div className="flex flex-col gap-5" data-testid="group-projects">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          extended || members ? (
            <>
              {extended ? (
                <Link href="/agencia/plano-de-projetos/parceiros" className={secondary} data-testid="plan-partners-link">
                  <Building2 className="size-4" aria-hidden="true" />
                  {t("partners.link")}
                </Link>
              ) : null}
              {members ? (
                <>
                  <Link href="/agencia/plano-de-projetos/importar" className={secondary} data-testid="plan-import-link">
                    <FileSpreadsheet className="size-4" aria-hidden="true" />
                    {ti("link")}
                  </Link>
                  <NewProjectDialog members={members} basePath="/agencia/plano-de-projetos" />
                </>
              ) : null}
            </>
          ) : null
        }
      />
      <PlanListView projects={projects} basePath="/agencia/plano-de-projetos" priority={isPriority(prioridade) ? prioridade : null} view={isPlanView(ver) ? ver : null} locale={locale} />
    </div>
  );
}
