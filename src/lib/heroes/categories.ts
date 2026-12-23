// Lista de Heros (/personalities) e categorias (0049): regras puras, sem servidor nem banco, testadas em unidade.
// A lista abre pela Social (deixou de ser aba em 22/12/2026) e mostra "Todos" + as categorias ativas com ao menos um Hero
// visível, na ordem do admin.

/** Parâmetro da URL com a categoria escolhida (/personalities?categoria=esporte). Sem ele: "Todos". */
export const HERO_CATEGORY_PARAM = "categoria";

/** Slug reservado para o chip fixo "Todos" (nunca é gravado no banco). */
export const HERO_ALL_SLUG = "todos";

/** Máximo de categorias por Hero (o banco garante o mesmo: posição 1 ou 2). */
export const HERO_CATEGORY_MAX = 2;

export const HERO_CATEGORY_SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export type HeroCategory = {
  id: string;
  slug: string;
  /** Rótulo por idioma: {"pt-BR","en","es"}. */
  name: unknown;
  sortOrder: number;
};

/** Vínculo Hero → categoria; position 1 ou 2 (ordem dos selos no card). */
export type HeroCategoryLink = { creatorId: string; categoryId: string; position: number };

/** Lê ?categoria= da URL: slug válido em minúsculas ou null ("Todos"). Lixo e "todos" viram null. */
export function parseCategoryParam(raw: string | string[] | null | undefined): string | null {
  const value = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  const slug = value.trim().toLowerCase().slice(0, 40);
  if (!slug || slug === HERO_ALL_SLUG || !HERO_CATEGORY_SLUG_RE.test(slug)) return null;
  return slug;
}

/** Categorias na ordem do admin (desempate pelo slug), só as com ao menos um Hero visível. */
export function visibleCategories<C extends HeroCategory>(
  categories: readonly C[],
  links: readonly HeroCategoryLink[],
  visibleCreatorIds: readonly string[],
): (C & { count: number })[] {
  const visible = new Set(visibleCreatorIds);
  const counts = new Map<string, Set<string>>();
  for (const link of links) {
    if (!visible.has(link.creatorId)) continue;
    const set = counts.get(link.categoryId) ?? new Set<string>();
    set.add(link.creatorId);
    counts.set(link.categoryId, set);
  }
  return [...categories]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug))
    .map((category) => ({ ...category, count: counts.get(category.id)?.size ?? 0 }))
    .filter((category) => category.count > 0);
}

/** Categoria escolhida entre as visíveis; slug desconhecido ou sem Hero cai em "Todos" (null). */
export function resolveCategory<C extends { slug: string }>(slug: string | null, visible: readonly C[]): C | null {
  if (!slug) return null;
  return visible.find((category) => category.slug === slug) ?? null;
}

/** Heros da categoria, na ordem recebida; sem categoria ("Todos"), todos. */
export function creatorsForCategory<T extends { id: string }>(creators: readonly T[], links: readonly HeroCategoryLink[], categoryId: string | null): T[] {
  if (!categoryId) return [...creators];
  const ids = new Set(links.filter((link) => link.categoryId === categoryId).map((link) => link.creatorId));
  return creators.filter((creator) => ids.has(creator.id));
}

/** Categorias de cada Hero na ordem da posição (1, 2), só entre as conhecidas (ativas). */
export function categoriesByCreator<C extends { id: string }>(links: readonly HeroCategoryLink[], categories: readonly C[]): Map<string, C[]> {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const out = new Map<string, C[]>();
  for (const link of [...links].sort((a, b) => a.position - b.position)) {
    const category = byId.get(link.categoryId);
    if (!category) continue;
    const list = out.get(link.creatorId) ?? [];
    if (list.length < HERO_CATEGORY_MAX) list.push(category);
    out.set(link.creatorId, list);
  }
  return out;
}

/** Link do chip: "Todos" é a lista sem parâmetro. A busca por nome (?q=, A7) vai junto quando houver. */
export function personalitiesHref(slug: string | null, page = 1, q = ""): string {
  const params = new URLSearchParams();
  if (slug) params.set(HERO_CATEGORY_PARAM, slug);
  const search = parseSearchParam(q);
  if (search) params.set(HERO_SEARCH_PARAM, search);
  if (Number.isInteger(page) && page > 1) params.set(HERO_PAGE_PARAM, String(Math.min(page, HERO_PAGE_MAX)));
  const query = params.toString();
  return query ? `/personalities?${query}` : "/personalities";
}

