import "server-only";
import { namePatterns } from "@/lib/heroes/categories";
import { HOUSE_SLUG } from "@/lib/heroes/house";
import { allRows } from "@/lib/supabase/all-rows";
import { isMissingSchema } from "@/lib/supabase/helpers";
import { createClient } from "@/lib/supabase/server";
import { toTalentAccess, type TalentAccessInfo } from "./access";
import type { CastingCountry } from "./country";
import { toKitStats, toPortfolio, type KitStats, type PortfolioItem } from "./kit-auto";
import type { KitSource, SocialRow } from "./media-kit";
import { DEFAULT_KIT_FIELDS, type Availability, type CommercialStatus } from "./vocab";

// Leituras do casting (agência) e do escritório (talento). A RLS decide: a agência lê o casting dela;
// o talento lê só as próprias redes, vínculos de segmento e o próprio kit (nunca talent_profiles).

export type Segment = { id: string; slug: string; name: string; sortOrder: number; active: boolean };
export type TalentListItem = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  /** 0144: país do casting (ISO de 2 letras: "BR" ou "US"). */
  country: string;
  commercialStatus: CommercialStatus;
  availability: Availability;
  consent: "active" | "revoked" | "none";
  catalogVisible: boolean;
  hero: { name: string; slug: string; avatarUrl: string | null } | null;
  /** Foto do casting (0122): a da página do Hero tem prioridade na tela. */
  photoUrl: string | null;
  /** Texto do selo (ex.: "Musical artist") e temas do Hero (0122). */
  category: string | null;
  topics: string[];
  /** Instagram declarado (o de mais seguidores, ou o primeiro). */
  instagram: { handle: string; url: string | null } | null;
  hasLogin: boolean;
  managerId: string | null;
  segmentIds: string[];
  /** 0125: segmentos do Calendário Groscove (até 4) e nível autodeclarado. */
  territories: string[];
  level: string | null;
  topFollowers: number | null;
  archived: boolean;
};
export type TalentDetail = TalentListItem & {
  creatorId: string | null;
  userId: string | null;
  availabilityNote: string;
  contactEmail: string | null;
  contactPhone: string | null;
  internalNotes: string;
  lastContactAt: string | null;
  consentAt: string | null;
  consentVersion: string | null;
  consentRevokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};
export type SocialAccount = SocialRow & { id: string; declared_by: string | null; created_at: string };
export type MediaKitRow = {
  headline: string;
  about: string;
  visibleFields: string[];
  shareActive: boolean;
  shareExpiresAt: string | null;
  shareCreatedAt: string | null;
  shareRevokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  updatedAt: string | null;
};
/** noPage: só quem está sem página pública (não aparece na lista de Heros do app). */
export type TalentFilters = { segment?: string; availability?: string; status?: string; manager?: string; q?: string; archived?: boolean; country?: CastingCountry; noPage?: boolean };

const LIST_SELECT =
  "id, display_name, city, state, country, commercial_status, availability, consent_at, consent_revoked_at, catalog_visible, creator_id, user_id, manager_id, archived_at, availability_note, contact_email, contact_phone, internal_notes, last_contact_at, consent_version, created_at, updated_at, photo_url, category_label, topics, segments, level, creator:creator_profiles(name, slug, avatar_url), talent_segment_links(segment_id), talent_social_accounts(network, handle, url, followers)";

type TalentRow = {
  id: string;
  display_name: string;
  city: string | null;
  state: string | null;
  country: string | null;
  commercial_status: string;
  availability: string;
  consent_at: string | null;
  consent_revoked_at: string | null;
  consent_version: string | null;
  catalog_visible: boolean;
  creator_id: string | null;
  user_id: string | null;
  manager_id: string | null;
  archived_at: string | null;
  availability_note: string;
  contact_email: string | null;
  contact_phone: string | null;
  internal_notes: string;
  last_contact_at: string | null;
  created_at: string;
  updated_at: string;
  photo_url: string | null;
  category_label: string | null;
  topics: string[] | null;
  creator: { name: string; slug: string; avatar_url: string | null } | null;
  talent_segment_links: { segment_id: string }[] | null;
  segments: string[] | null;
  level: string | null;
  talent_social_accounts: { network: string; handle: string; url: string | null; followers: number | null }[] | null;
};

