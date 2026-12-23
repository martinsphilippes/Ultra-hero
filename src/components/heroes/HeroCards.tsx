import "server-only";
import { getLocale, getTranslations } from "next-intl/server";
import { CastingCard } from "@/components/agency/CastingCard";
import { FollowButton } from "@/components/heroes/FollowButton";
import { HEROES_PATH } from "@/lib/auth/safe-next";
import { localizedLabel } from "@/lib/catalog/queries";
import { showsFictionalBadge } from "@/lib/catalog/rights";
import type { HeroCategory } from "@/lib/heroes/categories";
import { heroCardText, type DirectoryHero } from "@/lib/heroes/directory";
import type { FollowContext } from "@/lib/heroes/follow-context";

type Props = {
  heroes: readonly DirectoryHero[];
  categories: readonly HeroCategory[];
  follow: FollowContext;
  /** Quantos cartões carregam a foto antes das outras (o começo da primeira tela). */
  priority?: number;
};

// Cartões da lista pública de Heros: o mesmo cartão do Portal (foto, nome e temas), com Seguir no lugar dos dados de gestão.
// Sem o selo de verificado: estar no casting não quer dizer que a pessoa confirmou o perfil.
export async function HeroCards({ heroes, categories, follow, priority = 0 }: Props) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("catalog")]);
  const label = new Map(categories.map((category) => [category.id, localizedLabel(category.name, locale)]));
  return (
    <>
      {heroes.map((hero, index) => {
        const { topics, text } = heroCardText(hero.bio);
        const badges = hero.categoryIds.map((id) => label.get(id)).filter((name): name is string => Boolean(name));
        const fictional = showsFictionalBadge(hero.fictional);
        return (
          <li key={hero.id} className="min-w-0">
            <CastingCard
              href={`${HEROES_PATH}/${hero.slug}`}
              name={hero.name}
              photoUrl={hero.avatarUrl}
              category={hero.headline}
              topics={topics}
              text={text}
              verified={false}
              priority={index < priority}
              testId="hero-card"
              badges={
                badges.length > 0 || fictional ? (
                  <>
                    {badges.map((name) => (
                      <span key={name} className={BADGE} data-testid="hero-category-badge">
                        {name}
                      </span>
                    ))}
                    {fictional ? <span className={`${BADGE} native:hidden`}>{t("fictional")}</span> : null}
                  </>
                ) : undefined
              }
              action={
                // ninguém segue a própria página (A7)
                follow.available && !follow.own.has(hero.id) ? (
                  <FollowButton
                    creatorId={hero.id}
                    heroName={hero.name}
                    initialFollowing={follow.following.has(hero.id)}
                    signedIn={follow.signedIn}
                    path={HEROES_PATH}
                    pushReady={follow.pushReady}
                    size="compact"
                    tone="overlay"
                  />
                ) : undefined
              }
            />
          </li>
        );
      })}
    </>
  );
}

const BADGE = "inline-flex items-center rounded-full border border-white/20 px-2 py-0.5 text-[0.6875rem] font-medium leading-none text-white/80";
