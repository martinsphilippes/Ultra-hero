// A conta que chega e o perfil que a Groscove já criou (0157). Módulo puro: interpreta o que as RPCs devolvem.

/** Por que o perfil foi sugerido: mesmo e-mail do casting, mesmo nome ou nome parecido. */
export const PROFILE_MATCHES = ["email", "name", "partial"] as const;
export type ProfileMatch = (typeof PROFILE_MATCHES)[number];

export type ProfileCard = {
  /** ficha do casting ou, sem ficha, a página */
  id: string;
  /** ficha do casting; nulo = página sem ficha */
  talentId: string | null;
  name: string;
  /** página do Hero; nulo = ficha ainda sem página */
  slug: string | null;
  /** a página está no ar */
  live: boolean;
  photo: string | null;
  category: string | null;
  city: string | null;
  state: string | null;
  /** e-mail do casting, mascarado (para conferir, não para copiar) */
  contact: string | null;
  /** e-mail (mascarado) da conta que já é dona do perfil; nulo = perfil livre, dá para ligar */
  account: string | null;
  match: ProfileMatch | null;
};

export type ProfileClaim = {
  id: string;
  userId: string;
  email: string;
  emailMatches: boolean;
  emailVerified: boolean;
  accountName: string | null;
  stageName: string | null;
  createdAt: string | null;
  profile: ProfileCard;
};

export type ProfileDuplicate = {
  userId: string;
  email: string | null;
  accountName: string | null;
  stageName: string | null;
  /** a página que a conta criou (repetida) */
  page: { name: string; slug: string | null } | null;
  profiles: ProfileCard[];
};

export type ProfileReview = { claims: ProfileClaim[]; duplicates: ProfileDuplicate[] };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function parseProfileCard(value: unknown): ProfileCard | null {
  const r = record(value);
  const id = str(r?.id);
  const name = str(r?.name);
  if (!r || !id || !name) return null;
  return {
    id,
    talentId: str(r.talent_id),
    name,
    slug: str(r.slug),
    live: r.page_status === "active",
    photo: str(r.photo),
    category: str(r.category),
    city: str(r.city),
    state: str(r.state),
    contact: str(r.contact),
    account: str(r.account),
    match: PROFILE_MATCHES.find((m) => m === r.match) ?? null,
  };
}

export function parseProfileCards(value: unknown): ProfileCard[] {
  return Array.isArray(value) ? value.map(parseProfileCard).filter((c): c is ProfileCard => c !== null) : [];
}

/** access_profile_matches() → perfis por conta (conta sem perfil parecido não aparece). */
export function parseProfileMatches(value: unknown): Record<string, ProfileCard[]> {
  const out: Record<string, ProfileCard[]> = {};
  for (const [userId, items] of Object.entries(record(value) ?? {})) {
    const cards = parseProfileCards(items);
    if (cards.length > 0) out[userId] = cards;
  }
  return out;
}

/** access_profile_review() → pedidos "É você?" e contas que podem estar repetidas. */
export function parseProfileReview(value: unknown): ProfileReview {
  const r = record(value);
  const claims: ProfileClaim[] = [];
  for (const row of Array.isArray(r?.claims) ? r.claims : []) {
    const c = record(row);
    const id = str(c?.id);
    const userId = str(c?.user_id);
    const profile = parseProfileCard(c?.profile);
    if (!c || !id || !userId || !profile) continue;
    claims.push({
      id,
      userId,
      email: str(c.email) ?? "",
      emailMatches: c.email_matches === true,
      emailVerified: c.email_verified === true,
      accountName: str(c.account_name),
      stageName: str(c.stage_name),
      createdAt: str(c.created_at),
      profile,
    });
  }
  const duplicates: ProfileDuplicate[] = [];
  for (const row of Array.isArray(r?.duplicates) ? r.duplicates : []) {
    const d = record(row);
    const userId = str(d?.user_id);
    const profiles = parseProfileCards(d?.profiles);
    if (!d || !userId || profiles.length === 0) continue;
    const page = record(d.page);
    const pageName = str(page?.name);
    duplicates.push({
      userId,
      email: str(d.email),
      accountName: str(d.account_name),
      stageName: str(d.stage_name),
      page: pageName ? { name: pageName, slug: str(page?.slug) } : null,
      profiles,
    });
  }
  return { claims, duplicates };
}

/** Há perfil livre entre os sugeridos? Então aprovar sem ligar pede confirmação. */
export function hasFreeProfile(cards: readonly ProfileCard[]): boolean {
  return cards.some((c) => c.account === null);
}

// os mais específicos primeiro: a busca é por trecho da mensagem ("profile_not_found" contém "not_found")
export const PROFILE_LINK_ERRORS = [
  "cannot_decide_self",
  "profile_not_found",
  "profile_changed",
  "profile_conflict",
  "already_decided",
  "already_claimed",
  "partner_suspended",
  "user_has_talent",
  "hero_email_taken",
  "page_has_posts",
  "demo_account_forbidden",
  "justification_required",
  "not_linked",
  "not_found",
  "forbidden",
  "invalid_input",
] as const;
export type ProfileLinkError = (typeof PROFILE_LINK_ERRORS)[number] | "unknown";

/** Mensagem do banco → chave de tradução (access.link.errors.*). */
export function profileLinkError(message: string | null | undefined): ProfileLinkError {
  const m = message ?? "";
  return PROFILE_LINK_ERRORS.find((code) => m.includes(code)) ?? "unknown";
}
