import "server-only";
import { createClient } from "@/lib/supabase/server";
import { parseProfileMatches, parseProfileReview, type ProfileCard, type ProfileReview } from "./profiles";

// Leituras de quem aprova cadastros (0157). O banco confere a identidade em cada uma (can_approve_access); sem a 0157, ou
// para quem não aprova, devolvem nulo e a tela fica como era.

/** Perfis que podem ser de cada conta da fila. Nulo = banco sem a 0157 (a fila mostra só Aprovar e Recusar). */
export async function getProfileMatches(userIds: string[]): Promise<Record<string, ProfileCard[]> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("access_profile_matches", { p_users: userIds });
  return error ? null : parseProfileMatches(data);
}

/** Aba "Perfis": pedidos "É você?" e contas que podem estar repetidas. */
export async function getProfileReview(): Promise<ProfileReview | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("access_profile_review");
  return error ? null : parseProfileReview(data);
}

/** Quantos pedidos "É você?" esperam. Nulo esconde a aba (sem a 0157 ou sem acesso). */
export async function getProfilePendingCount(): Promise<number | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("access_profile_pending_count");
  return error || typeof data !== "number" ? null : data;
}
