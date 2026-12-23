"use server";

import { z } from "zod";
import type { LoadMoreResult } from "@/components/discover/EndlessList";
import { HeroCards } from "@/components/heroes/HeroCards";
import { HERO_SEARCH_MAX, parseSearchParam } from "@/lib/heroes/categories";
import { fetchHeroCategories } from "@/lib/heroes/category-queries";
import { directoryCursor, HERO_MAX_OFFSET } from "@/lib/heroes/directory";
import { fetchHeroDirectory } from "@/lib/heroes/directory-queries";
import { getFollowContext } from "@/lib/heroes/follow-context";
import { createClient } from "@/lib/supabase/server";
import { CASTING_COUNTRIES } from "@/lib/talent/country";

// Próximo bloco da lista de Heros, já renderizado. Os filtros são os da tela; o que cada pessoa vê é decidido pela RLS.
const schema = z.object({
  offset: z.number().int().min(0).max(HERO_MAX_OFFSET),
  q: z.string().max(HERO_SEARCH_MAX),
  country: z.enum(CASTING_COUNTRIES).nullable(),
  categoryId: z.uuid().nullable(),
});

export async function loadMoreHeroes(input: z.input<typeof schema>): Promise<LoadMoreResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const supabase = await createClient();
    const { offset, q, country, categoryId } = parsed.data;
    const [directory, { categories }, follow] = await Promise.all([
      fetchHeroDirectory(supabase, { q: parseSearchParam(q), country, categoryId, offset }),
      fetchHeroCategories(supabase),
      getFollowContext(),
    ]);
    return { ok: true, nodes: <HeroCards heroes={directory.items} categories={categories} follow={follow} />, count: directory.items.length, ...directoryCursor(directory, offset) };
  } catch {
    return { ok: false, error: "failed" };
  }
}