function toDetail(r: TalentRow): TalentDetail {
  const followers = (r.talent_social_accounts ?? []).map((a) => a.followers).filter((f): f is number => f !== null);
  const instagram = (r.talent_social_accounts ?? []).filter((a) => a.network === "instagram").sort((a, b) => (b.followers ?? -1) - (a.followers ?? -1))[0] ?? null;
  return {
    id: r.id,
    name: r.display_name,
    city: r.city,
    state: r.state,
    country: r.country ?? "BR",
    commercialStatus: r.commercial_status as CommercialStatus,
    availability: r.availability as Availability,
    consent: r.consent_at && !r.consent_revoked_at ? "active" : r.consent_revoked_at ? "revoked" : "none",
    catalogVisible: r.catalog_visible,
    hero: r.creator ? { name: r.creator.name, slug: r.creator.slug, avatarUrl: r.creator.avatar_url } : null,
    photoUrl: r.photo_url,
    category: r.category_label,
    topics: r.topics ?? [],
    instagram: instagram ? { handle: instagram.handle, url: instagram.url } : null,
    hasLogin: Boolean(r.user_id) || Boolean(r.creator_id),
    managerId: r.manager_id,
    segmentIds: (r.talent_segment_links ?? []).map((l) => l.segment_id),
    territories: r.segments ?? [],
    level: r.level ?? null,
    topFollowers: followers.length > 0 ? Math.max(...followers) : null,
    archived: Boolean(r.archived_at),
    creatorId: r.creator_id,
    userId: r.user_id,
    availabilityNote: r.availability_note,
    contactEmail: r.contact_email,
    contactPhone: r.contact_phone,
    internalNotes: r.internal_notes,
    lastContactAt: r.last_contact_at,
    consentAt: r.consent_at,
    consentVersion: r.consent_version,
    consentRevokedAt: r.consent_revoked_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    archivedAt: r.archived_at,
  };
}

export type ListResult<T> = { available: boolean; items: T[] };

export async function listSegments(agencyId: string, activeOnly = true): Promise<Segment[]> {
  const supabase = await createClient();
  let query = supabase.from("talent_segments").select("id, slug, name, sort_order, active").eq("agency_id", agencyId).order("sort_order");
  if (activeOnly) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) return [];
  return (data ?? []).map((s) => ({ id: s.id, slug: s.slug, name: s.name, sortOrder: s.sort_order, active: s.active }));
}

/**
 * Casting da agência. Com `paging`, só a página pedida e o total (a tela Heros do Portal: o casting passou de mil Heros com o
 * Fonográfico 2027). Sem `paging`, todos (em blocos de mil) — quem usa a ficha completa de cada um.
 * Filtro por segmento pelo vínculo (junção no banco): a lista de ids não cabia mais no endereço.
 */
