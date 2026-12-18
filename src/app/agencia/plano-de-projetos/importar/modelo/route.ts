import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { getLocale } from "@/i18n/server";
import { getAgencyContext } from "@/lib/agency/server";
import { PRIORITIES, PROJECT_STATUSES } from "@/lib/group-projects/format";
import { TEMPLATE_FIELDS, type TemplateLabels, csvSeparatorFor, isTemplateFormat, templateCsv, templateFileName, templateXlsx } from "@/lib/group-projects/import-template";
import { XLSX_MIME } from "@/lib/spreadsheet/read";

export const dynamic = "force-dynamic";

const INSTRUCTION_LINES = 11;

// Modelo da importação do Plano de projetos (0152), no idioma de quem baixa: ?formato=xlsx (padrão) ou csv. Toda a
// equipe da Groscove baixa (o colaborador pode preencher e passar ao Gestor, que importa); fora dela, 404.
export async function GET(request: NextRequest) {
  const ctx = await getAgencyContext();
  if (ctx.state !== "ok" || (ctx.agency.slug !== "groscove" && !ctx.platformAdmin)) return new NextResponse("Not found", { status: 404 });
  const format = request.nextUrl.searchParams.get("formato") ?? "xlsx";
  if (!isTemplateFormat(format)) return new NextResponse("Bad request", { status: 400 });

  const [locale, t, tg] = await Promise.all([getLocale(), getTranslations("planImport.template"), getTranslations("groupProjects")]);
  const labels: TemplateLabels = {
    sheetName: t("sheetName"),
    instructionsSheet: t("instructionsSheet"),
    columns: Object.fromEntries(TEMPLATE_FIELDS.map((f) => [f, t(`columns.${f}`)])) as TemplateLabels["columns"],
    priorities: Object.fromEntries(PRIORITIES.map((p) => [p, tg(`priorities.${p}.label`)])) as TemplateLabels["priorities"],
    statuses: Object.fromEntries(PROJECT_STATUSES.map((s) => [s, tg(`statuses.${s}`)])) as TemplateLabels["statuses"],
    instructions: Array.from({ length: INSTRUCTION_LINES }, (_, i) => t(`instructions.l${i + 1}`)),
  };
  const fileName = templateFileName(t("fileName"), format);
  const headers = { "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "private, no-store" };
  if (format === "csv") return new NextResponse(templateCsv(labels, csvSeparatorFor(locale)), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  return new NextResponse(Buffer.from(templateXlsx(labels)), { headers: { ...headers, "Content-Type": XLSX_MIME } });
}
