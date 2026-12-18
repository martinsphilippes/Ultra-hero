-- =============================================================================
-- 0151 — Rotina semanal na agenda da Indústria (Fase 4 do Roadmap Belgos + Groscove v2: item A9 e seção 3)
--   Compromissos recorrentes por dia da semana, com responsável, participantes, formato (presencial, remoto ou híbrido,
--   previsto ou confirmado), local e lembrete. Cada rotina gera as próprias datas na agenda que já existe
--   (calendar_events, 0067/0098) para as próximas 8 semanas; o cron diário da Indústria estende a janela, manda os
--   lembretes (no dia ou na véspera) e avisa os encaminhamentos que vencem. Uma data pode mudar de horário, local ou
--   formato, ou ser cancelada, sem mexer na rotina; quem participa é avisado de toda alteração (sino e push de trabalho).
--   Decisões e encaminhamentos de cada reunião ficam na mesma ata da 0138 (creator_meetings, agora com o tipo
--   "routine", sem Hero) e nos encaminhamentos dela; um encaminhamento vira microetapa do Plano de projetos (0137/0147),
--   já com o responsável da Groscove e o da Belgos, e passa a seguir a situação da microetapa.
--   D10: a rotina de segunda a sexta entra como modelo editável, sem horário nem local (a Groscove confirma; B5).
--   Quem pode: Gestor+ da Indústria cria e muda a rotina; o responsável da rotina e o Gestor+ mudam uma data; qualquer
--   pessoa da equipe vê e registra a ata; levar ao plano segue a regra do plano (Gestor+ da Groscove).
--   Leitura e escrita só pelas funções abaixo (tabela nova sem acesso direto do app).
-- =============================================================================

-- 1) a rotina ----------------------------------------------------------------------------------------------------------------
create table if not exists public.agenda_routines (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null constraint agenda_routines_agency_fk references public.agencies (id) on delete cascade,
  title text not null constraint agenda_routines_title_check check (char_length(btrim(title)) between 2 and 120),
  focus text not null default '' constraint agenda_routines_focus_check check (char_length(focus) <= 1000),
  expected_output text not null default '' constraint agenda_routines_output_check check (char_length(expected_output) <= 500),
  -- 1 = segunda … 7 = domingo (ISO)
  weekday smallint not null constraint agenda_routines_weekday_check check (weekday between 1 and 7),
  -- sem horário: "horário a definir" (D10); a data entra na agenda como dia inteiro
  start_time time constraint agenda_routines_time_check check (start_time is null or extract(second from start_time) = 0),
  duration_min smallint constraint agenda_routines_duration_check check (duration_min is null or duration_min between 15 and 720),
  mode text constraint agenda_routines_mode_check check (mode is null or mode in ('in_person', 'remote', 'hybrid')),
  mode_confirmed boolean not null default false,
  location text not null default '' constraint agenda_routines_location_check check (char_length(location) <= 200),
  owner_id uuid constraint agenda_routines_owner_fk references auth.users (id) on delete set null,
  participant_ids uuid[] not null default '{}' constraint agenda_routines_participants_check check (cardinality(participant_ids) <= 30),
  reminder text not null default 'same_day' constraint agenda_routines_reminder_check check (reminder in ('same_day', 'day_before', 'off')),
  status text not null default 'active' constraint agenda_routines_status_check check (status in ('active', 'paused', 'archived')),
  template_key text constraint agenda_routines_template_check check (template_key is null or template_key ~ '^[a-z_]{2,40}$'),
  created_by uuid constraint agenda_routines_created_by_fk references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid constraint agenda_routines_updated_by_fk references auth.users (id) on delete set null,
  constraint agenda_routines_duration_time_check check (start_time is not null or duration_min is null),
  constraint agenda_routines_mode_confirmed_check check (mode is not null or not mode_confirmed)
);
create unique index if not exists agenda_routines_template_uq on public.agenda_routines (agency_id, template_key) where template_key is not null;
create index if not exists agenda_routines_agency_idx on public.agenda_routines (agency_id, weekday) where status <> 'archived';

alter table public.agenda_routines enable row level security;
revoke all on public.agenda_routines from public, anon, authenticated;
grant all on public.agenda_routines to service_role;

-- 2) as datas da rotina na agenda que já existe -------------------------------------------------------------------------------
alter table public.calendar_events add column if not exists routine_id uuid;
alter table public.calendar_events drop constraint if exists calendar_events_routine_fk;
alter table public.calendar_events add constraint calendar_events_routine_fk foreign key (routine_id) references public.agenda_routines (id) on delete cascade;
alter table public.calendar_events add column if not exists routine_on date;
-- a data foi mudada à parte (horário, local, formato ou cancelamento): a rotina não passa por cima
alter table public.calendar_events add column if not exists routine_custom boolean not null default false;
alter table public.calendar_events add column if not exists meeting_mode text;
alter table public.calendar_events drop constraint if exists calendar_events_meeting_mode_check;
alter table public.calendar_events add constraint calendar_events_meeting_mode_check check (meeting_mode is null or meeting_mode in ('in_person', 'remote', 'hybrid'));
alter table public.calendar_events drop constraint if exists calendar_events_routine_check;
alter table public.calendar_events add constraint calendar_events_routine_check check (
  (routine_id is null and routine_on is null and not routine_custom)
  or (routine_id is not null and routine_on is not null and scope = 'agency' and source = 'system' and kind = 'meeting'
      and deal_id is null and deal_talent_id is null and talent_id is null and brand_id is null and deliverable_id is null
      and not visible_to_brand and not visible_to_talent));
create unique index if not exists calendar_events_routine_uq on public.calendar_events (routine_id, routine_on) where routine_id is not null;
-- 0098 + 0151: na agenda da Indústria tudo segue "publicado", menos a data da rotina, que pode ser cancelada
alter table public.calendar_events drop constraint if exists calendar_events_platform_check;
alter table public.calendar_events add constraint calendar_events_platform_check check (
  case when scope = 'platform' then agency_id is null and kind = 'institutional' and deal_id is null and deal_talent_id is null
         and talent_id is null and brand_id is null and deliverable_id is null and sponsorship_id is null
         and not visible_to_brand and not visible_to_talent and ((status = 'draft') = (published_at is null))
       else agency_id is not null and kind <> 'institutional'
         and (status = 'published' or (status = 'cancelled' and routine_id is not null))
         and territory is null and import_id is null and cardinality(hashtags) = 0 and not highlight and not tentative
         and category is null and collection is null end);

-- 3) a ata da 0138 também para a reunião da rotina (sem Hero) e o encaminhamento ligado ao plano ------------------------------
alter table public.creator_meetings add column if not exists kind text not null default 'creator';
alter table public.creator_meetings alter column talent_id drop not null;
alter table public.creator_meetings drop constraint if exists creator_meetings_kind_check;
alter table public.creator_meetings add constraint creator_meetings_kind_check check (kind in ('creator', 'routine') and ((kind = 'creator') = (talent_id is not null)));
-- uma ata por data da rotina
create unique index if not exists creator_meetings_routine_uq on public.creator_meetings (calendar_event_id) where kind = 'routine';

alter table public.creator_meeting_actions add column if not exists plan_step_id uuid;
alter table public.creator_meeting_actions drop constraint if exists creator_meeting_actions_plan_step_fk;
alter table public.creator_meeting_actions add constraint creator_meeting_actions_plan_step_fk
  foreign key (plan_step_id) references public.group_project_steps (id) on delete set null;
alter table public.creator_meeting_actions add column if not exists planned_at timestamptz;
alter table public.creator_meeting_actions add column if not exists planned_by uuid;
create index if not exists creator_meeting_actions_plan_idx on public.creator_meeting_actions (plan_step_id) where plan_step_id is not null;

-- 4) avisos: tipos novos no sino e no push de trabalho --------------------------------------------------------------------------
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
  'prior_approval_requested', 'prior_approval_escalated', 'prior_approval_decided',
  'group_project_updated', 'group_project_activity', 'group_project_due',
  'deal_negotiation',
  -- 0151
  'routine_added', 'routine_changed', 'routine_reminder', 'routine_action', 'routine_action_due'));
