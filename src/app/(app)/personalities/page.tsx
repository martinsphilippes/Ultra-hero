import type { Metadata } from "next";
import { Search, Users, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { CreatorCard } from "@/components/catalog";
import { FollowButton } from "@/components/heroes/FollowButton";
import { ChipLink, ChipRow } from "@/components/discover/ChipLink";
import { CARD_GRID } from "@/components/discover/grid";
import { InlineError } from "@/components/discover/InlineError";
import { Button, EmptyState, IconButton, Input, PageHeader } from "@/components/ui";
import { CREATOR_CARD_SELECT, localizedLabel, type CreatorCardData } from "@/lib/catalog/queries";
import {
  categoriesByCreator,
  creatorsForCategory,
  filterHeroesByName,
  HERO_CATEGORY_PARAM,
  HERO_PAGE_PARAM,
  HERO_SEARCH_MAX,
  HERO_SEARCH_PARAM,
  heroPageSlice,
  parseCategoryParam,
  parsePageParam,
  parseSearchParam,
  personalitiesHref,
  photoFirst,
  resolveCategory,
  visibleCategories,
} from "@/lib/heroes/categories";
import { fetchHeroCategories } from "@/lib/heroes/category-queries";
import { getFollowContext } from "@/lib/heroes/follow-context";
import { SOCIAL_TAB } from "@/lib/auth/safe-next";
import { safeAvatarSrc, supabaseBaseUrl } from "@/lib/avatar/paths";
import { HOUSE_SLUG } from "@/lib/heroes/house";
import { createClient } from "@/lib/supabase/server";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("discover");
  return { title: t("meta.personalities"), description: t("personalities.description") };
}

