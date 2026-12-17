import "server-only";
import { after } from "next/server";
import { createAdminClient, hasAdminClient } from "@/lib/supabase/admin";
import { drainPushOutbox } from "./dispatch";
import { escalatePriorApprovals } from "./scans";

// Depois da resposta (post publicado, conteúdo concluído, aviso de trabalho), esvazia a fila de push que o banco acabou
// de encher. Dependência não crítica: falha é logada e engolida; o cron diário recolhe o que sobrar.
// 0148: antes, escala os pedidos de aprovação prévia que passaram do prazo (os avisos aos ADMs saem no mesmo envio).
export function schedulePushDispatch(): void {
  if (!hasAdminClient()) return;
  try {
    after(async () => {
      try {
        const admin = createAdminClient();
        await escalatePriorApprovals(admin).catch((error: unknown) =>
          console.warn("[push] escalada da aprovação prévia falhou", error instanceof Error ? error.message : String(error)),
        );
        await drainPushOutbox(admin, 20_000);
      } catch (error) {
        console.warn("[push] dispatch após evento falhou; fica para o cron", error instanceof Error ? error.message : String(error));
      }
    });
  } catch (error) {
    // fora de um request (script, teste): a publicação segue; a fila sai no cron
    console.warn("[push] dispatch não agendado", error instanceof Error ? error.message : String(error));
  }
}
