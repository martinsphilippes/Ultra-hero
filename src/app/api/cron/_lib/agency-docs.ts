import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

// Documentos do módulo de gestão reservados e nunca concluídos há mais de 24 h (0069): o banco lista os
// caminhos, o cron apaga pela API do Storage (nunca por SQL em storage.objects) e só então apaga as linhas
// dos arquivos que saíram. Banco sem a 0069: pula sem erro.

type Admin = SupabaseClient<Database>;
export const AGENCY_DOCS_BUCKET = "agency-docs";
const CHUNK = 100;

export type AgencyDocsResult = { docs_orphans_deleted: number; docs_orphans_failed: number } | { docs_orphans_skipped: "not_migrated" };

export async function cleanupAgencyDocOrphans(admin: Admin, limit = 200): Promise<AgencyDocsResult> {
  const { data, error } = await admin.rpc("documents_orphans", { p_limit: limit });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { docs_orphans_skipped: "not_migrated" };
    throw new Error(error.message);
  }
  const paths = ((data ?? []) as unknown[]).filter((p): p is string => typeof p === "string");
  let deleted = 0;
  let failed = 0;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { error: removeError } = await admin.storage.from(AGENCY_DOCS_BUCKET).remove(chunk);
    if (removeError) {
      failed += chunk.length;
      continue;
    }
    const { data: purged, error: purgeError } = await admin.rpc("documents_orphans_purge", { p_paths: chunk });
    if (purgeError) failed += chunk.length;
    else deleted += Number(purged ?? 0);
  }
  return { docs_orphans_deleted: deleted, docs_orphans_failed: failed };
}

export type RoomOrphansResult = { room_orphans_deleted: number; room_orphans_failed: number } | { room_orphans_skipped: "not_migrated" };

/** 0110: arquivos da sala do projeto reservados e não publicados há mais de 24 h (mesmo caminho: Storage, depois linhas). */
export async function cleanupRoomOrphans(admin: Admin, limit = 200): Promise<RoomOrphansResult> {
  const { data, error } = await admin.rpc("project_room_orphans", { p_limit: limit });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { room_orphans_skipped: "not_migrated" };
    throw new Error(error.message);
  }
  const paths = ((data ?? []) as unknown[]).filter((p): p is string => typeof p === "string");
  let deleted = 0;
  let failed = 0;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { error: removeError } = await admin.storage.from(AGENCY_DOCS_BUCKET).remove(chunk);
    if (removeError) {
      failed += chunk.length;
      continue;
    }
    const { data: purged, error: purgeError } = await admin.rpc("project_room_orphans_purge", { p_paths: chunk });
    if (purgeError) failed += chunk.length;
    else deleted += Number(purged ?? 0);
  }
  return { room_orphans_deleted: deleted, room_orphans_failed: failed };
}

export type PlanOrphansResult = { plan_orphans_deleted: number; plan_orphans_failed: number } | { plan_orphans_skipped: "not_migrated" };

/** 0147: anexos do plano de projetos reservados e não publicados há mais de 24 h (mesmo caminho: Storage, depois linhas). */
export async function cleanupPlanOrphans(admin: Admin, limit = 200): Promise<PlanOrphansResult> {
  const { data, error } = await admin.rpc("group_project_file_orphans", { p_limit: limit });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { plan_orphans_skipped: "not_migrated" };
    throw new Error(error.message);
  }
  const paths = ((data ?? []) as unknown[]).filter((p): p is string => typeof p === "string");
  let deleted = 0;
  let failed = 0;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { error: removeError } = await admin.storage.from(AGENCY_DOCS_BUCKET).remove(chunk);
    if (removeError) {
      failed += chunk.length;
      continue;
    }
    const { data: purged, error: purgeError } = await admin.rpc("group_project_file_orphans_purge", { p_paths: chunk });
    if (purgeError) failed += chunk.length;
    else deleted += Number(purged ?? 0);
  }
  return { plan_orphans_deleted: deleted, plan_orphans_failed: failed };
}

export type PlanImportOrphansResult = { plan_import_orphans_deleted: number; plan_import_orphans_failed: number } | { plan_import_orphans_skipped: "not_migrated" };

/** 0152: planilhas da importação do plano reservadas e nunca aplicadas (mais de 24 h): apaga no Storage e depois a reserva. */
export async function cleanupPlanImportOrphans(admin: Admin, limit = 200): Promise<PlanImportOrphansResult> {
  const { data, error } = await admin.rpc("group_project_import_orphans", { p_limit: limit });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { plan_import_orphans_skipped: "not_migrated" };
    throw new Error(error.message);
  }
  const paths = ((data ?? []) as unknown[]).filter((p): p is string => typeof p === "string");
  let deleted = 0;
  let failed = 0;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { error: removeError } = await admin.storage.from(AGENCY_DOCS_BUCKET).remove(chunk);
    if (removeError) {
      failed += chunk.length;
      continue;
    }
    const { data: purged, error: purgeError } = await admin.rpc("group_project_import_orphans_purge", { p_paths: chunk });
    if (purgeError) failed += chunk.length;
    else deleted += Number(purged ?? 0);
  }
  return { plan_import_orphans_deleted: deleted, plan_import_orphans_failed: failed };
}