// Busca por nome (A7, item 7 do roadmap; também no topo da Social): sem acento e sem diferença de maiúsculas, cada palavra digitada
// precisa estar no nome (ou no endereço da página); combina com a categoria e com o "Ver mais".

/** Parâmetro da URL com o nome buscado (/personalities?q=ana). */
export const HERO_SEARCH_PARAM = "q";

/** Tamanho máximo da busca (o que passar disso é cortado). */
export const HERO_SEARCH_MAX = 60;

/** Lê ?q= da URL: espaços normalizados, até HERO_SEARCH_MAX caracteres; vazio = sem busca. */
export function parseSearchParam(raw: string | string[] | null | undefined): string {
  const value = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  return value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, HERO_SEARCH_MAX)
    .trim();
}

/** Forma comparável: sem acentos, minúsculas, só letras e dígitos separados por espaço. */
export function searchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Heros cujo nome (ou slug) tem todas as palavras buscadas, na ordem recebida; busca vazia devolve todos. */
export function filterHeroesByName<T extends { name: string; slug?: string | null }>(creators: readonly T[], q: string): T[] {
  const words = searchKey(q).split(" ").filter(Boolean);
  if (words.length === 0) return [...creators];
  return creators.filter((creator) => {
    const haystack = ` ${searchKey(creator.name)} ${searchKey(creator.slug ?? "")} `;
    return words.every((word) => haystack.includes(word));
  });
}

// "Ver mais" da lista de Heros (0123: o Casting Groscove publica ~260 Heros): a lista cresce de HERO_PAGE_SIZE em
// HERO_PAGE_SIZE pela URL (?pagina=2 mostra os 2 primeiros blocos), sem JavaScript e sem perder a categoria.

/** Parâmetro da URL com quantos blocos de Heros mostrar (/personalities?pagina=2). Sem ele: o 1º bloco. */
export const HERO_PAGE_PARAM = "pagina";

/** Heros por bloco (múltiplo de 1, 2 e 3 colunas da grade). */
export const HERO_PAGE_SIZE = 48;

/** Teto de blocos (48 × 50 = 2.400 Heros): URL forjada não faz o servidor montar uma lista sem fim. */
export const HERO_PAGE_MAX = 50;

/** Lê ?pagina= da URL: inteiro de 1 a HERO_PAGE_MAX; lixo vira 1. */
export function parsePageParam(raw: string | string[] | null | undefined): number {
  const value = ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim();
  if (!/^\d{1,4}$/.test(value)) return 1;
  const n = Number(value);
  return n < 1 ? 1 : Math.min(n, HERO_PAGE_MAX);
}

/** Recorte mostrado: os primeiros page × HERO_PAGE_SIZE e a próxima página (null quando já mostra todos). */
export function heroPageSlice<T>(items: readonly T[], page: number, size = HERO_PAGE_SIZE): { shown: T[]; nextPage: number | null } {
  const shown = items.slice(0, Math.max(1, page) * size);
  return { shown, nextPage: shown.length < items.length && page < HERO_PAGE_MAX ? Math.max(1, page) + 1 : null };
}

/** Quantos Heros a fileira do topo da Social mostra (o resto está em "Ver todos"). */
export const HERO_FINDER_SIZE = 16;

/** Quem tem foto vem antes; dentro de cada grupo, a ordem recebida (sort_order, nome) não muda. */
export function photoFirst<T>(creators: readonly T[], hasPhoto: (creator: T) => boolean): T[] {
  return [...creators.filter((creator) => hasPhoto(creator)), ...creators.filter((creator) => !hasPhoto(creator))];
}

/** Valida a escolha do admin: sem repetição, no máximo 2, na ordem dada. */
export function validateCategorySelection(ids: readonly string[]): { ok: true; ids: string[] } | { ok: false; error: "duplicate" | "too_many" } {
  if (new Set(ids).size !== ids.length) return { ok: false, error: "duplicate" };
  if (ids.length > HERO_CATEGORY_MAX) return { ok: false, error: "too_many" };
  return { ok: true, ids: [...ids] };
}
