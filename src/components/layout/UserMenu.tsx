import { LogIn } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { SessionSummary } from "@/lib/auth/session";
import { SETTINGS_PATH } from "@/lib/settings/sections";
import { shopHomeHref } from "@/lib/shop/coming-soon";
import { getShopComingSoonState } from "@/lib/shop/coming-soon-server";
import { AccountMenu } from "./AccountMenu";

type UserMenuProps = { session: SessionSummary | null };

// Avatar → quadro da conta (nome, e-mail, função, Perfil, Comprar, Configurações e Sair). Sem sessão: botão de entrar.
// Perfil e Comprar saíram da barra em 22/12/2026 (só Social, Onda e Portal ficam lá).
export async function UserMenu({ session }: UserMenuProps) {
  const t = await getTranslations("nav.actions");
  const ta = await getTranslations("auth");

  if (!session) {
    return (
      <>
        <IconButton asChild label={t("login")} icon={<LogIn />} variant="ghost" className="md:hidden">
          <Link href="/login" />
        </IconButton>
        <Button asChild variant="primary" size="sm" leadingIcon={<LogIn />} className="hidden md:inline-flex">
          <Link href="/login">{t("login")}</Link>
        </Button>
      </>
    );
  }

  const [tr, tn, shop] = await Promise.all([getTranslations("invites.roles"), getTranslations("nav"), getShopComingSoonState()]);
  const ROLE_ORDER = [
    ["admin", "admin"],
    ["agency", "agency"],
    ["brand", "brand"],
    ["creator", "hero"],
    ["professional", "professional"],
    ["seller", "seller"],
  ] as const;
  const roles = ROLE_ORDER.filter(([role]) => session.roles.includes(role)).map(([, key]) => tr(key));
  // sem função de trabalho: é a conta do público
  if (roles.length === 0) roles.push(tr("consumer"));

  return (
    <AccountMenu
      name={session.displayName}
      email={session.email}
      avatarUrl={session.avatarUrl}
      roles={roles}
      profileHref="/profile"
      shop={{ href: shopHomeHref(shop.locked), soon: shop.locked }}
      settingsHref={SETTINGS_PATH}
      labels={{
        open: t("accountOf", { name: session.displayName }),
        profile: tn("tabs.profile"),
        shop: tn("tabs.shop"),
        soon: tn("soon"),
        settings: t("settings"),
        signout: ta("signout"),
        role: t("accountRole"),
      }}
    />
  );
}