export async function listTalents(
  agencyId: string,
  filters: TalentFilters = {},
  paging?: { page: number; pageSize: number },
): Promise<ListResult<TalentDetail> & { total: number }> {
  const supabase = await createClient();
  const segment = filters.segment && /^[0-9a-f-]{36}$/i.test(filters.segment) ? filters.segment : null;
  const words = namePatterns(filters.q ?? "");
  const build = (withCount: boolean) => {
    let query = supabase
      .from("talent_profiles")
      .select(segment ? `${LIST_SELECT}, seg_filter:talent_segment_links!inner(segment_id)` : LIST_SELECT, withCount ? { count: "exact" } : undefined)
      .eq("agency_id", agencyId)
      .order("display_name")
      .order("id");
    query = filters.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
    if (filters.country) query = query.eq("country", filters.country);
    if (segment) query = query.eq("seg_filter.segment_id", segment);
    if (filters.availability) query = query.eq("availability", filters.availability);
    if (filters.status) query = query.eq("commercial_status", filters.status);
    if (filters.manager === "none") query = query.is("manager_id", null);
    else if (filters.manager && /^[0-9a-f-]{36}$/i.test(filters.manager)) query = query.eq("manager_id", filters.manager);
    if (filters.noPage) query = query.is("creator_id", null);
    for (const word of words) query = query.regexIMatch("display_name", word);
    return query;
  };
  if (paging) {
    const from = (Math.max(1, paging.page) - 1) * paging.pageSize;
    const { data, error, count } = await build(true).range(from, from + paging.pageSize - 1);
    if (error) return { available: !isMissingSchema(error), items: [], total: 0 };
    const items = ((data ?? []) as unknown as TalentRow[]).map(toDetail);
    return { available: true, items, total: count ?? items.length };
  }
  const { data, error } = await allRows((from, to) => build(false).range(from, to));
  if (error) return { available: !isMissingSchema(error), items: [], total: 0 };
  const items = (data as unknown as TalentRow[]).map(toDetail);
  return { available: true, items, total: items.length };
}

export type TalentOption = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  country: string;
  hasLogin: boolean;
  managerId: string | null;
  hero: { avatarUrl: string | null } | null;
};
type TalentOptionRow = {
  id: string;
  display_name: string;
  city: string | null;
  state: string | null;
  country: string | null;
  manager_id: string | null;
  user_id: string | null;
  creator_id: string | null;
  creator: { avatar_url: string | null } | null;
};

/** Heros ativos para os seletores (tarefas, agenda, novo negócio, roteiro): só o básico, todos (em blocos de mil). */
export async function listTalentOptions(agencyId: string): Promise<ListResult<TalentOption>> {
  const supabase = await createClient();
  const { data, error } = await allRows((from, to) =>
    supabase
      .from("talent_profiles")
      .select("id, display_name, city, state, country, manager_id, user_id, creator_id, creator:creator_profiles(avatar_url)")
      .eq("agency_id", agencyId)
      .is("archived_at", null)
      .order("display_name")
      .order("id")
      .range(from, to),
  );
  if (error) return { available: !isMissingSchema(error), items: [] };
  return {
    available: true,
    items: (data as unknown as TalentOptionRow[]).map((r) => ({
      id: r.id,
      name: r.display_name,
      city: r.city,
      state: r.state,
      country: r.country ?? "BR",
      hasLogin: Boolean(r.user_id) || Boolean(r.creator_id),
      managerId: r.manager_id,
      hero: r.creator ? { avatarUrl: r.creator.avatar_url } : null,
    })),
  };
}

/** 0144: quantos Heros em cada país (seletor Brasil | EUA da tela Heros do Portal), na mesma visão (no casting ou arquivados). */
export async function countTalentsByCountry(agencyId: string, archived: boolean): Promise<Record<CastingCountry, number>> {
  const supabase = await createClient();
  const count = async (country: CastingCountry) => {
    let query = supabase.from("talent_profiles").select("id", { count: "exact", head: true }).eq("agency_id", agencyId).eq("country", country);
    query = archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
    const { count: total, error } = await query;
    return error ? 0 : (total ?? 0);
  };
  const [br, us] = await Promise.all([count("BR"), count("US")]);
  return { BR: br, US: us };
}

export async function getTalent(agencyId: string, id: string): Promise<TalentDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("talent_profiles").select(LIST_SELECT).eq("agency_id", agencyId).eq("id", id).maybeSingle();
  if (error || !data) return null;
  return toDetail(data as unknown as TalentRow);
}

const SOCIAL_SELECT_BASE = "id, network, handle, url, followers, avg_views, avg_reach, engagement_bp, audience, source, as_of, declared_side, declared_by, created_at, updated_at";
// 0154: Spotify (ouvintes mensais), origem digitada, de onde veio o número, última leitura automática e motivo
const SOCIAL_SELECT = `${SOCIAL_SELECT_BASE}, monthly_listeners, origin, metric_source, collected_at, collect_error`;

