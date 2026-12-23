import "server-only";
import { isMissingFunction } from "@/lib/acting-hero/server";
import { createClient } from "@/lib/supabase/server";
import type { ExploreParams } from "./params";
import { CONTENT_TILE_SELECT, MAX_OFFSET, pageCursor, TILE_PAGE_SIZE, type ContentTileData } from "./tiles";

export type SearchQuery = Omit<ExploreParams, "tab">;
export type FeedPage = { items: ContentTileData[]; hasMore: boolean; nextOffset: number };

// Uma página da Onda (onda_feed, 0156): só as páginas liberadas pela Groscove (a dela e as marcadas com
// creator_profiles.onda), da novidade mais nova para a mais antiga; com texto, só o que casa com a busca. O filtro é no
// banco: antes ele vinha depois da paginação e deixava páginas vazias no meio da rolagem. Pedimos um a mais para saber se
// há próxima página e depois buscamos os dados dos quadros numa única query, preservando a ordem da RPC.
export async function ondaFeedPage(query: SearchQuery, offset: number): Promise<FeedPage> {
  const supabase = await createClient();
  const safeOffset = Math.max(0, Math.min(Math.trunc(offset) || 0, MAX_OFFSET));
  const q = query.q.trim();

  const { data, error } = await supabase.rpc("onda_feed", { ...(q ? { p_query: q } : {}), p_limit: TILE_PAGE_SIZE + 1, p_offset: safeOffset }).select("id");
  // banco ainda sem a 0156: nenhuma página está na Onda, então ela está vazia
  if (isMissingFunction(error)) return { items: [], hasMore: false, nextOffset: safeOffset };
  if (error) throw error;

  const rows = data ?? [];
  // Só os ids voltam da RPC (select("id")): os dados do quadro vêm na consulta seguinte.
  const { hasMore, nextOffset } = pageCursor(rows.length, safeOffset);
  const ids = rows.slice(0, TILE_PAGE_SIZE).map((row) => row.id);
  if (ids.length === 0) return { items: [], hasMore: false, nextOffset: safeOffset };

  const { data: tiles, error: tilesError } = await supabase.from("content").select(CONTENT_TILE_SELECT).in("id", ids);
  if (tilesError) throw tilesError;

  const byId = new Map((tiles as unknown as ContentTileData[]).map((tile) => [tile.id, tile]));
  return { items: ids.map((id) => byId.get(id)).filter((tile): tile is ContentTileData => Boolean(tile)), hasMore, nextOffset };
}
