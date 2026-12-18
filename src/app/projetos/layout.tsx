import type { ReactNode } from "react";
import { NotificationBell } from "@/components/inbox/NotificationBell";
import { PortalShell } from "@/components/layout/PortalShell";
import { requireUser } from "@/lib/auth/session";
import { myPlanPartner } from "@/lib/group-projects/queries";
import { unreadInboxCount } from "@/lib/inbox/queries";

// Portal mínimo do staff externo (0110): fotógrafo, maquiador, músico… entram com a própria conta e veem só as salas dos
// projetos em que foram chamados (o banco decide, depois do NDA). Sem papel na plataforma: basta estar logado.
// 0147: a pessoa de uma organização parceira da Groscove (ex.: Belgos) também tem aqui o Plano de projetos.
export default async function ProjectsLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("/projetos");
  const [unread, partner] = await Promise.all([unreadInboxCount(), myPlanPartner()]);
  return (
    <PortalShell
      portal="project"
      navKeys={partner ? ["plan", "projects", "notifications"] : ["projects", "notifications"]}
      headerAction={unread !== null ? <NotificationBell userId={user.id} initialUnread={unread} allHref="/projetos/avisos?aba=avisos" messages={{ portal: "staff", href: "/projetos/avisos?aba=mensagens", initialUnread: 0 }} /> : null}
    >
      {children}
    </PortalShell>
  );
}