/** Contas das redes do talento. numbersReady = false enquanto a 0154 não chegou ao banco (site publicado antes da
 *  migração): a lista vem sem as colunas novas e o editor esconde Spotify, ouvintes mensais e origem. */
export async function listSocialWithStatus(talentId: string): Promise<{ accounts: SocialAccount[]; numbersReady: boolean }> {
  const supabase = await createClient();
  const query = (select: string) =>
    supabase.from("talent_social_accounts").select(select).eq("talent_id", talentId).order("followers", { ascending: false, nullsFirst: false });
  const { data, error } = await query(SOCIAL_SELECT);
  if (!error) return { accounts: (data ?? []) as unknown as SocialAccount[], numbersReady: true };
  if (!isMissingSchema(error)) return { accounts: [], numbersReady: true };
  const fallback = await query(SOCIAL_SELECT_BASE);
  return { accounts: fallback.error ? [] : ((fallback.data ?? []) as unknown as SocialAccount[]), numbersReady: false };
}

export async function listSocial(talentId: string): Promise<SocialAccount[]> {
  return (await listSocialWithStatus(talentId)).accounts;
}

export async function getKit(talentId: string): Promise<MediaKitRow> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("media_kits")
    .select("headline, about, visible_fields, share_token_hash, share_expires_at, share_revoked_at, share_created_at, view_count, last_viewed_at, updated_at")
    .eq("talent_id", talentId)
    .maybeSingle();
  if (!data) {
    return { headline: "", about: "", visibleFields: [...DEFAULT_KIT_FIELDS], shareActive: false, shareExpiresAt: null, shareCreatedAt: null, shareRevokedAt: null, viewCount: 0, lastViewedAt: null, updatedAt: null };
  }
  const active = Boolean(data.share_token_hash) && !data.share_revoked_at && Boolean(data.share_expires_at) && new Date(data.share_expires_at as string).getTime() > Date.now();
  return {
    headline: data.headline,
    about: data.about,
    visibleFields: data.visible_fields,
    shareActive: active,
    shareExpiresAt: data.share_expires_at,
    shareCreatedAt: data.share_created_at,
    shareRevokedAt: data.share_revoked_at,
    viewCount: data.view_count,
    lastViewedAt: data.last_viewed_at,
    updatedAt: data.updated_at,
  };
}

/** Nomes dos segmentos do talento (pela RLS: a agência, ou o próprio talento). */
export async function talentSegmentNames(talentId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("talent_segment_links").select("segment:talent_segments(name, sort_order, active)").eq("talent_id", talentId);
  return ((data ?? []) as unknown as { segment: { name: string; sort_order: number; active: boolean } | null }[])
    .map((l) => l.segment)
    .filter((s): s is { name: string; sort_order: number; active: boolean } => Boolean(s?.active))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((s) => s.name);
}

/** Foto e marcas públicas do Hero ligado (o que já é público na página dele). */
export async function heroPublicExtras(creator: { id?: string | null; userId?: string | null }): Promise<{ photoUrl: string | null; brands: { name: string; logo_url: string | null }[] }> {
  if (!creator.id && !creator.userId) return { photoUrl: null, brands: [] };
  const supabase = await createClient();
  let query = supabase.from("creator_profiles").select("id, avatar_url").eq("status", "active");
  query = creator.id ? query.eq("id", creator.id) : query.eq("user_id", creator.userId as string);
  const { data: hero } = await query.maybeSingle();
  if (!hero) return { photoUrl: null, brands: [] };
  const { data: links } = await supabase
    .from("creator_brands")
    .select("sort_order, brand:brands(name, logo_url, status)")
    .eq("creator_id", hero.id)
    .eq("status", "active")
    .order("sort_order");
  const brands = ((links ?? []) as unknown as { brand: { name: string; logo_url: string | null; status: string } | null }[])
    .map((l) => l.brand)
    .filter((b): b is { name: string; logo_url: string | null; status: string } => b?.status === "active")
    .map((b) => ({ name: b.name, logo_url: b.logo_url }));
  return { photoUrl: hero.avatar_url, brands };
}

