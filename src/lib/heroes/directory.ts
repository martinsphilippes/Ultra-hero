// Lista de Heros vinda do banco (heroes_directory, 0158): leitura do resultado, continuação dos blocos e textos do cartão.
// Regras puras, sem servidor nem banco, testadas em unidade.
import type { CastingCountry } from "@/lib/talent/country";

/** Heros por bloco (múltiplo de 1, 2 e 3 colunas da grade). */
export const HERO_BLOCK_SIZE = 24;

/** Maior ponto de continuação aceito: limita o custo de um pedido forjado. */
export const HERO_MAX_OFFSET = 20_000;

export type DirectoryHero = {
  id: string;
  slug: string;
  name: string;
  headline: string | null;
  bio: string | null;
  avatarUrl: string | null;
  fictional: boolean;
  /** Categorias do Hero na ordem dos selos. */
  categoryIds: string[];
};

export type HeroDirectory = {
  items: DirectoryHero[];
  /** Heros com os filtros escolhidos (todos os blocos). */
  total: number;
  /** Quantos em cada país com a mesma busca e categoria; null = banco sem a 0158 (a tela não mostra o seletor). */
  countries: Record<"all" | CastingCountry, number> | null;
  /** Heros por categoria na lista inteira (id da categoria → quantos). */
  categoryCounts: ReadonlyMap<string, number>;
};

export type HeroDirectoryQuery = { q: string; country: CastingCountry | null; categoryId: string | null; offset: number };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Resultado de heroes_directory; null quando não é o formato esperado. Linha estranha fica de fora sem derrubar a tela. */
export function parseHeroDirectory(data: unknown): HeroDirectory | null {
  const raw = record(data);
  if (!Array.isArray(raw.items) || typeof raw.total !== "number") return null;
  const items: DirectoryHero[] = [];
  for (const entry of raw.items) {
    const r = record(entry);
    const id = text(r.id);
    const slug = text(r.slug);
    const name = text(r.name);
    if (!id || !slug || !name) continue;
    items.push({
      id,
      slug,
      name,
      headline: text(r.headline),
      bio: text(r.bio),
      avatarUrl: text(r.avatar_url),
      fictional: r.is_fictional === true,
      categoryIds: Array.isArray(r.categories) ? r.categories.filter((c): c is string => typeof c === "string") : [],
    });
  }
  const countries = record(raw.countries);
  return {
    items,
    total: count(raw.total),
    countries: { all: count(countries.all), BR: count(countries.BR), US: count(countries.US) },
    categoryCounts: new Map(Object.entries(record(raw.categories)).map(([id, n]) => [id, count(n)])),
  };
}

/** De onde continua a lista depois de um bloco. */
export function directoryCursor(directory: Pick<HeroDirectory, "items" | "total">, offset: number): { nextOffset: number; hasMore: boolean } {
  const nextOffset = offset + HERO_BLOCK_SIZE;
  return { nextOffset, hasMore: directory.items.length > 0 && nextOffset < directory.total && nextOffset <= HERO_MAX_OFFSET };
}

const TOPIC_MAX = 28;

/**
 * O que vai no corpo do cartão. As páginas do casting guardam os temas na bio ("Pop · MPB"): viram linhas, como no cartão do
 * Portal. Bio escrita pela pessoa vai como texto.
 */
export function heroCardText(bio: string | null): { topics: string[]; text: string | null } {
  const clean = (bio ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return { topics: [], text: null };
  const parts = clean.split(" · ").map((part) => part.trim()).filter(Boolean);
  const topics = parts.length <= 5 && parts.every((part) => part.length <= TOPIC_MAX && !/[.!?]$/.test(part));
  return topics ? { topics: [...new Set(parts)], text: null } : { topics: [], text: clean };
}
