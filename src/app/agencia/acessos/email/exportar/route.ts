import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { formatDateTime } from "@/i18n/format";
import { getLocale } from "@/i18n/server";
import { EMAIL_RULE_PROFILES, emailRuleExportRows, type EmailRuleExportLabels } from "@/lib/access/email-rule";
import { loadEmailRuleReport } from "@/lib/access/email-rule-server";
import { exportFileName } from "@/lib/access/heroes";
import { canApproveAccess } from "@/lib/access/presidency";
import { csvSeparatorFor } from "@/lib/group-projects/import-template";
import { XLSX_MIME } from "@/lib/spreadsheet/read";
import { buildCsv, buildXlsx } from "@/lib/spreadsheet/write";

export const dynamic = "force-dynamic";

const COLUMNS = ["profile", "name", "email", "domain", "createdAt", "lastSignInAt", "approval"] as const;
const WIDTHS = [14, 32, 30, 24, 20, 20, 14];

// Relatório das contas com outro e-mail (A18/D8, 0153): ?formato=xlsx (padrão) ou csv. Só relatório (nada é bloqueado).
// Só a Presidência e os ADMs (o banco confere de novo e registra o download na auditoria); para os demais, 404.
export async function GET(request: NextRequest) {
  if (!(await canApproveAccess())) return new NextResponse("Not found", { status: 404 });
  const format = request.nextUrl.searchParams.get("formato") ?? "xlsx";
  if (format !== "xlsx" && format !== "csv") return new NextResponse("Bad request", { status: 400 });

  const load = await loadEmailRuleReport({ export: true });
  if (load.state === "forbidden") return new NextResponse("Not found", { status: 404 });
  if (load.state !== "ok") return new NextResponse("Service unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });

  const [locale, t] = await Promise.all([getLocale(), getTranslations("accessCenter.email.report")]);
  const labels: EmailRuleExportLabels = {
    columns: Object.fromEntries(COLUMNS.map((c) => [c, t(`exportColumns.${c}`)])) as EmailRuleExportLabels["columns"],
    profiles: Object.fromEntries(EMAIL_RULE_PROFILES.map((p) => [p, t(`profiles.${p}`)])) as EmailRuleExportLabels["profiles"],
    approvals: { pending: t("approvals.pending"), approved: t("approvals.approved"), rejected: t("approvals.rejected") },
  };
  const sheet = emailRuleExportRows(load.report.outside, labels, (iso) => formatDateTime(iso, locale));
  const fileName = exportFileName(t("exportFile"), format);
  const headers = { "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "private, no-store" };
  if (format === "csv") return new NextResponse(buildCsv(sheet, csvSeparatorFor(locale), { safeText: true }), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  return new NextResponse(Buffer.from(buildXlsx([{ name: t("exportFile"), rows: sheet, header: true, widths: WIDTHS }])), { headers: { ...headers, "Content-Type": XLSX_MIME } });
}