/** Números do kit calculados na hora e portfólio (0084, talent_kit_insights): o próprio talento ou a agência dele. */
export async function getKitInsights(talentId: string): Promise<{ available: boolean; stats: KitStats | null; portfolio: PortfolioItem[] }> {
  if (!/^[0-9a-f-]{36}$/i.test(talentId)) return { available: true, stats: null, portfolio: [] };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("talent_kit_insights", { p_talent: talentId });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return { available: !(error && isMissingSchema(error)), stats: null, portfolio: [] };
  const raw = data as Record<string, unknown>;
  return { available: true, stats: toKitStats(raw.stats), portfolio: toPortfolio(raw.portfolio) };
}

/** Tudo o que a prévia do kit precisa (o mesmo que o /kit devolveria com o link ativo). */
export async function kitSource(input: {
  talentId: string;
  name: string;
  city: string | null;
  state: string | null;
  creatorId?: string | null;
  heroUserId?: string | null;
  agencyName: string;
  agencyEmail: string | null;
  kit: MediaKitRow;
  networks: SocialRow[];
}): Promise<KitSource> {
  const [segments, extras, insights] = await Promise.all([talentSegmentNames(input.talentId), heroPublicExtras({ id: input.creatorId, userId: input.heroUserId }), getKitInsights(input.talentId)]);
  return {
    name: input.name,
    photoUrl: extras.photoUrl,
    city: input.city,
    state: input.state,
    segments,
    networks: input.networks,
    headline: input.kit.headline,
    about: input.kit.about,
    visibleFields: input.kit.visibleFields,
    brands: extras.brands,
    agencyName: input.agencyName,
    agencyEmail: input.agencyEmail,
    stats: insights.stats,
    portfolio: insights.portfolio,
  };
}

export type ManagerOption = { userId: string; name: string; role: string; jobTitle: string | null };

/** Quem pode ser gestor responsável: Adm e gestores ativos da agência. */
export async function listManagers(agencyId: string): Promise<ManagerOption[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("agency_members").select("user_id, display_name, role, job_title").eq("agency_id", agencyId).is("revoked_at", null).in("role", ["admin", "manager"]).order("display_name");
  // papel e cargo alimentam o cartão abaixo da caixa "Gestor" (EntitySelect)
  return (data ?? []).map((m) => ({ userId: m.user_id, name: m.display_name, role: m.role, jobTitle: m.job_title }));
}

/** Páginas no ar que ainda não têm ficha, para ligar a um Hero (uma página só pode estar numa ficha; a de outra Indústria
 *  a RLS não mostra como ocupada, e aí o banco recusa). Quase todas têm: antes a lista vinha com todas e parava em 500. */
export async function listHeroOptions(): Promise<{ id: string; name: string; slug: string; avatarUrl: string | null }[]> {
  const supabase = await createClient();
  const { data } = await allRows((from, to) =>
    supabase
      .from("creator_profiles")
      .select("id, name, slug, avatar_url, ficha:talent_profiles()")
      .eq("status", "active")
      .neq("slug", HOUSE_SLUG)
      .is("ficha", null)
      .order("name")
      .order("id")
      .range(from, to),
  );
  return (data as unknown as { id: string; name: string; slug: string; avatar_url: string | null }[]).map((c) => ({ id: c.id, name: c.name, slug: c.slug, avatarUrl: c.avatar_url }));
}

export type TalentDocument = { id: string; title: string; kind: string; mimeType: string; sizeBytes: number; status: string; shareTalent: boolean; restricted: boolean; uploaderSide: string; createdAt: string };

