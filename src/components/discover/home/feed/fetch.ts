import "server-only";
import { MAX_OFFSET, pageCursor } from "@/components/discover/explore/tiles";
import { loadSmartTagsFor } from "@/lib/brands/queries";
import { HOUSE_SLUG } from "@/lib/heroes/house";
import { createClient } from "@/lib/supabase/server";
import { FEED_PAGE_SIZE, FEED_POST_SELECT, type FeedPostData } from "./posts";

export type HomeFeedPage = { items: FeedPostData[]; hasMore: boolean; nextOffset: number };

type Client = Awaited<ReturnType<typeof createClient>>;

async function postsByIds(supabase: Client, ids: string[]): Promise<FeedPostData[]> {
  const { data: posts, error } = await supabase.from("content").select(FEED_POST_SELECT).in("id", ids);
  if (error) throw error;
  const list = posts as unknown as FeedPostData[];
  // Smart Tags (0062): uma consulta para a página inteira; sem a 0062, nenhum post tem marcação
  const tags = await loadSmartTagsFor(supabase, list);
  const byId = new Map(list.map((post) => [post.id, tags.has(post.id) ? { ...post, smart_tags: tags.get(post.id) } : post]));
  return ids.map((id) => byId.get(id)).filter((post): post is FeedPostData => Boolean(post));
}

// Uma página da Social ("Todos"): o que os Heros publicam, do mais recente ao mais antigo (22/12/2026: o app abre aqui, com
// as novidades; antes a ordem era sorteada uma vez por dia e o post recém-publicado se perdia no meio). A página da casa
// fica de fora: o que a Groscove publica sai na Onda.
export async function homeFeedPage(offset: number): Promise<HomeFeedPage> {
  const supabase = await createClient();
  const safeOffset = Math.max(0, Math.min(Math.trunc(offset) || 0, MAX_OFFSET));
  const { data, error } = await supabase
    .from("content")
    .select("id, creator:creator_profiles!inner(slug)")
    .neq("creator.slug", HOUSE_SLUG)
    .eq("status", "published")
    .or(`publish_at.is.null,publish_at.lte.${new Date().toISOString()}`)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("id")
    .range(safeOffset, safeOffset + FEED_PAGE_SIZE);
  if (error) throw error;

  const rows = data ?? [];
  const { hasMore, nextOffset } = pageCursor(rows.length, safeOffset, FEED_PAGE_SIZE);
  const ids = rows.slice(0, FEED_PAGE_SIZE).map((row) => row.id);
  if (ids.length === 0) return { items: [], hasMore: false, nextOffset: safeOffset };
  return { items: await postsByIds(supabase, ids), hasMore, nextOffset };
}

// Feed "Seguindo": só posts no ar dos Heros seguidos, do mais recente ao mais antigo (a RLS de
// content já esconde o que não está no ar; o filtro repete a regra para não depender só dela).
export async function followingFeedPage(creatorIds: readonly string[], offset: number): Promise<HomeFeedPage> {
  const safeOffset = Math.max(0, Math.min(Math.trunc(offset) || 0, MAX_OFFSET));
  if (creatorIds.length === 0) return { items: [], hasMore: false, nextOffset: safeOffset };
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("content")
    .select("id")
    .in("creator_id", creatorIds.slice(0, 500))
    .eq("status", "published")
    .or(`publish_at.is.null,publish_at.lte.${now}`)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("id")
    .range(safeOffset, safeOffset + FEED_PAGE_SIZE);
  if (error) throw error;

  const rows = data ?? [];
  const { hasMore, nextOffset } = pageCursor(rows.length, safeOffset, FEED_PAGE_SIZE);
  const ids = rows.slice(0, FEED_PAGE_SIZE).map((row) => row.id);
  if (ids.length === 0) return { items: [], hasMore: false, nextOffset: safeOffset };
  return { items: await postsByIds(supabase, ids), hasMore, nextOffset };
}
