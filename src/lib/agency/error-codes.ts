// Códigos de erro das RPCs do módulo (lógica pura, testável).
export const AGENCY_ERROR_CODES = [
  // aprovação prévia (0148): outra pessoa já pediu a aprovação deste envio e ele espera a decisão
  "approval_pending",
  // plano de projetos com organizações parceiras (0147): nome repetido, pessoa sem conta, da Groscove ou já em outra
  "partner_exists",
  "already_partner",
  "already_groscove",
  "no_account",
  // Hero/Creator só pelo aplicativo (0141): cadastro e área do Hero fechados no navegador
  "creator_app_only",
  // forma de pagamento (0149, a antiga 0140 da branch forma-de-pagamento): valor, permuta e performance
  "invalid_compensation",
  // 0149 ainda não aplicada (site publicado antes da migração): a forma de pagamento espera a atualização do banco
  "compensation_unavailable",
  // ata de reunião (0138): CPF/dados bancários no texto, falta o mínimo para concluir, ata já concluída
  "sensitive_data",
  "meeting_incomplete",
  "meeting_final",
  // Como trabalhamos (0136): a ação (ex.: Black Friday) já fechou
  "action_closed",
  // Onda Digital (0134): a página já está na lista do editor
  "onda_profile_exists",
  // universo de marcas (0129): a marca já existe → pedir acesso a ela (antes de "brand_exists", que é parte do nome)
  "brand_exists_claim",
  // casting aberto, marca única e perfil reivindicado (0126)
  "brand_exists",
  "already_claimed",
  "claim_link_failed",
  // e-mail da Groscove Ultra por perfil (0153): antes de "domain_not_allowed", que é parte do nome
  "email_domain_not_allowed",
  // entrada pelo domínio, cadastro PJ e segmentos (0125)
  "domain_not_allowed",
  "agency_by_request",
  "job_title_required",
  "level_required",
  "already_decided",
  "invalid_segments",
  // "Mostrar para a marca" (0121)
  "brand_required",
  "already_confirmed",
  // um e-mail, um perfil de negócio (0116): a mensagem leva o tipo que a conta já tem ({kind})
  "profile_conflict",
  // acesso do Hero e da marca criados pela agência (0112)
  "hero_email_mismatch",
  "hero_email_taken",
  "invalid_phone",
  "contact_missing",
  // roteiros fase 3 (0111): contrato recorrente sem etapa recorrente no roteiro
  "no_recurring_steps",
  // sala do projeto (0110)
  "nda_required",
  "room_archived",
  // condições de pagamento (0108)
  "payment_terms_required",
  "agreed_below_payouts",
  "plan_locked",
  // roteiros de entrega (0107)
  "roadmap_started",
  "roadmap_exists",
  "client_required",
  "talent_agency_mismatch",
  // modelo de valor e montador de elenco (0096): o mais específico primeiro (a busca é por trecho da mensagem)
  "max_heroes_required",
  "value_per_hero_required",
  "fee_over_budget",
  "max_heroes",
  // oportunidade de patrocínio por Hero (0095)
  "hero_inactive",
  // sugerir Heros no negócio (0093)
  "invalid_hero_name",
  "invalid_profile_ref",
  "too_many_new_talents",
  // cadastro por perfil e convites pausados (0103)
  "invites_disabled",
  "brand_already_owned",
  "rate_limited",
  "experiment_closed",
  // convites por papel, equipe do Hero e primeiro acesso (0091)
  "admin_invite_max_48h",
  "admin_confirm_required",
  "invalid_role",
  "creator_role_required",
  "has_hero",
  "owner_must_transfer",
  "onboarding_not_found",
  "invalid_cnpj",
  "creator_profile_already_linked",
  "professional_profile_already_linked",
  "invitation_email_mismatch",
  "invitation_expired",
  "creator_already_in_casting",
  "user_has_talent",
  "talent_has_login",
  "talent_has_creator",
  // login do creator com Hero ligado (0087)
  "creator_has_login",
  "hero_invite_pending",
  "partner_suspended",
  "talent_already_linked",
  "talent_archived",
  "too_many_segments",
  "too_many_networks",
  "duplicate_network",
  // números públicos (0154): a equipe informa de onde veio o número
  "origin_required",
  "consent_required",
  "invalid_file_type",
  "file_too_large",
  "file_missing",
  "invalid_state",
  // núcleo comercial (0066)
  "request_incomplete",
  "note_required",
  "stage_gate",
  "invalid_stage",
  "fee_missing",
  "no_talents",
  "schedule_conflict",
  "deliverables_open",
  // execução (0068)
  "terms_missing",
  "acceptance_missing",
  // oferta e contraproposta (0079)
  "exclusivity_conflict",
  "counteroffer_open",
  // briefing, checklists e modelos (0080)
  "checklist_incomplete",
  "limit_reached",
  // pré-seleção, aprovação interna e nota (0081)
  "approval_required",
  "awaiting_approval",
  "already_rated",
  // verba, nota fiscal e pagamento (0082)
  "invoice_open",
  "invalid_date",
  // biblioteca, métricas, vendas e músicas (0083)
  "coupon_taken",
  // assinatura eletrônica dos termos (0084)
  "signature_required",
  "already_signed",
  "terms_changed",
  "invalid_tax_id",
  "name_required",
  // oportunidade de patrocínio (0085)
  "deadline_passed",
  "already_responded",
  "not_interested",
  // cotas e negociação do patrocínio (0088)
  "tier_full",
  "already_agreed",
  "already_negotiating",
  "has_agreement",
  // chamada da marca (0089)
  "call_incomplete",
  "amount_required",
  // pedido de alteração de verba e pagamentos da marca (0090)
  "budget_locked",
  "change_open",
  "reason_required",
  "no_change",
  "installments_sum",
  "payment_open",
  "invalid_pix_key",
  "invalid_bank",
  "payment_method_required",
  // financeiro e patrocínio (0069)
  "finance_identity",
  "brand_inactive",
  "no_hero",
  "reservation_expired",
  "demo_account_forbidden",
  "demo_locked",
  "demo_brand",
  "demo_limit",
  "brand_linked_elsewhere",
  "brand_linked_to_agency",
  "brand_has_members",
  "brand_has_documents",
  "brand_not_linked",
  "last_agency_admin",
  "last_brand_owner",
  "agency_member_elsewhere",
  "already_member",
  "justification_required",
  "invitation_invalid",
  "invalid_email",
  "invalid_timezone",
  "invalid_url",
  "invalid_image",
  "duplicate_slug",
  "unauthenticated",
  "forbidden",
  "not_found",
  "invalid_input",
  // 0125 (genérico: depois de payment_terms_required, porque a busca é por trecho da mensagem)
  "terms_required",
] as const;
export type AgencyErrorCode = (typeof AGENCY_ERROR_CODES)[number] | "generic";

/** Código conhecido a partir da mensagem do erro (a mais específica primeiro). */
export function agencyErrorCode(error: unknown): AgencyErrorCode {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? "");
  // site publicado antes da 0149: o PostgREST não acha a função com p_compensation (forma de pagamento ainda sem banco)
  if (/could not find the function/i.test(message) && message.includes("p_compensation")) return "compensation_unavailable";
  const code = AGENCY_ERROR_CODES.find((c) => message.includes(c));
  if (code) return code;
  return message.includes("_check") || message.includes("violates") ? "invalid_input" : "generic";
}

