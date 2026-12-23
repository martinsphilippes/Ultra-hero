import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { toAccessState, type AccessKind, type AccessStatus } from "./access-contact";

// Situação do acesso dos talentos/marcas pedidos (0112, agency_access_status: gestor+ e admin geral). Só os da tela: a
// Indústria inteira passa das mil linhas por consulta. Banco sem a migração ou sem permissão: mapa vazio (sem o selo).
export async function loadAccessStatus(supabase: SupabaseClient<Database>, agencyId: string, kind: AccessKind, targetIds: string[]): Promise<Map<string, AccessStatus>> {
  const out = new Map<string, AccessStatus>();
  if (targetIds.length === 0) return out;
  try {
    const { data, error } = await supabase.rpc("agency_access_status", { p_agency: agencyId, p_kind: kind }).in("target_id", targetIds);
    if (error) return out;
    for (const row of data ?? []) {
      out.set(row.target_id, {
        targetId: row.target_id,
        creatorId: row.creator_id,
        contactName: row.contact_name,
        email: row.email,
        phone: row.phone_e164,
        state: toAccessState(row.account),
        inviteExpiresAt: row.invite_expires_at,
        loginEmail: row.login_email,
      });
    }
  } catch {
    // sem o selo
  }
  return out;
}
