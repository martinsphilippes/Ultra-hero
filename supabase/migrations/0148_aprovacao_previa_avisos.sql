-- 0148 — Aprovação prévia pela Presidência (A13) e avisos no sino e no push (A8). Roadmap Belgos + Groscove v2, Fase 2.
--
-- A13 · Aprovação prévia (decisões D2, D3 e D4 do responsável; resposta 2 da Fase 0)
--   • O que passa: o que a Indústria envia ao destinatário final (D4), em 3 grupos que a Presidência liga e desliga:
--       propostas e contrapropostas para marcas (offers): contraproposta no negócio (0106), proposta e contraproposta na
--         chamada da marca (0089/0096), contraproposta no patrocínio (0088) e a oferta de cotas às marcas (0085);
--       materiais e entregas enviados às marcas (materials): cada versão de entrega de um negócio com marca (0068/0080),
--         mandada pela Indústria ou pelo Hero;
--       contratos e termos (contracts): os termos do negócio (0068/0108), que vão à marca e aos Heros.
--     Aceitar a proposta da marca, recusar, mensagens e a sala do projeto NÃO passam: não são proposta, material nem termo.
--   • Onde vale: só na Indústria Groscove (chave por Indústria, prior_approval_settings; só a Groscove pode ser ligada,
--     porque quem aprova é a Presidência da plataforma). Nasce LIGADA para a Groscove, com os 3 grupos e 24 h.
--   • Quem aprova (D2/D3): a Presidência (access_approvers, 0141). Passado o prazo (24 h) sem decisão, os ADMs da 0146
--     (ADM da plataforma e Adm da Groscove, sem conta de demonstração, com a conta aprovada) também decidem, e a
--     Presidência é avisada. Ninguém decide o próprio pedido. O que a própria Presidência envia segue direto.
--     Sem Presidência disponível, o pedido já nasce escalado para os ADMs.
--   • Como trava: cada uma das 7 funções de envio ganha UMA linha (prior_approval_gate): com a regra ligada, quem não é a
--     Presidência recebe approval_required e nada é gravado. O site então chama prior_approval_request com os mesmos
--     argumentos: o banco valida o envio "a seco" (roda a própria função e desfaz), guarda o pedido com um resumo do que
--     vai e avisa a Presidência. Assim a validação é a mesma do envio, sem cópia de regra.
--   • Decisão: aprovar, recusar ou pedir ajuste, SEMPRE com comentário (2 a 1000 letras). Vale a primeira decisão
--     (already_decided). Aprovar executa o envio na hora, em nome de quem pediu (a função original roda de novo, com
--     todas as conferências daquele momento); se algo mudou (o rascunho foi editado, a vez passou para a marca, a pessoa
--     perdeu o acesso), o pedido fica "aprovado, mas não enviado" (failed) com o motivo, e quem pediu é avisado.
--     Recusar e pedir ajuste não enviam nada; para mandar de novo, quem pediu ajusta e envia outra vez (pedido novo,
--     ligado ao anterior). Um pedido novo para o mesmo item substitui o que ainda esperava (superseded).
--   • Histórico: prior_approvals (situação e resumo) + prior_approval_events (cada passo, com quem, quando e o
--     comentário). Nada é apagado: as tabelas não abrem para a API, eventos não se alteram, e excluir só acontece junto com
--     a Indústria inteira.
--   • Valores: o resumo guarda valores para quem decide; quem acompanha pelo negócio só vê valores se for Adm da Indústria
--     (mesma regra da 0106). O aviso no sino nunca leva valor (regra das notificações).
--
-- A8 · Avisos no sino e no push
--   • Plano de projetos (0137/0147), por gatilho (vale para qualquer caminho que grave, inclusive a importação futura):
--     mudança de situação, de prazo e de responsável na microetapa e no projeto; comentário e arquivo novos; e a
--     varredura diária de prazo (vence em até 3 dias / atrasado, fuso de São Paulo), uma vez por prazo e situação.
--     Quem acabou de virar responsável recebe só o "você é responsável" (0147), sem aviso repetido da mesma gravação.
--     Comentário e arquivo: se a pessoa ainda tem um aviso de atividade não lido do mesmo projeto, não ganha outro.
--   • Aprovação prévia: pedido (Presidência; ADMs na escalada), escalada (Presidência) e decisão (quem pediu; e a
--     Presidência, quando um ADM decidiu). Decidido o pedido, os avisos de "aguardando" saem como lidos.
--   • Push: tipo novo 'work' na fila da 0054, para os avisos de trabalho (plano, aprovação, tarefas, rodadas de
--     negociação), com a preferência "Avisos de trabalho" (work_updates), LIGADA por padrão: ainda exige o push ligado no
--     aparelho (channel_push) e um aparelho registrado. Os avisos do escritório do Hero seguem no tipo 'office' (0064).
--
-- Compatibilidade: as funções da 0106/0088/0089/0096/0080/0108 mantêm nome, assinatura e retorno; o site publicado só
-- percebe a regra quando ela recusa com approval_required. Publicar o site novo ANTES de aplicar esta migração.
-- Idempotente; search_path fixo; nenhuma função nova para anon.

-- 1) Avisos: tipos novos e a entidade do pedido ------------------------------------------------------------------------------
alter table public.inbox_notifications drop constraint if exists inbox_notifications_kind_check;
alter table public.inbox_notifications add constraint inbox_notifications_kind_check check (kind in (
  'member_joined', 'brand_member_joined',
  'talent_consent_given', 'talent_consent_revoked',
  'briefing_received', 'deal_assigned', 'campaign_status_changed', 'proposal_received', 'proposal_decided', 'message_received',
  'opportunity_received', 'opportunity_updated', 'opportunity_answered', 'contract_acceptance_requested', 'contract_confirmed',
  'task_assigned', 'deliverable_submitted', 'deliverable_decided', 'deliverable_published', 'talent_suggestion',
  'calendar_event_added', 'commercial_date_published',
  'relationship_alert', 'task_overdue', 'payout_updated',
  'internal_approval_requested', 'internal_approval_decided', 'shortlist_sent', 'shortlist_decided',
  'invoice_submitted', 'invoice_reviewed', 'payout_scheduled', 'budget_exceeded',
  'usage_rights_expiring', 'deliverable_comment',
  'task_due_soon',
  'sponsorship_published', 'sponsorship_interest', 'sponsorship_decided',
  'sponsorship_negotiation',
  'brand_call_published', 'brand_call_interest', 'brand_call_negotiation', 'brand_call_decided', 'brand_call_review',
  'budget_change', 'payment_reported', 'payment_reviewed', 'payment_due', 'payment_plan',
  'roadmap_due_soon', 'roadmap_overdue',
  'payout_due',
  'hero_account_linked', 'brand_access_granted',
  'agency_access_requested', 'agency_access_decided', 'casting_access_requested', 'casting_access_decided',
  'brand_approval_requested', 'brand_approval_decided', 'profile_claim_requested', 'profile_claim_decided',
  'brand_login_requested', 'brand_login_decided',
  'onda_digital_news', 'onda_request_received', 'onda_request_updated',
  'creator_idea_received', 'creator_idea_updated', 'creator_action_answered',
  'group_project_assigned', 'creator_meeting_action',
  'account_access_requested', 'account_access_decided',
  'group_project_partner_added',
  -- 0148
  'prior_approval_requested', 'prior_approval_escalated', 'prior_approval_decided',
  'group_project_updated', 'group_project_activity', 'group_project_due'));

alter table public.inbox_notifications drop constraint if exists inbox_notifications_entity_check;
alter table public.inbox_notifications add constraint inbox_notifications_entity_check check (entity_type is null or entity_type in (
  'agency', 'brand', 'talent', 'request', 'deal', 'deal_talent', 'deliverable', 'task', 'proposal', 'event', 'commercial_date',
  'entry', 'shortlist', 'invoice', 'sponsorship', 'brand_call', 'budget_change', 'payment', 'access_request', 'casting_request',
  'profile_claim', 'onda_request', 'creator_idea', 'group_project', 'creator_meeting', 'account',
  -- 0148
  'prior_approval'));

-- 2) Push de trabalho ('work') -------------------------------------------------------------------------------------------------
alter table public.notification_preferences add column if not exists work_updates boolean not null default true;
alter table public.push_outbox drop constraint if exists push_outbox_kind_check;
alter table public.push_outbox add constraint push_outbox_kind_check
  check (kind in ('hero_post', 'achievement', 'program_completed', 'streak_reminder', 'auction_outbid', 'office', 'work'));

create or replace function public.push_allowed(p_user uuid, p_kind text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.channel_push and case p_kind
      when 'hero_post' then p.hero_posts
      when 'achievement' then p.achievements
      when 'program_completed' then p.achievements
      when 'streak_reminder' then p.streak_reminders
      when 'auction_outbid' then p.auction_outbid
      when 'office' then p.office_updates
      when 'work' then p.work_updates
      else false end
    from public.notification_preferences p where p.user_id = p_user
  ), false)
$$;

