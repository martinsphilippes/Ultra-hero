import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { agencyCan, canPublishForAgency } from "@/lib/agency/roles";
import { requireAgency, type ReadyAgencyContext } from "@/lib/agency/server";
import { needsImageAuthorization } from "@/lib/catalog/rights";
import { filterHeroesByName } from "@/lib/heroes/categories";
import { allRows } from "@/lib/supabase/all-rows";
import { createClient } from "@/lib/supabase/server";

// Publicar pela Indústria (0156): na Onda, com a página da casa; na Social, em nome dos Heros do casting. O banco decide
// quem pode (publish_creator_ids) em cada chamada; aqui só se monta a tela e o menu. Tudo tolera o banco sem a 0156.

/** "Toda a equipe publica" (agencies.team_can_publish). null = banco sem a 0156 (a chave ainda não existe). */
export const teamCanPublish = cache(async (agencyId: string): Promise<boolean | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("agencies").select("team_can_publish").eq("id", agencyId).maybeSingle();
  if (error) return null;
  return data?.team_can_publish === true;
});

/** Mostra "Publicar" no menu? Só o Colaborador depende da chave (Gestor+ não gasta a consulta). */
export async function publishesForAgency(ctx: ReadyAgencyContext): Promise<boolean> {
  if (agencyCan(ctx.role, "manager", ctx.platformAdmin)) return true;
  return canPublishForAgency(ctx.role, (await teamCanPublish(ctx.agency.id)) === true, ctx.platformAdmin);
}

/** Exige quem publica pela Indústria; sem isso, volta ao Início do portal. */
export async function requirePublisher(): Promise<ReadyAgencyContext> {
  const ctx = await requireAgency("staff");
  if (!(await publishesForAgency(ctx))) redirect("/agencia");
  return ctx;
}

export type PublishPage = { id: string; slug: string; name: string; avatarUrl: string | null };

/** A página própria da Indústria (publica na Onda). null: ela não tem, ou o banco está sem a 0156. */
export const loadHousePage = cache(async (agencyId: string): Promise<PublishPage | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("creator_profiles").select("id, slug, name, avatar_url").eq("house_agency_id", agencyId).eq("status", "active").maybeSingle();
  if (error || !data) return null;
  return { id: data.id, slug: data.slug, name: data.name, avatarUrl: data.avatar_url };
});

export type PublishHero = PublishPage & { talentId: string; needsRights: boolean; consentOk: boolean };

/** Quantos Heros a lista de "Publicar" mostra; o resto se acha pelo nome. */
export const PUBLISH_LIST_SIZE = 20;

const HERO_SELECT =
  "id, consent_at, consent_revoked_at, creator:creator_profiles!inner(id, slug, name, avatar_url, status, is_fictional, rights_status, rights_valid_until)";

/** Heros do casting com página no ar, pelo nome (sem acento e com todas as palavras, como na lista de Heros). */
export async function searchPublishHeroes(agencyId: string, q: string): Promise<{ heroes: PublishHero[]; total: number; failed: boolean }> {
  const supabase = await createClient();
  const { data, error } = await allRows((from, to) =>
    supabase.from("talent_profiles").select(HERO_SELECT).eq("agency_id", agencyId).is("archived_at", null).eq("creator.status", "active").order("id").range(from, to),
  );
  if (error) return { heroes: [], total: 0, failed: true };
  const pages = data.map(({ creator, ...talent }) => ({
    id: creator.id,
    slug: creator.slug,
    name: creator.name,
    avatarUrl: creator.avatar_url,
    talentId: talent.id,
    needsRights: needsImageAuthorization(creator),
    consentOk: Boolean(talent.consent_at && !talent.consent_revoked_at),
  }));
  const found = filterHeroesByName(pages, q).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }));
  return { heroes: found.slice(0, PUBLISH_LIST_SIZE), total: found.length, failed: false };
}

export type TeamPost = { id: string; slug: string; title: string; publishedAt: string | null; pageName: string; pageSlug: string | null; authorName: string; mine: boolean };

const TEAM_POSTS_SIZE = 10;

/** O que a equipe da Indústria publicou por último, com quem publicou (content.created_by, gravado pelo banco). */
export async function loadTeamPosts(agencyId: string, userId: string): Promise<TeamPost[]> {
  const supabase = await createClient();
  const { data: members } = await supabase.from("agency_members").select("user_id, display_name").eq("agency_id", agencyId);
  const names = new Map((members ?? []).map((m) => [m.user_id, m.display_name]));
  if (names.size === 0) return [];
  const { data } = await supabase
    .from("content")
    .select("id, slug, title, published_at, created_by, creator:creator_profiles(name, slug)")
    .in("created_by", [...names.keys()])
    .eq("status", "published")
    .order("published_at", { ascending: false, nullsFirst: false })
    .limit(TEAM_POSTS_SIZE);
  return (data ?? []).map((post) => ({
    id: post.id,
    slug: post.slug,
    title: post.title,
    publishedAt: post.published_at,
    pageName: post.creator?.name ?? "",
    pageSlug: post.creator?.slug ?? null,
    authorName: (post.created_by && names.get(post.created_by)) || "",
    mine: post.created_by === userId,
  }));
}
