import "server-only";
import { cache } from "react";
import { getAgencyContext } from "@/lib/agency/server";
import { getRoles } from "@/lib/auth/session";
import { hasHeroRole } from "@/lib/auth/talent-scope";
import { publishesForAgency } from "./server";

export type PublishShortcutTarget = { href: string; as: "team" | "hero" };

/** Onde esta pessoa publica: a equipe da Indústria escolhe a página; o Hero vai direto ao Novo post dele. null: não publica. */
export const publishShortcut = cache(async (): Promise<PublishShortcutTarget | null> => {
  const roles = await getRoles();
  if (roles.some(({ role }) => role === "agency" || role === "admin")) {
    const ctx = await getAgencyContext();
    if (ctx.state === "ok" && (await publishesForAgency(ctx))) return { href: "/agencia/publicar", as: "team" };
  }
  return hasHeroRole(roles) ? { href: "/heroi/post/novo", as: "hero" } : null;
});