-- avisos de trabalho que viram push (fora do escritório do Hero, que segue em inbox_kind_pushes/'office')
create or replace function public.inbox_kind_work_pushes(p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind in (
    -- plano de projetos
    'group_project_assigned', 'group_project_partner_added', 'group_project_updated', 'group_project_activity', 'group_project_due',
    -- aprovações (a prévia e o cadastro de contas, que também espera a Presidência)
    'prior_approval_requested', 'prior_approval_escalated', 'prior_approval_decided', 'account_access_requested',
    -- tarefas
    'task_assigned', 'task_due_soon', 'task_overdue',
    -- rodadas de negociação
    'proposal_received', 'proposal_decided', 'brand_call_negotiation', 'sponsorship_negotiation')
$$;
revoke execute on function public.inbox_kind_work_pushes(text) from public, anon, authenticated;

-- mesmo corpo da 0064; o push de trabalho entra quando o aviso não é do escritório do Hero
create or replace function public.inbox_notify(p_user uuid, p_kind text, p_link text, p_params jsonb default '{}'::jsonb,
  p_agency uuid default null, p_entity_type text default null, p_entity_id uuid default null, p_dedupe text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_user is null then return null; end if;
  insert into public.inbox_notifications (user_id, kind, params, link, agency_id, entity_type, entity_id, dedupe_key)
  values (p_user, p_kind, coalesce(p_params, '{}'::jsonb), p_link, p_agency, p_entity_type, p_entity_id, p_dedupe)
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into v_id;
  if v_id is not null then
    if public.inbox_kind_pushes(p_kind) and p_link like '/creator/escritorio%' then
      perform public.push_enqueue(p_user, 'office', 'office:' || v_id::text, jsonb_build_object('notification_id', v_id), now());
    elsif public.inbox_kind_work_pushes(p_kind) then
      perform public.push_enqueue(p_user, 'work', 'work:' || v_id::text, jsonb_build_object('notification_id', v_id), now());
    end if;
  end if;
  return v_id;
end $$;

-- 3) Aprovação prévia: regra por Indústria, pedidos e histórico ------------------------------------------------------------
create table if not exists public.prior_approval_settings (
  agency_id uuid primary key constraint prior_approval_settings_agency_fk references public.agencies (id) on delete cascade,
  enabled boolean not null default false,
  offers boolean not null default true,
  materials boolean not null default true,
  contracts boolean not null default true,
  escalate_after_hours smallint not null default 24 constraint prior_approval_settings_hours_check check (escalate_after_hours between 1 and 168),
  updated_by uuid constraint prior_approval_settings_updated_by_fk references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.prior_approvals (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null constraint prior_approvals_agency_fk references public.agencies (id) on delete cascade,
  category text not null constraint prior_approvals_category_check check (category in ('offers', 'materials', 'contracts')),
  action text not null constraint prior_approvals_action_check check (action in (
    'deal_offer_counter', 'brand_call_proposal_send', 'brand_call_counter', 'sponsorship_counter', 'sponsorship_publish',
    'deliverable_submit', 'terms_send')),
  subject_id uuid not null,
  scope_type text not null constraint prior_approvals_scope_check check (scope_type in ('deal', 'brand_call', 'sponsorship')),
  scope_id uuid not null,
  deal_id uuid constraint prior_approvals_deal_fk references public.deals (id) on delete set null,
  brand_id uuid constraint prior_approvals_brand_fk references public.brands (id) on delete set null,
  deal_talent_id uuid,
  title text not null default '' constraint prior_approvals_title_check check (char_length(title) <= 200),
  summary jsonb not null default '{}'::jsonb constraint prior_approvals_summary_check check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 65536),
  args jsonb not null constraint prior_approvals_args_check check (jsonb_typeof(args) = 'object' and pg_column_size(args) <= 16384),
  fingerprint text not null,
  requester_id uuid constraint prior_approvals_requester_fk references auth.users (id) on delete set null,
  requester_label text not null default '' constraint prior_approvals_requester_label_check check (char_length(requester_label) <= 80),
  requester_side text not null constraint prior_approvals_side_check check (requester_side in ('agency', 'talent')),
  request_note text not null default '' constraint prior_approvals_note_check check (char_length(request_note) <= 1000),
  status text not null default 'pending' constraint prior_approvals_status_check check (status in (
    'pending', 'approved', 'rejected', 'changes_requested', 'withdrawn', 'superseded', 'failed')),
  escalate_at timestamptz not null,
  escalated_at timestamptz,
  decided_by uuid constraint prior_approvals_decided_by_fk references auth.users (id) on delete set null,
  decided_label text constraint prior_approvals_decided_label_check check (char_length(decided_label) <= 80),
  decided_role text constraint prior_approvals_decided_role_check check (decided_role in ('presidency', 'admin')),
  decided_at timestamptz,
  decision_comment text constraint prior_approvals_comment_check check (char_length(decision_comment) <= 1000),
  executed_at timestamptz,
  failure_code text constraint prior_approvals_failure_check check (char_length(failure_code) <= 80),
  previous_id uuid constraint prior_approvals_previous_fk references public.prior_approvals (id) on delete set null,
  run_token uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- decidido = com quem, quando e o comentário (aprovar, recusar e pedir ajuste)
  constraint prior_approvals_decision_check check (
    (status in ('approved', 'rejected', 'changes_requested', 'failed')) = (decided_at is not null and decided_role is not null and decision_comment is not null)),
  constraint prior_approvals_executed_check check ((status = 'approved') = (executed_at is not null)),
  constraint prior_approvals_failed_check check ((status = 'failed') = (failure_code is not null))
);
-- um pedido aguardando por item (a contraproposta do negócio, a proposta da chamada, a entrega, os termos...)
create unique index if not exists prior_approvals_pending_unique on public.prior_approvals (action, subject_id) where status = 'pending';
create index if not exists prior_approvals_queue_idx on public.prior_approvals (escalate_at) where status = 'pending';
create index if not exists prior_approvals_scope_idx on public.prior_approvals (scope_type, scope_id, created_at desc);
create index if not exists prior_approvals_subject_idx on public.prior_approvals (subject_id, created_at desc);
create index if not exists prior_approvals_requester_idx on public.prior_approvals (requester_id, created_at desc);
create index if not exists prior_approvals_decided_idx on public.prior_approvals (decided_at desc) where status <> 'pending';

create table if not exists public.prior_approval_events (
  id bigint generated always as identity primary key,
  approval_id uuid not null constraint prior_approval_events_approval_fk references public.prior_approvals (id) on delete cascade,
  event text not null constraint prior_approval_events_event_check check (event in (
    'requested', 'escalated', 'approved', 'rejected', 'changes_requested', 'withdrawn', 'superseded', 'sent', 'send_failed')),
  actor_id uuid constraint prior_approval_events_actor_fk references auth.users (id) on delete set null,
  actor_label text not null default '' constraint prior_approval_events_label_check check (char_length(actor_label) <= 80),
  comment text not null default '' constraint prior_approval_events_comment_check check (char_length(comment) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists prior_approval_events_approval_idx on public.prior_approval_events (approval_id, id);

do $$
declare t text;
begin
  foreach t in array array['prior_approval_settings', 'prior_approvals', 'prior_approval_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- histórico: nada se apaga e decisão não se reescreve (mesmo padrão das versões de receita, 0027). Excluir só junto com a
-- Indústria (cascata); referência a conta, negócio ou marca excluídos só pode virar nula.
create or replace function public.prior_approvals_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_fk text[] := array['deal_id', 'brand_id', 'requester_id', 'decided_by', 'previous_id']; k text; v_old jsonb; v_new jsonb;
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.agencies a where a.id = old.agency_id) then return old; end if;
    raise exception 'history_immutable' using errcode = '42501';
  end if;
  v_old := to_jsonb(old); v_new := to_jsonb(new);
  -- as referências só podem cair para nulo (conta ou item apagado); a exceção é quem decide, gravado uma vez na decisão
  foreach k in array v_fk loop
    if (v_new -> k) is distinct from (v_old -> k) and (v_new ->> k) is not null
       and not (k = 'decided_by' and old.status = 'pending' and old.decided_by is null) then
      raise exception 'history_immutable' using errcode = '42501';
    end if;
  end loop;
  v_old := v_old - v_fk - 'updated_at'; v_new := v_new - v_fk - 'updated_at';
  -- o que define o pedido não muda
  if (v_old - array['status', 'summary', 'title', 'fingerprint', 'escalate_at', 'escalated_at', 'decided_label', 'decided_role', 'decided_at',
                    'decision_comment', 'executed_at', 'failure_code', 'run_token'])
     is distinct from
     (v_new - array['status', 'summary', 'title', 'fingerprint', 'escalate_at', 'escalated_at', 'decided_label', 'decided_role', 'decided_at',
                    'decision_comment', 'executed_at', 'failure_code', 'run_token']) then
    raise exception 'history_immutable' using errcode = '42501';
  end if;
  -- decidido (ou retirado/substituído): fica como está
  if old.status <> 'pending' and v_old is distinct from v_new then raise exception 'history_immutable' using errcode = '42501'; end if;
  return new;
end $$;
create or replace trigger trg_a_prior_approvals_guard before update or delete on public.prior_approvals
  for each row execute function public.prior_approvals_guard();

create or replace function public.prior_approval_events_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.actor_id is null and (to_jsonb(old) - 'actor_id') = (to_jsonb(new) - 'actor_id') then return new; end if;
    raise exception 'history_immutable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.prior_approvals a where a.id = old.approval_id) then return old; end if;
  raise exception 'history_immutable' using errcode = '42501';
end $$;
create or replace trigger trg_a_prior_approval_events_guard before update or delete on public.prior_approval_events
  for each row execute function public.prior_approval_events_guard();

-- a Groscove nasce com a regra ligada (os 3 grupos, 24 h)
insert into public.prior_approval_settings (agency_id, enabled)
select public.groscove_agency_id(), true where public.groscove_agency_id() is not null
on conflict (agency_id) do nothing;

-- 4) Quem decide -------------------------------------------------------------------------------------------------------------
-- Presidência (0141) com a conta aprovada; ADMs = quem aprova cadastros na 0146, fora a Presidência
create or replace function public.prior_approval_presidency_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select a.user_id from public.access_approvers a
  where exists (select 1 from public.account_approvals ap where ap.user_id = a.user_id and ap.status = 'approved')
$$;

create or replace function public.prior_approval_admin_ids()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select x.id from public.access_approver_ids() as x(id)
  where not exists (select 1 from public.access_approvers a where a.user_id = x.id)
$$;

create or replace function public.prior_approval_role(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_user is null then null
              when exists (select 1 from public.prior_approval_presidency_ids() as x(id) where x.id = p_user) then 'presidency'
              when exists (select 1 from public.prior_approval_admin_ids() as x(id) where x.id = p_user) then 'admin' end
$$;

-- 5) A trava: true = este envio precisa da aprovação prévia ------------------------------------------------------------------
-- Desligada, grupo desligado ou quem envia é a Presidência: segue direto. Durante a validação "a seco" e a execução depois
-- de aprovado, o banco marca o pedido com um token (app.prior_approval_run) e a trava deixa passar só aquele envio, daquela
-- pessoa, naquela transação.
create or replace function public.prior_approval_gate(p_agency uuid, p_category text, p_action text, p_subject uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare s public.prior_approval_settings%rowtype; v_token text;
begin
  select * into s from public.prior_approval_settings where agency_id = p_agency;
  if s.agency_id is null or not s.enabled then return false; end if;
  if not coalesce(case p_category when 'offers' then s.offers when 'materials' then s.materials when 'contracts' then s.contracts end, false) then
    return false;
  end if;
  if public.is_presidency() then return false; end if;
  v_token := nullif(current_setting('app.prior_approval_run', true), '');
  if v_token ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and exists (select 1 from public.prior_approvals a where a.run_token = v_token::uuid and a.action = p_action and a.subject_id = p_subject
                 and a.requester_id = auth.uid() and a.status = 'pending') then
    return false;
  end if;
  return true;
end $$;

-- 6) Regras (leitura e a chave da Presidência) --------------------------------------------------------------------------------
-- sem Indústria (null): a da Groscove, a única com a regra (a tela da fila mostra a regra mesmo com a fila vazia)
create or replace function public.prior_approval_rules(p_agency uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.prior_approval_settings%rowtype; v_uid uuid := auth.uid(); v_see boolean;
        v_agency uuid := coalesce(p_agency, public.groscove_agency_id());
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  v_see := v_agency is not null and (public.prior_approval_role(v_uid) is not null or public.agency_can(v_agency, 'staff')
           or exists (select 1 from public.talent_profiles t where t.agency_id = v_agency and t.id = public.my_talent_id()));
  if v_see then select * into s from public.prior_approval_settings where agency_id = v_agency; end if;
  return jsonb_build_object(
    'agency_id', case when v_see then v_agency end,
    'enabled', coalesce(s.enabled, false), 'offers', coalesce(s.offers, false), 'materials', coalesce(s.materials, false),
    'contracts', coalesce(s.contracts, false), 'hours', coalesce(s.escalate_after_hours, 24),
    'applies_to_me', coalesce(s.enabled, false) and not public.is_presidency(),
    'can_edit', public.is_presidency() and v_agency is not null and v_agency = public.groscove_agency_id(),
    'updated_at', s.updated_at);
end $$;

-- só a Presidência liga e desliga a própria aprovação (um ADM não pode desligar a regra para enviar sem ela);
-- só a Groscove, porque quem aprova é a Presidência da plataforma
create or replace function public.prior_approval_settings_save(p_agency uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.prior_approval_settings%rowtype; v_before jsonb; v_enabled boolean; v_offers boolean; v_materials boolean; v_contracts boolean; v_hours int;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if not public.is_presidency() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_agency is null or p_agency is distinct from public.groscove_agency_id() then raise exception 'not_supported' using errcode = 'P0001'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into s from public.prior_approval_settings where agency_id = p_agency for update;
  v_before := case when s.agency_id is not null then to_jsonb(s) - 'updated_by' - 'updated_at' end;
  begin
    v_enabled := coalesce((p_data ->> 'enabled')::boolean, s.enabled, false);
    v_offers := coalesce((p_data ->> 'offers')::boolean, s.offers, true);
    v_materials := coalesce((p_data ->> 'materials')::boolean, s.materials, true);
    v_contracts := coalesce((p_data ->> 'contracts')::boolean, s.contracts, true);
    v_hours := coalesce((p_data ->> 'hours')::int, s.escalate_after_hours, 24);
  exception when data_exception then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_hours not between 1 and 168 then raise exception 'invalid_input' using errcode = '22023'; end if;
  insert into public.prior_approval_settings (agency_id, enabled, offers, materials, contracts, escalate_after_hours, updated_by, updated_at)
  values (p_agency, v_enabled, v_offers, v_materials, v_contracts, v_hours, auth.uid(), now())
  on conflict (agency_id) do update set enabled = excluded.enabled, offers = excluded.offers, materials = excluded.materials,
    contracts = excluded.contracts, escalate_after_hours = excluded.escalate_after_hours, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.audit_log('prior_approval.settings', 'agency', p_agency::text, v_before,
    jsonb_build_object('enabled', v_enabled, 'offers', v_offers, 'materials', v_materials, 'contracts', v_contracts, 'escalate_after_hours', v_hours),
    null, 'admin'::public.actor_type);
  return public.prior_approval_rules(p_agency);
end $$;

-- 7) O que vai: argumentos, contexto, resumo e a impressão do rascunho ----------------------------------------------------------
-- argumentos normalizados (o envio aprovado roda com eles) + Indústria, grupo, item e de que lado pede
create or replace function public.prior_approval_resolve(p_action text, p_args jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a jsonb; v_id uuid; v_agency uuid; v_category text; v_scope text; v_scope_id uuid; v_deal uuid; v_brand uuid; v_title text;
        v_side text := 'agency'; v_dt uuid;
begin
  if p_args is null or jsonb_typeof(p_args) <> 'object' or pg_column_size(p_args) > 16384 then raise exception 'invalid_input' using errcode = '22023'; end if;
  begin
    if p_action = 'deal_offer_counter' then
      a := jsonb_build_object('deal', (p_args ->> 'deal')::uuid, 'amount_cents', (p_args ->> 'amount_cents')::bigint,
        'value_model', nullif(p_args ->> 'value_model', ''), 'max_heroes', (p_args ->> 'max_heroes')::int,
        'period_start', (nullif(p_args ->> 'period_start', ''))::date, 'period_end', (nullif(p_args ->> 'period_end', ''))::date,
        'note', coalesce(p_args ->> 'note', ''));
      v_id := (a ->> 'deal')::uuid;
    elsif p_action = 'brand_call_counter' then
      a := jsonb_build_object('proposal', (p_args ->> 'proposal')::uuid, 'amount_cents', (p_args ->> 'amount_cents')::bigint,
        'deliverables', case when jsonb_typeof(p_args -> 'deliverables') = 'array' then p_args -> 'deliverables' end,
        'deliver_by', (nullif(p_args ->> 'deliver_by', ''))::date, 'note', coalesce(p_args ->> 'note', ''),
        'value_model', nullif(p_args ->> 'value_model', ''), 'max_heroes', (p_args ->> 'max_heroes')::int);
      v_id := (a ->> 'proposal')::uuid;
    elsif p_action = 'sponsorship_counter' then
      a := jsonb_build_object('proposal', (p_args ->> 'proposal')::uuid, 'amount_cents', (p_args ->> 'amount_cents')::bigint,
        'perks', case when jsonb_typeof(p_args -> 'perks') = 'array' then p_args -> 'perks' end, 'note', coalesce(p_args ->> 'note', ''));
      v_id := (a ->> 'proposal')::uuid;
    elsif p_action = 'brand_call_proposal_send' then
      a := jsonb_build_object('proposal', (p_args ->> 'proposal')::uuid);
      v_id := (a ->> 'proposal')::uuid;
    elsif p_action = 'sponsorship_publish' then
      a := jsonb_build_object('opportunity', (p_args ->> 'opportunity')::uuid);
      v_id := (a ->> 'opportunity')::uuid;
    elsif p_action = 'deliverable_submit' then
      a := jsonb_build_object('deliverable', (p_args ->> 'deliverable')::uuid, 'url', nullif(btrim(coalesce(p_args ->> 'url', '')), ''),
        'document', (nullif(p_args ->> 'document', ''))::uuid, 'note', coalesce(p_args ->> 'note', ''),
        'checks', case when jsonb_typeof(p_args -> 'checks') = 'array' then p_args -> 'checks' end);
      v_id := (a ->> 'deliverable')::uuid;
    elsif p_action = 'terms_send' then
      a := jsonb_build_object('terms', (p_args ->> 'terms')::uuid);
      v_id := (a ->> 'terms')::uuid;
    else
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  exception when data_exception then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_id is null then raise exception 'invalid_input' using errcode = '22023'; end if;

  if p_action = 'deal_offer_counter' then
    select d.agency_id, d.id, d.brand_id, d.title into v_agency, v_deal, v_brand, v_title from public.deals d where d.id = v_id;
    v_category := 'offers'; v_scope := 'deal'; v_scope_id := v_deal;
  elsif p_action in ('brand_call_counter', 'brand_call_proposal_send') then
    select p.agency_id, p.call_id, p.brand_id, c.title into v_agency, v_scope_id, v_brand, v_title
      from public.brand_call_proposals p join public.brand_calls c on c.id = p.call_id where p.id = v_id;
    v_category := 'offers'; v_scope := 'brand_call';
  elsif p_action = 'sponsorship_counter' then
    select p.agency_id, p.opportunity_id, p.brand_id, o.title into v_agency, v_scope_id, v_brand, v_title
      from public.sponsorship_proposals p join public.sponsorship_opportunities o on o.id = p.opportunity_id where p.id = v_id;
    v_category := 'offers'; v_scope := 'sponsorship';
  elsif p_action = 'sponsorship_publish' then
    select o.agency_id, o.id, o.title into v_agency, v_scope_id, v_title from public.sponsorship_opportunities o where o.id = v_id;
    v_category := 'offers'; v_scope := 'sponsorship';
  elsif p_action = 'deliverable_submit' then
    select x.agency_id, x.deal_id, x.brand_id, coalesce(nullif(btrim(x.title), ''), x.kind), x.deal_talent_id
      into v_agency, v_deal, v_brand, v_title, v_dt from public.deliverables x where x.id = v_id;
    v_category := 'materials'; v_scope := 'deal'; v_scope_id := v_deal;
  else
    select d.agency_id, d.id, d.brand_id, d.title into v_agency, v_deal, v_brand, v_title
      from public.deal_terms t join public.deals d on d.id = t.deal_id where t.id = v_id;
    v_category := 'contracts'; v_scope := 'deal'; v_scope_id := v_deal;
  end if;
  if v_agency is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- pede: a equipe da Indústria; na entrega, também o Hero dela (quem não é nenhum dos dois não descobre o item)
  if p_action = 'deliverable_submit' and v_dt = any (public.my_talent_deal_talent_ids()) then v_side := 'talent';
  elsif not public.agency_can(v_agency, 'staff') then raise exception 'not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('args', a, 'agency_id', v_agency, 'category', v_category, 'subject_id', v_id, 'scope_type', v_scope,
    'scope_id', v_scope_id, 'deal_id', v_deal, 'brand_id', v_brand, 'title', left(coalesce(v_title, ''), 200), 'side', v_side, 'deal_talent_id', v_dt);
end $$;

-- impressão do que vai: muda se o rascunho for editado ou se a negociação andar depois do pedido (aí não se envia)
create or replace function public.prior_approval_fingerprint(p_action text, a jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if p_action = 'deal_offer_counter' then
    v := jsonb_build_array(a, (select count(*) from public.deal_offer_rounds r where r.deal_id = (a ->> 'deal')::uuid));
  elsif p_action = 'brand_call_counter' then
    v := jsonb_build_array(a, (select count(*) from public.brand_call_rounds r where r.proposal_id = (a ->> 'proposal')::uuid));
  elsif p_action = 'sponsorship_counter' then
    v := jsonb_build_array(a, (select count(*) from public.sponsorship_rounds r where r.proposal_id = (a ->> 'proposal')::uuid));
  elsif p_action = 'brand_call_proposal_send' then
    select jsonb_build_array(p.amount_cents, p.value_model, p.max_heroes, p.deliverables, p.deliver_by, p.note, p.status,
             (select coalesce(jsonb_agg(jsonb_build_array(t.talent_id, t.position, t.deliverables, t.media_kit_url) order by t.position, t.talent_id), '[]'::jsonb)
                from public.brand_call_proposal_talents t where t.proposal_id = p.id))
      into v from public.brand_call_proposals p where p.id = (a ->> 'proposal')::uuid;
  elsif p_action = 'sponsorship_publish' then
    select jsonb_build_array(o.title, o.description, o.location, o.starts_at, o.ends_at, o.all_day, o.expected_reach, o.perks, o.networks, o.respond_by,
             o.audience, o.target_audience, o.target_age_bands, o.target_states, o.region_note, o.status, o.talent_id,
             (select coalesce(jsonb_agg(jsonb_build_array(t.position, t.name, t.price_cents, t.perks, t.slots, t.value_model) order by t.position, t.id), '[]'::jsonb)
                from public.sponsorship_tiers t where t.opportunity_id = o.id),
             (select coalesce(jsonb_agg(g.brand_id order by g.brand_id), '[]'::jsonb) from public.sponsorship_targets g where g.opportunity_id = o.id))
      into v from public.sponsorship_opportunities o where o.id = (a ->> 'opportunity')::uuid;
  elsif p_action = 'deliverable_submit' then
    select jsonb_build_array(a, x.revision, x.status) into v from public.deliverables x where x.id = (a ->> 'deliverable')::uuid;
  elsif p_action = 'terms_send' then
    select jsonb_build_array(t.version, t.status, t.summary, t.usage_rights, t.exclusivity, t.valid_until, t.usage_channels, t.usage_months,
             t.usage_perpetual, t.boost_allowed, t.exclusive, t.exclusivity_segment_ids, t.exclusivity_category, t.competitor_brands, t.exclusivity_months,
             (select jsonb_build_array(pl.total_cents, pl.plan, pl.version) from public.deal_payment_plans pl where pl.deal_id = t.deal_id),
             (select coalesce(jsonb_agg(jsonb_build_array(dt.id, f.fee_cents) order by dt.id), '[]'::jsonb)
                from public.deal_talents dt left join public.deal_talent_fees f on f.deal_talent_id = dt.id
               where dt.deal_id = t.deal_id and dt.status in ('proposed', 'contracted')))
      into v from public.deal_terms t where t.id = (a ->> 'terms')::uuid;
  end if;
  return md5(coalesce(v, 'null'::jsonb)::text);
end $$;

-- resumo para quem decide (com valores; quem acompanha sem ver valores recebe a versão mascarada)
create or replace function public.prior_approval_summary(p_action text, a jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; r record;
begin
  if p_action = 'deal_offer_counter' then
    select d.title, b.name as brand into r from public.deals d left join public.brands b on b.id = d.brand_id where d.id = (a ->> 'deal')::uuid;
    v := jsonb_build_object('deal', r.title, 'brand', r.brand,
      'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'value_model', coalesce(a ->> 'value_model', 'fixo'), 'max_heroes', a -> 'max_heroes',
                                     'period_start', a -> 'period_start', 'period_end', a -> 'period_end', 'note', a ->> 'note'),
      'current', public.deal_offer_brand_terms((a ->> 'deal')::uuid));
  elsif p_action in ('brand_call_counter', 'brand_call_proposal_send') then
    select c.title, b.name as brand, p.amount_cents, p.value_model, p.max_heroes, p.deliverables, p.deliver_by, p.note into r
      from public.brand_call_proposals p join public.brand_calls c on c.id = p.call_id left join public.brands b on b.id = p.brand_id
     where p.id = (a ->> 'proposal')::uuid;
    v := jsonb_build_object('call', r.title, 'brand', r.brand,
      'heroes', (select coalesce(jsonb_agg(coalesce(t.display_name, '') order by pt.position, pt.talent_id), '[]'::jsonb)
                   from public.brand_call_proposal_talents pt join public.talent_profiles t on t.id = pt.talent_id where pt.proposal_id = (a ->> 'proposal')::uuid));
    if p_action = 'brand_call_counter' then
      v := v || jsonb_build_object(
        'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'value_model', coalesce(nullif(a ->> 'value_model', ''), r.value_model),
                                       'max_heroes', coalesce(a -> 'max_heroes', to_jsonb(r.max_heroes)), 'deliverables', a -> 'deliverables',
                                       'deliver_by', a -> 'deliver_by', 'note', a ->> 'note'),
        'current', jsonb_build_object('amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                                      'deliverables', r.deliverables, 'deliver_by', r.deliver_by));
    else
      v := v || jsonb_build_object('proposal', jsonb_build_object('amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                                                                  'deliverables', r.deliverables, 'deliver_by', r.deliver_by, 'note', r.note));
    end if;
  elsif p_action = 'sponsorship_counter' then
    select o.title, b.name as brand, p.amount_cents, p.perks, tr.name as tier into r
      from public.sponsorship_proposals p join public.sponsorship_opportunities o on o.id = p.opportunity_id
      left join public.brands b on b.id = p.brand_id left join public.sponsorship_tiers tr on tr.id = p.tier_id
     where p.id = (a ->> 'proposal')::uuid;
    v := jsonb_build_object('opportunity', r.title, 'brand', r.brand, 'tier', r.tier,
      'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'perks', a -> 'perks', 'note', a ->> 'note'),
      'current', jsonb_build_object('amount_cents', r.amount_cents, 'perks', to_jsonb(r.perks)));
  elsif p_action = 'sponsorship_publish' then
    select o.id, o.title, o.description, o.location, o.starts_at, o.ends_at, o.all_day, o.respond_by, o.audience, o.perks, o.networks,
           t.display_name as hero into r
      from public.sponsorship_opportunities o left join public.talent_profiles t on t.id = o.talent_id where o.id = (a ->> 'opportunity')::uuid;
    v := jsonb_build_object('opportunity', r.title, 'hero', r.hero, 'description', left(coalesce(r.description, ''), 500), 'location', r.location,
      'starts_at', r.starts_at, 'ends_at', r.ends_at, 'all_day', r.all_day, 'respond_by', r.respond_by, 'audience', r.audience,
      'perks', to_jsonb(r.perks), 'networks', to_jsonb(r.networks),
      'tiers', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'value_model', t.value_model, 'price_cents', t.price_cents, 'slots', t.slots,
                                                             'perks', to_jsonb(t.perks)) order by t.position, t.id), '[]'::jsonb)
                  from public.sponsorship_tiers t where t.opportunity_id = r.id),
      'targets', (select coalesce(jsonb_agg(b.name order by b.name), '[]'::jsonb)
                    from public.sponsorship_targets g join public.brands b on b.id = g.brand_id where g.opportunity_id = r.id));
  elsif p_action = 'deliverable_submit' then
    select x.title, x.kind, x.network, x.revision, d.title as deal, b.name as brand, t.display_name as hero into r
      from public.deliverables x join public.deals d on d.id = x.deal_id left join public.brands b on b.id = x.brand_id
      left join public.talent_profiles t on t.id = x.talent_id where x.id = (a ->> 'deliverable')::uuid;
    v := jsonb_build_object('deal', r.deal, 'brand', r.brand, 'hero', r.hero, 'deliverable', coalesce(nullif(btrim(r.title), ''), r.kind),
      'kind', r.kind, 'network', r.network, 'revision', coalesce(r.revision, 0) + 1, 'url', a ->> 'url', 'note', a ->> 'note',
      'document', (select doc.title from public.documents doc where doc.id = (a ->> 'document')::uuid));
  elsif p_action = 'terms_send' then
    select t.deal_id, t.version, t.summary, t.usage_rights, t.exclusivity, t.valid_until, t.usage_channels, t.usage_months, t.usage_perpetual,
           t.boost_allowed, t.exclusive, t.exclusivity_category, t.competitor_brands, t.exclusivity_months, d.title as deal, b.name as brand into r
      from public.deal_terms t join public.deals d on d.id = t.deal_id left join public.brands b on b.id = d.brand_id where t.id = (a ->> 'terms')::uuid;
    v := jsonb_build_object('deal', r.deal, 'brand', r.brand,
      'terms', jsonb_build_object('version', r.version, 'summary', left(coalesce(r.summary, ''), 4000), 'usage_rights', r.usage_rights,
        'exclusivity', r.exclusivity, 'valid_until', r.valid_until, 'usage_channels', to_jsonb(r.usage_channels), 'usage_months', r.usage_months,
        'usage_perpetual', r.usage_perpetual, 'boost_allowed', r.boost_allowed, 'exclusive', r.exclusive, 'exclusivity_category', r.exclusivity_category,
        'competitor_brands', to_jsonb(r.competitor_brands), 'exclusivity_months', r.exclusivity_months),
      'payment', (select jsonb_build_object('total_cents', pl.total_cents, 'plan', pl.plan, 'version', pl.version)
                    from public.deal_payment_plans pl where pl.deal_id = r.deal_id),
      'heroes', (select coalesce(jsonb_agg(coalesce(tp.display_name, '') order by dt.created_at, dt.id), '[]'::jsonb)
                   from public.deal_talents dt join public.talent_profiles tp on tp.id = dt.talent_id
                  where dt.deal_id = r.deal_id and dt.status in ('proposed', 'contracted')));
  end if;
  return jsonb_strip_nulls(v);
end $$;

-- sem valores: some tudo o que é dinheiro (valor, total, preço de cota, cachê e o plano de pagamento)
create or replace function public.prior_approval_mask(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; o jsonb;
begin
  if p is null then return null; end if;
  if jsonb_typeof(p) = 'object' then
    o := '{}'::jsonb;
    for k, v in select e.key, e.value from jsonb_each(p) e loop
      continue when k in ('amount_cents', 'total_cents', 'price_cents', 'fee_cents', 'payment', 'plan', 'budget_cents');
      o := o || jsonb_build_object(k, public.prior_approval_mask(v));
    end loop;
    return o;
  elsif jsonb_typeof(p) = 'array' then
    return coalesce((select jsonb_agg(public.prior_approval_mask(e.x) order by e.n) from jsonb_array_elements(p) with ordinality as e(x, n)), '[]'::jsonb);
  end if;
  return p;
end $$;

-- o envio de verdade: as mesmas funções de sempre, com os argumentos guardados
create or replace function public.prior_approval_dispatch(p_action text, a jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_action = 'deal_offer_counter' then
    perform public.agency_deal_offer_reply((a ->> 'deal')::uuid, 'counter', (a ->> 'amount_cents')::bigint, a ->> 'value_model',
      (a ->> 'max_heroes')::int, (a ->> 'period_start')::date, (a ->> 'period_end')::date, a ->> 'note');
  elsif p_action = 'brand_call_counter' then
    perform public.agency_brand_call_reply((a ->> 'proposal')::uuid, 'counter', (a ->> 'amount_cents')::bigint, nullif(a -> 'deliverables', 'null'::jsonb),
      (a ->> 'deliver_by')::date, a ->> 'note', a ->> 'value_model', (a ->> 'max_heroes')::int);
  elsif p_action = 'brand_call_proposal_send' then
    perform public.agency_brand_call_proposal_send((a ->> 'proposal')::uuid);
  elsif p_action = 'sponsorship_counter' then
    perform public.agency_sponsorship_reply((a ->> 'proposal')::uuid, 'counter', (a ->> 'amount_cents')::bigint,
      case when jsonb_typeof(a -> 'perks') = 'array' then array(select jsonb_array_elements_text(a -> 'perks')) end, a ->> 'note');
  elsif p_action = 'sponsorship_publish' then
    perform public.agency_sponsorship_publish((a ->> 'opportunity')::uuid);
  elsif p_action = 'deliverable_submit' then
    perform public.deliverable_submit_checked((a ->> 'deliverable')::uuid, a ->> 'url', (a ->> 'document')::uuid, a ->> 'note',
      nullif(a -> 'checks', 'null'::jsonb));
  elsif p_action = 'terms_send' then
    perform public.agency_terms_send((a ->> 'terms')::uuid);
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end $$;

-- onde abrir o item: do lado da Indústria (quem decide e quem pediu pela Indústria) ou do Hero (entrega que ele mandou)
create or replace function public.prior_approval_link(a public.prior_approvals, p_side text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  return case
    when p_side = 'talent' and a.deal_talent_id is not null then '/creator/escritorio/oportunidades/' || a.deal_talent_id::text
    when a.action = 'deal_offer_counter' and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '#deal-offer'
    when a.action = 'deliverable_submit' and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '/entregas'
    when a.action = 'terms_send' and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '/termos'
    when a.scope_type = 'brand_call' then '/agencia/oportunidades/pedidos/' || a.scope_id::text
    when a.scope_type = 'sponsorship' then '/agencia/oportunidades/' || a.scope_id::text
    else '/agencia' end;
end $$;

-- como o pedido aparece (fila da Presidência, painel do item); valores só para quem pode ver
create or replace function public.prior_approval_view(a public.prior_approvals, p_values boolean, p_uid uuid, p_role text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return jsonb_build_object(
    'id', a.id, 'agency_id', a.agency_id, 'category', a.category, 'action', a.action, 'scope_type', a.scope_type, 'scope_id', a.scope_id,
    'deal_id', a.deal_id, 'title', a.title,
    'summary', case when p_values then a.summary else public.prior_approval_mask(a.summary) end,
    'values_visible', p_values,
    'requester_label', a.requester_label, 'requester_side', a.requester_side, 'mine', a.requester_id is not distinct from p_uid and p_uid is not null,
    'request_note', a.request_note, 'status', a.status, 'created_at', a.created_at, 'escalate_at', a.escalate_at, 'escalated_at', a.escalated_at,
    'decided_label', a.decided_label, 'decided_role', a.decided_role, 'decided_at', a.decided_at, 'decision_comment', a.decision_comment,
    'executed_at', a.executed_at, 'failure_code', a.failure_code, 'previous_id', a.previous_id,
    'link', public.prior_approval_link(a, case when p_role is null and a.requester_id is not distinct from p_uid then a.requester_side else 'agency' end),
    'can_decide', coalesce(a.status = 'pending' and p_uid is not null and a.requester_id is distinct from p_uid
                  and (p_role = 'presidency' or (p_role = 'admin' and now() >= a.escalate_at)), false),
    'can_withdraw', a.status = 'pending' and p_uid is not null and a.requester_id is not distinct from p_uid,
    'events', (select coalesce(jsonb_agg(jsonb_build_object('event', e.event, 'actor', e.actor_label, 'comment', e.comment, 'at', e.created_at) order by e.id), '[]'::jsonb)
                 from public.prior_approval_events e where e.approval_id = a.id));
end $$;

-- 8) Pedir, decidir, retirar, acompanhar e escalar ----------------------------------------------------------------------------
-- passou do prazo sem decisão: vai também para os ADMs e a Presidência é avisada (D3). Roda na rotina diária, depois de
-- cada envio de push e sempre que alguém abre a fila ou faz um pedido; o direito de decidir já vale no prazo, mesmo antes.
create or replace function public.prior_approval_escalate_scan()
returns integer language plpgsql security definer set search_path = '' as $$
declare a public.prior_approvals%rowtype; u uuid; v_n int := 0;
begin
  for a in select * from public.prior_approvals x where x.status = 'pending' and x.escalated_at is null and x.escalate_at <= now()
           order by x.escalate_at for update skip locked loop
    update public.prior_approvals set escalated_at = now(), updated_at = now() where id = a.id;
    insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment) values (a.id, 'escalated', null, '', '');
    for u in select x.id from public.prior_approval_admin_ids() as x(id) where x.id is distinct from a.requester_id loop
      perform public.inbox_notify(u, 'prior_approval_requested', '/agencia/aprovacoes?aba=envios',
        jsonb_build_object('title', left(a.title, 80), 'action', a.action, 'name', left(a.requester_label, 80), 'status', 'escalated'),
        a.agency_id, 'prior_approval', a.id, 'pa_req:' || a.id::text || ':' || u::text);
    end loop;
    for u in select x.id from public.prior_approval_presidency_ids() as x(id) where x.id is distinct from a.requester_id loop
      perform public.inbox_notify(u, 'prior_approval_escalated', '/agencia/aprovacoes?aba=envios',
        jsonb_build_object('title', left(a.title, 80), 'action', a.action, 'name', left(a.requester_label, 80)),
        a.agency_id, 'prior_approval', a.id, 'pa_esc:' || a.id::text || ':' || u::text);
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- os avisos de "aguardando" saem como lidos para todos que decidem (o pedido já andou)
create or replace function public.prior_approval_close_notices(p_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.inbox_notifications n set read_at = now()
   where n.read_at is null and n.entity_type = 'prior_approval' and n.entity_id = p_id
     and n.kind in ('prior_approval_requested', 'prior_approval_escalated')
     and n.user_id in (select x.id from public.access_approver_ids() as x(id) union select a.user_id from public.access_approvers a)
$$;

-- o site chama depois de receber approval_required: valida a seco (a própria função de envio roda e é desfeita), guarda o
-- pedido com o resumo e avisa a Presidência
create or replace function public.prior_approval_request(p_action text, p_args jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb; v_uid uuid := auth.uid(); v_note text := btrim(coalesce(p_note, '')); v_id uuid; v_token uuid := gen_random_uuid();
        v_hours int; v_prev public.prior_approvals%rowtype; v_label text; v_agency uuid; v_subject uuid; u uuid; v_sent int := 0;
        v_escalated boolean := false; v_fp text; v_summary jsonb;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if char_length(v_note) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  v := public.prior_approval_resolve(p_action, p_args);
  v_agency := (v ->> 'agency_id')::uuid; v_subject := (v ->> 'subject_id')::uuid;
  if not public.prior_approval_gate(v_agency, v ->> 'category', p_action, v_subject) then raise exception 'not_required' using errcode = 'P0001'; end if;
  v_label := public.actor_label(v_agency, null);

  -- um pedido aguardando por item: o novo de quem já tinha pedido substitui o anterior; o de outra pessoa espera a decisão
  select * into v_prev from public.prior_approvals where action = p_action and subject_id = v_subject and status = 'pending' for update;
  if v_prev.id is not null then
    if v_prev.requester_id is distinct from v_uid then raise exception 'approval_pending' using errcode = 'P0001'; end if;
    update public.prior_approvals set status = 'superseded', updated_at = now() where id = v_prev.id;
    insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment) values (v_prev.id, 'superseded', v_uid, v_label, '');
    perform public.prior_approval_close_notices(v_prev.id);
  end if;

  v_fp := public.prior_approval_fingerprint(p_action, v -> 'args');
  v_summary := public.prior_approval_summary(p_action, v -> 'args');
  select coalesce(s.escalate_after_hours, 24) into v_hours from public.prior_approval_settings s where s.agency_id = v_agency;
  -- created_at pelo relógio (não pelo início da transação): a ordem dos pedidos do mesmo item fica certa mesmo em lote
  insert into public.prior_approvals (agency_id, category, action, subject_id, scope_type, scope_id, deal_id, brand_id, deal_talent_id, title, summary, args,
    fingerprint, requester_id, requester_label, requester_side, request_note, escalate_at, previous_id, run_token, created_at, updated_at)
  values (v_agency, v ->> 'category', p_action, v_subject, v ->> 'scope_type', (v ->> 'scope_id')::uuid, (v ->> 'deal_id')::uuid, (v ->> 'brand_id')::uuid,
    (v ->> 'deal_talent_id')::uuid, v ->> 'title', v_summary, v -> 'args', v_fp, v_uid, v_label, v ->> 'side', v_note,
    now() + make_interval(hours => coalesce(v_hours, 24)),
    coalesce(v_prev.id, (select x.id from public.prior_approvals x where x.action = p_action and x.subject_id = v_subject and x.requester_id = v_uid
       and x.status <> 'pending' order by x.created_at desc limit 1)),
    v_token, clock_timestamp(), clock_timestamp())
  returning id into v_id;

  -- validação a seco: a função de envio roda com todas as conferências e tudo é desfeito (o erro dela volta para o site)
  perform set_config('app.prior_approval_run', v_token::text, true);
  begin
    perform public.prior_approval_dispatch(p_action, v -> 'args');
    raise exception 'prior_approval_dry_run' using errcode = 'PA000';
  exception when sqlstate 'PA000' then
    null;
  end;
  perform set_config('app.prior_approval_run', '', true);
  update public.prior_approvals set run_token = null where id = v_id;

  insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment) values (v_id, 'requested', v_uid, v_label, v_note);
  perform public.audit_log('prior_approval.request', 'prior_approval', v_id::text, null,
    jsonb_build_object('agency_id', v_agency, 'action', p_action, 'subject_id', v_subject, 'side', v ->> 'side'), nullif(v_note, ''),
    case when v ->> 'side' = 'talent' then 'creator'::public.actor_type else public.talent_audit_actor('agency', v_agency) end);

  for u in select x.id from public.prior_approval_presidency_ids() as x(id) where x.id <> v_uid loop
    perform public.inbox_notify(u, 'prior_approval_requested', '/agencia/aprovacoes?aba=envios',
      jsonb_build_object('title', left(v ->> 'title', 80), 'action', p_action, 'name', left(v_label, 80), 'status', 'new'),
      v_agency, 'prior_approval', v_id, 'pa_req:' || v_id::text || ':' || u::text);
    v_sent := v_sent + 1;
  end loop;
  -- sem Presidência disponível: já nasce com os ADMs
  if v_sent = 0 then
    update public.prior_approvals set escalate_at = now() where id = v_id;
    v_escalated := true;
  end if;
  perform public.prior_approval_escalate_scan();
  return jsonb_build_object('id', v_id, 'status', 'pending', 'escalated', v_escalated);
end $$;

-- decidir: aprovar (envia na hora, em nome de quem pediu), recusar ou pedir ajuste, sempre com comentário
create or replace function public.prior_approval_decide(p_id uuid, p_decision text, p_comment text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.prior_approvals%rowtype; v_uid uuid := auth.uid(); v_comment text := btrim(coalesce(p_comment, '')); v_role text; v_label text;
        v_status text; v_fail text; v_claims text; v_sub text; v_as text; v_token uuid; v_decision text; u uuid;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'changes') then raise exception 'invalid_input' using errcode = '22023'; end if;
  if char_length(v_comment) < 2 then raise exception 'comment_required' using errcode = '22023'; end if;
  if char_length(v_comment) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_role := public.prior_approval_role(v_uid);
  if v_role is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into a from public.prior_approvals where id = p_id for update;
  if a.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if a.requester_id = v_uid then raise exception 'forbidden' using errcode = '42501'; end if;
  if a.status <> 'pending' then raise exception 'already_decided' using errcode = 'P0001'; end if;
  if v_role = 'admin' and now() < a.escalate_at then raise exception 'not_yet' using errcode = 'P0001'; end if;
  v_label := public.actor_label(a.agency_id, null);

  if p_decision = 'approve' then
    v_status := 'approved'; v_decision := 'approved';
    if a.requester_id is null or not exists (select 1 from public.account_approvals ap where ap.user_id = a.requester_id and ap.status = 'approved') then
      v_fail := 'requester_inactive';
    elsif public.prior_approval_fingerprint(a.action, a.args) is distinct from a.fingerprint then
      v_fail := 'changed_after_request';
    else
      -- roda o envio como quem pediu (todas as conferências dele, naquele momento) e volta a ser quem decidiu
      v_token := gen_random_uuid();
      update public.prior_approvals set run_token = v_token where id = a.id;
      v_claims := current_setting('request.jwt.claims', true);
      v_sub := current_setting('request.jwt.claim.sub', true);
      select jsonb_build_object('sub', x.id, 'role', 'authenticated', 'aud', 'authenticated', 'email', coalesce(x.email, ''),
               'app_metadata', coalesce(x.raw_app_meta_data, '{}'::jsonb), 'user_metadata', coalesce(x.raw_user_meta_data, '{}'::jsonb))::text
        into v_as from auth.users x where x.id = a.requester_id;
      perform set_config('request.jwt.claims', v_as, true);
      if coalesce(v_sub, '') <> '' then perform set_config('request.jwt.claim.sub', a.requester_id::text, true); end if;
      perform set_config('app.prior_approval_run', v_token::text, true);
      begin
        perform public.prior_approval_dispatch(a.action, a.args);
      exception when others then
        v_fail := case when sqlerrm ~ '^[a-z][a-z0-9_]{1,59}$' then sqlerrm else 'error_' || lower(sqlstate) end;
      end;
      perform set_config('app.prior_approval_run', '', true);
      perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
      if coalesce(v_sub, '') <> '' then perform set_config('request.jwt.claim.sub', v_sub, true); end if;
      if auth.uid() is distinct from v_uid then raise exception 'claims_restore_failed' using errcode = 'P0001'; end if;
    end if;
    if v_fail is not null then v_status := 'failed'; v_decision := 'failed'; end if;
  elsif p_decision = 'reject' then
    v_status := 'rejected'; v_decision := 'rejected';
  else
    v_status := 'changes_requested'; v_decision := 'changes';
  end if;

  update public.prior_approvals set status = v_status, decided_by = v_uid, decided_label = v_label, decided_role = v_role, decided_at = now(),
    decision_comment = v_comment, executed_at = case when v_status = 'approved' then now() end, failure_code = v_fail, run_token = null, updated_at = now()
  where id = a.id;
  insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment)
  values (a.id, case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' else 'changes_requested' end, v_uid, v_label, v_comment);
  if p_decision = 'approve' then
    insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment)
    values (a.id, case when v_fail is null then 'sent' else 'send_failed' end, case when v_fail is null then a.requester_id end,
            case when v_fail is null then a.requester_label else '' end, coalesce(v_fail, ''));
  end if;
  perform public.prior_approval_close_notices(a.id);
  perform public.audit_log('prior_approval.decide', 'prior_approval', a.id::text, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', v_status, 'agency_id', a.agency_id, 'action', a.action, 'role', v_role, 'failure_code', v_fail), v_comment,
    'admin'::public.actor_type);

  perform public.inbox_notify(a.requester_id, 'prior_approval_decided', public.prior_approval_link(a, a.requester_side),
    jsonb_build_object('title', left(a.title, 80), 'action', a.action, 'decision', v_decision, 'name', left(v_label, 80)),
    a.agency_id, 'prior_approval', a.id, 'pa_dec:' || a.id::text);
  -- decidiu um ADM: a Presidência fica sabendo
  if v_role = 'admin' then
    for u in select x.id from public.prior_approval_presidency_ids() as x(id) where x.id <> v_uid loop
      perform public.inbox_notify(u, 'prior_approval_decided', '/agencia/aprovacoes?aba=envios&ver=decididos',
        jsonb_build_object('title', left(a.title, 80), 'action', a.action, 'decision', v_decision, 'name', left(v_label, 80), 'status', 'by_admin'),
        a.agency_id, 'prior_approval', a.id, 'pa_dec:' || a.id::text || ':' || u::text);
    end loop;
  end if;
  return jsonb_build_object('id', a.id, 'status', v_status, 'failure_code', v_fail);
end $$;

-- quem pediu desiste enquanto aguarda (fica no histórico)
create or replace function public.prior_approval_withdraw(p_id uuid, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.prior_approvals%rowtype; v_comment text := btrim(coalesce(p_comment, ''));
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if char_length(v_comment) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into a from public.prior_approvals where id = p_id for update;
  if a.id is null or a.requester_id is distinct from auth.uid() then raise exception 'not_found' using errcode = 'P0002'; end if;
  if a.status <> 'pending' then raise exception 'already_decided' using errcode = 'P0001'; end if;
  update public.prior_approvals set status = 'withdrawn', updated_at = now() where id = a.id;
  insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment)
  values (a.id, 'withdrawn', auth.uid(), public.actor_label(a.agency_id, null), v_comment);
  perform public.prior_approval_close_notices(a.id);
  perform public.audit_log('prior_approval.withdraw', 'prior_approval', a.id::text, jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'withdrawn', 'agency_id', a.agency_id, 'action', a.action), nullif(v_comment, ''),
    case when a.requester_side = 'talent' then 'creator'::public.actor_type else public.talent_audit_actor('agency', a.agency_id) end);
  return jsonb_build_object('id', a.id, 'status', 'withdrawn');
end $$;

-- fila de quem decide: aguardando (a Presidência vê tudo; o ADM, o que passou do prazo) ou decididos (os 100 mais recentes)
create or replace function public.prior_approvals_queue(p_view text default 'pending')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_role text;
begin
  v_role := public.prior_approval_role(v_uid);
  if v_role is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_view is null or p_view not in ('pending', 'decided') then raise exception 'invalid_input' using errcode = '22023'; end if;
  perform public.prior_approval_escalate_scan();
  return jsonb_build_object('role', v_role, 'items', coalesce((
    select jsonb_agg(public.prior_approval_view(s.x, true, v_uid, v_role) order by s.ord) from (
      select a, row_number() over (order by case when p_view = 'pending' then a.created_at end asc, coalesce(a.decided_at, a.updated_at) desc) as ord
        from public.prior_approvals a
       where case when p_view = 'pending' then a.status = 'pending' and (v_role = 'presidency' or a.escalate_at <= now())
                  else a.status <> 'pending' end
       order by ord limit 100) s(x, ord)), '[]'::jsonb));
end $$;

-- pedidos de um item (negócio, chamada, patrocínio ou entrega), para quem acompanha o item
create or replace function public.prior_approvals_for(p_scope text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_role text; v_staff_deals uuid[]; v_dts uuid[];
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_scope is null or p_scope not in ('deal', 'brand_call', 'sponsorship', 'deliverable') or p_id is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_role := public.prior_approval_role(v_uid);
  v_staff_deals := public.my_staff_deal_ids();
  v_dts := public.my_talent_deal_talent_ids();
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(public.prior_approval_view(a, v_role is not null or public.agency_can(a.agency_id, 'admin'), v_uid, v_role) order by a.created_at desc)
      from (select * from public.prior_approvals x
             where case p_scope when 'deliverable' then x.action = 'deliverable_submit' and x.subject_id = p_id
                                else x.scope_type = p_scope and x.scope_id = p_id end
             order by x.created_at desc limit 30) a
     where v_role is not null
        or a.requester_id = v_uid
        or (a.scope_type = 'deal' and (public.agency_can(a.agency_id, 'manager') or a.deal_id = any (v_staff_deals)))
        or (a.scope_type <> 'deal' and public.agency_can(a.agency_id, 'staff'))
        or (a.action = 'deliverable_submit' and a.deal_talent_id = any (v_dts))), '[]'::jsonb));
end $$;

-- quantos envios esperam quem decide (cartão do painel da Indústria): a Presidência conta todos; o ADM, os que passaram do
-- prazo; os demais recebem nulo. Só leitura (a escalada roda na fila, nos pedidos e nas rotinas).
create or replace function public.prior_approvals_pending_count()
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_role text := public.prior_approval_role(auth.uid());
begin
  if v_role is null then return null; end if;
  return (select count(*)::int from public.prior_approvals a where a.status = 'pending' and (v_role = 'presidency' or a.escalate_at <= now()));
end $$;

-- 9) Plano de projetos: avisos por gatilho e varredura de prazo ------------------------------------------------------------------
-- pessoas de um projeto ou microetapa: responsável Groscove, apoio (projeto) e, do lado parceiro, a pessoa responsável ou,
-- sem ela, quem está ativo na organização
create or replace function public.group_project_people(p_owner uuid, p_support uuid[], p_partner uuid, p_powner uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array(select distinct x.id from unnest(
      array_remove(array[p_owner], null) || coalesce(p_support, '{}'::uuid[])
      || case when p_powner is not null then array[p_powner]
              when p_partner is not null then coalesce((select array_agg(pm.user_id) from public.group_project_partner_members pm
                                                          join public.group_project_partners pp on pp.id = pm.partner_id
                                                         where pm.partner_id = p_partner and pm.revoked_at is null and pp.status = 'active'), '{}'::uuid[])
              else '{}'::uuid[] end) as x(id)
    where x.id is not null), '{}'::uuid[])
