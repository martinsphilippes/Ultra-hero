import { getOriginFromRequest } from "@/lib/auth/origin";
import { drainEmailOutbox } from "@/lib/email/outbox";
import { collectInstagramNumbers, collectYouTubeNumbers } from "@/lib/media/social-collect";
import { collectYouTubeMetrics } from "@/lib/media/youtube-collect";
import { drainPushOutbox } from "@/lib/push/dispatch";
import { escalatePriorApprovals } from "@/lib/push/scans";
import { runCronJob } from "../_lib/cron";
import { cleanupAgencyDocOrphans, cleanupPlanImportOrphans, cleanupPlanOrphans, cleanupRoomOrphans } from "../_lib/agency-docs";

// Gestão (0069), diário: alerta de creator sem contato há N dias (1×/semana) e de tarefa vencida (1×/dia),
// limpeza de avisos antigos e de documentos pendentes, e o envio das notificações push que isso gerou.
// 0083: aviso de vencimento do direito de uso (15, 7 e 0 dias) e a coleta das métricas do YouTube pela API
// oficial (só com YOUTUBE_API_KEY; sem ela o resultado diz "not_configured" e nada é inventado).
// 0084: aviso de prazo chegando (tarefa que vence nas próximas 24 h) e o envio da fila de e-mail dos avisos (só com
// RESEND_API_KEY e EMAIL_FROM; sem eles o resultado diz "not_configured" e a fila só é limpa).
// 0085: oportunidade de patrocínio com o prazo de resposta vencido passa a "encerrada" (a agência ainda escolhe).
// 0090: aviso de vencimento das parcelas que a marca deve à agência (registro simulado, nada é cobrado).
// 0108: condições de pagamento — refaz o previsto, acompanha as datas relativas (entrega/publicação) e avisa o repasse
// ao Hero (3 dias antes, no dia e vencido) para o Hero e para o Adm.
// 0111: ciclos dos serviços recorrentes (recurrence_scan) e lembrete de insights do publipost (insights_reminder_scan).
// 0148: prazo do plano de projetos (group_project_due_scan) e escalada da aprovação prévia (prior_approval_escalate_scan).
// 0151: rotina semanal (agenda_routine_scan) — estende as datas na agenda, lembra a reunião (no dia ou na véspera) e avisa o
// encaminhamento que vence hoje ou atrasou. Roda às 07:50 de Brasília: o lembrete "do dia" chega antes do expediente.
// 0154: números públicos das redes — leitura pela API oficial do YouTube (YOUTUBE_API_KEY) e do Instagram (Business
// Discovery, com INSTAGRAM_GRAPH_TOKEN e INSTAGRAM_BUSINESS_ACCOUNT_ID); sem as chaves, "not_configured".
// Cada passo que depende da 0069 pula com "not_migrated" enquanto a migração não chega ao banco.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NOT_MIGRATED = new Set(["PGRST202", "42883", "PGRST205", "42P01"]);

