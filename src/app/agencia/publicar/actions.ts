"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { chooseActingPage } from "@/lib/acting-hero/choose";
import { agencyFail } from "@/lib/agency/errors";
import { requireAgency } from "@/lib/agency/server";
import { requirePublisher } from "@/lib/publishing/server";
import { createClient } from "@/lib/supabase/server";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Escolher a página para publicar (a da casa ou a de um Hero): toda a equipe que publica; o banco confere e registra. */
export async function choosePublishPageAction(pageId: string): Promise<Result> {
  await requirePublisher();
  const parsed = z.uuid().safeParse(pageId);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const chosen = await chooseActingPage(parsed.data);
    return chosen.ok ? { ok: true } : agencyFail(chosen.error);
  } catch (error) {
    return agencyFail(error);
  }
}

/** "Toda a equipe publica" (0156): só o Adm da Indústria liga e desliga; o banco confere e registra. */
export async function setTeamPublishingAction(on: boolean): Promise<Result<{ on: boolean; message: string }>> {
  const ctx = await requireAgency("admin");
  const parsed = z.boolean().safeParse(on);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("agency_team_publishing_set", { p_agency: ctx.agency.id, p_on: parsed.data });
    if (error) return agencyFail(error);
    revalidatePath("/agencia", "layout");
    const t = await getTranslations("agency.publish.team");
    return { ok: true, on: data === true, message: t(data === true ? "savedOn" : "savedOff") };
  } catch (error) {
    return agencyFail(error);
  }
}