$$;

-- aviso do plano para uma pessoa: o link certo para o lado dela; com p_collapse, um aviso de mesma chave ainda não lido é
-- atualizado (sobe para o topo e conta mais um) em vez de virar outro aviso. Quem saiu da Groscove e da parceira não recebe.
create or replace function public.group_project_notice(p_user uuid, p_kind text, p_project uuid, p_key text, p_params jsonb,
  p_anchor text default null, p_collapse boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare g record; v_link text; v_id uuid; v_count int; v_member boolean;
begin
  if p_user is null then return null; end if;
  select x.id, x.number, x.agency_id into g from public.group_projects x where x.id = p_project;
  if g.id is null then return null; end if;
  v_member := exists (select 1 from public.agency_members m where m.agency_id = g.agency_id and m.user_id = p_user and m.revoked_at is null);
  if not v_member and not exists (select 1 from public.group_project_partner_members pm join public.group_project_partners pp on pp.id = pm.partner_id
                                  where pm.user_id = p_user and pm.revoked_at is null and pp.status = 'active' and pp.agency_id = g.agency_id) then
    return null;
  end if;
  v_link := case when v_member then '/agencia/plano-de-projetos/' else '/projetos/plano/' end || g.number::text || coalesce('#' || p_anchor, '');
  if not p_collapse then
    return public.inbox_notify(p_user, p_kind, v_link, p_params, g.agency_id, 'group_project', g.id, p_key);
  end if;
  select n.id, coalesce((n.params ->> 'count')::int, 1) into v_id, v_count from public.inbox_notifications n
   where n.user_id = p_user and n.read_at is null and n.kind = p_kind and left(n.dedupe_key, char_length(p_key) + 1) = p_key || ':'
   order by n.created_at desc limit 1 for update;
  if v_id is not null then
    update public.inbox_notifications set params = p_params || jsonb_build_object('count', (v_count + 1)::text), link = v_link, created_at = now()
     where id = v_id;
    return v_id;
  end if;
  return public.inbox_notify(p_user, p_kind, v_link, p_params || jsonb_build_object('count', '1'), g.agency_id, 'group_project', g.id,
    p_key || ':' || gen_random_uuid()::text);
end $$;

-- microetapa: situação, prazo e responsáveis. Quem acabou de entrar recebe o "você é responsável" (0147) e não este;
-- quem saiu recebe "você saiu"; o responsável do projeto sempre fica sabendo. Importação em lote pode silenciar
-- (app.group_project_quiet = on, só dentro do banco).
create or replace function public.group_project_steps_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare g public.group_projects%rowtype; v_actor uuid := auth.uid(); v_change text; v_n int := 0; v_old uuid[]; v_new uuid[]; u uuid;
        v_params jsonb; v_anchor text;
begin
  if (new.status, new.due_on, new.owner_id, new.partner_id, new.partner_owner_id)
     is not distinct from (old.status, old.due_on, old.owner_id, old.partner_id, old.partner_owner_id) then
    return null;
  end if;
  if coalesce(current_setting('app.group_project_quiet', true), '') = 'on' then return null; end if;
  select * into g from public.group_projects where id = new.project_id;
  if g.id is null then return null; end if;
  if new.status is distinct from old.status then v_change := 'status'; v_n := v_n + 1; end if;
  if new.due_on is distinct from old.due_on then v_change := 'due'; v_n := v_n + 1; end if;
  if (new.owner_id, new.partner_id, new.partner_owner_id) is distinct from (old.owner_id, old.partner_id, old.partner_owner_id) then
    v_change := 'owner'; v_n := v_n + 1;
  end if;
  if v_n > 1 then v_change := 'several'; end if;
  v_old := public.group_project_people(old.owner_id, null, old.partner_id, old.partner_owner_id);
  v_new := public.group_project_people(new.owner_id, null, new.partner_id, new.partner_owner_id);
  v_anchor := 'etapa-' || new.stage::text || '-' || new.position::text;
  v_params := jsonb_build_object('scope', 'step', 'project', left(g.name, 80), 'step', left(new.title, 80), 'change', v_change, 'status', new.status,
    'date', coalesce(to_char(new.due_on, 'YYYY-MM-DD'), 'none'));
  for u in select distinct x.id from unnest(v_new || array_remove(array[g.owner_id], null)) as x(id)
           where x.id is distinct from v_actor and not (x.id = any (v_new) and not x.id = any (v_old)) loop
    perform public.group_project_notice(u, 'group_project_updated', g.id, 'gp_upd:' || new.id::text || ':' || u::text, v_params, v_anchor);
  end loop;
  for u in select distinct x.id from unnest(v_old) as x(id)
           where x.id is distinct from v_actor and not x.id = any (v_new) and x.id is distinct from g.owner_id loop
    perform public.group_project_notice(u, 'group_project_updated', g.id, 'gp_upd:' || new.id::text || ':' || u::text,
      v_params || jsonb_build_object('change', 'unassigned'), v_anchor);
  end loop;
  return null;
end $$;
create or replace trigger trg_group_project_steps_notify after update on public.group_project_steps
  for each row execute function public.group_project_steps_notify();

-- projeto: situação, prazo, responsáveis, apoio e parceira. Mudou a situação (pausado, concluído, cancelado): quem tem
-- microetapa também fica sabendo.
create or replace function public.group_projects_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_change text; v_n int := 0; v_old uuid[]; v_new uuid[]; v_steps uuid[] := '{}'::uuid[]; u uuid; v_params jsonb;
begin
  if (new.status, new.due_on, new.owner_id, new.support_ids, new.partner_id, new.partner_owner_id)
     is not distinct from (old.status, old.due_on, old.owner_id, old.support_ids, old.partner_id, old.partner_owner_id) then
    return null;
  end if;
  if coalesce(current_setting('app.group_project_quiet', true), '') = 'on' then return null; end if;
  if new.status is distinct from old.status then v_change := 'status'; v_n := v_n + 1; end if;
  if new.due_on is distinct from old.due_on then v_change := 'due'; v_n := v_n + 1; end if;
  if (new.owner_id, new.support_ids, new.partner_id, new.partner_owner_id) is distinct from (old.owner_id, old.support_ids, old.partner_id, old.partner_owner_id) then
    v_change := 'owner'; v_n := v_n + 1;
  end if;
  if v_n > 1 then v_change := 'several'; end if;
  v_old := public.group_project_people(old.owner_id, old.support_ids, old.partner_id, old.partner_owner_id);
  v_new := public.group_project_people(new.owner_id, new.support_ids, new.partner_id, new.partner_owner_id);
  if new.status is distinct from old.status then
    select coalesce(array_agg(distinct x.id), '{}'::uuid[]) into v_steps
      from public.group_project_steps s, unnest(public.group_project_people(s.owner_id, null, s.partner_id, s.partner_owner_id)) as x(id)
     where s.project_id = new.id;
  end if;
  v_params := jsonb_build_object('scope', 'project', 'project', left(new.name, 80), 'step', '', 'change', v_change, 'status', new.status,
    'date', coalesce(to_char(new.due_on, 'YYYY-MM-DD'), 'none'));
  for u in select distinct x.id from unnest(v_new || v_steps) as x(id)
           where x.id is distinct from v_actor and (x.id = any (v_old) or x.id = any (v_steps)) loop
    perform public.group_project_notice(u, 'group_project_updated', new.id, 'gp_pupd:' || new.id::text || ':' || u::text, v_params, null);
  end loop;
  for u in select distinct x.id from unnest(v_old) as x(id)
           where x.id is distinct from v_actor and not x.id = any (v_new) and not x.id = any (v_steps) loop
    perform public.group_project_notice(u, 'group_project_updated', new.id, 'gp_pupd:' || new.id::text || ':' || u::text,
      v_params || jsonb_build_object('change', 'unassigned'), null);
  end loop;
  return null;
end $$;
create or replace trigger trg_group_projects_notify after update on public.group_projects
  for each row execute function public.group_projects_notify();

-- comentário e arquivo novos: para as pessoas do projeto e da microetapa, menos quem escreveu; "só equipe" só para a
-- Groscove; um aviso de atividade não lido por projeto (os seguintes somam nele)
create or replace function public.group_project_activity(p_project uuid, p_step uuid, p_author uuid, p_audience text, p_what text, p_title text)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.group_projects%rowtype; s public.group_project_steps%rowtype; v_people uuid[]; u uuid; v_params jsonb; v_anchor text;
begin
  if coalesce(current_setting('app.group_project_quiet', true), '') = 'on' then return; end if;
  select * into g from public.group_projects where id = p_project;
  if g.id is null then return; end if;
  v_people := public.group_project_people(g.owner_id, g.support_ids, g.partner_id, g.partner_owner_id);
  if p_step is not null then
    select * into s from public.group_project_steps where id = p_step;
    if s.id is not null then
      v_people := v_people || public.group_project_people(s.owner_id, null, s.partner_id, s.partner_owner_id);
      v_anchor := 'etapa-' || s.stage::text || '-' || s.position::text;
    end if;
  end if;
  v_params := jsonb_build_object('scope', case when s.id is not null then 'step' else 'project' end, 'project', left(g.name, 80), 'what', p_what,
    'name', left(coalesce(public.group_project_person(p_author, false) ->> 'name', ''), 80),
    'step', coalesce(left(s.title, 80), ''), 'title', left(coalesce(p_title, ''), 80));
  for u in select distinct x.id from unnest(v_people) as x(id) where x.id is distinct from p_author loop
    continue when p_audience = 'internal'
      and not exists (select 1 from public.agency_members m where m.agency_id = g.agency_id and m.user_id = u and m.revoked_at is null);
    perform public.group_project_notice(u, 'group_project_activity', g.id, 'gp_act:' || g.id::text || ':' || u::text, v_params, v_anchor);
  end loop;
end $$;

create or replace function public.group_project_comments_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.group_project_activity(new.project_id, new.step_id, new.author_id, new.audience, 'comment', null);
  return null;
end $$;
create or replace trigger trg_group_project_comments_notify after insert on public.group_project_comments
  for each row execute function public.group_project_comments_notify();

create or replace function public.group_project_files_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status = 'pending' and new.status = 'published' then
    perform public.group_project_activity(new.project_id, new.step_id, new.uploaded_by, new.audience, 'file', new.name);
  end if;
  return null;
end $$;
create or replace trigger trg_group_project_files_notify after update on public.group_project_files
  for each row execute function public.group_project_files_notify();

-- varredura diária (rotina das 10h50 UTC = 7h50 em São Paulo): vence em até 3 dias ou atrasado; um aviso por prazo, situação
-- e pessoa. Microetapa: as pessoas dela (sem ninguém, o responsável do projeto; atrasada, também ele). Projeto: as pessoas dele.
create or replace function public.group_project_due_scan()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'America/Sao_Paulo')::date; r record; u uuid; v_n int := 0; v_state text; v_people uuid[];
begin
  for r in select s.id, s.project_id, s.stage, s.position, s.title, s.due_on, s.owner_id, s.partner_id, s.partner_owner_id,
                  g.name as project_name, g.owner_id as project_owner
             from public.group_project_steps s join public.group_projects g on g.id = s.project_id
            where g.status = 'active' and s.status <> 'done' and s.due_on is not null and s.due_on <= v_today + 3 loop
    v_state := case when r.due_on < v_today then 'late' else 'soon' end;
    v_people := public.group_project_people(r.owner_id, null, r.partner_id, r.partner_owner_id);
    if v_state = 'late' or cardinality(v_people) = 0 then v_people := v_people || array_remove(array[r.project_owner], null); end if;
    for u in select distinct x.id from unnest(v_people) as x(id) loop
      if public.group_project_notice(u, 'group_project_due', r.project_id,
           'gp_due:' || r.id::text || ':' || r.due_on::text || ':' || v_state || ':' || u::text,
           jsonb_build_object('scope', 'step', 'project', left(r.project_name, 80), 'step', left(r.title, 80), 'status', v_state, 'date', to_char(r.due_on, 'YYYY-MM-DD')),
           'etapa-' || r.stage::text || '-' || r.position::text, false) is not null then
        v_n := v_n + 1;
      end if;
    end loop;
  end loop;
  for r in select g.id, g.name, g.due_on, g.owner_id, g.support_ids, g.partner_id, g.partner_owner_id
             from public.group_projects g where g.status = 'active' and g.due_on is not null and g.due_on <= v_today + 3 loop
    v_state := case when r.due_on < v_today then 'late' else 'soon' end;
    for u in select x.id from unnest(public.group_project_people(r.owner_id, r.support_ids, r.partner_id, r.partner_owner_id)) as x(id) loop
      if public.group_project_notice(u, 'group_project_due', r.id,
           'gp_pdue:' || r.id::text || ':' || r.due_on::text || ':' || v_state || ':' || u::text,
           jsonb_build_object('scope', 'project', 'project', left(r.name, 80), 'step', '', 'status', v_state, 'date', to_char(r.due_on, 'YYYY-MM-DD')),
           null, false) is not null then
        v_n := v_n + 1;
      end if;
    end loop;
  end loop;
  return v_n;
