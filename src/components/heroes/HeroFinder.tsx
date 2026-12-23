import { Search } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Avatar, Button, Input } from "@/components/ui";
import { HEROES_PATH } from "@/lib/auth/safe-next";
import { HERO_FINDER_SIZE, HERO_SEARCH_MAX, HERO_SEARCH_PARAM } from "@/lib/heroes/categories";
import { HOUSE_SLUG } from "@/lib/heroes/house";
import { createClient } from "@/lib/supabase/server";

// Achar Heros na Social (22/12/2026: a aba Hero saiu da barra). Busca por nome no topo, uma fileira com alguns Heros e
// "Ver todos". A busca é um formulário GET para a lista completa (/personalities?q=), que já filtra por nome, categoria e
// "Ver mais": aqui não há outra busca para manter. Só entra na fileira quem tem foto.
export async function HeroFinder() {
  const supabase = await createClient();
  const [t, tp, { data }] = await Promise.all([
    getTranslations("discover.home.heroes"),
    getTranslations("discover.personalities"),
    supabase
      .from("creator_profiles")
      .select("id, slug, name, avatar_url")
      .eq("status", "active")
      .neq("slug", HOUSE_SLUG)
      .not("avatar_url", "is", null)
      .order("sort_order")
      .order("name")
      .limit(HERO_FINDER_SIZE),
  ]);
  const heroes = data ?? [];

  return (
    <section aria-labelledby="hero-finder-title" className="flex flex-col gap-4" data-testid="hero-finder">
      <form role="search" action={HEROES_PATH} method="get" className="flex items-center gap-2 px-gutter md:px-0" data-testid="hero-finder-search">
        <div className="min-w-0 flex-1">
          <label htmlFor="hero-finder-q" className="sr-only">
            {tp("searchLabel")}
          </label>
          <Input
            id="hero-finder-q"
            name={HERO_SEARCH_PARAM}
            type="search"
            placeholder={tp("searchLabel")}
            maxLength={HERO_SEARCH_MAX}
            autoComplete="off"
            enterKeyHint="search"
            leadingIcon={<Search />}
          />
        </div>
        <Button type="submit" variant="secondary">
          {tp("searchSubmit")}
        </Button>
      </form>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3 px-gutter md:px-0">
          <h2 id="hero-finder-title" className="text-sm font-semibold text-fg">
            {t("title")}
          </h2>
          <Link
            href={HEROES_PATH}
            data-testid="hero-finder-all"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {t("seeAll")}
          </Link>
        </div>
        {heroes.length > 0 ? (
          // a fileira rola de lado (o arrasto entre abas do app ignora o que rola na horizontal)
          <ul className="flex gap-3 overflow-x-auto px-gutter pb-1 scrollbar-none md:px-0" data-testid="hero-finder-row">
            {heroes.map((hero) => (
              <li key={hero.id} className="shrink-0">
                <Link
                  href={`${HEROES_PATH}/${hero.slug}`}
                  className="flex w-[4.75rem] flex-col items-center gap-1.5 rounded-xl p-1 text-center hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus"
                >
                  <Avatar src={hero.avatar_url} name={hero.name} size="lg" alt="" className="size-16" />
                  <span className="line-clamp-2 w-full text-xs leading-tight text-fg">{hero.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
