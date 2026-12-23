import { Compass, SquarePlay } from "lucide-react";
import type { ComponentType, SVGProps } from "react";
import { MY_PORTAL } from "@/lib/auth/safe-next";

// Itens da navegação principal do consumidor (módulo puro: testável sem next/navigation).
export type NavKey = "home" | "explore";

export type NavItem = {
  key: NavKey;
  href: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
};

// Só três abas (pedido do responsável, 22/12/2026): Social, Onda e, para quem tem portal, Portal (portalNavHref).
// - Hero saiu da barra: os Heros se acham na Social (busca e fileira no topo; "Ver todos" abre /personalities).
// - Perfil e Comprar foram para o menu do avatar (AccountMenu); os endereços seguem os mesmos.
export const NAV_ITEMS: readonly NavItem[] = [
  { key: "home", href: "/inicio", icon: SquarePlay },
  { key: "explore", href: "/explore", icon: Compass },
];

/** Aba Portal: a tela de escolha, para quem tem mais de um portal. */
export const PORTAL_CHOOSER_PATH = MY_PORTAL;
const PORTAL_PATHS = [PORTAL_CHOOSER_PATH, "/heroi", "/agencia", "/marca", "/admin", "/seller", "/profissional", "/projetos"];

/** Telas que se abrem a partir de uma aba (ou de um item do menu do avatar) e a mantêm marcada. */
const CHILD_PATHS: Record<string, readonly string[]> = {
  // a lista de Heros e a página de cada um se abrem pela Social
  "/inicio": ["/personalities"],
  // Configurações abrem pelo avatar e pelo Perfil
  "/profile": ["/configuracoes"],
};

/** Destino da aba Portal: nenhum portal, sem aba; um, direto nele; mais de um, a escolha. */
export function portalNavHref(portals: readonly string[]): string | null {
  if (portals.length === 0) return null;
  return portals.length === 1 ? portals[0] : PORTAL_CHOOSER_PATH;
}

function underPath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function isPortalPath(pathname: string): boolean {
  return PORTAL_PATHS.some((path) => underPath(pathname, path));
}

export function isActivePath(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return underPath(pathname, href) || (CHILD_PATHS[href] ?? []).some((path) => underPath(pathname, path));
}
