import "server-only";
import { listGroupProjects, listPlanPartners } from "@/lib/group-projects/queries";
import { createClient } from "@/lib/supabase/server";
import { isMissingSchema } from "@/lib/supabase/helpers";
import { toRoutineOccurrence, toRoutineWeek, type RoutineOccurrence, type RoutinePlanOptions, type RoutineWeek } from "./model";

// Leituras da rotina semanal (0151). `available` = o banco já tem a 0151 (o site publica antes da migração: sem ela, a
// aba Rotina mostra "disponível depois da atualização" e o resto da agenda segue igual).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getRoutineWeek(agencyId: string, week: string | null): Promise<{ available: boolean; view: RoutineWeek | null }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("agenda_routine_week", { p_agency: agencyId, p_week: week });
  if (error) return { available: !isMissingSchema(error), view: null };
  return { available: true, view: toRoutineWeek(data) };
}

export async function getRoutineOccurrence(eventId: string): Promise<{ available: boolean; view: RoutineOccurrence | null }> {
  if (!UUID.test(eventId)) return { available: true, view: null };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("agenda_routine_occurrence_get", { p_event: eventId });
  if (error) return { available: !isMissingSchema(error), view: null };
  return { available: true, view: toRoutineOccurrence(data) };
}

/** Projetos e organizações parceiras para "Levar ao plano" (só quem edita o plano chega aqui). As microetapas vêm sob
 *  demanda, do projeto escolhido. */
export async function getRoutinePlanOptions(): Promise<RoutinePlanOptions> {
  const [projects, partners] = await Promise.all([listGroupProjects(), listPlanPartners()]);
  return {
    projects: (projects ?? []).map((p) => ({ number: p.number, name: p.name, status: p.status })),
    partners: (partners ?? [])
      .filter((p) => p.status === "active")
      .map((p) => ({ id: p.id, name: p.name, members: p.members.map((m) => ({ id: m.userId, name: m.name || m.email || "—" })) })),
  };
}
