import { SearchX, Waves } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { getLocale } from "@/i18n/server";
import Link from "next/link";
import { ContentTile } from "@/components/catalog";
import { PublishOndaButton } from "@/components/publishing/PublishShortcut";
import { Button, EmptyState } from "@/components/ui";
import { InlineError } from "../InlineError";
import { ondaFeedPage, type FeedPage, type SearchQuery } from "./feed";
import { activeFilterCount, type ExploreParams } from "./params";
import { SearchTracker } from "./SearchTracker";
import { TileGrid } from "./TileGrid";

// Aba Conteúdos da Onda: grade estilo Instagram, da novidade mais nova para a mais antiga. Primeira página no servidor
// (onda_feed, 0156) + rolagem infinita no cliente.
export async function SearchResults({ params }: { params: ExploreParams }) {
  const t = await getTranslations("discover.explore.search");
  const query: SearchQuery = { q: params.q, pillar: params.pillar, type: params.type, difficulty: params.difficulty };
  const queryKey = JSON.stringify(query);
  const hasCriteria = Boolean(params.q) || activeFilterCount(params) > 0;
  // A grade remonta quando muda o que gerou a 1ª página: a busca ou o idioma. Qualquer re-render do servidor (tema,
  // renovação de sessão numa action) preserva o estado do cliente; sem o idioma na key, os lotes antigos ficariam
  // misturados aos novos.
  const gridKey = JSON.stringify({ ...query, locale: await getLocale() });

  let page: FeedPage;
  try {
    page = await ondaFeedPage(query, 0);
  } catch {
    return <InlineError />;
  }

  if (page.items.length === 0) {
    return (
      <>
        {hasCriteria && <SearchTracker queryKey={queryKey} qLen={params.q.length} pillar={params.pillar} type={params.type} />}
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState
            icon={hasCriteria ? <SearchX /> : <Waves />}
            title={t(hasCriteria ? "emptyTitle" : "nothingYetTitle")}
            description={t(hasCriteria ? "emptyDescription" : "nothingYetDescription")}
            action={
              hasCriteria ? (
                <Button asChild variant="secondary">
                  <Link href="/explore">{t("clearAllAction")}</Link>
                </Button>
              ) : (
                <PublishOndaButton secondary />
              )
            }
          />
        </div>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {hasCriteria && <SearchTracker queryKey={queryKey} qLen={params.q.length} pillar={params.pillar} type={params.type} />}
      {params.q ? <h2 className="type-h3 text-fg">{t("resultsFor", { q: params.q })}</h2> : <h2 className="sr-only">{t("resultsHeading")}</h2>}

      <TileGrid key={gridKey} gridKey={gridKey} query={query} nextOffset={page.nextOffset} hasMore={page.hasMore} initialCount={page.items.length}>
        {page.items.map((item, index) => (
          <ContentTile key={item.id} content={item} priority={index < 3} />
        ))}
      </TileGrid>

    </div>
  );
}
