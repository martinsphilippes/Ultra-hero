"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo, type ReactNode } from "react";
import { loadMoreFeed } from "@/app/(app)/feed-actions";
import { EndlessList, type EndlessLabels } from "@/components/discover/EndlessList";

type Props = {
  nextOffset: number;
  hasMore: boolean;
  /** Aba do feed ("Seguindo" pagina só os Heros seguidos). */
  feed?: "seguindo" | "todos";
  /** Primeira página, já renderizada no servidor. */
  children: ReactNode;
};

// Feed infinito da Social: a lista infinita do app com os textos e a ação do feed.
export function FeedList({ nextOffset, hasMore, feed = "todos", children }: Props) {
  const t = useTranslations("discover.home.feed");
  const loadMore = useCallback((offset: number) => loadMoreFeed({ offset, feed }), [feed]);
  const labels = useMemo<EndlessLabels>(
    () => ({ loading: t("loading"), loadMore: t("loadMore"), loadError: t("loadError"), retry: t("retry"), end: t("end"), loaded: (count) => t("loadedMore", { count }) }),
    [t],
  );
  return (
    <EndlessList
      nextOffset={nextOffset}
      hasMore={hasMore}
      loadMore={loadMore}
      labels={labels}
      className="flex flex-col gap-8"
      footerClassName="px-gutter md:px-0"
      testId="home-feed"
      sentinelTestId="feed-sentinel"
    >
      {children}
    </EndlessList>
  );
}
