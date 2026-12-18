import "server-only";
import { cache } from "react";
import { getRoles, getUser } from "@/lib/auth/session";
import { myPlanPartner } from "@/lib/group-projects/queries";
import { getNativeApp } from "@/lib/native-app/server";
import { buildPortalItems, forSurface, type SettingsItem } from "@/lib/settings/sections";
import { createClient } from "@/lib/supabase/server";
import { getTalentContext } from "@/lib/talent/server";

/** Portais que esta pessoa abre nesta superfície (web ou app das lojas). Sem sessão ou sem papel de portal: vazio.
 *  0147: a pessoa de uma organização parceira da Groscove (ex.: Belgos) abre o Plano de projetos; a consulta sai junto com
 *  as outras e não roda para o admin geral (que já é da Groscove e nunca é de uma parceira). */
export const getMyPortalItems = cache(async (): Promise<SettingsItem[]> => {
  if (!(await getUser())) return [];
  const roles = Array.from(new Set((await getRoles()).map((r) => r.role)));
  const [talent, platformAdmin, native, partner] = await Promise.all([
    roles.includes("creator") ? getTalentContext() : null,
    // a conta de demonstração com papel admin não supervisiona agência e marca (os portais dizem "indisponível" a ela)
    roles.includes("admin") ? createClient().then((supabase) => supabase.rpc("is_platform_admin")) : null,
    getNativeApp(),
    roles.includes("admin") ? null : myPlanPartner(),
  ]);
  return forSurface(
    buildPortalItems(roles, undefined, { hasTalent: talent?.state === "ok", platformAdmin: platformAdmin?.data === true, planPartner: partner !== null }),
    native !== null,
  );
});
