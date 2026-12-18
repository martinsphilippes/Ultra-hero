import "server-only";
import { createClient } from "@/lib/supabase/server";
import { type AppliedRow, type ImportContext, parseAppliedRows, parseImportContext } from "./import";

// Importação do Plano de projetos (0152): o que a tela precisa do banco (Gestor+ da Groscove). Antes da 0152 no banco a
// função não existe: a tela mostra "ainda não disponível" em vez de quebrar. Só a recusa do banco (42501) vira "sem
// permissão"; uma falha passageira também mostra "ainda não disponível", não um "sem permissão" que não é verdade.

export type PlanImportState = { state: "ok"; context: ImportContext } | { state: "forbidden" } | { state: "unavailable" };

export async function loadPlanImportContext(): Promise<PlanImportState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_import_context");
  if (error) return error.code === "42501" ? { state: "forbidden" } : { state: "unavailable" };
  const context = parseImportContext(data);
  return context ? { state: "ok", context } : { state: "unavailable" };
}

export type PlanImportRecord = {
  id: string;
  name: string;
  mime: string;
  size: number;
  sheet: string;
  rowsTotal: number;
  created: number;
  skipped: number;
  appliedAt: string;
  by: string | null;
  rows: AppliedRow[];
  projects: Array<{ number: number; name: string; row: number | null }>;
};

const arr = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : []);

/** Histórico (as mais recentes primeiro); vazio fora do Gestor+ ou antes da 0152. */
export async function listPlanImports(limit = 20): Promise<PlanImportRecord[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_imports_list", { p_limit: limit });
  if (error) return [];
  return arr(data)
    .filter((i) => typeof i.id === "string")
    .map((i) => ({
      id: String(i.id),
      name: String(i.name ?? ""),
      mime: String(i.mime ?? ""),
      size: Number(i.size_bytes) || 0,
      sheet: String(i.sheet ?? ""),
      rowsTotal: Number(i.rows_total) || 0,
      created: Number(i.created_count) || 0,
      skipped: Number(i.skipped_count) || 0,
      appliedAt: String(i.applied_at ?? ""),
      by: typeof i.created_by_name === "string" && i.created_by_name ? i.created_by_name : null,
      rows: parseAppliedRows(i.result),
      projects: arr(i.projects)
        .filter((p) => Number.isInteger(Number(p.number)))
        .map((p) => ({ number: Number(p.number), name: String(p.name ?? ""), row: Number.isInteger(Number(p.row)) && p.row !== null ? Number(p.row) : null })),
    }));
}
