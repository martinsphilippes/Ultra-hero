import "server-only";
import { cache } from "react";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { toPublicNumbers, type PublicNumber } from "@/lib/talent/public-numbers";

/** Números públicos das redes do Hero (0154, A15): só o service role chama hero_public_numbers (a lista de funções do
 *  visitante não muda); a função já filtra o que a equipe confirmou. Sem a 0154 no banco ou sem service role, nada. */
export const loadHeroPublicNumbers = cache(async (creatorId: string): Promise<PublicNumber[]> => {
  if (!hasAdminClient()) return [];
  const { data, error } = await createAdminClient().rpc("hero_public_numbers", { p_creator: creatorId });
  if (error) return [];
  return toPublicNumbers(data);
});
