import type { Metadata } from "next";
import { Search, Users, X } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { ChipLink, ChipRow } from "@/components/discover/ChipLink";
import { InlineError } from "@/components/discover/InlineError";
import { CountryTabs } from "@/components/heroes/CountryTabs";
import { HeroCards } from "@/components/heroes/HeroCards";
import { HeroList } from "@/components/heroes/HeroList";
import { Button, EmptyState, IconButton, Input, PageHeader } from "@/components/ui";
import { SOCIAL_TAB } from "@/lib/auth/safe-next";
import { localizedLabel } from "@/lib/catalog/queries";
import {
  HERO_CATEGORY_PARAM,
  HERO_COUNTRY_PARAM,
  HERO_SEARCH_MAX,
  HERO_SEARCH_PARAM,
  parseCategoryParam,
  parseSearchParam,
  personalitiesHref,
  resolveCategory,
} from "@/lib/heroes/categories";
import { fetchHeroCategories } from "@/lib/heroes/category-queries";
import { directoryCursor } from "@/lib/heroes/directory";
import { fetchHeroDirectory } from "@/lib/heroes/directory-queries";
import { getFollowContext } from "@/lib/heroes/follow-context";
import { createClient } from "@/lib/supabase/server";
import { CASTING_COUNTRIES, heroCountryFromParam } from "@/lib/talent/country";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("discover");
  return { title: t("meta.personalities"), description: t("personalities.description") };
}

/** Cartões que cabem na primeira tela: a foto deles vem antes das outras. */
const FIRST_SCREEN = 4;

// Todos os Heros, abertos pela Social ("Ver todos" e a busca; a aba Hero saiu da barra em 22/12/2026), com o mesmo cartão e a
// mesma divisão por país do Portal: Todos | Brasil | EUA (?pais=, 0158). O banco filtra, conta e entrega em blocos
// (heroes_directory); a lista continua sozinha ao rolar.
// A busca por nome (?q=, A7: formulário GET, sem acento e sem diferença de maiúsculas) procura em todos os países, e o seletor
// mostra quantos resultados há em cada um. Categorias do Hero (?categoria=slug, 0049): chips só quando alguma tem Hero.
// Filtros com navegação de documento: no roteador do Next, trocar só a query na mesma rota abortava o payload (tela parada).
export default async function PersonalitiesPage({ searchParams }: Props) {
  const [raw, supabase] = await Promise.all([searchParams, createClient()]);
  const q = parseSearchParam(raw[HERO_SEARCH_PARAM]);
  const country = heroCountryFromParam(raw[HERO_COUNTRY_PARAM]);
  const slug = parseCategoryParam(raw[HERO_CATEGORY_PARAM]);
  const categoriesRead = fetchHeroCategories(supabase);
  // sem categoria no endereço, a lista não espera as categorias
  const selectedRead = slug ? categoriesRead.then(({ categories }) => resolveCategory(slug, categories)) : Promise.resolve(null);
  const directoryRead = selectedRead.then((category) => fetchHeroDirectory(supabase, { q, country, categoryId: category?.id ?? null, offset: 0 })).catch(() => null);
  const [locale, t, tm, tc, { categories }, selected, directory, follow] = await Promise.all([
    getLocale(),
    getTranslations("discover.personalities"),
    getTranslations("discover.meta"),
    getTranslations("agency.casting"),
    categoriesRead,
    selectedRead,
    directoryRead,
    getFollowContext(),
  ]);
  const chips = categories.filter((category) => category.id === selected?.id || (directory?.categoryCounts.get(category.id) ?? 0) > 0);
  const listKey = [locale, follow.signedIn ? "conta" : "visita", country ?? "todos", selected?.slug ?? "", q].join("|");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={t("description")} backHref={SOCIAL_TAB} backLabel={tm("home")}>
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
              <a href={personalitiesHref({ category: selected?.slug, country })} data-testid="hero-search-clear" />
            </IconButton>
          ) : null}
          <Button type="submit" variant="primary">
            {t("searchSubmit")}
          </Button>
        </form>
        {/* banco sem a 0158: sem o seletor, a lista inteira como antes */}
        {directory?.countries ? (
          <CountryTabs
            label={t("countryLabel")}
            testId="heroes-country"
            tabs={[null, ...CASTING_COUNTRIES].map((c) => ({
              country: c,
              href: personalitiesHref({ category: selected?.slug, q, country: c }),
              label: c ? tc(`countries.${c}`) : t("all"),
              count: (directory.countries?.[c ?? "all"] ?? 0).toLocaleString(locale),
              selected: country === c,
            }))}
          />
        ) : null}
        {chips.length > 0 ? (
          <ChipRow label={t("filterLabel")}>
            <ChipLink href={personalitiesHref({ q, country })} selected={!selected} document>
              {t("allCategories")}
            </ChipLink>
            {chips.map((category) => (
              <ChipLink key={category.id} href={personalitiesHref({ category: category.slug, q, country })} selected={selected?.id === category.id} document>
                {localizedLabel(category.name, locale)}
              </ChipLink>
            ))}
          </ChipRow>
        ) : null}
      </PageHeader>

      {!directory ? (
        <InlineError />
      ) : directory.items.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface">
          {q ? (
            <EmptyState
              icon={<Search />}
              title={t("searchEmptyTitle", { q })}
              description={t("searchEmptyDescription")}
              action={
                <Button asChild variant="secondary">
                  <a href={personalitiesHref({ category: selected?.slug, country })}>{t("searchClear")}</a>
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Users />}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              action={
                selected || country ? (
                  <Button asChild variant="secondary">
                    <a href={personalitiesHref()}>{t("seeAll")}</a>
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <>
          {/* sem busca nem categoria, o total já está no seletor de país */}
          {q || selected || !directory.countries ? (
            <p className="type-caption text-fg-muted" aria-live="polite" data-testid="heroes-count">
              {q ? t("searchCount", { count: directory.total, q }) : t("count", { count: directory.total })}
            </p>
          ) : null}
          <HeroList key={listKey} listKey={listKey} q={q} country={country} categoryId={selected?.id ?? null} total={directory.total} {...directoryCursor(directory, 0)}>
            <HeroCards heroes={directory.items} categories={categories} follow={follow} priority={FIRST_SCREEN} />
          </HeroList>
        </>
      )}
    </div>
  );
}
