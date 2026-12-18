import { PUBLIC_NUMBER_NETWORKS, type CollectError, type PublicNumberNetwork } from "./vocab";

// Números públicos das redes (0154, A15 e D12) — lógica pura e testada: ler o perfil a partir do @ ou do link,
// interpretar a resposta das APIs oficiais (YouTube Data API v3 e Instagram Business Discovery) e montar o que a
// página pública do Hero mostra. Nada aqui inventa número: sem resposta válida, a conta fica com o que a equipe digitou.

/** Referência do canal do YouTube para channels.list: id (UC…, em lote de 50), @handle ou usuário antigo (/user/…). */
export type YouTubeChannelRef = { kind: "id"; value: string } | { kind: "handle"; value: string } | { kind: "username"; value: string };

const YT_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const YT_HANDLE = /^[A-Za-z0-9._-]{3,30}$/;

function parseUrl(raw: string | null | undefined): URL | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

/** Canal do YouTube a partir do link (preferido) ou do perfil digitado. null = não dá para ler pela API. */
export function youTubeChannelRef(handle: string | null | undefined, url: string | null | undefined): YouTubeChannelRef | null {
  const link = parseUrl(url);
  if (link && /(^|\.)youtube\.com$/i.test(link.hostname)) {
    const [first, second] = link.pathname.split("/").filter(Boolean);
    if (first?.startsWith("@") && YT_HANDLE.test(first.slice(1))) return { kind: "handle", value: decodeURIComponent(first) };
    if (first === "channel" && second && YT_CHANNEL_ID.test(second)) return { kind: "id", value: second };
    if (first === "user" && second && /^[A-Za-z0-9]{1,40}$/.test(second)) return { kind: "username", value: second };
  }
  const text = (handle ?? "").trim();
  if (YT_CHANNEL_ID.test(text)) return { kind: "id", value: text };
  const name = text.replace(/^@/, "");
  return YT_HANDLE.test(name) ? { kind: "handle", value: `@${name}` } : null;
}

/** Usuário do Instagram a partir do link (instagram.com/usuario) ou do perfil digitado. */
export function instagramUsername(handle: string | null | undefined, url: string | null | undefined): string | null {
  const link = parseUrl(url);
  if (link && /(^|\.)instagram\.com$/i.test(link.hostname)) {
    const [first] = link.pathname.split("/").filter(Boolean);
    if (first && /^[A-Za-z0-9._]{1,30}$/.test(first) && !["p", "reel", "reels", "stories", "explore", "tv"].includes(first.toLowerCase())) return first.toLowerCase();
  }
  const name = (handle ?? "").trim().replace(/^@/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(name) ? name.toLowerCase() : null;
}

export type CollectOutcome = { followers: number } | { error: CollectError };

const asCount = (value: unknown): number | null => {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 1_000_000_000 ? n : null;
};

/** Um item de channels.list (part=id,statistics): inscritos, ou "hidden" quando o canal esconde o número. */
export function youTubeChannelOutcome(item: unknown): { id: string; outcome: CollectOutcome } | null {
  if (!item || typeof item !== "object") return null;
  const { id, statistics } = item as { id?: unknown; statistics?: { subscriberCount?: unknown; hiddenSubscriberCount?: unknown } };
  if (typeof id !== "string" || !YT_CHANNEL_ID.test(id)) return null;
  if (statistics?.hiddenSubscriberCount === true) return { id, outcome: { error: "hidden" } };
  const followers = asCount(statistics?.subscriberCount);
  return { id, outcome: followers === null ? { error: "not_available" } : { followers } };
}

/** Resposta da Business Discovery: seguidores, ou o motivo (conta que não é profissional, perfil não achado). */
export function instagramOutcome(status: number, body: unknown): CollectOutcome | "stop" {
  const data = (body && typeof body === "object" ? body : {}) as { business_discovery?: { followers_count?: unknown }; error?: { code?: unknown; error_subcode?: unknown } };
  if (status >= 200 && status < 300) {
    const followers = asCount(data.business_discovery?.followers_count);
    return followers === null ? { error: "not_available" } : { followers };
  }
  const code = Number(data.error?.code);
  // token inválido/expirado (190), permissão (10, 200) ou limite de chamadas (4, 17, 32, 613): para a rodada inteira
  if ([4, 10, 17, 32, 190, 200, 613].includes(code) || status === 401 || status === 429 || status >= 500) return "stop";
  // perfil inexistente ou que não é conta profissional (Business/Creator): a API não dá o número
  return { error: Number(data.error?.error_subcode) === 2207013 ? "not_found" : "not_available" };
}

export type PublicNumberRow = {
  network: string;
  handle: string;
  url: string | null;
  followers: number | null;
  monthly_listeners: number | null;
  as_of: string;
  metric_source: string;
};

export type PublicNumber = {
  network: PublicNumberNetwork;
  handle: string;
  url: string | null;
  /** seguidores (inscritos no YouTube); no Spotify, os seguidores do perfil de artista */
  followers: number | null;
  /** só Spotify */
  monthlyListeners: number | null;
  asOf: string;
  source: "api" | "manual";
};

const isPublicNetwork = (n: string): n is PublicNumberNetwork => (PUBLIC_NUMBER_NETWORKS as readonly string[]).includes(n);

/** Linhas de hero_public_numbers → o que a página mostra (ordem da D12; descarta o que não tem número). */
export function toPublicNumbers(rows: readonly PublicNumberRow[] | null | undefined): PublicNumber[] {
  const out: PublicNumber[] = [];
  for (const r of rows ?? []) {
    if (!isPublicNetwork(r.network) || !/^\d{4}-\d{2}-\d{2}$/.test(r.as_of)) continue;
    const followers = asCount(r.followers);
    const monthlyListeners = r.network === "spotify" ? asCount(r.monthly_listeners) : null;
    if (followers === null && monthlyListeners === null) continue;
    out.push({ network: r.network, handle: r.handle, url: safeProfileUrl(r.url), followers, monthlyListeners, asOf: r.as_of, source: r.metric_source === "api" ? "api" : "manual" });
  }
  return out.sort((a, b) => PUBLIC_NUMBER_NETWORKS.indexOf(a.network) - PUBLIC_NUMBER_NETWORKS.indexOf(b.network));
}

/** Link do perfil só com https (o que vai para o href da página pública). */
export function safeProfileUrl(raw: string | null | undefined): string | null {
  const link = parseUrl(raw);
  return link && link.protocol === "https:" && !raw?.trim().toLowerCase().startsWith("http:") ? link.toString() : null;
}

/** "1,2 mi" / "1.2M": número curto para o cartão (o número inteiro vai no rótulo acessível). */
export function compactCount(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Qual rótulo vai com o número: inscritos no YouTube, seguidores nas outras redes. */
export function followersLabelKey(network: string): "subscribers" | "followers" {
  return network === "youtube" ? "subscribers" : "followers";
}
