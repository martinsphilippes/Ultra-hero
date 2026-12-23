import "server-only";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { ACTING_HERO_COOKIE, ACTING_HERO_MAX_AGE } from "./constants";

// Escolher a página em nome de quem a Indústria age (0070 e 0156): o banco confere o direito e registra a escolha na
// auditoria (agency_act_as_hero); o cookie só lembra, e cada requisição confere de novo. Quem chama já exigiu o papel.
export async function chooseActingPage(pageId: string): Promise<{ ok: true } | { ok: false; error: unknown }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("agency_act_as_hero", { p_creator: pageId });
  if (error) return { ok: false, error };
  if ((data as { id?: string } | null)?.id !== pageId) return { ok: false, error: "generic" };
  (await cookies()).set(ACTING_HERO_COOKIE, pageId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ACTING_HERO_MAX_AGE,
  });
  return { ok: true };
}
