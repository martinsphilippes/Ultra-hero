// Caminhos para onde não faz sentido voltar após autenticar (/reset-password é destino legítimo da recuperação).
const BLOCKED_PREFIXES = ["/auth/", "/login", "/signup", "/forgot-password"];

/** A aba Social: onde o app abre para todos (22/12/2026; substitui a D7) e onde se acham os Heros. */
export const SOCIAL_TAB = "/inicio";

/** Todos os Heros (busca e categorias). Deixou de ser aba em 22/12/2026: abre a partir da Social. */
export const HEROES_PATH = "/personalities";

/** O portal da pessoa: um só, direto nele; mais de um, a escolha; nenhum, a Social (src/app/(app)/portais/page.tsx). É
 *  para onde volta quem abre o portal de outro perfil (link encaminhado, endereço digitado). */
export const MY_PORTAL = "/portais";

/** Ponto de entrada depois do login (src/app/entrada/page.tsx decide). Todo login sem destino pedido vai para cá. */
export const LOGIN_HOME = "/entrada";

// Garante que `next` é um caminho relativo da mesma origem (evita open redirect).
export function safeNext(next: unknown, fallback = "/"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 2048) return fallback;
  // Precisa começar com uma única barra; "//host" e "/\host" seriam absolutos no navegador.
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  // Sem caracteres de controle nem esquemas escondidos.
  if (/[\u0000-\u001F\u007F]/.test(next) || next.includes("://")) return fallback;
  if (BLOCKED_PREFIXES.some((prefix) => next === prefix.replace(/\/$/, "") || next.startsWith(prefix))) {
    return fallback;
  }
  return next;
}

/** Destino depois do login: o `next` pedido (seguro) ou a entrada. A lista de Heros sozinha não conta como destino
 *  pedido: é onde o app publicado nas lojas abre, e a entrada de todo login é a mesma. */
export function safeLoginNext(next: unknown): string {
  const target = safeNext(next, LOGIN_HOME);
  return target === HEROES_PATH ? LOGIN_HOME : target;
}
