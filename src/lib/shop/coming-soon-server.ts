import "server-only";
import { cache } from "react";
import { getRoles, getUser, hasRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { isShopComingSoon, ondaExit, resolveShopOpensAt, shopLockedFor, type OndaExit } from "./coming-soon";

// Estado do "Coming soon" para quem faz o request (memoizado por request). Admin = papel "admin"
// em role_assignments (o mesmo gate do portal /admin): ele vê e usa a loja normal.
// Duas áreas esperam o lançamento (mesma data, src/lib/launch.ts): a loja e a Onda. A Social abriu antes, em 22/12/2026.

export type ShopComingSoonState = {
  /** Modo ativo agora (vale para todos, inclusive admin). */
  comingSoon: boolean;
  /** Loja trancada para esta pessoa (modo ativo e não é admin). */
  locked: boolean;
  isAdmin: boolean;
  signedIn: boolean;
  opensAt: string;
  serverNow: number;
};

export const getShopComingSoonState = cache(async (): Promise<ShopComingSoonState> => {
  const serverNow = Date.now();
  const opensAt = resolveShopOpensAt();
  const comingSoon = isShopComingSoon(serverNow);
  const user = await getUser();
  // o papel só importa com o modo ativo (evita a consulta depois da abertura)
  const isAdmin = comingSoon && user ? await hasRole("admin") : false;
  return {
    comingSoon,
    locked: shopLockedFor({ comingSoon, isAdmin }),
    isAdmin,
    signedIn: Boolean(user),
    opensAt,
    serverNow,
  };
});

/**
 * A Onda para quem faz o request: abre na mesma data da loja, mas a equipe Groscove (qualquer cargo) entra antes, como o
 * admin, para publicar e conferir.
 */
export const getOndaComingSoonState = cache(async (): Promise<ShopComingSoonState> => {
  const state = await getShopComingSoonState();
  return state.locked ? { ...state, locked: !(await isGroscoveMember()) } : state;
});

/** Saída de uma tela solta para quem faz o request (ver ondaExit). */
export async function getOndaExit(ondaHref?: string): Promise<OndaExit> {
  return ondaExit((await getOndaComingSoonState()).locked, ondaHref);
}

/** É da equipe Groscove (qualquer cargo ativo) ou admin da plataforma? is_groscove_member(), da 0129. Sem papel de
 *  indústria ou de admin a resposta é não, sem ir ao banco (as cascas perguntam isso em toda tela). */
export const isGroscoveMember = cache(async (): Promise<boolean> => {
  if (!(await getRoles()).some((assignment) => assignment.role === "agency" || assignment.role === "admin")) return false;
  try {
    const { data } = await (await createClient()).rpc("is_groscove_member");
    return data === true;
  } catch {
    return false;
  }
});

/** Guarda das server actions de compra e lance: true = barrar com "shop_coming_soon". */
export async function isShopLockedForViewer(): Promise<boolean> {
  return (await getShopComingSoonState()).locked;
}

/**
 * "Me avise quando abrir" já pedido? Reaproveita o opt-in existente notification_preferences.commerce_updates
 * (Perfil → Notificações), sem migração. Sem sessão ou sem linha: false.
 */
export async function hasShopLaunchOptIn(): Promise<boolean> {
  const user = await getUser();
  if (!user) return false;
  try {
    const supabase = await createClient();
    const { data } = await supabase.from("notification_preferences").select("commerce_updates").eq("user_id", user.id).maybeSingle();
    return data?.commerce_updates === true;
  } catch {
    return false;
  }
}
