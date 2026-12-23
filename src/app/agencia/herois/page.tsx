import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { PaginationNav } from "@/components/admin-ops/PaginationNav";
import { AccessPanel } from "@/components/agency/AccessPanel";
import { ManageHeroButton } from "@/components/agency/HeroForms";
import { AgencyInviteDialog } from "@/components/invites/AgencyInviteDialog";
import { ImageAuthorizationNotice } from "@/components/catalog/ImageAuthorizationNotice";
import { Avatar, Button, EmptyState, Input, PageHeader, Section } from "@/components/ui";
import { loadAccessStatus } from "@/lib/agency/access-status";
import { needsImageAuthorization } from "@/lib/catalog/rights";
import { requireAgency } from "@/lib/agency/server";
import { HERO_SEARCH_MAX, namePatterns, parseSearchParam } from "@/lib/heroes/categories";
import { getInvitesEnabled } from "@/lib/invitations/flag";
import { createClient } from "@/lib/supabase/server";
import { listInviteTalents } from "@/lib/talent/queries";
import { InvitesGate } from "@/components/invites/InvitesGate";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("agency.heroes");
  return { title: t("title") };
}

type Props = { searchParams: Promise<{ q?: string | string[]; page?: string }> };

/** 24 por vez, com busca pelo nome: são mais de mil páginas (a lista inteira era cortada em 1.000 pelo banco). */
const PAGE_SIZE = 24;
const LIST_PATH = "/agencia/herois";

// Páginas dos Heros (0070; até 23/12/2026 o item do menu se chamava "Heros", nome que passou para a lista de todos): os
// perfis públicos que a Indústria gerencia e publica. Gestor+ abre cada um; os contratos de imagem ficam com a Indústria
// (Termos do Parceiro). 0112: o Hero nasce só pela lista de Heros ("Novo Hero": a pessoa, o acesso e a página); aqui fica
// a situação do acesso, a edição da página e o publicar em nome dele.
export default async function AgencyHeroesPage({ searchParams }: Props) {
  const ctx = await requireAgency("manager");
  const sp = await searchParams;
  const [t, tf, ti, supabase] = await Promise.all([getTranslations("agency.heroes"), getTranslations("agency.casting.filters"), getTranslations("invites.agency"), createClient()]);
  const locked = ctx.agency.isDemo;
  const q = parseSearchParam(sp.q);
  const load = (page: number) => {
    let query = supabase
      .from("talent_profiles")
      .select(
        "id, consent_at, consent_revoked_at, creator:creator_profiles!inner(id, slug, name, headline, avatar_url, status, is_fictional, rights_status, rights_valid_until)",
        { count: "exact" },
      )
      .eq("agency_id", ctx.agency.id)
      .is("archived_at", null)
      .order("display_name")
      .order("id");
    for (const word of namePatterns(q)) query = query.regexIMatch("display_name", word);
    return query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  };
  const requested = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  let page = requested;
  let result = await load(page);
  // endereço antigo para uma página que não existe mais: a API responde com erro de intervalo; volta à primeira
  if (result.error && requested > 1) {
    page = 1;
    result = await load(page);
  }
  // pessoa real sem autorização de imagem válida: aviso interno com o atalho para o consentimento na ficha
  const heroes = (result.data ?? []).map((row) => ({
    ...row.creator,
    talentId: row.id,
    needsRights: needsImageAuthorization(row.creator),
    consentOk: Boolean(row.consent_at && !row.consent_revoked_at),
  }));
  const total = result.count ?? heroes.length;
  const [inviteTalents, accounts] = await Promise.all([
    // 0091: convite de Hero (quem está na lista sem login), só quando os convites estão ligados
    !locked && (await getInvitesEnabled()) ? listInviteTalents(ctx.agency.id) : Promise.resolve([]),
    // 0112: situação do acesso de cada Hero (e-mail e celular só para gestor+)
    loadAccessStatus(
      supabase,
      ctx.agency.id,
      "talent",
      heroes.map((h) => h.talentId),
    ),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          locked ? null : (
            <div className="flex flex-wrap gap-2">
              {/* 0112: um só "Novo Hero", pela lista de Heros (a pessoa + acesso + página) */}
              <Button asChild size="sm" leadingIcon={<Plus />}>
                <Link href="/agencia/casting/novo" data-testid="heroes-new">
                  {t("newHero")}
                </Link>
              </Button>
              <InvitesGate>
                <AgencyInviteDialog mode="hero" talents={inviteTalents} />
              </InvitesGate>
            </div>
          )
        }
      />
      <form method="get" action={LIST_PATH} role="search" className="flex flex-wrap items-center gap-2" data-testid="agency-heroes-search">
        <label className="relative min-w-0 flex-1 basis-48">
          <span className="sr-only">{tf("search")}</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <Input key={q} name="q" type="search" defaultValue={q} maxLength={HERO_SEARCH_MAX} placeholder={tf("searchPlaceholder")} className="h-11 pl-9 text-sm" />
        </label>
        <Button type="submit" variant="secondary">
          {tf("search")}
        </Button>
        {q ? (
          <a href={LIST_PATH} className="inline-flex min-h-11 items-center px-1 text-sm text-fg-muted underline-offset-2 hover:underline">
            {tf("clear")}
          </a>
        ) : null}
      </form>
      <Section title={t("listTitle", { count: total })}>
        {heroes.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface">
            <EmptyState title={q ? t("emptySearch") : t("empty")} description={q ? t("emptySearchHint") : t("emptyHint")} />
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-2xl border border-border bg-surface" data-testid="agency-heroes">
            {heroes.map((hero) => {
              const account = accounts.get(hero.talentId);
              return (
                <li key={hero.id} className="flex flex-col gap-3 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar src={hero.avatar_url} name={hero.name} size="sm" alt="" />
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-semibold text-fg">{hero.name}</span>
                        <Link href={`/personalities/${hero.slug}`} className="truncate type-caption text-fg-muted underline-offset-2 hover:underline">
                          /personalities/{hero.slug}
                        </Link>
                        <Link href={`/agencia/casting/${hero.talentId}`} className="truncate type-caption text-accent-text underline-offset-2 hover:underline">
                          {t("castingRecord")}
                        </Link>
                      </div>
                    </div>
                    {hero.status === "active" ? (
                      <ManageHeroButton heroId={hero.id} label={t("manage")} />
                    ) : (
                      <span className="type-caption text-fg-muted">{hero.status === "pending" ? ti("heroPending") : t("suspended")}</span>
                    )}
                  </div>
                  {hero.needsRights ? <ImageAuthorizationNotice audience="agency" href={`/agencia/casting/${hero.talentId}#talent-consent`} awaiting={hero.consentOk} compact /> : null}
                  {account && !locked ? <AccessPanel kind="talent" targetId={hero.talentId} status={account} compact /> : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {total > PAGE_SIZE ? <PaginationNav basePath={LIST_PATH} params={{ q: q || undefined }} page={page} hasNext={page * PAGE_SIZE < total} total={total} /> : null}
      {locked ? <p className="rounded-xl border border-dashed border-border-strong p-3 type-body-sm text-fg-muted">{t("demoLocked")}</p> : null}
    </div>
  );
}
