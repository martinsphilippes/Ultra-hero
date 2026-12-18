import type { Metadata } from "next";
import { Download, FileSpreadsheet, Lock } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PlanImportHistory } from "@/components/group-projects/PlanImportHistory";
import { PlanImportWizard } from "@/components/group-projects/PlanImportWizard";
import { EmptyState, PageHeader, buttonBase, buttonSizes, buttonVariants } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { agencyCan } from "@/lib/agency/roles";
import { requireAgency } from "@/lib/agency/server";
import { todayKey } from "@/lib/group-projects/format";
import { listPlanImports, loadPlanImportContext } from "@/lib/group-projects/import-queries";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const BASE = "/agencia/plano-de-projetos";
const TEMPLATE = `${BASE}/importar/modelo`;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("planImport.meta");
  return { title: t("title") };
}

// Importação do Plano de projetos (A12, 0152): o Gestor+ da Groscove traz projetos de uma planilha (.xlsx ou .csv),
// confere a prévia e confirma; nada se repete. O modelo para preencher fica com toda a equipe da Groscove (o colaborador
// prepara e passa ao Gestor). Antes da 0152 no banco a tela avisa que ainda não está disponível.
export default async function PlanImportPage() {
  const ctx = await requireAgency("staff");
  if (ctx.agency.slug !== "groscove" && !ctx.platformAdmin) notFound();
  const [t, locale] = await Promise.all([getTranslations("planImport"), getLocale() as Promise<Locale>]);
  const canImport = agencyCan(ctx.role, "manager", ctx.platformAdmin);
  const state = canImport ? await loadPlanImportContext() : ({ state: "forbidden" } as const);
  const history = state.state === "ok" ? await listPlanImports(20) : [];
  const link = cn(buttonBase, buttonVariants.secondary, buttonSizes.sm);

  return (
    <div className="flex flex-col gap-5" data-testid="plan-import-page">
      <PageHeader title={t("title")} description={t("description")} backHref={BASE} backLabel={t("back")} />

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" aria-labelledby="plan-import-template" data-testid="plan-import-template">
        <div className="flex items-start gap-3">
          <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden="true" />
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id="plan-import-template" className="type-h3 text-fg">
              {t("template.title")}
            </h2>
            <p className="type-body-sm text-fg-muted">{t("template.body")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`${TEMPLATE}?formato=xlsx`} download className={link} data-testid="plan-template-xlsx">
            <Download className="size-4" aria-hidden="true" />
            {t("template.xlsx")}
          </a>
          <a href={`${TEMPLATE}?formato=csv`} download className={link} data-testid="plan-template-csv">
            <Download className="size-4" aria-hidden="true" />
            {t("template.csv")}
          </a>
        </div>
      </section>

      {state.state === "forbidden" ? (
        <EmptyState icon={<Lock />} title={t("forbidden.title")} description={t("forbidden.body")} size="sm" />
      ) : state.state === "unavailable" ? (
        <EmptyState icon={<FileSpreadsheet />} title={t("unavailable")} size="sm" />
      ) : (
        <>
          <PlanImportWizard context={state.context} today={todayKey()} locale={locale} basePath={BASE} />
          <PlanImportHistory imports={history} locale={locale} basePath={BASE} />
        </>
      )}
    </div>
  );
}
