"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo, type ReactNode } from "react";
import { loadMoreHeroes } from "@/app/(app)/personalities/actions";
import { EndlessList, type EndlessLabels } from "@/components/discover/EndlessList";
import type { CastingCountry } from "@/lib/talent/country";

type Props = {
  q: string;
  country: CastingCountry | null;
  categoryId: string | null;
  total: number;
  nextOffset: number;
  hasMore: boolean;
  /** Filtros + idioma + conta: quem abre um Hero e volta encontra a lista no mesmo ponto. */
  listKey: string;
  /** Primeiro bloco, já renderizado no servidor. */
  children: ReactNode;
};

// Lista de Heros que continua sozinha ao rolar (são mais de mil): a lista infinita do app com os filtros da tela.
export function HeroList({ q, country, categoryId, total, nextOffset, hasMore, listKey, children }: Props) {
  const t = useTranslations("discover.personalities");
  const loadMore = useCallback((offset: number) => loadMoreHeroes({ offset, q, country, categoryId }), [q, country, categoryId]);
  const labels = useMemo<EndlessLabels>(
    () => ({
      loading: t("loading"),
      loadMore: t("loadMore"),
      loadError: t("loadError"),
      retry: t("retry"),
      // lista de um bloco só não precisa dizer que acabou
      end: hasMore ? t("end", { count: total }) : null,
      loaded: (count) => t("loadedMore", { count }),
    }),
    [t, total, hasMore],
  );
  return (
    <EndlessList
      as="ul"
      nextOffset={nextOffset}
      hasMore={hasMore}
      loadMore={loadMore}
      labels={labels}
      memoryKey={listKey}
      className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
      testId="heroes-list"
      sentinelTestId="heroes-sentinel"
    >
      {children}
    </EndlessList>
  );
}
