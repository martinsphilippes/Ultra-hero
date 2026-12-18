// Caminhos para onde não faz sentido voltar após autenticar (/reset-password é destino legítimo da recuperação).
const BLOCKED_PREFIXES = ["/auth/", "/login", "/signup", "/forgot-password"];

/** A aba Hero (todos os Heros): onde fica quem não tem portal e o visitante que escolheu explorar. */
export const HERO_TAB = "/personalities";

/** D7 (Roadmap Belgos + Groscove v2): ponto de entrada depois do login — o Portal de quem tem portal; a aba Hero para os
 *  demais (src/app/entrada/page.tsx decide). Todo login sem destino pedido vai para cá. */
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

/** Destino depois do login: o `next` pedido (seguro) ou a entrada (D7). A aba Hero sozinha não conta como destino
 *  pedido: o "Entrar" de quem estava só olhando os Heros leva ao Portal de quem tem portal, como qualquer login. */
export function safeLoginNext(next: unknown): string {
  const target = safeNext(next, LOGIN_HOME);
  return target === HERO_TAB ? LOGIN_HOME : target;
}