export async function listTalentDocuments(talentId: string): Promise<TalentDocument[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("documents")
    .select("id, title, kind, mime_type, size_bytes, status, share_talent, restricted, uploader_side, created_at")
    .eq("talent_id", talentId)
    .eq("status", "ready")
    .order("created_at", { ascending: false });
  if (error) return [];
  return (data ?? []).map((d) => ({
    id: d.id,
    title: d.title,
    kind: d.kind,
    mimeType: d.mime_type,
    sizeBytes: d.size_bytes,
    status: d.status,
    shareTalent: d.share_talent,
    restricted: d.restricted,
    uploaderSide: d.uploader_side,
    createdAt: d.created_at,
  }));
}

export type TalentInvite = { id: string; email: string; expiresAt: string; createdAt: string };

export async function listTalentInvites(talentId: string): Promise<TalentInvite[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("invitations").select("id, email, expires_at, created_at").eq("talent_id", talentId).eq("status", "pending").order("created_at", { ascending: false });
  if (error) return [];
  return (data ?? []).map((i) => ({ id: i.id, email: String(i.email), expiresAt: i.expires_at, createdAt: i.created_at }));
}

/**
 * Selo do acesso do creator (0087): login (próprio ou do Hero, e-mail mascarado), convite pendente ou sem
 * login. Só dos Heros pedidos (os da página ou o da ficha): a Indústria inteira passa das mil linhas por consulta.
 * Sem a migração no remoto: mapa vazio (a tela cai no que a linha do talento diz).
 */
export async function listTalentAccess(agencyId: string, talentIds: string[]): Promise<Map<string, TalentAccessInfo>> {
  if (talentIds.length === 0) return new Map();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("agency_talent_access", { p_agency: agencyId }).in("talent_id", talentIds);
  if (error || !Array.isArray(data)) return new Map();
  return new Map(data.map((r) => [r.talent_id, { access: toTalentAccess(r.access), loginEmail: r.login_email ?? null, inviteExpiresAt: r.invite_expires_at ?? null }]));
}

export type InviteTalent = { id: string; name: string; hasHero: boolean; heroName: string | null };

/** 0091: Heros da lista que ainda não têm login (quem pode receber o convite), todos, em blocos. */
export async function listInviteTalents(agencyId: string): Promise<InviteTalent[]> {
  const supabase = await createClient();
  const [talents, access] = await Promise.all([
    allRows((from, to) =>
      supabase
        .from("talent_profiles")
        .select("id, display_name, creator_id, creator:creator_profiles(name)")
        .eq("agency_id", agencyId)
        .is("archived_at", null)
        .order("display_name")
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) => supabase.rpc("agency_talent_access", { p_agency: agencyId }).eq("access", "login").order("talent_id").range(from, to)),
  ]);
  const withLogin = new Set(access.data.map((a) => a.talent_id));
  return talents.data
    .filter((x) => !withLogin.has(x.id))
    .map((x) => ({ id: x.id, name: x.display_name, hasHero: x.creator_id !== null, heroName: (x.creator as { name: string } | null)?.name ?? null }));
}

/** Quantos Heros da lista estão sem página pública (não aparecem na lista de Heros do app). */
export async function countWithoutPage(agencyId: string, country: CastingCountry): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("talent_profiles")
    .select("id", { count: "exact", head: true })
    .eq("agency_id", agencyId)
    .eq("country", country)
    .is("archived_at", null)
    .is("creator_id", null);
  return error ? 0 : (count ?? 0);
}

/** Casting ativo da agência (Início): total e quantos estão em situação "ativo". */
export async function castingCounts(agencyId: string): Promise<{ total: number; active: number } | null> {
  const supabase = await createClient();
  const [all, active] = await Promise.all([
    supabase.from("talent_profiles").select("id", { count: "exact", head: true }).eq("agency_id", agencyId).is("archived_at", null),
    supabase.from("talent_profiles").select("id", { count: "exact", head: true }).eq("agency_id", agencyId).is("archived_at", null).eq("commercial_status", "active"),
  ]);
  if (all.error) return null;
  return { total: all.count ?? 0, active: active.count ?? 0 };
}
