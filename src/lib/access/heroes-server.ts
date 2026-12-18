import "server-only";
import { isMissingSchema } from "@/lib/supabase/helpers";
import { createClient } from "@/lib/supabase/server";
import { parseHeroAccessList, type HeroAccessRow } from "./heroes";

export type HeroAccessLoad = { state: "ok"; rows: HeroAccessRow[] } | { state: "forbidden" } | { state: "unavailable" };

/**
 * Lista dos Heros (A5, 0153) com o token de quem pede: o banco confere de novo se a pessoa aprova cadastros (Presidência
 * e ADMs). Exportar (p_export) fica na auditoria com a quantidade de linhas. Banco sem a 0153 ou falha passageira:
 * "ainda não disponível" (nunca "sem permissão" por engano).
 */
export async function loadHeroAccessList(opts: { export?: boolean } = {}): Promise<HeroAccessLoad> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("hero_access_list", { p_export: opts.export === true });
  if (error) return error.code === "42501" && !isMissingSchema(error) ? { state: "forbidden" } : { state: "unavailable" };
  return { state: "ok", rows: parseHeroAccessList(data) };
}