async function handler(request: Request) {
  return runCronJob(request, "agency", async (admin) => {
    const out: Record<string, unknown> = {};
    const scan = await admin.rpc("agency_relationship_scan");
    if (scan.error) {
      if (!NOT_MIGRATED.has(scan.error.code ?? "")) throw new Error(scan.error.message);
      out.scan_skipped = "not_migrated";
    } else {
      out.scan = scan.data ?? {};
    }
    const cleanup = await admin.rpc("inbox_cleanup");
    if (cleanup.error) {
      if (!NOT_MIGRATED.has(cleanup.error.code ?? "")) throw new Error(cleanup.error.message);
      out.inbox_cleanup_skipped = "not_migrated";
    } else {
      out.inbox_deleted = Number(cleanup.data ?? 0);
    }
    const rights = await admin.rpc("usage_rights_expiry_scan");
    if (rights.error) {
      if (!NOT_MIGRATED.has(rights.error.code ?? "")) throw new Error(rights.error.message);
      out.rights_skipped = "not_migrated";
    } else {
      out.rights_notified = Number(rights.data ?? 0);
    }
    const dueSoon = await admin.rpc("task_due_soon_scan");
    if (dueSoon.error) {
      if (!NOT_MIGRATED.has(dueSoon.error.code ?? "")) throw new Error(dueSoon.error.message);
      out.due_soon_skipped = "not_migrated";
    } else {
      out.due_soon_notified = Number(dueSoon.data ?? 0);
    }
    const sponsorships = await admin.rpc("sponsorship_deadline_scan");
    if (sponsorships.error) {
      if (!NOT_MIGRATED.has(sponsorships.error.code ?? "")) throw new Error(sponsorships.error.message);
      out.sponsorships_skipped = "not_migrated";
    } else {
      out.sponsorships_closed = Number(sponsorships.data ?? 0);
    }
    // 0089: chamadas da marca com prazo para propostas vencido
    const brandCalls = await admin.rpc("brand_call_deadline_scan");
    if (brandCalls.error) {
      if (!NOT_MIGRATED.has(brandCalls.error.code ?? "")) throw new Error(brandCalls.error.message);
      out.brand_calls_skipped = "not_migrated";
    } else {
      out.brand_calls_closed = Number(brandCalls.data ?? 0);
    }
    // 0090: vencimento das parcelas da marca (3 dias antes, no dia e 3 dias depois)
    const payments = await admin.rpc("brand_payment_due_scan");
    if (payments.error) {
      if (!NOT_MIGRATED.has(payments.error.code ?? "")) throw new Error(payments.error.message);
      out.payments_skipped = "not_migrated";
    } else {
      out.payments_notified = Number(payments.data ?? 0);
    }
    // 0108: previsto, datas relativas e aviso do repasse ao Hero
    const plans = await admin.rpc("deal_payment_scan");
    if (plans.error) {
      if (!NOT_MIGRATED.has(plans.error.code ?? "")) throw new Error(plans.error.message);
      out.payment_plans_skipped = "not_migrated";
    } else {
      out.payment_plans = plans.data;
    }
    // 0111: serviços recorrentes — gera as tarefas do ciclo corrente (idempotente), antes dos avisos de prazo
    const recurrence = await admin.rpc("recurrence_scan");
    if (recurrence.error) {
      if (!NOT_MIGRATED.has(recurrence.error.code ?? "")) throw new Error(recurrence.error.message);
      out.recurrence_skipped = "not_migrated";
    } else {
      out.recurrence = recurrence.data;
    }
    // 0107: roteiros de entrega — recalcula a previsão, avisa 1 dia útil antes do prazo e o atraso ao Gestor
    const roadmap = await admin.rpc("roadmap_alert_scan");
    if (roadmap.error) {
      if (!NOT_MIGRATED.has(roadmap.error.code ?? "")) throw new Error(roadmap.error.message);
      out.roadmap_skipped = "not_migrated";
    } else {
      out.roadmap = roadmap.data;
    }
    // 0111: insights do publipost — lembrete ao Hero 24 h e 7 dias depois da publicação; atraso ao responsável
    const insights = await admin.rpc("insights_reminder_scan");
    if (insights.error) {
      if (!NOT_MIGRATED.has(insights.error.code ?? "")) throw new Error(insights.error.message);
      out.insights_skipped = "not_migrated";
    } else {
      out.insights = insights.data;
    }
    // 0148: plano de projetos — microetapa e projeto vencendo em até 3 dias e atrasados (um aviso por estado e prazo)
    const planDue = await admin.rpc("group_project_due_scan");
    if (planDue.error) {
      if (!NOT_MIGRATED.has(planDue.error.code ?? "")) throw new Error(planDue.error.message);
      out.plan_due_skipped = "not_migrated";
    } else {
      out.plan_due_notified = Number(planDue.data ?? 0);
    }
    // 0151: rotina semanal — datas das próximas 8 semanas, lembretes e prazos dos encaminhamentos
    const routine = await admin.rpc("agenda_routine_scan");
    if (routine.error) {
      if (!NOT_MIGRATED.has(routine.error.code ?? "")) throw new Error(routine.error.message);
      out.routine_skipped = "not_migrated";
    } else {
      out.routine = routine.data;
    }
    // 0148: aprovação prévia sem decisão da Presidência no prazo vai também aos ADMs (a Presidência é avisada)
    const escalated = await escalatePriorApprovals(admin);
    if (escalated === "not_migrated") out.prior_approvals_skipped = "not_migrated";
    else out.prior_approvals_escalated = escalated;
    try {
      Object.assign(out, await collectYouTubeMetrics(admin));
    } catch (error) {
      out.youtube_error = error instanceof Error ? error.message : String(error);
    }
    // 0154: números públicos (YouTube e Instagram); TikTok e Spotify ficam à mão
    try {
      Object.assign(out, await collectYouTubeNumbers(admin));
    } catch (error) {
      out.youtube_numbers_error = error instanceof Error ? error.message : String(error);
    }
    try {
      Object.assign(out, await collectInstagramNumbers(admin));
    } catch (error) {
      out.instagram_numbers_error = error instanceof Error ? error.message : String(error);
    }
    try {
      Object.assign(out, await cleanupAgencyDocOrphans(admin));
    } catch (error) {
      out.docs_orphans_error = error instanceof Error ? error.message : String(error);
    }
    // 0110: arquivos da sala do projeto reservados e nunca publicados
    try {
      Object.assign(out, await cleanupRoomOrphans(admin));
    } catch (error) {
      out.room_orphans_error = error instanceof Error ? error.message : String(error);
    }
    // 0147: anexos do plano de projetos reservados e nunca publicados
    try {
      Object.assign(out, await cleanupPlanOrphans(admin));
    } catch (error) {
      out.plan_orphans_error = error instanceof Error ? error.message : String(error);
    }
    // 0152: planilhas da importação do plano reservadas e nunca aplicadas
    try {
      Object.assign(out, await cleanupPlanImportOrphans(admin));
    } catch (error) {
      out.plan_import_orphans_error = error instanceof Error ? error.message : String(error);
    }
    try {
      out.email = dueSoon.error ? "not_migrated" : await drainEmailOutbox(admin, getOriginFromRequest(request), 20_000);
      const emailCleanup = await admin.rpc("email_outbox_cleanup");
      if (!emailCleanup.error) out.email_deleted = Number(emailCleanup.data ?? 0);
    } catch (error) {
      out.email_error = error instanceof Error ? error.message : String(error);
    }
    try {
      const push = await drainPushOutbox(admin, 20_000);
      out.push = { sent: push.sent, failed: push.failed, rounds: push.rounds };
    } catch (error) {
      out.push_error = error instanceof Error ? error.message : String(error);
    }
    return out;
  });
}

export { handler as GET, handler as POST };
