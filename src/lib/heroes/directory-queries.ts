import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { safeAvatarSrc, supabaseBaseUrl } from "@/lib/avatar/paths";
import type { Database } from "@/lib/supabase/database.types";
import { categoriesByCreator, creatorsForCategory, filterHeroesByName, photoFirst, visibleCategories } from "./categories";
import { fetchHeroCategoryLinks } from "./category-queries";
import { HERO_BLOCK_SIZE, parseHeroDirectory, type HeroDirectory, type HeroDirectoryQuery } from "./directory";
import { HOUSE_SLUG } from "./house";

type Client = SupabaseClient<Database>;

/**
 * Um bloco da lista de Heros, filtrado e contado pelo banco (heroes_directory, 0158). Lança em erro de leitura. No banco sem a
 * 0158 (o site é publicado antes da migração), monta o mesmo resultado como antes, sem a divisão por país.
 */
export async function fetchHeroDirectory(supabase: Client, { q, country, categoryId, offset }: HeroDirectoryQuery): Promise<HeroDirectory> {
  const { data, error } = await supabase.rpc("heroes_directory", {
    p_q: q || undefined,
    p_country: country ?? undefined,
    p_category: categoryId ?? undefined,
    p_limit: HERO_BLOCK_SIZE,
    p_offset: offset,
  });
  if (error?.code === "PGRST202" || error?.code === "42883") return directoryFromTables(supabase, { q, categoryId, offset });
  const directory = error ? null : parseHeroDirectory(data);
  if (!directory) throw new Error(error?.message ?? "heroes_directory");
  return directory;
}

async function directoryFromTables(supabase: Client, { q, categoryId, offset }: Omit<HeroDirectoryQuery, "country">): Promise<HeroDirectory> {
  const [{ data, error }, { categories, links }] = await Promise.all([
    supabase
      .from("creator_profiles")
      .select("id, slug, name, headline, bio, avatar_url, is_fictional")
      .eq("status", "active")
      .neq("slug", HOUSE_SLUG)
      .order("sort_order")
      .order("name"),
    fetchHeroCategoryLinks(supabase),
  ]);
  if (error) throw new Error(error.message);
  const base = supabaseBaseUrl();
  const all = photoFirst(data ?? [], (hero) => Boolean(safeAvatarSrc(hero.avatar_url, base)));
  const found = filterHeroesByName(creatorsForCategory(all, links, categoryId), q);
  const badges = categoriesByCreator(links, categories);
  return {
    items: found.slice(offset, offset + HERO_BLOCK_SIZE).map((hero) => ({
      id: hero.id,
      slug: hero.slug,
      name: hero.name,
      headline: hero.headline,
      bio: hero.bio,
      avatarUrl: hero.avatar_url,
      fictional: hero.is_fictional,
      categoryIds: (badges.get(hero.id) ?? []).map((category) => category.id),
    })),
    total: found.length,
    countries: null,
    categoryCounts: new Map(visibleCategories(categories, links, all.map((hero) => hero.id)).map((category) => [category.id, category.count])),
  };
}
