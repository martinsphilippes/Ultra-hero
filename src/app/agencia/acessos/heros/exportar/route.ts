import { NextResponse, type NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { formatDateTime } from "@/i18n/format";
import { getLocale } from "@/i18n/server";
import { HERO_ACCESS_STATES, exportFileName, filterHeroAccess, heroAccessExportRows, parseHeroAccessFilters, type HeroAccessExportLabels } from "@/lib/access/heroes";
import { loadHeroAccessList } from "@/lib/access/heroes-server";
import { canApproveAccess } from "@/lib/access/presidency";
import { csvSeparatorFor } from "@/lib/group-projects/import-template";
import { siteUrl } from "@/lib/health/config";
import { XLSX_MIME } from "@/lib/spreadsheet/read";
import { buildCsv, buildXlsx } from "@/lib/spreadsheet/write";

export const dynamic = "force-dynamic";

const COLUMNS = ["name", "page", "pageStatus", "agencies", "account", "state", "email", "domain", "accountCreatedAt", "lastSignInAt", "app", "appSeenAt", "inviteExpiresAt"] as const;
const WIDTHS = [32, 44, 18, 28, 10, 22, 30, 24, 20, 20, 16, 20, 20];

// Lista dos Heros para baixar (A5, 0153): ?formato=xlsx (padrão) ou csv, com os mesmos filtros da tela. Só a Presidência
// e os ADMs (o banco confere de novo e registra o download na auditoria); para os demais, 404.
export async function GET(request: NextRequest) {
  if (!(await canApproveAccess())) return new NextResponse("Not found", { status: 404 });
  const format = request.nextUrl.searchParams.get("formato") ?? "xlsx";
  if (format !== "xlsx" && format !== "csv") return new NextResponse("Bad request", { status: 400 });

  const load = await loadHeroAccessList({ export: true });
  if (load.state === "forbidden") return new NextResponse("Not found", { status: 404 });
  if (load.state !== "ok") return new NextResponse("Service unavailable", { status: 503, headers: { "Cache-Control": "no-store" } });

  const params = Object.fromEntries(request.nextUrl.searchParams.entries());
  const rows = filterHeroAccess(load.rows, { ...parseHeroAccessFilters(params), page: 1 });
  const [locale, t] = await Promise.all([getLocale(), getTranslations("accessCenter.heroes")]);
  const labels: HeroAccessExportLabels = {
    columns: Object.fromEntries(COLUMNS.map((c) => [c, t(`exportColumns.${c}`)])) as HeroAccessExportLabels["columns"],
    states: Object.fromEntries(HERO_ACCESS_STATES.map((s) => [s, t(`states.${s}`)])) as HeroAccessExportLabels["states"],
    pageStatuses: { active: t("pageStatus.active"), pending: t("pageStatus.pending"), suspended: t("pageStatus.suspended") },
    yes: t("yes"),
    no: t("no"),
    platforms: { ios: t("platforms.ios"), android: t("platforms.android") },
  };
  const base = siteUrl() || request.nextUrl.origin;
  const sheet = heroAccessExportRows(rows, labels, (iso) => formatDateTime(iso, locale), (slug) => `${base}/personalities/${slug}`);
  const fileName = exportFileName(t("exportFile"), format);
  const headers = { "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "private, no-store" };
  // CSV: texto que começa com = + - @ vira texto (nome ou Indústria digitados não viram fórmula na planilha).
  if (format === "csv") return new NextResponse(buildCsv(sheet, csvSeparatorFor(locale), { safeText: true }), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  return new NextResponse(Buffer.from(buildXlsx([{ name: t("exportFile"), rows: sheet, header: true, widths: WIDTHS }])), { headers: { ...headers, "Content-Type": XLSX_MIME } });
}
