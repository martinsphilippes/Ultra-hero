"use server";

import { z } from "zod";
import type { LoadMoreResult } from "@/components/discover/EndlessList";
import { MAX_OFFSET } from "@/components/discover/explore/tiles";
import { followingFeedPage, homeFeedPage } from "@/components/discover/home/feed/fetch";
import { renderFeedPosts } from "@/components/discover/home/feed/renderPosts";
import { feedFollowProps } from "@/components/discover/home/feed/follow";
import { getFollowContext } from "@/lib/heroes/follow-context";

// Paginação do feed da Social. No "Seguindo" a lista de Heros é relida aqui (nunca vem do cliente).
const schema = z.object({
  offset: z.number().int().min(0).max(MAX_OFFSET),
  feed: z.enum(["seguindo", "todos"]).default("todos"),
});

export async function loadMoreFeed(input: z.input<typeof schema>): Promise<LoadMoreResult> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const follow = await getFollowContext();
    const { offset, feed } = parsed.data;
    const page = feed === "seguindo" && follow.available ? await followingFeedPage([...follow.following], offset) : await homeFeedPage(offset);
    return { ok: true, nodes: renderFeedPosts(page.items, feedFollowProps(follow)), count: page.items.length, hasMore: page.hasMore, nextOffset: page.nextOffset };
  } catch {
    return { ok: false, error: "failed" };
  }
}
