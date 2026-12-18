import "server-only";
import type { createAdminClient } from "@/lib/supabase/admin";

// Varreduras de aviso que precisam rodar mais de uma vez por dia (0148). A escalada da aprovação prévia (pedido sem
// decisão da Presidência no prazo vai também aos ADMs e a Presidência é avisada) roda antes de cada esvaziamento da fila
// de push: depois de cada ação que agenda o envio, na rotina do push (22:00 UTC) e na da Indústria (10:50 UTC). Abrir a
// fila e fazer um pedido também escalam no banco; o direito de decidir do ADM já vale no prazo, mesmo antes do aviso.

type Admin = ReturnType<typeof createAdminClient>;

// banco ainda sem a 0148 (o site publica antes da migração): pula sem erro
const NOT_MIGRATED = new Set(["PGRST202", "42883", "PGRST205", "42P01"]);

/** Escala os pedidos que passaram do prazo. Devolve quantos escalou ou "not_migrated". */
export async function escalatePriorApprovals(admin: Admin): Promise<number | "not_migrated"> {
  const { data, error } = await admin.rpc("prior_approval_escalate_scan");
  if (error) {
    if (NOT_MIGRATED.has(error.code ?? "")) return "not_migrated";
    throw new Error(`prior approval escalate: ${error.message}`);
  }
  return Number(data ?? 0);
}
