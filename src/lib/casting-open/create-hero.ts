import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { ClaimCandidate } from "./actions";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * O nome (ou o e-mail) já é de um perfil (0157). profile_exists: há um sem conta, que pode ser o da pessoa ("Sou eu");
 * hero_exists: só há Hero com conta, e a pessoa pode estar se cadastrando pela segunda vez.
 */
export type HeroExists = { code: "profile_exists" | "hero_exists"; candidates: ClaimCandidate[] };

/** Perfis sem conta que podem ser da pessoa, por cada nome que ela usa (artístico e civil), sem repetir. */
export async function findClaimCandidates(supabase: Client, names: Array<string | null | undefined>): Promise<ClaimCandidate[]> {
  const queries = [...new Set(names.map((n) => (n ?? "").trim()).filter((n) => n.length >= 2 && n.length <= 80))];
  const results = await Promise.all(queries.map((name) => supabase.rpc("hero_claim_candidates", { p_name: name })));
  const found = new Map<string, ClaimCandidate>();
  for (const { data } of results) for (const c of Array.isArray(data) ? (data as ClaimCandidate[]) : []) if (!found.has(c.id)) found.set(c.id, c);
  return [...found.values()].sort((a, b) => Number(b.email_matches) - Number(a.email_matches)).slice(0, 8);
}

/**
 * Cria a página do Hero da pessoa. Com o nome de um perfil que já existe, o banco recusa e a tela pergunta "É você?";
 * confirmed = a pessoa viu e disse que é outra.
 */
export async function createMyHero(supabase: Client, name: string, confirmed: boolean): Promise<{ ok: true } | { ok: false; error: unknown; exists?: HeroExists }> {
  const { error } = await supabase.rpc(confirmed ? "creator_create_new_hero" : "creator_create_my_hero", { p_name: name });
  if (!error) return { ok: true };
  if (error.message.includes("profile_exists")) return { ok: false, error, exists: { code: "profile_exists", candidates: await findClaimCandidates(supabase, [name]) } };
  if (error.message.includes("hero_exists")) return { ok: false, error, exists: { code: "hero_exists", candidates: [] } };
  return { ok: false, error };
}
