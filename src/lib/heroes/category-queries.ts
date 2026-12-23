import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { HeroCategory, HeroCategoryLink } from "./categories";

// Leituras das categorias dos Heros (0049). Sem a 0049 no banco (tabelas ausentes) ou com erro de
// leitura, devolve listas vazias: a lista de Heros mostra só "Todos" e os cards ficam sem selo.

type Client = SupabaseClient<Database>;

export type HeroCategoryData = { categories: HeroCategory[]; links: HeroCategoryLink[]; available: boolean };

/** Categorias ativas, na ordem do admin. */
export async function fetchHeroCategories(supabase: Client): Promise<Omit<HeroCategoryData, "links">> {
  try {
    // ativo explícito: o admin também lê as inativas pela política de escrita
    const { data, error } = await supabase.from("hero_categories").select("id, slug, name, sort_order").eq("is_active", true).order("sort_order").order("slug");
    if (error) return { categories: [], available: false };
    return { categories: (data ?? []).map((row) => ({ id: row.id, slug: row.slug, name: row.name, sortOrder: row.sort_order })), available: true };
  } catch {
    return { categories: [], available: false };
  }
}

/** Categorias com os Heros de cada uma. Só para o banco sem a 0158: com ela, a lista já traz as categorias e as contagens. */
export async function fetchHeroCategoryLinks(supabase: Client): Promise<HeroCategoryData> {
  try {
    const [list, linksRes] = await Promise.all([fetchHeroCategories(supabase), supabase.from("creator_category_links").select("creator_id, category_id, position")]);
    if (!list.available || linksRes.error) return { categories: [], links: [], available: false };
    const active = new Set(list.categories.map((c) => c.id));
    const links = (linksRes.data ?? [])
      .filter((row) => active.has(row.category_id))
      .map((row) => ({ creatorId: row.creator_id, categoryId: row.category_id, position: row.position }));
    return { categories: list.categories, links, available: true };
  } catch {
    return { categories: [], links: [], available: false };
  }
}
