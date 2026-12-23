import type { Metadata } from "next";
import { Search, Waves } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ManageHeroButton } from "@/components/agency/HeroForms";
import { ImageAuthorizationNotice } from "@/components/catalog/ImageAuthorizationNotice";
import { TakedownButton } from "@/components/creator/GroscoveControls";
import { PublishAsButton } from "@/components/publishing/PublishButtons";
import { Avatar, Button, EmptyState, Input, PageHeader, Section } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { agencyCan } from "@/lib/agency/roles";
import { getUser } from "@/lib/auth/session";
import { HERO_SEARCH_MAX, HERO_SEARCH_PARAM, parseSearchParam } from "@/lib/heroes/categories";
import { isHouseSlug } from "@/lib/heroes/house";
import { loadHousePage, loadTeamPosts, requirePublisher, searchPublishHeroes } from "@/lib/publishing/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("agency.publish");
  return { title: t("title") };
}

type Props = { searchParams: Promise<{ [HERO_SEARCH_PARAM]?: string | string[] }> };

// Publicar pela Indústria (0156, pedido de 22/12/2026): a Onda é o que a Indústria publica (a página da casa) e a Social é
// o que sai no nome dos Heros. Toda a equipe entra (a chave fica em Configurações). Uma tela só, dois caminhos: escolher
// a página abre o mesmo Novo post do Hero.
export default async function PublishPage({ searchParams }: Props) {
  const [ctx, params, user] = await Promise.all([requirePublisher(), searchParams, getUser()]);
  const q = parseSearchParam(params[HERO_SEARCH_PARAM]);
  const supabase = await createClient();
  const [t, locale, house, list, posts, { data: groscoveAdmin }] = await Promise.all([
    getTranslations("agency.publish"),
    getLocale(),
    loadHousePage(ctx.agency.id),
    searchPublishHeroes(ctx.agency.id, q),
    loadTeamPosts(ctx.agency.id, user?.id ?? ""),
    supabase.rpc("is_groscove_admin"),
  ]);
  const { heroes, total, failed } = list;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t("title")} description={house ? t("description", { name: house.name }) : t("descriptionHeroes")} />

      {house ? (
        <Section title={t("onda.title", { name: house.name })} description={t("onda.description")}>
          <div className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="publish-house">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar src={house.avatarUrl} name={house.name} size="md" alt="" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-base font-semibold text-fg">{house.name}</span>
                <Link href="/explore" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-accent-text underline-offset-2 hover:underline sm:min-h-0">
                  <Waves className="size-4" aria-hidden="true" />
                  {t("onda.see")}
                </Link>
              </div>
            </div>
            <div className="flex flex-wrap items-start gap-2">
              {/* foto, capa e texto da página: Gestor+ */}
              {agencyCan(ctx.role, "manager", ctx.platformAdmin) ? <ManageHeroButton heroId={house.id} label={t("onda.edit")} /> : null}
              <PublishAsButton pageId={house.id} label={t("onda.cta")} primary testId="publish-as-house" />
            </div>
          </div>
        </Section>
      ) : null}

      <Section title={t("social.title")} description={t("social.description")}>
        <div className="flex flex-col gap-3">
          <form role="search" method="get" action="/agencia/publicar" className="flex items-center gap-2" data-testid="publish-search">
            <div className="min-w-0 flex-1">
              <label htmlFor="publish-q" className="sr-only">
                {t("social.searchLabel")}
              </label>
              <Input
                id="publish-q"
                name={HERO_SEARCH_PARAM}
                type="search"
                defaultValue={q}
                placeholder={t("social.searchLabel")}
                maxLength={HERO_SEARCH_MAX}
                autoComplete="off"
                enterKeyHint="search"
                leadingIcon={<Search />}
              />
            </div>
            <Button type="submit" variant="secondary">
              {t("social.search")}
            </Button>
          </form>
          {failed ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 type-body-sm text-fg">
              {t("social.failed")}
            </p>
          ) : heroes.length === 0 ? (
            <div className="rounded-2xl border border-border bg-surface">
              <EmptyState
                size="sm"
                title={q ? t("social.noMatch", { q }) : t("social.empty")}
                description={q ? t("social.noMatchHint") : t("social.emptyHint")}
                action={
                  q ? (
                    <Button asChild variant="secondary" size="sm">
                      <Link href="/agencia/publicar">{t("social.clear")}</Link>
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <>
              <p className="type-caption text-fg-muted" role="status" data-testid="publish-count">
                {heroes.length < total ? t("social.countPartial", { shown: heroes.length, total }) : t("social.count", { count: total })}
              </p>
              <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface" data-testid="publish-heroes">
                {heroes.map((hero) => (
                  <li key={hero.id} className="flex flex-col gap-2 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar src={hero.avatarUrl} name={hero.name} size="sm" alt="" />
                        <Link href={`/personalities/${hero.slug}`} className="truncate text-sm font-semibold text-fg underline-offset-2 hover:underline">
                          {hero.name}
                        </Link>
                      </div>
                      <PublishAsButton pageId={hero.id} label={t("social.cta")} ariaLabel={t("social.ctaFor", { name: hero.name })} testId="publish-as-hero" />
                    </div>
                    {/* pessoa real sem autorização de imagem: aviso interno antes de publicar no nome dela */}
                    {hero.needsRights ? <ImageAuthorizationNotice audience="agency" href={`/agencia/casting/${hero.talentId}#talent-consent`} awaiting={hero.consentOk} compact /> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Section>

      <Section title={t("recent.title")} description={t("recent.description")}>
        {posts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border-strong px-4 py-6 text-center type-body-sm text-fg-muted">{t("recent.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface" data-testid="publish-recent">
            {posts.map((post) => (
              <li key={post.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Link href={`/content/${post.slug}`} className="truncate text-sm font-semibold text-fg underline-offset-2 hover:underline">
                    {post.title}
                  </Link>
                  <span className="type-caption text-fg-muted">
                    {t(isHouseSlug(post.pageSlug) ? "recent.lineOnda" : "recent.lineSocial", {
                      page: post.pageName,
                      author: post.authorName,
                      date: post.publishedAt ? formatDateTime(post.publishedAt, locale as Locale) : "",
                    })}
                  </span>
                </div>
                {/* cada um tira do ar o que publicou; a administração da Groscove, qualquer um (o banco confere) */}
                {post.mine || groscoveAdmin === true ? <TakedownButton contentId={post.id} afterHref={null} /> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