alter table public.inbox_notifications drop constraint if exists inbox_notifications_entity_check;
alter table public.inbox_notifications add constraint inbox_notifications_entity_check check (entity_type is null or entity_type in (
  'agency', 'brand', 'talent', 'request', 'deal', 'deal_talent', 'deliverable', 'task', 'proposal', 'event', 'commercial_date',
  'entry', 'shortlist', 'invoice', 'sponsorship', 'brand_call', 'budget_change', 'payment', 'access_request', 'casting_request',
  'profile_claim', 'onda_request', 'creator_idea', 'group_project', 'creator_meeting', 'account',
  'prior_approval',
  -- 0151
  'agenda_routine'));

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
    'proposal_received', 'proposal_decided', 'brand_call_negotiation', 'sponsorship_negotiation',
    -- 0150: aba Negociação do negócio
    'deal_negotiation',
    -- 0151: rotina semanal (lembrete, alteração, entrada e encaminhamentos)
    'routine_added', 'routine_changed', 'routine_reminder', 'routine_action', 'routine_action_due')
$$;

-- 5) apoio -------------------------------------------------------------------------------------------------------------------
-- fuso da Indústria (o de São Paulo quando o cadastrado não existe)
create or replace function public.agenda_routine_tz(p_agency uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select nullif(btrim(a.timezone), '') into v from public.agencies a where a.id = p_agency;
  if v is null then return 'America/Sao_Paulo'; end if;
  begin
    perform now() at time zone v;
  exception when others then
    return 'America/Sao_Paulo';
  end;
  return v;
end $$;

create or replace function public.agenda_routine_weekday_key(p_weekday int)
returns text language sql immutable set search_path = '' as $$
  select (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[p_weekday]
$$;

-- "HH:MM" (ou vazio = sem horário)
create or replace function public.agenda_routine_time(p text)
returns time language plpgsql immutable set search_path = '' as $$
begin
  if nullif(btrim(coalesce(p, '')), '') is null then return null; end if;
  if btrim(p) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'invalid_input' using errcode = '22023'; end if;
  return btrim(p)::time;
end $$;

-- responsável e participantes que ainda estão na equipe
create or replace function public.agenda_routine_people(p_routine uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array(select distinct x.id
      from public.agenda_routines r, unnest(array_remove(array[r.owner_id], null) || r.participant_ids) as x(id)
     where r.id = p_routine
       and exists (select 1 from public.agency_members m where m.agency_id = r.agency_id and m.user_id = x.id and m.revoked_at is null)), '{}'::uuid[])
$$;

-- parâmetros comuns dos avisos (sem valores, como todo aviso do sino)
create or replace function public.agenda_routine_params(p_routine uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', left(r.title, 80), 'weekday', public.agenda_routine_weekday_key(r.weekday),
    'time', coalesce(to_char(r.start_time, 'HH24:MI'), 'none'), 'scope', 'routine', 'date', 'none')
  from public.agenda_routines r where r.id = p_routine
$$;

-- aviso da rotina para uma pessoa da equipe (quem saiu da Indústria não recebe; quem fez a mudança também não).
-- Com p_collapse, um aviso igual ainda não lido sobe para o topo e conta mais um (sem outro push).
create or replace function public.agenda_routine_notice(p_user uuid, p_kind text, p_routine uuid, p_event uuid, p_params jsonb, p_key text,
  p_collapse boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_agency uuid; v_link text; v_id uuid; v_count int; v_prefix text;
begin
  if p_user is null or p_user is not distinct from auth.uid() then return null; end if;
  select r.agency_id into v_agency from public.agenda_routines r where r.id = p_routine;
  if v_agency is null or not exists (select 1 from public.agency_members m where m.agency_id = v_agency and m.user_id = p_user and m.revoked_at is null) then
    return null;
  end if;
  v_link := '/agencia/agenda/rotina' || coalesce('/' || p_event::text, '');
  v_prefix := p_key || ':' || p_user::text;
  if not p_collapse then
    return public.inbox_notify(p_user, p_kind, v_link, p_params, v_agency, case when p_event is null then 'agenda_routine' else 'event' end,
      coalesce(p_event, p_routine), v_prefix);
  end if;
  select n.id, coalesce((n.params ->> 'count')::int, 1) into v_id, v_count from public.inbox_notifications n
   where n.user_id = p_user and n.read_at is null and n.kind = p_kind and left(n.dedupe_key, char_length(v_prefix) + 1) = v_prefix || ':'
   order by n.created_at desc limit 1 for update;
  if v_id is not null then
    update public.inbox_notifications set params = p_params || jsonb_build_object('count', (v_count + 1)::text), link = v_link, created_at = now()
     where id = v_id;
    return v_id;
  end if;
  return public.inbox_notify(p_user, p_kind, v_link, p_params || jsonb_build_object('count', '1'), v_agency,
    case when p_event is null then 'agenda_routine' else 'event' end, coalesce(p_event, p_routine), v_prefix || ':' || gen_random_uuid()::text);
end $$;

-- gera e acerta as datas da rotina na agenda (hoje + 8 semanas, no fuso da Indústria). Data que deixou de valer (rotina
-- pausada ou encerrada, outro dia da semana) sai, a não ser que já tenha ata; data mudada à parte só acompanha o título.
-- O que já passou não muda.
create or replace function public.agenda_routine_sync(p_routine uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare r public.agenda_routines%rowtype; v_tz text; v_today date; d date; v_start timestamptz; v_end timestamptz; v_all boolean; v_n int := 0;
begin
  select * into r from public.agenda_routines where id = p_routine;
  if r.id is null then return 0; end if;
  v_tz := public.agenda_routine_tz(r.agency_id);
  v_today := (now() at time zone v_tz)::date;
  delete from public.calendar_events e
   where e.routine_id = r.id and e.routine_on >= v_today
     and (r.status <> 'active' or extract(isodow from e.routine_on)::int <> r.weekday)
     and not exists (select 1 from public.creator_meetings m where m.calendar_event_id = e.id and m.kind = 'routine');
  if r.status <> 'active' then return 0; end if;
  for d in select g::date from generate_series(v_today::timestamp, (v_today + 55)::timestamp, interval '1 day') g
           where extract(isodow from g)::int = r.weekday loop
    if r.start_time is null then
      v_all := true; v_start := d::timestamp at time zone v_tz; v_end := (d + 1)::timestamp at time zone v_tz;
    else
      v_all := false; v_start := (d + r.start_time) at time zone v_tz; v_end := v_start + make_interval(mins => coalesce(r.duration_min, 60));
    end if;
    insert into public.calendar_events as e (agency_id, kind, title, description, starts_at, ends_at, all_day, location, source, source_key,
      visible_to_brand, visible_to_talent, timezone, routine_id, routine_on, meeting_mode)
    values (r.agency_id, 'meeting', r.title, r.focus, v_start, v_end, v_all, r.location, 'system', 'routine:' || r.id::text || ':' || to_char(d, 'YYYY-MM-DD'),
      false, false, v_tz, r.id, d, r.mode)
    on conflict (routine_id, routine_on) where routine_id is not null do update
      set title = excluded.title, description = excluded.description,
          starts_at = case when e.routine_custom then e.starts_at else excluded.starts_at end,
          ends_at = case when e.routine_custom then e.ends_at else excluded.ends_at end,
          all_day = case when e.routine_custom then e.all_day else excluded.all_day end,
          location = case when e.routine_custom then e.location else excluded.location end,
          meeting_mode = case when e.routine_custom then e.meeting_mode else excluded.meeting_mode end,
          timezone = excluded.timezone, updated_at = now()
      where (e.title, e.description, e.timezone) is distinct from (excluded.title, excluded.description, excluded.timezone)
         or (not e.routine_custom and (e.starts_at, e.ends_at, e.all_day, e.location, e.meeting_mode)
                                       is distinct from (excluded.starts_at, excluded.ends_at, excluded.all_day, excluded.location, excluded.meeting_mode));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- nome de quem aparece na rotina (o histórico inclui quem já saiu da equipe)
create or replace function public.agenda_routine_person(p_agency uuid, p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_user is null then null else jsonb_build_object('id', p_user,
    'name', coalesce(public.creator_meeting_member_name(p_agency, p_user), ''),
    'active', exists (select 1 from public.agency_members m where m.agency_id = p_agency and m.user_id = p_user and m.revoked_at is null)) end
$$;

-- 6) modelo de segunda a sexta (D10: sem horário nem local; presencial nas segundas e sextas ainda como previsão, B5) ----------
create or replace function public.agenda_routine_template_insert(p_agency uuid, p_actor uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_keys text[] := array['mon_planning', 'tue_execution', 'wed_finance', 'thu_execution', 'fri_materials'];
        i int; it jsonb; v_title text; v_focus text; v_output text; v_id uuid; v_n int := 0;
begin
  if p_agency is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) <> 5 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for i in 1..5 loop
    it := p_items -> (i - 1);
    if jsonb_typeof(it) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_title := btrim(coalesce(it ->> 'title', '')); v_focus := btrim(coalesce(it ->> 'focus', '')); v_output := btrim(coalesce(it ->> 'expected_output', ''));
    if char_length(v_title) not between 2 and 120 or char_length(v_focus) > 1000 or char_length(v_output) > 500 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_id := null;
    insert into public.agenda_routines (agency_id, title, focus, expected_output, weekday, mode, mode_confirmed, template_key, created_by, updated_by)
    values (p_agency, v_title, v_focus, v_output, i, case when i in (1, 5) then 'in_person' end, false, v_keys[i], p_actor, p_actor)
    on conflict (agency_id, template_key) where template_key is not null do nothing
    returning id into v_id;
    if v_id is not null then
      perform public.agenda_routine_sync(v_id);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- Gestor+ cria o modelo na própria Indústria (os textos vêm do site, no idioma de quem cria)
create or replace function public.agenda_routine_template_apply(p_agency uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not public.agency_can(p_agency, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  v_n := public.agenda_routine_template_insert(p_agency, auth.uid(), p_items);
  perform public.audit_log('agenda_routine.template', 'agency', p_agency::text, null, jsonb_build_object('created', v_n), null, 'agency');
  return v_n;
end $$;

-- 7) criar e mudar a rotina (Gestor+) -------------------------------------------------------------------------------------------
create or replace function public.agenda_routine_save(p_agency uuid, p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old public.agenda_routines%rowtype; v public.agenda_routines%rowtype; v_id uuid := p_id; v_uid uuid := auth.uid();
        v_ids uuid[]; v_txt text; v_old_people uuid[] := '{}'::uuid[]; v_new_people uuid[]; v_what text; v_n int := 0;
        v_params jsonb; u uuid;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  if not public.agency_can(p_agency, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from public.agenda_routines r where r.id = v_id and r.agency_id = p_agency for update;
    if v_old.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if v_old.status = 'archived' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v := v_old;
    v_old_people := public.agenda_routine_people(v_old.id);
  else
    if not (p_data ? 'title') or not (p_data ? 'weekday') then raise exception 'invalid_input' using errcode = '22023'; end if;
    if (select count(*) from public.agenda_routines r where r.agency_id = p_agency and r.status <> 'archived') >= 40 then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    v.focus := ''; v.expected_output := ''; v.location := ''; v.participant_ids := '{}'::uuid[]; v.reminder := 'same_day';
    v.mode_confirmed := false;
  end if;

  if p_data ? 'title' then
    v.title := btrim(coalesce(p_data ->> 'title', ''));
    if char_length(v.title) not between 2 and 120 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'focus' then
    v.focus := btrim(coalesce(p_data ->> 'focus', ''));
    if char_length(v.focus) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'expected_output' then
    v.expected_output := btrim(coalesce(p_data ->> 'expected_output', ''));
    if char_length(v.expected_output) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'location' then
    v.location := btrim(coalesce(p_data ->> 'location', ''));
    if char_length(v.location) > 200 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  -- CPF e dados bancários não entram (mesma regra da ata, 0138)
  foreach v_txt in array array[v.title, v.focus, v.expected_output, v.location] loop
    if not public.creator_meeting_text_ok(v_txt) then raise exception 'sensitive_data' using errcode = '22023'; end if;
  end loop;
  if p_data ? 'weekday' then
    begin v.weekday := (p_data ->> 'weekday')::smallint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
    if v.weekday is null or v.weekday not between 1 and 7 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'start_time' then v.start_time := public.agenda_routine_time(p_data ->> 'start_time'); end if;
  if p_data ? 'duration_min' then
    if nullif(p_data ->> 'duration_min', '') is null then v.duration_min := null;
    else
      begin v.duration_min := (p_data ->> 'duration_min')::smallint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v.duration_min not between 15 and 720 then raise exception 'invalid_input' using errcode = '22023'; end if;
    end if;
  end if;
  if v.start_time is null then v.duration_min := null; end if;
  if p_data ? 'mode' then
    v.mode := nullif(p_data ->> 'mode', '');
    if v.mode is not null and v.mode not in ('in_person', 'remote', 'hybrid') then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'mode_confirmed' then
    if jsonb_typeof(p_data -> 'mode_confirmed') <> 'boolean' then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.mode_confirmed := (p_data ->> 'mode_confirmed')::boolean;
  end if;
  if v.mode is null then v.mode_confirmed := false; end if;
  if p_data ? 'reminder' then
    v.reminder := coalesce(p_data ->> 'reminder', '');
    if v.reminder not in ('same_day', 'day_before', 'off') then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'owner_id' then
    if nullif(p_data ->> 'owner_id', '') is null then v.owner_id := null;
    else
      begin v.owner_id := (p_data ->> 'owner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if not exists (select 1 from public.agency_members m where m.agency_id = p_agency and m.user_id = v.owner_id and m.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
  end if;
  if p_data ? 'participant_ids' then
    if jsonb_typeof(p_data -> 'participant_ids') <> 'array' or jsonb_array_length(p_data -> 'participant_ids') > 30 then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    begin
      select coalesce(array_agg(distinct x::uuid), '{}'::uuid[]) into v_ids from jsonb_array_elements_text(p_data -> 'participant_ids') x;
    exception when others then raise exception 'invalid_input' using errcode = '22023';
    end;
    if exists (select 1 from unnest(v_ids) x(id)
               where not exists (select 1 from public.agency_members m where m.agency_id = p_agency and m.user_id = x.id and m.revoked_at is null)) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v.participant_ids := v_ids;
  end if;

  if v_id is null then
    insert into public.agenda_routines (agency_id, title, focus, expected_output, weekday, start_time, duration_min, mode, mode_confirmed, location,
      owner_id, participant_ids, reminder, status, created_by, updated_by)
    values (p_agency, v.title, v.focus, v.expected_output, v.weekday, v.start_time, v.duration_min, v.mode, v.mode_confirmed, v.location,
      v.owner_id, v.participant_ids, v.reminder, 'active', v_uid, v_uid)
    returning id into v_id;
  else
    update public.agenda_routines set title = v.title, focus = v.focus, expected_output = v.expected_output, weekday = v.weekday,
      start_time = v.start_time, duration_min = v.duration_min, mode = v.mode, mode_confirmed = v.mode_confirmed, location = v.location,
      owner_id = v.owner_id, participant_ids = v.participant_ids, reminder = v.reminder, updated_at = now(), updated_by = v_uid
    where id = v_id;
  end if;
  perform public.agenda_routine_sync(v_id);

  -- avisos: quem entrou fica sabendo da rotina; quem já estava, do que mudou no dia, horário, local ou formato; quem saiu, que saiu
  v_new_people := public.agenda_routine_people(v_id);
  v_params := public.agenda_routine_params(v_id);
  foreach u in array v_new_people loop
    if not (u = any (v_old_people)) then
      perform public.agenda_routine_notice(u, 'routine_added', v_id, null, v_params, 'rt_add:' || v_id::text, true);
    end if;
  end loop;
  if p_id is not null then
    if (v.weekday, v.start_time, v.duration_min) is distinct from (v_old.weekday, v_old.start_time, v_old.duration_min) then
      v_what := 'schedule'; v_n := v_n + 1;
    end if;
    if v.location is distinct from v_old.location then v_what := 'place'; v_n := v_n + 1; end if;
    if (v.mode, v.mode_confirmed) is distinct from (v_old.mode, v_old.mode_confirmed) then v_what := 'mode'; v_n := v_n + 1; end if;
    if v_n > 1 then v_what := 'several'; end if;
    if v_what is not null then
      foreach u in array v_new_people loop
        if u = any (v_old_people) then
          perform public.agenda_routine_notice(u, 'routine_changed', v_id, null, v_params || jsonb_build_object('what', v_what), 'rt_chg:' || v_id::text, true);
        end if;
      end loop;
    end if;
    foreach u in array v_old_people loop
      if not (u = any (v_new_people)) then
        perform public.agenda_routine_notice(u, 'routine_changed', v_id, null, v_params || jsonb_build_object('what', 'removed'), 'rt_chg:' || v_id::text, true);
      end if;
    end loop;
  end if;
  perform public.audit_log('agenda_routine.save', 'agenda_routine', v_id::text,
    case when p_id is null then null else jsonb_build_object('weekday', v_old.weekday, 'start_time', v_old.start_time, 'mode', v_old.mode,
      'location', v_old.location, 'owner_id', v_old.owner_id, 'participants', cardinality(v_old.participant_ids)) end,
    jsonb_build_object('agency_id', p_agency, 'weekday', v.weekday, 'start_time', v.start_time, 'mode', v.mode, 'location', v.location,
      'owner_id', v.owner_id, 'participants', cardinality(v.participant_ids), 'reminder', v.reminder), null, 'agency');
  return v_id;
end $$;

-- pausar, retomar ou encerrar (encerrada sai da tela e não volta; o histórico fica)
create or replace function public.agenda_routine_set_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.agenda_routines%rowtype; u uuid;
begin
  select * into r from public.agenda_routines where id = p_id for update;
  if r.id is null or not public.agency_can(r.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(r.agency_id, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('active', 'paused', 'archived') then raise exception 'invalid_input' using errcode = '22023'; end if;
  if r.status = 'archived' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if r.status = p_status then return; end if;
  update public.agenda_routines set status = p_status, updated_at = now(), updated_by = auth.uid() where id = r.id;
  perform public.agenda_routine_sync(r.id);
  foreach u in array public.agenda_routine_people(r.id) loop
    perform public.agenda_routine_notice(u, 'routine_changed', r.id, null,
      public.agenda_routine_params(r.id) || jsonb_build_object('what', case p_status when 'active' then 'resumed' else p_status end),
      'rt_chg:' || r.id::text, true);
  end loop;
  perform public.audit_log('agenda_routine.status', 'agenda_routine', r.id::text, jsonb_build_object('status', r.status),
    jsonb_build_object('status', p_status), null, 'agency');
end $$;

-- 8) uma data da rotina: mudar horário, local ou formato, cancelar, desfazer o cancelamento ou voltar ao padrão --------------------
create or replace function public.agenda_routine_occurrence_save(p_event uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.calendar_events%rowtype; r public.agenda_routines%rowtype; v_tz text; v_today date; v_time time; v_dur int; v_mode text;
        v_loc text; v_what text; v_n int := 0; v_s timestamptz; v_e timestamptz; v_all boolean; v_reason text; u uuid;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into e from public.calendar_events where id = p_event and routine_id is not null for update;
  if e.id is null or not public.agency_can(e.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into r from public.agenda_routines where id = e.routine_id;
  if not (public.agency_can(e.agency_id, 'manager') or r.owner_id = auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  v_tz := public.agenda_routine_tz(e.agency_id);
  v_today := (now() at time zone v_tz)::date;
  -- o que já passou fica como foi; rotina pausada ou encerrada não muda data
  if e.routine_on < v_today or r.status <> 'active' then raise exception 'invalid_state' using errcode = 'P0001'; end if;

  if coalesce(p_data ->> 'reset', '') = 'true' then
    if not e.routine_custom and e.status <> 'cancelled' then return; end if;
    update public.calendar_events set routine_custom = false, status = 'published', cancelled_at = null, cancel_reason = '',
      updated_at = now(), updated_by = auth.uid() where id = e.id;
    perform public.agenda_routine_sync(r.id);
    v_what := 'restored';
  elsif p_data ? 'cancel' then
    if jsonb_typeof(p_data -> 'cancel') <> 'boolean' then raise exception 'invalid_input' using errcode = '22023'; end if;
    if (p_data ->> 'cancel')::boolean then
      if e.status = 'cancelled' then return; end if;
      v_reason := btrim(coalesce(p_data ->> 'reason', ''));
      if char_length(v_reason) > 300 then raise exception 'invalid_input' using errcode = '22023'; end if;
      if not public.creator_meeting_text_ok(v_reason) then raise exception 'sensitive_data' using errcode = '22023'; end if;
      -- o cancelamento não prende a data: desfeito, ela volta a seguir a rotina (a sincronização não mexe no estado)
      update public.calendar_events set status = 'cancelled', cancelled_at = now(), cancel_reason = v_reason,
        updated_at = now(), updated_by = auth.uid() where id = e.id;
      v_what := 'cancelled';
    else
      if e.status <> 'cancelled' then return; end if;
      update public.calendar_events set status = 'published', cancelled_at = null, cancel_reason = '', updated_at = now(), updated_by = auth.uid()
       where id = e.id;
      v_what := 'uncancelled';
    end if;
  else
    if e.status = 'cancelled' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_time := case when p_data ? 'start_time' then public.agenda_routine_time(p_data ->> 'start_time')
                   when e.all_day then null else (e.starts_at at time zone v_tz)::time end;
    if p_data ? 'duration_min' and nullif(p_data ->> 'duration_min', '') is not null then
      begin v_dur := (p_data ->> 'duration_min')::int; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v_dur not between 15 and 720 then raise exception 'invalid_input' using errcode = '22023'; end if;
    elsif not e.all_day then
      v_dur := greatest(15, (extract(epoch from e.ends_at - e.starts_at) / 60)::int);
    end if;
    v_mode := case when p_data ? 'mode' then nullif(p_data ->> 'mode', '') else e.meeting_mode end;
    if v_mode is not null and v_mode not in ('in_person', 'remote', 'hybrid') then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_loc := case when p_data ? 'location' then btrim(coalesce(p_data ->> 'location', '')) else e.location end;
    if char_length(v_loc) > 200 then raise exception 'invalid_input' using errcode = '22023'; end if;
    if not public.creator_meeting_text_ok(v_loc) then raise exception 'sensitive_data' using errcode = '22023'; end if;
    if v_time is null then
      v_all := true; v_s := e.routine_on::timestamp at time zone v_tz; v_e := (e.routine_on + 1)::timestamp at time zone v_tz;
    else
      v_all := false; v_s := (e.routine_on + v_time) at time zone v_tz; v_e := v_s + make_interval(mins => coalesce(v_dur, 60));
    end if;
    if (v_s, v_e, v_all) is distinct from (e.starts_at, e.ends_at, e.all_day) then v_what := 'schedule'; v_n := v_n + 1; end if;
    if v_loc is distinct from e.location then v_what := 'place'; v_n := v_n + 1; end if;
    if v_mode is distinct from e.meeting_mode then v_what := 'mode'; v_n := v_n + 1; end if;
    if v_n = 0 then return; end if;
    if v_n > 1 then v_what := 'several'; end if;
    update public.calendar_events set starts_at = v_s, ends_at = v_e, all_day = v_all, location = v_loc, meeting_mode = v_mode,
      routine_custom = true, updated_at = now(), updated_by = auth.uid() where id = e.id;
  end if;
  foreach u in array public.agenda_routine_people(r.id) loop
    perform public.agenda_routine_notice(u, 'routine_changed', r.id, e.id,
      public.agenda_routine_params(r.id) || jsonb_build_object('scope', 'occurrence', 'what', v_what, 'date', to_char(e.routine_on, 'YYYY-MM-DD')),
      'rt_chg:' || e.id::text, true);
  end loop;
  perform public.audit_log('agenda_routine.occurrence', 'calendar_event', e.id::text,
    jsonb_build_object('starts_at', e.starts_at, 'all_day', e.all_day, 'location', e.location, 'mode', e.meeting_mode, 'status', e.status),
    jsonb_build_object('routine_id', r.id, 'what', v_what), null, 'agency');
end $$;

-- 9) ata da reunião: decisões e encaminhamentos (durante ou depois da reunião; qualquer pessoa da equipe) -------------------------
create or replace function public.agenda_routine_minutes_save(p_event uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.calendar_events%rowtype; r public.agenda_routines%rowtype; m public.creator_meetings%rowtype; v_uid uuid := auth.uid();
        v_tz text; v_today date; v_decisions text; v_actions jsonb; a jsonb; v_aid uuid; v_title text; v_owner uuid; v_due date; v_status text;
        v_pos int := 0; v_keep uuid[] := '{}'::uuid[]; v_old public.creator_meeting_actions%rowtype; v_params jsonb;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into e from public.calendar_events where id = p_event and routine_id is not null;
  if e.id is null or not public.agency_can(e.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into r from public.agenda_routines where id = e.routine_id;
  v_tz := public.agenda_routine_tz(e.agency_id);
  v_today := (now() at time zone v_tz)::date;
  if e.status = 'cancelled' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  -- ata é do dia da reunião em diante
  if e.routine_on > v_today then raise exception 'not_yet' using errcode = 'P0001'; end if;
  if p_data ? 'decisions' then
    v_decisions := btrim(coalesce(p_data ->> 'decisions', ''));
    if char_length(v_decisions) > 4000 then raise exception 'invalid_input' using errcode = '22023'; end if;
    if not public.creator_meeting_text_ok(v_decisions) then raise exception 'sensitive_data' using errcode = '22023'; end if;
  end if;
  v_params := public.agenda_routine_params(r.id) || jsonb_build_object('scope', 'occurrence', 'date', to_char(e.routine_on, 'YYYY-MM-DD'));

  select * into m from public.creator_meetings x where x.calendar_event_id = e.id and x.kind = 'routine' for update;
  if m.id is null then
    insert into public.creator_meetings (agency_id, talent_id, kind, held_at, mode, notes, status, finalized_at, finalized_by, calendar_event_id,
                                         created_by, updated_by)
    values (e.agency_id, null, 'routine', e.starts_at, case when e.meeting_mode = 'remote' then 'online' else 'in_person' end,
            jsonb_build_object('decisions', coalesce(v_decisions, '')), 'final', now(), v_uid, e.id, v_uid, v_uid)
    returning * into m;
  else
    update public.creator_meetings
       set notes = case when p_data ? 'decisions' then jsonb_build_object('decisions', v_decisions) else notes end,
           updated_at = now(), updated_by = v_uid
     where id = m.id;
  end if;

  if p_data ? 'actions' then
    v_actions := p_data -> 'actions';
    if jsonb_typeof(v_actions) <> 'array' or jsonb_array_length(v_actions) > 20 then raise exception 'invalid_input' using errcode = '22023'; end if;
    -- a reordenação troca posições dentro da mesma chamada (como na 0107): confere a ordem só no fim
    set constraints public.creator_meeting_actions_position_unique deferred;
    for a in select x from jsonb_array_elements(v_actions) x loop
      if jsonb_typeof(a) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
      v_pos := v_pos + 1;
      v_title := btrim(coalesce(a ->> 'title', ''));
      if char_length(v_title) not between 2 and 200 then raise exception 'invalid_input' using errcode = '22023'; end if;
      if not public.creator_meeting_text_ok(v_title) then raise exception 'sensitive_data' using errcode = '22023'; end if;
      begin
        v_owner := nullif(btrim(coalesce(a ->> 'owner_id', '')), '')::uuid;
        v_due := nullif(btrim(coalesce(a ->> 'due_on', '')), '')::date;
        v_aid := nullif(btrim(coalesce(a ->> 'id', '')), '')::uuid;
      exception when others then raise exception 'invalid_input' using errcode = '22023';
      end;
      v_status := coalesce(nullif(a ->> 'status', ''), 'pending');
      if v_status not in ('pending', 'done') then raise exception 'invalid_input' using errcode = '22023'; end if;
      v_old := null;
      if v_aid is not null then
        select * into v_old from public.creator_meeting_actions x where x.id = v_aid and x.meeting_id = m.id;
        if v_old.id is null or v_aid = any (v_keep) then raise exception 'invalid_input' using errcode = '22023'; end if;
        -- levado ao plano: responsável, prazo e situação seguem a microetapa
        if v_old.plan_step_id is not null then v_status := v_old.status; v_owner := v_old.owner_id; v_due := v_old.due_on; end if;
      end if;
      -- responsável novo é da equipe; o que já estava fica, mesmo que a pessoa tenha saído (a tela mostra)
      if v_owner is not null and v_owner is distinct from v_old.owner_id
         and not exists (select 1 from public.agency_members mm where mm.agency_id = e.agency_id and mm.user_id = v_owner and mm.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      if v_aid is not null then
        update public.creator_meeting_actions set position = v_pos, title = v_title, owner_id = v_owner, due_on = v_due, status = v_status,
          done_at = case when v_status = 'done' then coalesce(done_at, now()) end,
          done_by = case when v_status = 'done' then coalesce(done_by, v_uid) end, updated_at = now()
        where id = v_aid;
      else
        insert into public.creator_meeting_actions (meeting_id, position, title, owner_kind, owner_id, due_on, status, done_at, done_by)
        values (m.id, v_pos, v_title, 'team', v_owner, v_due, v_status, case when v_status = 'done' then now() end, case when v_status = 'done' then v_uid end)
        returning id into v_aid;
      end if;
      v_keep := v_keep || v_aid;
      -- quem ficou com o encaminhamento (novo ou trocado) é avisado uma vez
      if v_owner is not null and v_status = 'pending' and (v_old.id is null or v_old.owner_id is distinct from v_owner) then
        perform public.agenda_routine_notice(v_owner, 'routine_action', r.id, e.id,
          v_params || jsonb_build_object('action', left(v_title, 120), 'due', coalesce(to_char(v_due, 'YYYY-MM-DD'), 'none')),
          'rt_act:' || v_aid::text, false);
      end if;
    end loop;
    -- o que foi ao plano não sai da ata (é a origem da microetapa)
    if exists (select 1 from public.creator_meeting_actions x where x.meeting_id = m.id and x.plan_step_id is not null and not (x.id = any (v_keep))) then
      raise exception 'linked_to_plan' using errcode = 'P0001';
    end if;
    delete from public.creator_meeting_actions x where x.meeting_id = m.id and not (x.id = any (v_keep));
    set constraints public.creator_meeting_actions_position_unique immediate;
  end if;
  perform public.audit_log('agenda_routine.minutes', 'creator_meeting', m.id::text, null,
    jsonb_build_object('event_id', e.id, 'routine_id', r.id, 'actions', case when p_data ? 'actions' then v_pos end), null, 'agency');
  return m.id;
end $$;

-- marcar o encaminhamento como feito ou não (o que foi ao plano segue a microetapa)
create or replace function public.agenda_routine_action_set(p_action uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.creator_meeting_actions%rowtype; v_agency uuid;
begin
  select a.* into x from public.creator_meeting_actions a join public.creator_meetings m on m.id = a.meeting_id and m.kind = 'routine' where a.id = p_action;
  if x.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select m.agency_id into v_agency from public.creator_meetings m where m.id = x.meeting_id;
  if not public.agency_can(v_agency, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_status is null or p_status not in ('pending', 'done') then raise exception 'invalid_input' using errcode = '22023'; end if;
  if x.plan_step_id is not null then raise exception 'linked_to_plan' using errcode = 'P0001'; end if;
  update public.creator_meeting_actions
     set status = p_status, done_at = case when p_status = 'done' then coalesce(done_at, now()) end,
         done_by = case when p_status = 'done' then coalesce(done_by, auth.uid()) end, updated_at = now()
   where id = x.id;
  perform public.audit_log('agenda_routine.action_set', 'creator_meeting_action', x.id::text, jsonb_build_object('status', x.status),
    jsonb_build_object('status', p_status), null, 'agency');
end $$;

-- levar o encaminhamento ao Plano de projetos: a microetapa escolhida fica com os responsáveis (Groscove e Belgos) e o prazo; o
-- comentário (texto montado pelo site, no idioma de quem leva) registra a origem. Mesma regra do plano: Gestor+ da Groscove.
create or replace function public.agenda_routine_action_to_plan(p_action uuid, p_step uuid, p_data jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare x public.creator_meeting_actions%rowtype; m public.creator_meetings%rowtype; s public.group_project_steps%rowtype; g public.group_projects%rowtype;
        v_payload jsonb := '{}'::jsonb; v_note text := btrim(coalesce(p_note, ''));
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into x from public.creator_meeting_actions where id = p_action for update;
  if x.id is not null then select * into m from public.creator_meetings where id = x.meeting_id and kind = 'routine'; end if;
  if m.id is null or not public.agency_can(m.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if m.agency_id is distinct from public.groscove_agency_id() or not public.group_project_can_edit() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select st.* into s from public.group_project_steps st join public.group_projects p on p.id = st.project_id
   where st.id = p_step and p.agency_id = m.agency_id;
  if s.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if char_length(v_note) > 2000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if not public.creator_meeting_text_ok(v_note) then raise exception 'sensitive_data' using errcode = '22023'; end if;
  -- responsáveis e prazo: o que veio; sem isso, o do encaminhamento (o resto da microetapa fica como está)
  if p_data ? 'owner_id' then v_payload := v_payload || jsonb_build_object('owner_id', p_data -> 'owner_id');
  elsif x.owner_id is not null then v_payload := v_payload || jsonb_build_object('owner_id', x.owner_id); end if;
  if p_data ? 'due_on' then v_payload := v_payload || jsonb_build_object('due_on', p_data -> 'due_on');
  elsif x.due_on is not null then v_payload := v_payload || jsonb_build_object('due_on', to_char(x.due_on, 'YYYY-MM-DD')); end if;
  if p_data ? 'partner_id' then v_payload := v_payload || jsonb_build_object('partner_id', p_data -> 'partner_id'); end if;
  if p_data ? 'partner_owner_id' then v_payload := v_payload || jsonb_build_object('partner_owner_id', p_data -> 'partner_owner_id'); end if;
  if v_payload <> '{}'::jsonb then perform public.group_project_step_save(s.id, v_payload); end if;
  if v_note <> '' then perform public.group_project_comment_add(s.project_id, s.id, v_note, false); end if;
  select * into s from public.group_project_steps where id = s.id;
  select * into g from public.group_projects where id = s.project_id;
  update public.creator_meeting_actions
     set plan_step_id = s.id, planned_at = now(), planned_by = auth.uid(), owner_id = coalesce(s.owner_id, owner_id), due_on = coalesce(s.due_on, due_on),
         status = case when s.status = 'done' then 'done' else 'pending' end,
         done_at = case when s.status = 'done' then coalesce(done_at, now()) end,
         done_by = case when s.status = 'done' then coalesce(done_by, auth.uid()) end, updated_at = now()
   where id = x.id;
  perform public.audit_log('agenda_routine.action_to_plan', 'creator_meeting_action', x.id::text, jsonb_build_object('plan_step_id', x.plan_step_id),
    jsonb_build_object('plan_step_id', s.id, 'project_id', g.id) || (v_payload - 'due_on'), null, 'agency');
  return jsonb_build_object('project_number', g.number, 'stage', s.stage, 'position', s.position);
end $$;

-- a microetapa concluída (ou reaberta) leva junto o encaminhamento que veio da rotina
create or replace function public.agenda_routine_plan_step_follow()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  update public.creator_meeting_actions
     set status = case when new.status = 'done' then 'done' else 'pending' end,
         done_at = case when new.status = 'done' then coalesce(done_at, now()) end,
         done_by = case when new.status = 'done' then coalesce(done_by, new.updated_by) end, updated_at = now()
   where plan_step_id = new.id and status is distinct from (case when new.status = 'done' then 'done' else 'pending' end);
  return null;
end $$;
drop trigger if exists trg_agenda_routine_plan_step_follow on public.group_project_steps;
create trigger trg_agenda_routine_plan_step_follow after update of status on public.group_project_steps
  for each row execute function public.agenda_routine_plan_step_follow();

-- 10) leituras da equipe ----------------------------------------------------------------------------------------------------------
-- encaminhamento da rotina como a tela mostra (situação efetiva: a da microetapa quando foi ao plano)
create or replace function public.agenda_routine_action_json(p_action uuid, p_today date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', x.id, 'title', x.title, 'owner', public.agenda_routine_person(m.agency_id, coalesce(s.owner_id, x.owner_id)),
    'due_on', coalesce(s.due_on, x.due_on), 'status', case when s.id is null then x.status when s.status = 'done' then 'done' when s.status = 'doing' then 'doing' else 'pending' end,
    'late', coalesce((case when s.id is null then x.status <> 'done' else s.status <> 'done' end) and coalesce(s.due_on, x.due_on) < p_today, false),
    'event_id', e.id, 'on', e.routine_on, 'routine_id', e.routine_id, 'routine', coalesce(ro.title, e.title), 'position', x.position,
    'plan', case when s.id is not null then jsonb_build_object('step_id', s.id, 'project_number', g.number, 'project', g.name, 'stage', s.stage,
      'position', s.position, 'step', s.title, 'status', s.status, 'partner', (select pp.name from public.group_project_partners pp where pp.id = coalesce(s.partner_id, g.partner_id)),
      'partner_owner', case when s.partner_owner_id is not null then public.group_project_person(s.partner_owner_id, false) ->> 'name' end) end)
  from public.creator_meeting_actions x
  join public.creator_meetings m on m.id = x.meeting_id and m.kind = 'routine'
  join public.calendar_events e on e.id = m.calendar_event_id
  left join public.agenda_routines ro on ro.id = e.routine_id
  left join public.group_project_steps s on s.id = x.plan_step_id
  left join public.group_projects g on g.id = s.project_id
  where x.id = p_action
$$;

-- semana da rotina: as rotinas com as datas da semana, o trabalho que saiu das reuniões dela e as pendências de antes
create or replace function public.agenda_routine_week(p_agency uuid, p_week date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_tz text; v_today date; v_mon date; v_sun date; v_work jsonb; v_backlog jsonb;
begin
  if not public.agency_can(p_agency, 'staff') then raise exception 'forbidden' using errcode = '42501'; end if;
  v_tz := public.agenda_routine_tz(p_agency);
  v_today := (now() at time zone v_tz)::date;
  v_mon := coalesce(p_week, v_today);
  v_mon := v_mon - (extract(isodow from v_mon)::int - 1);
  v_sun := v_mon + 6;
  select coalesce(jsonb_agg(public.agenda_routine_action_json(x.id, v_today) order by e.routine_on, e.starts_at, x.position), '[]'::jsonb) into v_work
    from public.creator_meeting_actions x
    join public.creator_meetings m on m.id = x.meeting_id and m.kind = 'routine' and m.agency_id = p_agency
    join public.calendar_events e on e.id = m.calendar_event_id
   where e.routine_on between v_mon and v_sun;
  select coalesce(jsonb_agg(q.item order by q.due nulls last, q.on_date), '[]'::jsonb) into v_backlog from (
    select public.agenda_routine_action_json(x.id, v_today) as item, coalesce(s.due_on, x.due_on) as due, e.routine_on as on_date
      from public.creator_meeting_actions x
      join public.creator_meetings m on m.id = x.meeting_id and m.kind = 'routine' and m.agency_id = p_agency
      join public.calendar_events e on e.id = m.calendar_event_id
      left join public.group_project_steps s on s.id = x.plan_step_id
     where e.routine_on < v_mon and (case when s.id is null then x.status <> 'done' else s.status <> 'done' end)
     order by coalesce(s.due_on, x.due_on) nulls last, e.routine_on limit 50) q;
  return jsonb_build_object(
    'today', v_today, 'week', v_mon, 'timezone', v_tz,
    'can_edit', public.agency_can(p_agency, 'manager'), 'plan', p_agency = public.groscove_agency_id(),
    'routines', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'focus', r.focus, 'expected_output', r.expected_output,
        'weekday', r.weekday, 'start_time', to_char(r.start_time, 'HH24:MI'), 'duration_min', r.duration_min, 'mode', r.mode,
        'mode_confirmed', r.mode_confirmed, 'location', r.location, 'owner', public.agenda_routine_person(r.agency_id, r.owner_id),
        'participants', coalesce((select jsonb_agg(public.agenda_routine_person(r.agency_id, p.id) order by p.o) from unnest(r.participant_ids) with ordinality as p(id, o)), '[]'::jsonb),
        'reminder', r.reminder, 'status', r.status, 'template_key', r.template_key,
        'occurrences', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'on', e.routine_on, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
            'all_day', e.all_day, 'status', e.status, 'cancel_reason', e.cancel_reason, 'custom', e.routine_custom, 'mode', e.meeting_mode,
            'location', e.location,
            'minutes', (select jsonb_build_object('id', m.id, 'decisions', char_length(coalesce(m.notes ->> 'decisions', '')) > 0,
                'actions_total', (select count(*) from public.creator_meeting_actions x where x.meeting_id = m.id),
                'actions_done', (select count(*) from public.creator_meeting_actions x left join public.group_project_steps s on s.id = x.plan_step_id
                                  where x.meeting_id = m.id and (case when s.id is null then x.status = 'done' else s.status = 'done' end)))
              from public.creator_meetings m where m.calendar_event_id = e.id and m.kind = 'routine')) order by e.routine_on)
          from public.calendar_events e where e.routine_id = r.id and e.routine_on between v_mon and v_sun), '[]'::jsonb))
        order by r.weekday, r.start_time nulls last, r.created_at)
      from public.agenda_routines r where r.agency_id = p_agency and r.status <> 'archived'), '[]'::jsonb),
    'work', v_work,
    'counts', jsonb_build_object('planned', jsonb_array_length(v_work),
      'done', (select count(*) from jsonb_array_elements(v_work) w where w ->> 'status' = 'done'),
      'pending', (select count(*) from jsonb_array_elements(v_work) w where w ->> 'status' <> 'done'),
      'late', (select count(*) from jsonb_array_elements(v_work) w where (w ->> 'late')::boolean)),
    'backlog', v_backlog,
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', coalesce(nullif(btrim(m.display_name), ''), u.email::text), 'role', m.role)
        order by coalesce(nullif(btrim(m.display_name), ''), u.email::text))
      from public.agency_members m join auth.users u on u.id = m.user_id where m.agency_id = p_agency and m.revoked_at is null), '[]'::jsonb));
end $$;

-- uma data da rotina com a ata (decisões e encaminhamentos)
create or replace function public.agenda_routine_occurrence_get(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare e public.calendar_events%rowtype; r public.agenda_routines%rowtype; m public.creator_meetings%rowtype; v_tz text; v_today date;
begin
  select * into e from public.calendar_events where id = p_event and routine_id is not null;
  if e.id is null or not public.agency_can(e.agency_id, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into r from public.agenda_routines where id = e.routine_id;
  select * into m from public.creator_meetings x where x.calendar_event_id = e.id and x.kind = 'routine';
  v_tz := public.agenda_routine_tz(e.agency_id);
  v_today := (now() at time zone v_tz)::date;
  return jsonb_build_object(
    'id', e.id, 'on', e.routine_on, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'all_day', e.all_day, 'status', e.status,
    'cancel_reason', e.cancel_reason, 'custom', e.routine_custom, 'mode', e.meeting_mode, 'location', e.location, 'timezone', v_tz, 'today', v_today,
    'routine', jsonb_build_object('id', r.id, 'title', r.title, 'focus', r.focus, 'expected_output', r.expected_output, 'weekday', r.weekday,
      'start_time', to_char(r.start_time, 'HH24:MI'), 'duration_min', r.duration_min, 'mode', r.mode, 'mode_confirmed', r.mode_confirmed,
      'location', r.location, 'owner', public.agenda_routine_person(r.agency_id, r.owner_id),
      'participants', coalesce((select jsonb_agg(public.agenda_routine_person(r.agency_id, p.id) order by p.o) from unnest(r.participant_ids) with ordinality as p(id, o)), '[]'::jsonb),
      'reminder', r.reminder, 'status', r.status),
    'prev_id', (select x.id from public.calendar_events x where x.routine_id = r.id and x.routine_on < e.routine_on order by x.routine_on desc limit 1),
    'next_id', (select x.id from public.calendar_events x where x.routine_id = r.id and x.routine_on > e.routine_on order by x.routine_on limit 1),
    'minutes', case when m.id is null then null else jsonb_build_object('id', m.id, 'decisions', coalesce(m.notes ->> 'decisions', ''),
      'updated_at', m.updated_at, 'updated_by', public.agenda_routine_person(m.agency_id, m.updated_by),
      'actions', coalesce((select jsonb_agg(public.agenda_routine_action_json(x.id, v_today) order by x.position)
        from public.creator_meeting_actions x where x.meeting_id = m.id), '[]'::jsonb)) end,
    'can_edit', (public.agency_can(e.agency_id, 'manager') or r.owner_id = auth.uid()) and e.routine_on >= v_today and r.status = 'active',
    'can_record', e.status <> 'cancelled' and e.routine_on <= v_today,
    'can_plan', e.agency_id = public.groscove_agency_id() and public.group_project_can_edit(),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', mm.user_id, 'name', coalesce(nullif(btrim(mm.display_name), ''), u.email::text), 'role', mm.role)
        order by coalesce(nullif(btrim(mm.display_name), ''), u.email::text))
      from public.agency_members mm join auth.users u on u.id = mm.user_id where mm.agency_id = e.agency_id and mm.revoked_at is null), '[]'::jsonb));
end $$;

-- 11) cron diário da Indústria: estende as datas, manda os lembretes e avisa os encaminhamentos que vencem --------------------------
create or replace function public.agenda_routine_scan()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; e record; x record; u uuid; v_tz text; v_today date; v_state text; v_synced int := 0; v_rem int := 0; v_due int := 0;
begin
  for r in select id from public.agenda_routines where status = 'active' loop
    perform public.agenda_routine_sync(r.id);
    v_synced := v_synced + 1;
  end loop;
  -- lembrete: no dia (de manhã, quando o cron passa) ou na véspera; um por data e pessoa
  -- formato "previsto": o da rotina, ainda não confirmado (ex.: sexta presencial até a Groscove confirmar; B5)
  for e in select ev.id, ev.routine_id, ev.agency_id, ev.routine_on, ev.all_day, ev.starts_at, ev.meeting_mode, ev.location, ro.reminder, ro.title,
                  (ev.meeting_mode is not null and not ro.mode_confirmed and ev.meeting_mode is not distinct from ro.mode) as tentative
             from public.calendar_events ev join public.agenda_routines ro on ro.id = ev.routine_id
            where ev.status = 'published' and ro.status = 'active' and ro.reminder <> 'off'
              and ev.routine_on between current_date - 1 and current_date + 2 loop
    v_tz := public.agenda_routine_tz(e.agency_id);
    v_today := (now() at time zone v_tz)::date;
    if (e.reminder = 'same_day' and e.routine_on = v_today) or (e.reminder = 'day_before' and e.routine_on = v_today + 1) then
      foreach u in array public.agenda_routine_people(e.routine_id) loop
        if public.agenda_routine_notice(u, 'routine_reminder', e.routine_id, e.id,
             public.agenda_routine_params(e.routine_id) || jsonb_build_object('scope', 'occurrence', 'date', to_char(e.routine_on, 'YYYY-MM-DD'),
               'when', case when e.routine_on = v_today then 'today' else 'tomorrow' end,
               'time', case when e.all_day then 'none' else to_char(e.starts_at at time zone v_tz, 'HH24:MI') end,
               'mode', coalesce(e.meeting_mode, 'none'), 'tentative', case when e.tentative then 'yes' else 'no' end,
               'location', coalesce(nullif(left(e.location, 80), ''), 'none')),
             'rt_rem:' || e.id::text, false) is not null then
          v_rem := v_rem + 1;
        end if;
      end loop;
    end if;
  end loop;
  -- encaminhamento fora do plano, com responsável e prazo: vence hoje e atrasado (um aviso de cada por prazo)
  for x in select a.id, a.title, a.owner_id, a.due_on, ev.id as event_id, ev.routine_id, ev.agency_id, ev.routine_on
             from public.creator_meeting_actions a
             join public.creator_meetings m on m.id = a.meeting_id and m.kind = 'routine'
             join public.calendar_events ev on ev.id = m.calendar_event_id and ev.routine_id is not null
            where a.status = 'pending' and a.plan_step_id is null and a.owner_id is not null and a.due_on is not null
              and a.due_on <= current_date + 1 loop
    v_tz := public.agenda_routine_tz(x.agency_id);
    v_today := (now() at time zone v_tz)::date;
    v_state := case when x.due_on = v_today then 'today' when x.due_on < v_today then 'overdue' end;
    if v_state is null then continue; end if;
    if public.agenda_routine_notice(x.owner_id, 'routine_action_due', x.routine_id, x.event_id,
         public.agenda_routine_params(x.routine_id) || jsonb_build_object('scope', 'occurrence', 'date', to_char(x.routine_on, 'YYYY-MM-DD'),
           'action', left(x.title, 120), 'due', to_char(x.due_on, 'YYYY-MM-DD'), 'state', v_state),
         'rt_due:' || x.id::text || ':' || to_char(x.due_on, 'YYYY-MM-DD') || ':' || v_state, false) is not null then
      v_due := v_due + 1;
    end if;
  end loop;
  return jsonb_build_object('synced', v_synced, 'reminders', v_rem, 'due', v_due);
end $$;

-- 12) feed .ics: a data cancelada da rotina vai com STATUS:CANCELLED (mesmo corpo da 0098 + o estado dos eventos da agenda) --------
create or replace function public.calendar_feed_resolve(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.calendar_feeds%rowtype; out jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into f from public.calendar_feeds where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if f.id is null or f.revoked_at is not null then return null; end if;
  update public.calendar_feeds set last_fetched_at = now(), fetch_count = fetch_count + 1 where id = f.id;
  select coalesce(jsonb_agg(s.ev order by (s.ev ->> 'starts_at')::timestamptz), '[]'::jsonb) into out from (
    select jsonb_build_object('id', e.id, 'kind', e.kind, 'title', e.title, 'subtitle', e.subtitle, 'description', e.description,
             'starts_at', e.starts_at, 'ends_at', e.ends_at, 'all_day', e.all_day, 'location', e.location, 'updated_at', e.updated_at,
             'deal_id', e.deal_id, 'brand', (select b.name from public.brands b where b.id = e.brand_id),
             -- 0151
             'status', e.status) as ev
    from public.calendar_events_for_user(f.user_id) e
    where e.starts_at >= now() - interval '90 days' and e.starts_at <= now() + interval '366 days'
    union all
    -- 0094: compromissos do Hero (titular e equipe); o contratante vai no lugar da marca e o checklist na descrição
    select jsonb_build_object('id', h.id, 'kind', 'hero_' || h.kind, 'title', h.title, 'subtitle', null,
             'description', nullif(btrim(h.notes || case when jsonb_array_length(h.checklist) > 0 then E'\n' || (
                 select string_agg((case when (i ->> 'done')::boolean then '[x] ' else '[ ] ' end) || (i ->> 'text'), E'\n')
                 from jsonb_array_elements(h.checklist) i) else '' end), ''),
             'starts_at', h.starts_at, 'ends_at', h.ends_at, 'all_day', h.all_day, 'location', h.location, 'updated_at', h.updated_at,
             'deal_id', null, 'brand', nullif(h.client, '')) as ev
    from public.hero_events h
    join public.creator_team_members m on m.creator_profile_id = h.creator_profile_id and m.user_id = f.user_id and m.status = 'active'
    join public.creator_profiles c on c.id = h.creator_profile_id and c.status <> 'suspended'
    where h.starts_at >= now() - interval '90 days' and h.starts_at <= now() + interval '366 days'
    union all
    -- 0094: datas de serviço (dia inteiro, sem valor); o que já tem compromisso vinculado não repete
    select jsonb_build_object('id', s.id, 'kind', 'hero_service', 'title', s.title, 'subtitle', null, 'description', null,
             'starts_at', (s.service_on::timestamp at time zone 'America/Sao_Paulo'),
             'ends_at', ((s.service_on + 1)::timestamp at time zone 'America/Sao_Paulo'), 'all_day', true, 'location', '',
             'updated_at', s.updated_at, 'deal_id', null, 'brand', nullif(s.client, '')) as ev
    from public.hero_services s
    join public.creator_team_members m on m.creator_profile_id = s.creator_profile_id and m.user_id = f.user_id and m.status = 'active'
    join public.creator_profiles c on c.id = s.creator_profile_id and c.status <> 'suspended'
    where s.status <> 'cancelled'
      and s.service_on between (current_date - 90) and (current_date + 366)
      and not exists (select 1 from public.hero_events h2 where h2.service_id = s.id)
    union all
    -- 0098: Calendário Groscove (o que a pessoa vê na agenda: publicado ou cancelado, já no ar); hashtags na descrição
    select jsonb_build_object('id', e.id, 'kind', 'institutional', 'title', e.title, 'subtitle', 'Calendário Groscove',
             'description', nullif(btrim(e.description || case when cardinality(e.hashtags) > 0 then E'\n' || (select string_agg('#' || h, ' ') from unnest(e.hashtags) h) else '' end), ''),
             'starts_at', e.starts_at, 'ends_at', e.ends_at, 'all_day', e.all_day, 'location', e.location, 'updated_at', e.updated_at,
             'deal_id', null, 'brand', null, 'status', e.status) as ev
    from public.calendar_events e
    where e.scope = 'platform' and e.status <> 'draft' and e.published_at <= now() and public.platform_calendar_reader_for(f.user_id)
      and e.starts_at >= now() - interval '90 days' and e.starts_at <= now() + interval '366 days'
  ) s;
  return jsonb_build_object('user_id', f.user_id, 'events', out);
end $$;
revoke execute on function public.calendar_feed_resolve(text) from public, anon, authenticated;
grant execute on function public.calendar_feed_resolve(text) to service_role;

-- 13) a rotina da Groscove (D10): o modelo de segunda a sexta, sem horário nem local, para a equipe completar ----------------------
do $$
declare v_g uuid := public.groscove_agency_id();
begin
  if v_g is null or exists (select 1 from public.agenda_routines r where r.agency_id = v_g) then return; end if;
  perform public.agenda_routine_template_insert(v_g, null, jsonb_build_array(
    jsonb_build_object('title', 'Planejamento geral',
      'focus', 'Revisar prioridades, definir entregas da semana, organizar tarefas e encaminhar/subir as tarefas para a Belgos.',
      'expected_output', 'Planejamento semanal e tarefas atribuídas.'),
    jsonb_build_object('title', 'Execução individual',
      'focus', 'Resolver tarefas específicas, acompanhar pendências e fazer alinhamentos entre responsáveis.',
      'expected_output', 'Acompanhamento de execução e atualização de status.'),
    jsonb_build_object('title', 'Financeiro e contratos',
      'focus', 'Contas a pagar, contas a receber, fluxo de dinheiro e assuntos contratuais.',
      'expected_output', 'Revisão financeira e encaminhamentos/pendências de contratos.'),
    jsonb_build_object('title', 'Execução individual',
      'focus', 'Continuidade das tarefas, resolução de pendências e acompanhamento de responsáveis e prazos.',
      'expected_output', 'Atualização do andamento e remoção de bloqueios.'),
    jsonb_build_object('title', 'Força-tarefa de materiais para marcas',
      'focus', 'Preparar, revisar, aprovar e disparar materiais para as marcas; concluir entregas pendentes.',
      'expected_output', 'Materiais enviados e entregas registradas.')));
end $$;

-- 14) permissões --------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- só dentro do banco (e o cron, pelo service role)
  foreach f in array array['public.agenda_routine_tz(uuid)', 'public.agenda_routine_people(uuid)', 'public.agenda_routine_params(uuid)',
                           'public.agenda_routine_notice(uuid, text, uuid, uuid, jsonb, text, boolean)', 'public.agenda_routine_sync(uuid)',
                           'public.agenda_routine_person(uuid, uuid)', 'public.agenda_routine_template_insert(uuid, uuid, jsonb)',
                           'public.agenda_routine_action_json(uuid, date)', 'public.agenda_routine_scan()',
                           'public.agenda_routine_plan_step_follow()', 'public.inbox_kind_work_pushes(text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- regras sem dados e o que as telas chamam
  foreach f in array array['public.agenda_routine_weekday_key(int)', 'public.agenda_routine_time(text)',
                           'public.agenda_routine_template_apply(uuid, jsonb)', 'public.agenda_routine_save(uuid, uuid, jsonb)',
                           'public.agenda_routine_set_status(uuid, text)', 'public.agenda_routine_occurrence_save(uuid, jsonb)',
                           'public.agenda_routine_minutes_save(uuid, jsonb)', 'public.agenda_routine_action_set(uuid, text)',
                           'public.agenda_routine_action_to_plan(uuid, uuid, jsonb, text)', 'public.agenda_routine_week(uuid, date)',
                           'public.agenda_routine_occurrence_get(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
