// Publicidade e CONAR (Fase 7, A16, D11): o resumo do Guia de Publicidade por Influenciadores Digitais do CONAR (2026)
// mora no "Como trabalhamos" do Hero e no menu da Indústria, com uma linha em Configurações › Como funciona (a ajuda do
// app) e um card na área Social quando ela abrir. Acesso: equipe (ADMs da plataforma e Presidência, que entram pelo
// portal da Indústria), Indústria e Heros. A Marca não vê (D11). Módulo puro (vitest).

/** Guia no portal da Indústria (o layout de /agencia já barra quem não é da Indústria; o admin geral passa). */
export const AD_RULES_AGENCY_PATH = "/agencia/publicidade";
/** Guia no Portal do Hero, dentro do "Como trabalhamos" (o layout de /heroi barra quem não é Hero). */
export const AD_RULES_HERO_PATH = "/heroi/como-trabalhamos/publicidade";
/** Só a página inicial do CONAR: o texto oficial do guia muda de endereço, e o link não pode quebrar. */
export const CONAR_URL = "https://www.conar.org.br/";

/**
 * Onde a pessoa lê o guia, pelos portais que ela abre (getMyPortalItems): o da Indústria primeiro (Indústria e equipe;
 * o admin geral supervisiona por ele), depois o do Hero. Sem nenhum dos dois (consumidor, marca, organização parceira
 * do plano): null, e a linha ou o card não aparecem.
 */
export function adRulesHref(portalHrefs: readonly string[]): string | null {
  if (portalHrefs.includes("/agencia")) return AD_RULES_AGENCY_PATH;
  if (portalHrefs.includes("/heroi")) return AD_RULES_HERO_PATH;
  return null;
}
