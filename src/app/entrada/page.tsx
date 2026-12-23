import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SOCIAL_TAB } from "@/lib/auth/safe-next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

// O ponto de entrada depois do login: a Social, para todos (pedido do responsável, 22/12/2026; substitui a D7, em que
// quem tinha portal caía nele). O Portal fica a um toque, na barra. Todo login sem destino pedido (LOGIN_HOME), o "/" com
// sessão e a abertura do app das lojas passam por aqui: mudar a entrada é mudar só esta linha. Página (e não rota de
// API) para o redirecionamento valer também na navegação pelo app (RSC).
export default function EntryPage(): never {
  redirect(SOCIAL_TAB);
}