// Todos os Heros, abertos pela Social ("Ver todos" e a busca; a aba Hero saiu da barra em 22/12/2026). Quem tem foto vem
// antes; dentro de cada grupo, a ordem editorial (sort_order). Com filtro por categoria do Hero na URL
// (?categoria=slug, 0049). Sem a 0049 no banco: só "Todos" e cards sem selo. Chips com navegação de
// documento: no roteador do Next, trocar só a query na mesma rota abortava o payload (tela parada).
// Com o Casting Groscove (0123, ~260 Heros) a grade mostra blocos de 48 e um "Ver mais Heros" (?pagina=N, também
// navegação de documento), que leva direto ao primeiro card novo (âncora #heroi-N).
// A7: busca por nome (?q=, formulário GET, sem acento e sem diferença de maiúsculas), junto com a categoria e o "Ver mais".
export default async function PersonalitiesPage({ searchParams }: Props) {
  const supabase = await createClient();
  const [raw, locale, t, tm, { data, error }, categoryData, follow] = await Promise.all([
    searchParams,
    getLocale(),
    getTranslations("discover.personalities"),
    getTranslations("discover.meta"),
    supabase.from("creator_profiles").select(CREATOR_CARD_SELECT).eq("status", "active").neq("slug", HOUSE_SLUG).order("sort_order").order("name"),
    fetchHeroCategories(supabase),
    getFollowContext(),
  ]);
  const base = supabaseBaseUrl();
  const allCreators = photoFirst((data ?? []) as unknown as CreatorCardData[], (c) => Boolean(safeAvatarSrc(c.avatar_url, base)));
  const chips = visibleCategories(
    categoryData.categories,
    categoryData.links,
    allCreators.map((c) => c.id),
  );
  const selected = resolveCategory(parseCategoryParam(raw[HERO_CATEGORY_PARAM]), chips);
  const q = parseSearchParam(raw[HERO_SEARCH_PARAM]);
  const creators = filterHeroesByName(creatorsForCategory(allCreators, categoryData.links, selected?.id ?? null), q);
  const badges = categoriesByCreator(categoryData.links, categoryData.categories);
  const page = parsePageParam(raw[HERO_PAGE_PARAM]);
  const { shown, nextPage } = heroPageSlice(creators, page);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        backHref={SOCIAL_TAB}
        backLabel={tm("home")}
      >
        {/* busca por nome (A7): formulário GET, como os chips (navegação de documento), mantendo a categoria */}
        <form role="search" action="/personalities" method="get" className="flex items-end gap-2" data-testid="hero-search">
          {selected ? <input type="hidden" name={HERO_CATEGORY_PARAM} value={selected.slug} /> : null}
          <div className="min-w-0 flex-1">
            <label htmlFor="hero-q" className="sr-only">
              {t("searchLabel")}
            </label>
            <Input
              id="hero-q"
              name={HERO_SEARCH_PARAM}
              type="search"
              defaultValue={q}
              placeholder={t("searchPlaceholder")}
              maxLength={HERO_SEARCH_MAX}
              autoComplete="off"
              enterKeyHint="search"
              leadingIcon={<Search />}
            />
          </div>
          {q ? (
            <IconButton asChild label={t("searchClear")} icon={<X />} variant="secondary">
              <a href={personalitiesHref(selected?.slug ?? null)} data-testid="hero-search-clear" />
            </IconButton>
          ) : null}
          <Button type="submit" variant="primary">
            {t("searchSubmit")}
          </Button>
        </form>
        <ChipRow label={t("filterLabel")}>
          <span className="contents" data-testid="hero-category-chips" data-available={categoryData.available ? "true" : "false"}>
            <ChipLink href={personalitiesHref(null, 1, q)} selected={!selected} document>
              {t("all")}
            </ChipLink>
            {chips.map((category) => (
              <ChipLink key={category.id} href={personalitiesHref(category.slug, 1, q)} selected={selected?.id === category.id} document>
                {localizedLabel(category.name, locale)}
              </ChipLink>
            ))}
          </span>
        </ChipRow>
      </PageHeader>

      {error ? (
        <InlineError />
      ) : creators.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          {q ? (
            <EmptyState
              icon={<Search />}
              title={t("searchEmptyTitle", { q })}
              description={t("searchEmptyDescription")}
              action={
                <Button asChild variant="secondary">
                  <a href={personalitiesHref(selected?.slug ?? null)}>{t("searchClear")}</a>
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Users />}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              action={
                selected ? (
                  <Button asChild variant="secondary">
                    <Link href={personalitiesHref(null)}>{t("all")}</Link>
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <>
          <p className="type-caption text-fg-muted" aria-live="polite" data-testid="heroes-count">
            {q ? t("searchCount", { count: creators.length, q }) : t("count", { count: creators.length })}
          </p>
          <ul className={CARD_GRID}>
            {shown.map((creator, index) => (
              // botão Seguir fora do link do card (botão dentro de link não é válido), sobre a capa
              <li key={creator.id} id={`heroi-${index}`} className="relative scroll-mt-24">
                <CreatorCard
                  creator={creator}
                  categories={(badges.get(creator.id) ?? []).map((c) => ({ id: c.id, label: localizedLabel(c.name, locale) }))}
                  priority={index < 2}
                />
                {follow.available && !follow.own.has(creator.id) ? (
                  // pílula pequena no canto da capa, em vidro escuro (legível sobre qualquer foto); a própria página não tem (A7)
                  <div className="absolute right-2.5 top-2.5">
                    <FollowButton
                      creatorId={creator.id}
                      heroName={creator.name}
                      initialFollowing={follow.following.has(creator.id)}
                      signedIn={follow.signedIn}
                      path="/personalities"
                      pushReady={follow.pushReady}
                      size="compact"
                      tone="overlay"
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {nextPage !== null ? (
            <div className="flex flex-col items-center gap-2">
              <p className="type-caption text-fg-muted">{t("showing", { shown: shown.length, total: creators.length })}</p>
              <Button asChild variant="secondary" size="lg" className="w-full sm:w-auto">
                {/* navegação de documento, como os chips; a âncora leva ao primeiro card do bloco novo */}
                <a href={`${personalitiesHref(selected?.slug ?? null, nextPage, q)}#heroi-${shown.length}`} data-testid="heroes-load-more">
                  {t("loadMore")}
                </a>
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
