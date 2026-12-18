"use server";

import { revalidatePath } from "next/cache";
import { emailRuleSaveError, parseDomainList, parseEmailRule, MAX_EMAIL_DOMAINS, type EmailRule, type EmailRuleSaveError } from "@/lib/access/email-rule";
import { canApproveAccess } from "@/lib/access/presidency";
import { isMissingSchema } from "@/lib/supabase/helpers";
import { createClient } from "@/lib/supabase/server";

export type EmailRuleFormState =
  | { status: "idle" }
  | { status: "saved"; rule: EmailRule; at: number }
  | { status: "error"; error: EmailRuleSaveError; invalid?: string[] };

const flag = (formData: FormData, key: string) => formData.get(key) === "true";

/**
 * Salva a regra de e-mail por perfil (A18/D8, 0153): equipe, marcas e Heros ligam e desligam; a Indústria fica fixa.
 * Só a Presidência e os ADMs (o banco confere de novo e audita antes e depois).
 */
export async function saveEmailRuleAction(_prev: EmailRuleFormState, formData: FormData): Promise<EmailRuleFormState> {
  if (!(await canApproveAccess())) return { status: "error", error: "forbidden" };
  const raw = formData.get("domains");
  const { domains, invalid, tooMany } = parseDomainList(typeof raw === "string" ? raw.slice(0, 4000) : "");
  if (invalid.length > 0) return { status: "error", error: "invalid_domain", invalid: invalid.slice(0, 5) };
  if (tooMany || domains.length > MAX_EMAIL_DOMAINS) return { status: "error", error: "too_many_domains" };
  const profiles = { team: flag(formData, "team"), brand: flag(formData, "brand"), hero: flag(formData, "hero") };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("email_rule_save", { p_profiles: profiles, p_domains: domains });
  if (error) return { status: "error", error: isMissingSchema(error) ? "unavailable" : emailRuleSaveError(error.message) };
  const rule = parseEmailRule(data);
  if (!rule) return { status: "error", error: "unknown" };
  revalidatePath("/agencia/acessos");
  return { status: "saved", rule, at: Date.now() };
}
