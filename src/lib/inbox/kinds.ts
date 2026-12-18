import { isHeroPortalLink, legacyHeroPortalTarget } from "@/lib/hero-portal/routes";

// Tipos de aviso do sino (0064, inbox_notifications.kind). Espelha o check da tabela e
// public.inbox_kind_pushes: só avisos do escritório do creator viram push (opt-in).
export const INBOX_KINDS = [
  "member_joined",
  "brand_member_joined",
  "talent_consent_given",
  "talent_consent_revoked",
  "briefing_received",
  "deal_assigned",
  "campaign_status_changed",
  "proposal_received",
  "proposal_decided",
  "message_received",
  "opportunity_received",
  "opportunity_updated",
  "opportunity_answered",
  "contract_acceptance_requested",
  "contract_confirmed",
  "task_assigned",
  "deliverable_submitted",
  "deliverable_decided",
  "deliverable_published",
  "talent_suggestion",
  "calendar_event_added",
  "commercial_date_published",
  "relationship_alert",
  "task_overdue",
  "payout_updated",
  // aprovação interna e pré-seleção da marca (0081)
  "internal_approval_requested",
  "internal_approval_decided",
  "shortlist_sent",
  "shortlist_decided",
  // verba, nota fiscal e pagamento (0082)
  "invoice_submitted",
  "invoice_reviewed",
  "payout_scheduled",
  "budget_exceeded",
  // biblioteca (vencimento do direito de uso) e comentário no segundo (0083)
  "usage_rights_expiring",
  "deliverable_comment",
  // prazo de tarefa chegando em 24 h, pelo cron (0084)
  "task_due_soon",
  // oportunidade de patrocínio (0085): nova para as marcas, interesse para a agência, decisão para marcas e creator
  "sponsorship_published",
  "sponsorship_interest",
  "sponsorship_decided",
  // negociação das cotas (0088)
  "sponsorship_negotiation",
  // chamada da marca (0089): publicada (agências do alvo), interesse do creator, rodadas, desfecho e revisão interna
  "brand_call_published",
  "brand_call_interest",
  "brand_call_negotiation",
  "brand_call_decided",
  "brand_call_review",
  // pedido de alteração de verba e pagamentos da marca (0090)
  "budget_change",
  "payment_reported",
  "payment_reviewed",
  "payment_due",
  "payment_plan",
  // roteiros de entrega (0107): etapa vence no próximo dia útil (responsável/setor) e etapa atrasada (Gestor)
  "roadmap_due_soon",
  "roadmap_overdue",
  // condições de pagamento (0108): repasse ao Hero a vencer, no dia e vencido (Hero e Adm; só no sino)
  "payout_due",
  // acesso criado pela agência (0112): conta existente ligada ao Hero / virou Dono da marca (sino + e-mail do app)
  "hero_account_linked",
  "brand_access_granted",
  // entrada na agência pelo domínio do e-mail (0125)
  "agency_access_requested",
  "agency_access_decided",
  // casting aberto, marca nova e perfil reivindicado (0126)
  "casting_access_requested",
  "casting_access_decided",
  "brand_approval_requested",
  "brand_approval_decided",
  "profile_claim_requested",
  "profile_claim_decided",
  // login da marca ligado à marca certa (0129)
  "brand_login_requested",
  "brand_login_decided",
  // Onda Digital (0132)
  "onda_digital_news",
  "onda_request_received",
  "onda_request_updated",
  // Como trabalhamos (0136): projeto autoral e resposta às ações do casting
  "creator_idea_received",
  "creator_idea_updated",
  "creator_action_answered",
  // Plano de projetos (0137): responsável ou apoio de um projeto (0147: também responsável da organização parceira e da
  // microetapa)
  "group_project_assigned",
  // Plano de projetos (0147): a pessoa entrou numa organização parceira (ex.: Belgos) e passa a ver o plano
  "group_project_partner_added",
  // Ata de reunião (0138): encaminhamento da reunião com o Hero
  "creator_meeting_action",
  // Aprovação de cadastros (0141/0146): cadastro novo na fila (Presidência e ADMs) e decisão (a própria pessoa)
  "account_access_requested",
  "account_access_decided",
  // Aprovação prévia (0148): envio à marca esperando a Presidência (e, passado o prazo, os ADMs), aviso de prazo vencido
  // à Presidência e a decisão (para quem pediu; para a Presidência quando um ADM decidiu)
  "prior_approval_requested",
  "prior_approval_escalated",
  "prior_approval_decided",
  // Plano de projetos (0148): situação, prazo ou responsáveis mudaram; comentário ou arquivo novo; prazo chegando/vencido
  "group_project_updated",
  "group_project_activity",
  "group_project_due",
  // Aba Negociação do negócio (0150): proposta, contraproposta, aceite, recusa ou comentário registrado
  "deal_negotiation",
  // Rotina semanal da agenda (0151): entrou na rotina, rotina ou reunião mudou, lembrete da reunião, encaminhamento
  // novo e encaminhamento vencendo/atrasado
  "routine_added",
  "routine_changed",
  "routine_reminder",
  "routine_action",
  "routine_action_due",
  // Importação do plano de projetos (0152): um aviso por pessoa e importação, com a contagem
  "group_project_imported",
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

const PUSH_KINDS: readonly InboxKind[] = [
  "message_received",
  "opportunity_received",
  "opportunity_updated",
  "contract_acceptance_requested",
  "contract_confirmed",
  "task_assigned",
  "deliverable_decided",
  "calendar_event_added",
  "task_overdue",
  "payout_updated",
];

export function isInboxKind(value: unknown): value is InboxKind {
  return typeof value === "string" && (INBOX_KINDS as readonly string[]).includes(value);
}

/** O aviso vira push? Só os tipos do Portal do Hero e só com link do portal (mesma regra do banco, que ainda grava
 *  /creator/escritorio/...). */
export function inboxKindPushes(kind: string, link: string): boolean {
  return (PUSH_KINDS as readonly string[]).includes(kind) && isHeroPortalLink(link);
}

// Avisos de trabalho que também viram push (0148, public.inbox_kind_work_pushes): aprovação prévia, plano de projetos,
// cadastro na fila, tarefas, rodadas de negociação e (0151) rotina semanal. Saem com o canal Push e "avisos de
// trabalho" ligados; o que já é push do Portal do Hero continua pelo tipo "office".
export const WORK_PUSH_KINDS: readonly InboxKind[] = [
  "group_project_assigned",
  "group_project_partner_added",
  "group_project_updated",
  "group_project_activity",
  "group_project_due",
  "prior_approval_requested",
  "prior_approval_escalated",
  "prior_approval_decided",
  "account_access_requested",
  "task_assigned",
  "task_due_soon",
  "task_overdue",
  "proposal_received",
  "proposal_decided",
  "brand_call_negotiation",
  "sponsorship_negotiation",
  "deal_negotiation",
  // 0151: rotina semanal da agenda
  "routine_added",
  "routine_changed",
  "routine_reminder",
  "routine_action",
  "routine_action_due",
  // 0152: projetos importados (um aviso por pessoa e importação)
  "group_project_imported",
];

export function inboxKindWorkPushes(kind: string): boolean {
  return (WORK_PUSH_KINDS as readonly string[]).includes(kind);
}

/**
 * O aviso também vai por e-mail? Espelha public.inbox_kind_emails (0084): oferta nova e ajuste pedido para o
 * influenciador, contraproposta respondida, entrega aguardando a marca, termos para assinar e prazo em 24 h.
 * 0085: oportunidade de patrocínio nova (marca), interesse recebido (agência) e decisão (marcas e creator).
 */
export function inboxKindEmails(kind: string, link: string, params: Record<string, unknown> = {}): boolean {
  const status = typeof params.status === "string" ? params.status : "";
  const office = isHeroPortalLink(link);
  switch (kind) {
    case "opportunity_received":
      return office;
    case "opportunity_updated":
      return office && (status === "counter_accepted" || status === "counter_rejected");
    case "deliverable_decided":
      return office && status === "changes_requested";
    case "deliverable_submitted":
      return link.startsWith("/marca/");
    case "contract_acceptance_requested":
    case "task_due_soon":
    case "sponsorship_decided":
      return true;
    case "sponsorship_published":
      return link.startsWith("/marca/");
    case "sponsorship_interest":
      return link.startsWith("/agencia/");
    case "sponsorship_negotiation":
      return status === "proposed" || status === "countered" || status === "agreed" || status === "declined" || status === "closed";
    // 0089: chamada da marca (a revisão interna da publicação fica só no sino)
    case "brand_call_published":
    case "brand_call_interest":
      return link.startsWith("/agencia/");
    case "brand_call_negotiation":
      return status === "proposed" || status === "countered" || status === "agreed" || status === "declined";
    case "brand_call_decided":
      return true;
    // 0090: passos do pedido de verba entre as partes (os internos da marca ficam só no sino) e pagamentos
    case "budget_change":
      return status === "requested" || status === "declined" || status === "proposed" || status === "confirmed" || status === "rejected";
    case "payment_reported":
    case "payment_reviewed":
    case "payment_due":
    case "payment_plan":
      return true;
    default:
      return false;
  }
}

/** Parâmetros do texto do aviso: só texto curto (nomes, datas, códigos). Valor nunca (D16). */
export function inboxParams(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = String(value).slice(0, 120);
  }
  return out;
}

