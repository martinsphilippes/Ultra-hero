import "server-only";
import { cache } from "react";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { isMissingSchema } from "@/lib/supabase/helpers";
import { createClient } from "@/lib/supabase/server";
import { parseEmailRule, parseEmailRuleReport, type EmailRule, type EmailRuleReport } from "./email-rule";

export type EmailRuleReportLoad = { state: "ok"; report: EmailRuleReport } | { state: "forbidden" } | { state: "unavailable" };

/** Regra + relatório das contas fora do padrão (Presidência e ADMs; o banco confere). Exportar fica na auditoria. */
export async function loadEmailRuleReport(opts: { export?: boolean } = {}): Promise<EmailRuleReportLoad> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("email_rule_report", { p_export: opts.export === true });
  if (error) return error.code === "42501" && !isMissingSchema(error) ? { state: "forbidden" } : { state: "unavailable" };
  const report = parseEmailRuleReport(data);
  return report ? { state: "ok", report } : { state: "unavailable" };
}

/**
 * A regra lida pelo servidor (service role: a leitura não é aberta ao app nem ao visitante), para a orientação na tela
 * de cadastro. Nula sem a 0153 ou sem a chave do servidor: a tela simplesmente não mostra a orientação.
 */
export const readEmailRule = cache(async (): Promise<EmailRule | null> => {
  if (!hasAdminClient()) return null;
  try {
    const { data, error } = await createAdminClient().rpc("email_rule");
    if (error) return null;
    return parseEmailRule(data);
  } catch {
    return null;
  }
});

export type EmailRuleVerdict = "allowed" | "blocked" | "error";

/**
 * O cadastro pelo site pode seguir com este e-mail e este perfil? Banco sem a 0153: segue (a regra ainda não existe).
 * Erro passageiro: "error" (a tela pede para tentar de novo; nunca cria a conta sem conferir).
 */
export async function emailRuleVerdict(email: string, profile: "hero" | "brand"): Promise<EmailRuleVerdict> {
  if (!hasAdminClient()) return "error";
  const { data, error } = await createAdminClient().rpc("email_rule_allows", { p_email: email, p_profile: profile });
  if (error) return isMissingSchema(error) ? "allowed" : "error";
  return data === false ? "blocked" : "allowed";
}
