import { Users } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { InlineError } from "@/components/discover/InlineError";
import { Button, EmptyState } from "@/components/ui";
import { getLocale } from "@/i18n/server";
import { HEROES_PATH } from "@/lib/auth/safe-next";
import type { FollowContext } from "@/lib/heroes/follow-context";
import { feedHref, type FeedTab } from "@/lib/heroes/follows";
import { feedFollowProps } from "./follow";
import { followingFeedPage, homeFeedPage, type HomeFeedPage } from "./fetch";
import { FeedList } from "./FeedList";
import { FeedPost } from "./FeedPost";

type Props = { tab: FeedTab; follow: FollowContext };

// Social = feed infinito, post a post, do mais recente ao mais antigo. "Todos": todos os Heros; "Seguindo": só os que a
// pessoa segue.
export async function HomeFeed({ tab, follow }: Props) {
  const [t, tf, locale] = await Promise.all([getTranslations("discover.home.feed"), getTranslations("follows.feed"), getLocale()]);
  const following = tab === "seguindo" && follow.available;

  let page: HomeFeedPage;
  try {
    page = following ? await followingFeedPage([...follow.following], 0) : await homeFeedPage(0);
  } catch {
    return <InlineError />;
  }

  if (page.items.length === 0) {
    // "Seguindo" vazio: ninguém seguido (ou seguidos sem posts) — sugere a lista de Heros e o "Todos"
    if (following) {
      return (
        <div className="mx-gutter rounded-2xl border border-border bg-surface md:mx-0" data-testid="feed-following-empty">
          <EmptyState
            icon={<Users />}
            title={follow.following.size === 0 ? tf("emptyNoneTitle") : tf("emptyNoPostsTitle")}
            description={follow.following.size === 0 ? tf("emptyNoneDescription") : tf("emptyNoPostsDescription")}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild variant="primary">
                  <Link href={HEROES_PATH}>{tf("discoverHeroes")}</Link>
                </Button>
                <Button asChild variant="secondary">
                  <a href={feedHref("todos")}>{tf("seeAll")}</a>
                </Button>
              </div>
            }
          />
        </div>
      );
    }
    return (
      <div className="rounded-2xl border border-border bg-surface">
        <EmptyState
          icon={<Users />}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
          action={
            <Button asChild variant="secondary">
              <Link href={HEROES_PATH}>{t("emptyCta")}</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const followProps = feedFollowProps(follow);
  return (
    // Remonta quando muda o idioma ou a aba: os lotes antigos vieram com os anteriores.
    <FeedList key={`${locale}|${tab}`} nextOffset={page.nextOffset} hasMore={page.hasMore} feed={following ? "seguindo" : "todos"}>
      {page.items.map((post, index) => (
        <FeedPost key={post.id} post={post} priority={index === 0} follow={followProps} />
      ))}
    </FeedList>
  );
}