end $$;

-- 10) As 7 funções de envio ganham a trava (mesmo corpo de antes + uma linha marcada "0148") ------------------------------------
create or replace function public.agency_deal_offer_reply(p_deal uuid, p_action text, p_amount_cents bigint default null, p_value_model text default null, p_max_heroes integer default null, p_period_start date default null, p_period_end date default null, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v_agency uuid; v_note text := btrim(coalesce(p_note, '')); v_state jsonb; v_terms jsonb; v_amount bigint; v_model text; v_max int;
        v_start date; v_end date;
begin
  v_agency := public.deal_write_scope(p_deal, false);
  if not public.agency_can(v_agency, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('accept', 'counter') or char_length(v_note) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  -- 0148: a contraproposta à marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if p_action = 'counter' and public.prior_approval_gate(v_agency, 'offers', 'deal_offer_counter', p_deal) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  perform public.deal_offer_open_check(p_deal);
  v_state := public.deal_offer_state(p_deal);
  if (v_state ->> 'turn') is distinct from 'agency' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_action = 'accept' then
    v_terms := public.deal_offer_brand_terms(p_deal);
    v_amount := (v_terms ->> 'amount_cents')::bigint; v_model := coalesce(v_terms ->> 'value_model', 'fixo'); v_max := (v_terms ->> 'max_heroes')::int;
    v_start := (v_terms ->> 'period_start')::date; v_end := (v_terms ->> 'period_end')::date;
    -- sem valor da marca não há o que aceitar: contraproposta
    if v_amount is null or v_amount < 1 then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  else
    v_amount := p_amount_cents; v_model := coalesce(p_value_model, 'fixo'); v_max := case when v_model = 'por_heroi' then p_max_heroes end;
    v_start := p_period_start; v_end := case when p_period_start is not null then coalesce(p_period_end, p_period_start) end;
    perform public.deal_offer_terms_check(v_amount, v_model, v_max, v_start, v_end);
  end if;
  return public.deal_offer_record(p_deal, 'agency', p_action, v_amount, v_model, v_max, v_start, v_end, v_note);
end $$;

create or replace function public.agency_brand_call_reply(p_proposal uuid, p_action text, p_amount_cents bigint, p_deliverables jsonb, p_deliver_by date, p_note text, p_value_model text default null, p_max_heroes integer default null)
returns text language plpgsql security definer set search_path = '' as $$
declare p public.brand_call_proposals%rowtype; c public.brand_calls%rowtype; v_note text := btrim(coalesce(p_note, '')); v_amount bigint; v_deliv jsonb; v_by date;
        v_round uuid; v_seq int; v_model text; v_maxh int;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into p from public.brand_call_proposals where id = p_proposal for update;
  if p.id is null or p.sent_at is null or not public.agency_can(p.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(p.agency_id, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('accept', 'decline', 'counter') or char_length(v_note) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_action = 'decline' and char_length(v_note) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  -- 0148: a contraproposta à marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if p_action = 'counter' and public.prior_approval_gate(p.agency_id, 'offers', 'brand_call_counter', p_proposal) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  select * into c from public.brand_calls where id = p.call_id;
  if p.status <> 'open' or p.awaiting <> 'agency' or c.decided_at is not null or c.status not in ('open', 'closed') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_action = 'counter' then
    v_amount := p_amount_cents; v_deliv := p_deliverables; v_by := p_deliver_by;
    perform public.brand_call_terms_check(v_amount, v_deliv);
    -- 0096: a contraproposta pode mudar o modelo e o máximo (sem informar, ficam como estão)
    v_model := coalesce(nullif(btrim(coalesce(p_value_model, '')), ''), p.value_model);
    v_maxh := case when v_model = 'por_heroi' then coalesce(p_max_heroes, p.max_heroes) end;
    perform public.value_terms_check(v_model, v_amount, v_maxh);
  elsif p_action = 'accept' then
    v_amount := p.amount_cents; v_deliv := p.deliverables; v_by := p.deliver_by;
    v_model := p.value_model; v_maxh := p.max_heroes;
  end if;
  select coalesce(max(r.seq), 0) + 1 into v_seq from public.brand_call_rounds r where r.proposal_id = p.id;
  insert into public.brand_call_rounds (proposal_id, call_id, brand_id, agency_id, seq, side, action, amount_cents, value_model, max_heroes, deliverables, deliver_by, note, state, actor_id, actor_label)
  values (p.id, p.call_id, p.brand_id, p.agency_id, v_seq, 'agency', p_action, v_amount, v_model, v_maxh, v_deliv, v_by, v_note, 'sent', auth.uid(), public.actor_label(p.agency_id, null))
  returning id into v_round;
  perform public.audit_log('brand_call.agency_reply', 'brand_call', p.call_id::text, null,
    jsonb_build_object('agency_id', p.agency_id, 'proposal_id', p.id, 'action', p_action), nullif(v_note, ''), public.talent_audit_actor('agency', p.agency_id));
  return public.brand_call_round_apply(v_round);
end $$;

create or replace function public.agency_sponsorship_reply(p_proposal uuid, p_action text, p_amount_cents bigint, p_perks text[], p_note text)
returns text language plpgsql security definer set search_path = '' as $$
declare p public.sponsorship_proposals%rowtype; o public.sponsorship_opportunities%rowtype; v_note text := btrim(coalesce(p_note, ''));
        v_amount bigint; v_perks text[]; v_round uuid; v_seq int;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into p from public.sponsorship_proposals where id = p_proposal for update;
  if p.id is null or p.sent_at is null or not public.agency_can(p.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(p.agency_id, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('accept', 'decline', 'counter') or char_length(v_note) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_action = 'decline' and char_length(v_note) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  -- 0148: a contraproposta à marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if p_action = 'counter' and public.prior_approval_gate(p.agency_id, 'offers', 'sponsorship_counter', p_proposal) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  select * into o from public.sponsorship_opportunities where id = p.opportunity_id;
  if p.status <> 'open' or p.awaiting <> 'agency' or o.decided_at is not null or o.status not in ('open', 'closed') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_action = 'counter' then
    v_amount := p_amount_cents;
    v_perks := public.sponsorship_clean_perks(p_perks);
    perform public.sponsorship_terms_check(v_amount, v_perks);
  elsif p_action = 'accept' then
    v_amount := p.amount_cents; v_perks := p.perks;
  end if;
  select coalesce(max(r.seq), 0) + 1 into v_seq from public.sponsorship_rounds r where r.proposal_id = p.id;
  insert into public.sponsorship_rounds (proposal_id, opportunity_id, agency_id, brand_id, seq, side, action, amount_cents, perks, note, state, actor_id, actor_label)
  values (p.id, p.opportunity_id, p.agency_id, p.brand_id, v_seq, 'agency', p_action, v_amount, v_perks, v_note, 'sent', auth.uid(), public.actor_label(p.agency_id, null))
  returning id into v_round;
  perform public.audit_log('sponsorship.agency_reply', 'sponsorship', p.opportunity_id::text, null,
    jsonb_build_object('agency_id', p.agency_id, 'brand_id', p.brand_id, 'proposal_id', p.id, 'action', p_action), nullif(v_note, ''),
    public.talent_audit_actor('agency', p.agency_id));
  return public.sponsorship_round_apply(v_round);
end $$;

create or replace function public.agency_brand_call_proposal_send(p_proposal uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare p public.brand_call_proposals%rowtype; c public.brand_calls%rowtype; v_round uuid;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into p from public.brand_call_proposals where id = p_proposal for update;
  if p.id is null or not public.agency_can(p.agency_id, 'manager') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(p.agency_id, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 0148: a proposta à marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if public.prior_approval_gate(p.agency_id, 'offers', 'brand_call_proposal_send', p_proposal) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  select * into c from public.brand_calls where id = p.call_id for update;
  if p.status <> 'draft' or c.status <> 'open' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if c.respond_by < now() then raise exception 'deadline_passed' using errcode = 'P0001'; end if;
  if p.amount_cents is null then raise exception 'amount_required' using errcode = '22023'; end if;
  perform public.value_terms_check(p.value_model, p.amount_cents, p.max_heroes);
  if p.value_model = 'por_heroi' and (select count(*) from public.brand_call_proposal_talents t where t.proposal_id = p.id) > p.max_heroes then
    raise exception 'max_heroes' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.brand_call_proposal_talents t where t.proposal_id = p.id) or jsonb_array_length(p.deliverables) = 0 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- creators que perderam a liberação depois do rascunho: não vão
  if exists (select 1 from public.brand_call_proposal_talents t where t.proposal_id = p.id and not public.talent_brand_card_ok(t.talent_id, p.agency_id)) then
    raise exception 'consent_required' using errcode = 'P0001';
  end if;
  insert into public.brand_call_rounds (proposal_id, call_id, brand_id, agency_id, seq, side, action, amount_cents, value_model, max_heroes, deliverables, deliver_by, note, state, actor_id, actor_label)
  values (p.id, p.call_id, p.brand_id, p.agency_id, 1, 'agency', 'propose', p.amount_cents, p.value_model, p.max_heroes, p.deliverables, p.deliver_by, left(p.note, 500), 'sent', auth.uid(),
          public.actor_label(p.agency_id, null))
  returning id into v_round;
  update public.brand_call_proposals set sent_by = auth.uid() where id = p.id;
  perform public.audit_log('brand_call.proposal_send', 'brand_call', p.call_id::text, null, jsonb_build_object('agency_id', p.agency_id, 'proposal_id', p.id), null,
    public.talent_audit_actor('agency', p.agency_id));
  return public.brand_call_round_apply(v_round);
end $$;

create or replace function public.agency_sponsorship_publish(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.sponsorship_opportunities%rowtype; v_t record;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into o from public.sponsorship_opportunities where id = p_id for update;
  if o.id is null or not public.agency_can(o.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(o.agency_id, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 0148: a oferta de cotas às marcas passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if public.prior_approval_gate(o.agency_id, 'offers', 'sponsorship_publish', p_id) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  if o.status <> 'draft' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  select (t.consent_at is not null and t.consent_revoked_at is null) as consent_ok, c.id as cid, c.status as cstatus, t.archived_at into v_t
  from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id where t.id = o.talent_id;
  if v_t.archived_at is not null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not v_t.consent_ok then raise exception 'consent_required' using errcode = 'P0001'; end if;
  if v_t.cid is not null and v_t.cstatus <> 'active' then raise exception 'hero_inactive' using errcode = 'P0001'; end if;
  if o.respond_by <= now() then raise exception 'invalid_date' using errcode = '22023'; end if;
  update public.sponsorship_opportunities set status = 'open' where id = p_id;
  perform public.sponsorship_sync_event(p_id);
  perform public.audit_log('sponsorship.publish', 'sponsorship', p_id::text, null,
    jsonb_build_object('agency_id', o.agency_id, 'talent_id', o.talent_id), null, public.talent_audit_actor('agency', o.agency_id));
  perform public.sponsorship_notify_audience(p_id);
end $$;

create or replace function public.deliverable_submit_checked(p_deliverable uuid, p_url text, p_document uuid, p_note text, p_checks jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a record; x public.deliverables; v_side text; v_url text := nullif(btrim(coalesce(p_url, '')), ''); v_note text := btrim(coalesce(p_note, '')); v_id uuid; d public.deals%rowtype; v_stage text;
        v_required text[]; v_marked jsonb;
begin
  select * into a from public.deliverable_actor(p_deliverable);
  x := a.o_row; v_side := a.o_side;
  -- 0148: a entrega que vai para a marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if x.brand_id is not null and public.prior_approval_gate(x.agency_id, 'materials', 'deliverable_submit', p_deliverable) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  select d2.stage into v_stage from public.deals d2 where d2.id = x.deal_id;
  if public.deal_stage_index(v_stage) < 10 then raise exception 'invalid_stage' using errcode = 'P0001'; end if;
  if x.status not in ('planned', 'in_production', 'changes_requested') then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if v_url is null and p_document is null then raise exception 'file_missing' using errcode = 'P0001'; end if;
  if v_url is not null and not public.brand_https_url_ok(v_url) then raise exception 'invalid_url' using errcode = '22023'; end if;
  if char_length(v_note) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_checks is not null and jsonb_typeof(p_checks) <> 'array' then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_required := public.brief_check_items(public.deal_brief(x.deal_id), 'talent');
  v_marked := public.brief_checks_marked(v_required, p_checks);
  if v_side = 'talent' and (v_marked is null or jsonb_array_length(v_marked) < cardinality(v_required)) then
    raise exception 'checklist_incomplete' using errcode = '22023';
  end if;
  if p_document is not null and not exists (select 1 from public.documents doc where doc.id = p_document and doc.deal_id = x.deal_id and doc.kind in ('submission', 'media', 'other')
                                            and doc.status = 'ready' and not doc.restricted and (v_side <> 'talent' or doc.share_talent)
                                            and (doc.talent_id is null or doc.talent_id = x.talent_id)) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  update public.deliverables set status = 'submitted', revision = revision + 1, submission_url = v_url, submission_document_id = p_document, submission_note = v_note,
    submitted_at = now(), brand_feedback = '', decided_at = null, decided_by = null, decided_side = null
  where id = p_deliverable returning * into x;
  insert into public.deliverable_versions (agency_id, brand_id, deal_id, deliverable_id, deal_talent_id, talent_id, revision, kind, url, document_id, note, submitted_side, submitted_by, talent_checklist)
  values (x.agency_id, x.brand_id, x.deal_id, x.id, x.deal_talent_id, x.talent_id, x.revision, 'submission', v_url, p_document, v_note, v_side, auth.uid(), v_marked)
  returning id into v_id;
  if p_document is not null then update public.documents set share_brand = true, share_talent = true where id = p_document; end if;
  perform public.task_step_set(x.deal_id, x.talent_id, 7::smallint, 'done');
  select * into d from public.deals where id = x.deal_id;
  perform public.audit_log('deliverable.submit', 'deliverable', p_deliverable::text, null,
    jsonb_build_object('agency_id', x.agency_id, 'revision', x.revision, 'side', v_side, 'checklist', coalesce(jsonb_array_length(v_marked), 0)), nullif(v_note, ''),
    case when v_side = 'talent' then 'creator'::public.actor_type else public.talent_audit_actor('agency', x.agency_id) end);
  perform public.inbox_notify_brand(d.brand_id, false, 'deliverable_submitted', '/marca/campanhas/' || d.request_id::text,
    jsonb_build_object('deal', d.title, 'title', coalesce(nullif(x.title, ''), x.kind), 'revision', x.revision::text), x.agency_id, 'deliverable', x.id, 'submit:' || x.id::text || ':' || x.revision::text);
  if d.owner_id is not null and d.owner_id <> auth.uid() then
    perform public.inbox_notify(d.owner_id, 'deliverable_submitted', '/agencia/negocios/' || d.id::text || '/entregas', jsonb_build_object('deal', d.title, 'title', coalesce(nullif(x.title, ''), x.kind), 'revision', x.revision::text),
      x.agency_id, 'deliverable', x.id, 'submit:' || x.id::text || ':' || x.revision::text || ':owner');
  end if;
  return v_id;
end $$;

create or replace function public.agency_terms_send(p_terms uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.deal_terms%rowtype; d public.deals%rowtype; v_agency uuid; r record; v_to uuid; v_brand text; pl public.deal_payment_plans%rowtype;
begin
  select * into t from public.deal_terms where id = p_terms for update;
  if t.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_agency := public.deal_write_scope(t.deal_id, false);
  if not public.agency_can(v_agency, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- 0148: os termos passam antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if public.prior_approval_gate(v_agency, 'contracts', 'terms_send', p_terms) then raise exception 'approval_required' using errcode = 'P0001'; end if;
  if t.status <> 'draft' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if char_length(btrim(t.summary)) < 20 then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into d from public.deals where id = t.deal_id;
  if d.stage not in ('approved', 'contracting') then raise exception 'invalid_stage' using errcode = 'P0001'; end if;
  -- 0108: condições de pagamento antes de enviar (o Adm define em "Condições de pagamento")
  if d.brand_id is not null then
    select * into pl from public.deal_payment_plans where deal_id = d.id;
    if pl.deal_id is null then raise exception 'payment_terms_required' using errcode = 'P0001'; end if;
    if pl.total_cents < public.deal_payment_fees(d.id, false) then raise exception 'agreed_below_payouts' using errcode = 'P0001'; end if;
  end if;
  update public.deal_terms set status = 'superseded' where deal_id = t.deal_id and status in ('sent', 'accepted');
  update public.deal_terms set status = 'sent', sent_at = now(), sent_by = auth.uid() where id = p_terms;
  if pl.deal_id is not null then
    insert into public.deal_terms_payments (terms_id, deal_id, agency_id, total_cents, plan, payouts, plan_version)
    values (t.id, d.id, d.agency_id, pl.total_cents, pl.plan,
      (select coalesce(jsonb_agg(jsonb_build_object('deal_talent_id', dt.id, 'fee_cents', f.fee_cents) order by dt.created_at), '[]'::jsonb)
       from public.deal_talents dt join public.deal_talent_fees f on f.deal_talent_id = dt.id
       where dt.deal_id = d.id and dt.status in ('proposed', 'contracted')), pl.version)
    on conflict (terms_id) do update set total_cents = excluded.total_cents, plan = excluded.plan, payouts = excluded.payouts, plan_version = excluded.plan_version;
  end if;
  if d.stage = 'approved' then update public.deals set stage = 'contracting', stage_changed_at = now() where id = d.id; end if;
  select b.name into v_brand from public.brands b where b.id = d.brand_id;
  perform public.audit_log('terms.send', 'deal_terms', p_terms::text, jsonb_build_object('agency_id', v_agency, 'status', 'draft'),
    jsonb_build_object('agency_id', v_agency, 'status', 'sent', 'version', t.version, 'payment_plan_version', pl.version), null, public.talent_audit_actor('agency', v_agency));
  perform public.inbox_notify_brand(d.brand_id, true, 'contract_acceptance_requested', '/marca/campanhas/' || d.request_id::text,
    jsonb_build_object('deal', d.title), v_agency, 'proposal', p_terms, 'terms:' || p_terms::text || ':brand');
  for r in select dt.id, dt.talent_id from public.deal_talents dt where dt.deal_id = d.id and dt.status in ('proposed', 'contracted') loop
    v_to := public.talent_user_id(r.talent_id);
    perform public.inbox_notify(v_to, 'contract_acceptance_requested', '/creator/escritorio/oportunidades/' || r.id::text,
      jsonb_build_object('deal', d.title, 'brand', v_brand), v_agency, 'proposal', p_terms, 'terms:' || p_terms::text || ':' || r.id::text);
  end loop;
end $$;

-- 11) Permissões ---------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- o site chama (pessoa logada; cada função confere quem é)
  foreach f in array array['public.prior_approval_request(text, jsonb, text)', 'public.prior_approval_decide(uuid, text, text)',
                           'public.prior_approval_withdraw(uuid, text)', 'public.prior_approvals_queue(text)', 'public.prior_approvals_for(text, uuid)',
                           'public.prior_approval_rules(uuid)', 'public.prior_approval_settings_save(uuid, jsonb)',
                           'public.prior_approvals_pending_count()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- só dentro do banco (e a rotina do servidor)
  foreach f in array array['public.prior_approvals_guard()', 'public.prior_approval_events_guard()', 'public.prior_approval_presidency_ids()',
                           'public.prior_approval_admin_ids()', 'public.prior_approval_role(uuid)', 'public.prior_approval_gate(uuid, text, text, uuid)',
                           'public.prior_approval_resolve(text, jsonb)', 'public.prior_approval_fingerprint(text, jsonb)',
                           'public.prior_approval_summary(text, jsonb)', 'public.prior_approval_mask(jsonb)', 'public.prior_approval_dispatch(text, jsonb)',
                           'public.prior_approval_link(public.prior_approvals, text)', 'public.prior_approval_view(public.prior_approvals, boolean, uuid, text)',
                           'public.prior_approval_escalate_scan()', 'public.prior_approval_close_notices(uuid)',
                           'public.group_project_people(uuid, uuid[], uuid, uuid)', 'public.group_project_notice(uuid, text, uuid, text, jsonb, text, boolean)',
                           'public.group_project_steps_notify()', 'public.group_projects_notify()',
                           'public.group_project_activity(uuid, uuid, uuid, text, text, text)', 'public.group_project_comments_notify()',
                           'public.group_project_files_notify()', 'public.group_project_due_scan()'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
