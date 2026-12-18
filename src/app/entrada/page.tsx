import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { portalNavHref } from "@/components/layout/nav-items";
import { getUser } from "@/lib/auth/session";
import { HERO_TAB } from "@/lib/auth/safe-next";
import { getMyPortalItems } from "@/lib/portals/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

// D7 (Roadmap Belgos + Groscove v2, item 7): o ponto de entrada depois do login. Quem tem portal cai nele (um só: o
// portal; mais de um: a escolha de portais, a mesma regra da aba Portal); os demais, e quem não entrou, na aba Hero.
// Todo login sem destino pedido (LOGIN_HOME) e o "/" com sessão passam por aqui. Página (e não rota de API) para o
// redirecionamento valer também na navegação pelo app (RSC).
export default async function EntryPage(): Promise<never> {
  if (!(await getUser())) redirect(HERO_TAB);
  const portals = await getMyPortalItems();
  redirect(portalNavHref(portals.map((portal) => portal.href)) ?? HERO_TAB);
}