/** Link interno seguro (o banco já confere o formato; aqui é a última barreira antes do <a>). */
export function safeInboxLink(link: unknown): string {
  if (!(typeof link === "string" && /^\/[A-Za-z0-9/_?=&%#.-]*$/.test(link) && !link.startsWith("//"))) return "/";
  // 0097: o banco ainda grava os links do escritório antigo (/creator/escritorio/...); o sino e o e-mail já mostram o
  // endereço do Portal do Hero (o middleware também redireciona, para links já enviados)
  const cut = link.search(/[?#]/);
  const path = cut === -1 ? link : link.slice(0, cut);
  const target = legacyHeroPortalTarget(path);
  return target ? `${target}${cut === -1 ? "" : link.slice(cut)}` : link;
}

// Tokens que os textos dos avisos podem usar: sempre presentes (vazio quando o aviso não traz), para nenhum texto cair na
// chave (o ICU recusa argumento faltando e o next-intl mostra "inbox.kinds.<tipo>.title"). Os demais parâmetros do aviso
// também seguem: já chegam curtos e só de texto (inboxParams). O teste "todo token dos textos está na lista" guarda esta
// lista (0147: antes, só os 11 primeiros iam, e os avisos do plano de projetos, da ata e das aprovações caíam na chave).
export const INBOX_TOKENS = [
  "name", "brand", "deal", "talent", "step", "date", "status", "title", "job", "agency", "approved",
  "campaign", "list", "tier", "action", "interest", "role", "project", "count", "profile", "decision", "partner",
  // 0148: avisos do plano (projeto ou microetapa, o que mudou, comentário ou arquivo)
  "scope", "change", "what",
  // 0150: lado da negociação (Indústria ou marca)
  "side",
  // 0151: rotina semanal (dia da semana, horário, hoje/amanhã, formato e se é só previsto, local, prazo e situação do
  // encaminhamento)
  "weekday", "time", "when", "mode", "tentative", "location", "due", "state",
  // 0152: nome da planilha importada
  "file",
] as const;

/** Valores para o texto do aviso: todos os tokens conhecidos (vazios por padrão) + os parâmetros que o aviso traz. */
export function inboxValues(params: Record<string, string>): Record<string, string> {
  return { ...Object.fromEntries(INBOX_TOKENS.map((k) => [k, ""])), ...params };
}
