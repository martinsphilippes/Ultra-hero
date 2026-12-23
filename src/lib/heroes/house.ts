// Página da casa (0156): a Groscove publica na Onda com uma página própria em creator_profiles, reaproveitando post,
// foto, vídeo, curtida, comentário e denúncia. Ela não é um Hero: fica fora da lista, da busca e das contagens de Heros.
// No banco, a página é a que tem creator_profiles.house_agency_id; aqui, nas consultas públicas, basta o endereço (vale
// também antes de a 0156 ser aplicada, quando a página ainda não existe).

/** Endereço da página da Groscove (/personalities/groscove). */
export const HOUSE_SLUG = "groscove";

export function isHouseSlug(slug: string | null | undefined): boolean {
  return slug === HOUSE_SLUG;
}
