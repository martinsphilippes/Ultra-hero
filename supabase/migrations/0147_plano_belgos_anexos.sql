-- =============================================================================
-- 0147 — Plano de projetos com a Belgos (Roadmap Belgos + Groscove v2, Fase 1: A2, A3 e A4)
--
--   A2 · Projeto e microetapa com um responsável da Groscove e um da organização parceira (a Belgos) ao mesmo tempo,
--        identificados pela organização, numa linha só (sem registro duplicado). Organização parceira é leve: não é
--        Indústria nem marca, não ganha perfil de negócio e não vê nada além do plano (como o staff externo da 0110).
--        • A Groscove (Adm ou admin geral) cadastra a organização e as pessoas dela pelo e-mail de uma conta que já
--          existe. Uma pessoa ativa fica numa organização só; quem é da equipe Groscove não entra como parceira.
--        • A parceira vê só os projetos em que tem responsável (no projeto ou em alguma microetapa) e, neles, a ficha e
--          todas as microetapas, sem e-mail de ninguém da Groscove e sem os comentários e anexos marcados "só equipe".
--        • Marca situação e anotação das microetapas que são dela (a microetapa ou o projeto inteiro com a organização,
--          mesma regra do responsável Groscove), comenta e anexa. Criar projeto, prioridade, valor, prazo e responsáveis
--          continuam com o Gestor+ da Groscove (resposta aceita na Fase 0).
--   A3 · Valor, prazo e responsável também na microetapa; valor no projeto (centavos de real). Os alertas de prazo
--        chegando (até 3 dias) e de atraso saem da lista e da ficha (fuso de São Paulo); o sino e o push desses eventos
--        são da Fase 2. Cores das prioridades (D6) ficam na tela.
--   A4 · Anexos (PDF, contrato, imagem, planilha) no projeto e na microetapa: bucket privado agency-docs, caminho
--        <agência>/plan/<projeto>/<arquivo>.<ext>, reserva → envio direto do navegador (política só para a própria
--        reserva pendente < 1 h) → publicar; abrir gera URL assinada de 60 s com a mesma regra da RPC. Remover esconde
--        (fica no histórico). Reservas não publicadas há > 24 h saem pelo cron.
--   Comentários (projeto e microetapa) só acrescentam: corrigir é escrever de novo. Base dos avisos da Fase 2.
--
--   Compatível com o site publicado: as 4 RPCs da 0137 mantêm nome, assinatura e campos (só ganham campos novos).
--   Idempotente: pode rodar de novo (a suíte de RLS reaplica).
-- =============================================================================

-- 1) organizações parceiras e as pessoas delas ----------------------------------------------------------------------------
create table if not exists public.group_project_partners (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null constraint group_project_partners_agency_fk references public.agencies (id) on delete cascade,
  name text not null constraint group_project_partners_name_check check (char_length(btrim(name)) between 2 and 80),
  status text not null default 'active' constraint group_project_partners_status_check check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create unique index if not exists group_project_partners_name_unique on public.group_project_partners (agency_id, lower(btrim(name)));

create table if not exists public.group_project_partner_members (
  partner_id uuid not null constraint group_project_partner_members_partner_fk references public.group_project_partners (id) on delete cascade,
  user_id uuid not null constraint group_project_partner_members_user_fk references auth.users (id) on delete cascade,
  display_name text not null default '' constraint group_project_partner_members_name_check check (char_length(display_name) <= 80),
  added_at timestamptz not null default now(),
  added_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  primary key (partner_id, user_id)
);
-- a organização identifica a pessoa sem ambiguidade: uma organização ativa por pessoa
create unique index if not exists group_project_partner_members_one_active on public.group_project_partner_members (user_id) where revoked_at is null;

-- 2) responsáveis, prazo e valor ------------------------------------------------------------------------------------------
alter table public.group_projects add column if not exists partner_id uuid;
alter table public.group_projects add column if not exists partner_owner_id uuid;
alter table public.group_projects add column if not exists value_cents bigint;
alter table public.group_projects drop constraint if exists group_projects_partner_fk;
alter table public.group_projects add constraint group_projects_partner_fk foreign key (partner_id) references public.group_project_partners (id) on delete restrict;
alter table public.group_projects drop constraint if exists group_projects_value_check;
alter table public.group_projects add constraint group_projects_value_check check (value_cents is null or value_cents between 0 and 100000000000);
alter table public.group_projects drop constraint if exists group_projects_partner_owner_check;
alter table public.group_projects add constraint group_projects_partner_owner_check check (partner_owner_id is null or partner_id is not null);
create index if not exists group_projects_partner_idx on public.group_projects (partner_id) where partner_id is not null;

-- a microetapa ganha um id estável (anexos e comentários apontam para ela); a chave da 0137 continua valendo
alter table public.group_project_steps add column if not exists id uuid;
update public.group_project_steps set id = gen_random_uuid() where id is null;
alter table public.group_project_steps alter column id set default gen_random_uuid();
alter table public.group_project_steps alter column id set not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'group_project_steps_id_key' and conrelid = 'public.group_project_steps'::regclass) then
    alter table public.group_project_steps add constraint group_project_steps_id_key unique (id);
  end if;
end $$;
alter table public.group_project_steps add column if not exists owner_id uuid;
alter table public.group_project_steps add column if not exists partner_id uuid;
alter table public.group_project_steps add column if not exists partner_owner_id uuid;
alter table public.group_project_steps add column if not exists due_on date;
alter table public.group_project_steps add column if not exists value_cents bigint;
alter table public.group_project_steps drop constraint if exists group_project_steps_partner_fk;
alter table public.group_project_steps add constraint group_project_steps_partner_fk foreign key (partner_id) references public.group_project_partners (id) on delete restrict;
alter table public.group_project_steps drop constraint if exists group_project_steps_value_check;
alter table public.group_project_steps add constraint group_project_steps_value_check check (value_cents is null or value_cents between 0 and 100000000000);
alter table public.group_project_steps drop constraint if exists group_project_steps_partner_owner_check;
alter table public.group_project_steps add constraint group_project_steps_partner_owner_check check (partner_owner_id is null or partner_id is not null);
create index if not exists group_project_steps_partner_idx on public.group_project_steps (partner_id) where partner_id is not null;
create index if not exists group_project_steps_owner_idx on public.group_project_steps (owner_id) where owner_id is not null;

-- 3) comentários (só acrescentam) e anexos --------------------------------------------------------------------------------
create table if not exists public.group_project_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null constraint group_project_comments_project_fk references public.group_projects (id) on delete cascade,
  step_id uuid constraint group_project_comments_step_fk references public.group_project_steps (id) on delete cascade,
  author_id uuid not null,
  author_partner_id uuid constraint group_project_comments_partner_fk references public.group_project_partners (id) on delete restrict,
  audience text not null default 'all' constraint group_project_comments_audience_check check (audience in ('all', 'internal')),
  body text not null constraint group_project_comments_body_check check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  constraint group_project_comments_internal_check check (audience = 'all' or author_partner_id is null)
);
create index if not exists group_project_comments_project_idx on public.group_project_comments (project_id, created_at);

create table if not exists public.group_project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null constraint group_project_files_project_fk references public.group_projects (id) on delete cascade,
  step_id uuid constraint group_project_files_step_fk references public.group_project_steps (id) on delete cascade,
  agency_id uuid not null,
  path text not null constraint group_project_files_path_unique unique,
  name text not null constraint group_project_files_name_check check (char_length(name) between 1 and 120),
  mime text not null,
  kind text not null default 'document' constraint group_project_files_kind_check check (kind in ('document', 'contract', 'image', 'spreadsheet')),
  size_bytes bigint not null constraint group_project_files_size_check check (size_bytes between 1 and 20971520),
  audience text not null default 'all' constraint group_project_files_audience_check check (audience in ('all', 'internal')),
  uploaded_by uuid not null,
  uploader_partner_id uuid constraint group_project_files_partner_fk references public.group_project_partners (id) on delete restrict,
  status text not null default 'pending' constraint group_project_files_status_check check (status in ('pending', 'published', 'removed')),
  created_at timestamptz not null default now(),
  published_at timestamptz,
  removed_at timestamptz,
  removed_by uuid,
  constraint group_project_files_path_check check (path ~ ('^' || agency_id::text || '/plan/' || project_id::text || '/' || id::text || '\.(pdf|jpg|png|webp|docx|xlsx|csv)$')),
  constraint group_project_files_internal_check check (audience = 'all' or uploader_partner_id is null)
);
create index if not exists group_project_files_project_idx on public.group_project_files (project_id, created_at) where status = 'published';
create index if not exists group_project_files_pending_idx on public.group_project_files (created_at) where status = 'pending';

do $$
declare t text;
begin
  foreach t in array array['group_project_partners', 'group_project_partner_members', 'group_project_comments', 'group_project_files'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- 4) aviso novo: a pessoa entrou na organização parceira do plano -------------------------------------------------------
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
  -- 0147
  'group_project_partner_added'));

-- 5) quem vê e quem mexe ----------------------------------------------------------------------------------------------
-- organização parceira ativa de quem chama (null: não é parceira)
create or replace function public.group_project_my_partner()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.partner_id from public.group_project_partner_members m
    join public.group_project_partners p on p.id = m.partner_id
   where m.user_id = auth.uid() and m.revoked_at is null and p.status = 'active' and p.agency_id = public.groscove_agency_id()
   limit 1
$$;

-- lado de quem vê o projeto: 'groscove' (equipe), 'partner' (organização com responsável no projeto ou em alguma
-- microetapa) ou null (não vê)
create or replace function public.group_project_side(p_project uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_partner uuid;
begin
  if auth.uid() is null or p_project is null then return null; end if;
  if not exists (select 1 from public.group_projects g where g.id = p_project and g.agency_id = public.groscove_agency_id()) then return null; end if;
  if public.is_groscove_member() then return 'groscove'; end if;
  v_partner := public.group_project_my_partner();
  if v_partner is null then return null; end if;
  if exists (select 1 from public.group_projects g where g.id = p_project and g.partner_id = v_partner)
     or exists (select 1 from public.group_project_steps s where s.project_id = p_project and s.partner_id = v_partner) then
    return 'partner';
  end if;
  return null;
end $$;

-- marca a microetapa (situação e anotação), anexa nela: gestor+, responsável ou apoio do projeto, responsável Groscove
-- da microetapa; do lado parceiro, a organização responsável pela microetapa ou pelo projeto inteiro
create or replace function public.group_project_step_can_mark(p_step uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare s public.group_project_steps%rowtype; g public.group_projects%rowtype; v_side text; v_partner uuid;
begin
  select * into s from public.group_project_steps where id = p_step;
  if s.id is null then return false; end if;
  select * into g from public.group_projects where id = s.project_id;
  v_side := public.group_project_side(g.id);
  if v_side = 'groscove' then
    return coalesce(public.group_project_can_edit() or auth.uid() = g.owner_id or auth.uid() = any (g.support_ids) or auth.uid() = s.owner_id, false);
  elsif v_side = 'partner' then
    v_partner := public.group_project_my_partner();
    return coalesce(v_partner = g.partner_id, false) or coalesce(v_partner = s.partner_id, false);
  end if;
  return false;
end $$;

-- anexa no projeto: gestor+, responsável, apoio, responsável Groscove de alguma microetapa, ou a organização parceira
create or replace function public.group_project_can_contribute(p_project uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare g public.group_projects%rowtype; v_side text;
begin
  v_side := public.group_project_side(p_project);
  if v_side = 'partner' then return true; end if;
  if v_side is distinct from 'groscove' then return false; end if;
  select * into g from public.group_projects where id = p_project;
  return coalesce(public.group_project_can_edit() or auth.uid() = g.owner_id or auth.uid() = any (g.support_ids)
    or exists (select 1 from public.group_project_steps s where s.project_id = g.id and s.owner_id = auth.uid()), false);
end $$;

-- como a pessoa aparece no plano: nome e organização; o e-mail só entra para a equipe Groscove (p_with_email)
create or replace function public.group_project_person(p_user uuid, p_with_email boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_user is null then null else coalesce(
    (select jsonb_build_object('id', p_user, 'org', 'groscove', 'active', true,
        'name', coalesce(nullif(btrim(m.display_name), ''), nullif(btrim(pr.display_name), ''), case when p_with_email then u.email::text end))
       from public.agency_members m
       left join public.profiles pr on pr.id = m.user_id
       left join auth.users u on u.id = m.user_id
      where m.agency_id = public.groscove_agency_id() and m.user_id = p_user and m.revoked_at is null
      limit 1),
    (select jsonb_build_object('id', p_user, 'org', 'partner', 'partner_id', pm.partner_id, 'partner', pp.name, 'active', pm.revoked_at is null,
        'name', coalesce(nullif(btrim(pm.display_name), ''), nullif(btrim(pr.display_name), ''), case when p_with_email then u.email::text end))
       from public.group_project_partner_members pm
       join public.group_project_partners pp on pp.id = pm.partner_id
       left join public.profiles pr on pr.id = pm.user_id
       left join auth.users u on u.id = pm.user_id
      where pm.user_id = p_user
      order by pm.revoked_at nulls first, pm.added_at desc
      limit 1),
    jsonb_build_object('id', p_user, 'org', null, 'active', false, 'name', null)) end
$$;

do $$
declare f text;
begin
  foreach f in array array['public.group_project_my_partner()', 'public.group_project_side(uuid)', 'public.group_project_step_can_mark(uuid)',
                           'public.group_project_can_contribute(uuid)', 'public.group_project_person(uuid, boolean)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- a organização de quem chama (aba Portal e /projetos): {id, name} ou null
create or replace function public.group_project_partner_me()
returns jsonb language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('id', p.id, 'name', p.name) from public.group_project_partners p where p.id = public.group_project_my_partner())
$$;
revoke execute on function public.group_project_partner_me() from public, anon;
grant execute on function public.group_project_partner_me() to authenticated, service_role;

-- 6) lista e ficha (mesmas RPCs da 0137, com os campos novos) -----------------------------------------------------------
create or replace function public.group_projects_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_member boolean := public.is_groscove_member(); v_partner uuid; v_uid uuid := auth.uid();
        v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not v_member then
    v_partner := public.group_project_my_partner();
    if v_partner is null then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'number', p.number, 'name', p.name, 'category', p.category, 'score', p.score, 'priority', p.priority,
      'status', p.status, 'due_on', p.due_on, 'owner_id', p.owner_id, 'support_ids', to_jsonb(p.support_ids),
      'owner', public.group_project_person(p.owner_id, v_member) ->> 'name',
      'done', st.done, 'doing', st.doing, 'total', st.total, 'updated_at', p.updated_at,
      -- 0147
      'value_cents', p.value_cents, 'steps_value_cents', st.steps_value,
      'partner_id', p.partner_id, 'partner', (select pp.name from public.group_project_partners pp where pp.id = p.partner_id),
      'partner_owner_id', p.partner_owner_id, 'partner_owner', public.group_project_person(p.partner_owner_id, v_member) ->> 'name',
      'step_partners', coalesce((select jsonb_agg(distinct pp.name) from public.group_project_steps s2
                                   join public.group_project_partners pp on pp.id = s2.partner_id where s2.project_id = p.id), '[]'::jsonb),
      'overdue', st.overdue, 'due_soon', st.due_soon, 'next_due', st.next_due, 'mine_open', st.mine_open,
      'viewer_side', case when v_member then 'groscove' else 'partner' end) order by p.number)
    from public.group_projects p
    cross join lateral (
      select count(*) filter (where s.status = 'done') as done,
             count(*) filter (where s.status = 'doing') as doing,
             count(*) as total,
             count(*) filter (where s.status <> 'done' and s.due_on < v_today) as overdue,
             count(*) filter (where s.status <> 'done' and s.due_on between v_today and v_today + 3) as due_soon,
             min(s.due_on) filter (where s.status <> 'done' and s.due_on >= v_today) as next_due,
             coalesce(sum(s.value_cents), 0) as steps_value,
             count(*) filter (where s.status <> 'done' and (case when v_member then s.owner_id = v_uid else s.partner_id = v_partner end)) as mine_open,
             coalesce(bool_or(s.partner_id = v_partner), false) as partner_step
        from public.group_project_steps s where s.project_id = p.id) st
    where p.agency_id = public.groscove_agency_id() and (v_member or p.partner_id = v_partner or st.partner_step)), '[]'::jsonb);
end $$;
revoke execute on function public.group_projects_list() from public, anon;
grant execute on function public.group_projects_list() to authenticated, service_role;

create or replace function public.group_project_get(p_number int)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v public.group_projects%rowtype; v_member boolean := public.is_groscove_member(); v_partner uuid; v_side text;
        v_uid uuid := auth.uid(); v_can_edit boolean; v_internal boolean; v_people uuid[];
begin
  if not v_member then
    v_partner := public.group_project_my_partner();
    if v_partner is null then raise exception 'forbidden' using errcode = '42501'; end if;
  end if;
  select * into v from public.group_projects p where p.agency_id = public.groscove_agency_id() and p.number = p_number;
  if v.id is null then return null; end if;
  v_side := public.group_project_side(v.id);
  -- parceira sem responsável neste projeto: como se ele não existisse
  if v_side is null then return null; end if;
  v_internal := v_side = 'groscove';
  v_can_edit := v_internal and public.group_project_can_edit();
  -- pessoas que aparecem na ficha (responsáveis, apoio, autores de comentário e de anexo)
  select coalesce(array_agg(distinct x), '{}') into v_people from (
    select unnest(array[v.owner_id, v.partner_owner_id] || v.support_ids) as x
    union all select unnest(array[s.owner_id, s.partner_owner_id]) from public.group_project_steps s where s.project_id = v.id
    union all select c.author_id from public.group_project_comments c where c.project_id = v.id and (v_internal or c.audience = 'all')
    union all select f.uploaded_by from public.group_project_files f where f.project_id = v.id and f.status = 'published' and (v_internal or f.audience = 'all')
  ) q where x is not null;
  return jsonb_build_object(
    'id', v.id, 'number', v.number, 'name', v.name, 'category', v.category, 'score', v.score, 'priority', v.priority,
    'objective', v.objective, 'plan', v.plan, 'stage_goals', to_jsonb(v.stage_goals), 'owner_id', v.owner_id,
    'support_ids', to_jsonb(v.support_ids), 'status', v.status, 'due_on', v.due_on, 'notes', v.notes, 'updated_at', v.updated_at,
    'steps', coalesce((select jsonb_agg(jsonb_build_object('stage', s.stage, 'position', s.position, 'title', s.title, 'status', s.status,
        'note', s.note, 'updated_at', s.updated_at,
        -- 0147
        'id', s.id, 'owner_id', s.owner_id, 'partner_id', s.partner_id, 'partner_owner_id', s.partner_owner_id, 'due_on', s.due_on,
        'value_cents', s.value_cents,
        'can_mark', case when v_internal then coalesce(v_can_edit or v_uid = v.owner_id or v_uid = any (v.support_ids) or v_uid = s.owner_id, false)
                         else coalesce(v_partner = v.partner_id, false) or coalesce(v_partner = s.partner_id, false) end)
        order by s.stage, s.position)
      from public.group_project_steps s where s.project_id = v.id), '[]'::jsonb),
    'can_edit', v_can_edit,
    'can_mark', case when v_internal then coalesce(v_can_edit or v_uid = v.owner_id or v_uid = any (v.support_ids), false)
                     else coalesce(v_partner = v.partner_id, false) end,
    -- 0147
    'viewer_side', v_side,
    'my_partner_id', v_partner,
    'value_cents', v.value_cents,
    'partner_id', v.partner_id,
    'partner_owner_id', v.partner_owner_id,
    'can_contribute', public.group_project_can_contribute(v.id),
    'partners', coalesce((select jsonb_object_agg(pp.id, pp.name) from public.group_project_partners pp
        where pp.id = v.partner_id or pp.id in (select s.partner_id from public.group_project_steps s where s.project_id = v.id)), '{}'::jsonb),
    'people', coalesce((select jsonb_object_agg(x, public.group_project_person(x, v_internal)) from unnest(v_people) x), '{}'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'step_id', c.step_id, 'author_id', c.author_id,
        'side', case when c.author_partner_id is null then 'groscove' else 'partner' end, 'audience', c.audience, 'body', c.body,
        'created_at', c.created_at) order by c.created_at)
      from public.group_project_comments c where c.project_id = v.id and (v_internal or c.audience = 'all')), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'step_id', f.step_id, 'name', f.name, 'mime', f.mime, 'kind', f.kind,
        'size', f.size_bytes, 'audience', f.audience, 'uploaded_by', f.uploaded_by,
        'side', case when f.uploader_partner_id is null then 'groscove' else 'partner' end, 'created_at', coalesce(f.published_at, f.created_at),
        'can_remove', f.uploaded_by = v_uid or v_can_edit) order by coalesce(f.published_at, f.created_at))
      from public.group_project_files f where f.project_id = v.id and f.status = 'published' and (v_internal or f.audience = 'all')), '[]'::jsonb));
end $$;
revoke execute on function public.group_project_get(int) from public, anon;
grant execute on function public.group_project_get(int) to authenticated, service_role;

-- 7) ficha: gestor+ (agora também valor e organização parceira) ----------------------------------------------------------
create or replace function public.group_project_save(p_id uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.group_projects%rowtype; v_g uuid := public.groscove_agency_id(); v_plan jsonb; r record;
        v_owner uuid; v_support uuid[]; v_goals text[]; v_due date; v_new uuid;
        v_value bigint; v_partner uuid; v_powner uuid;
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select * into v from public.group_projects p where p.id = p_id and p.agency_id = v_g;
  if v.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  if p_data ? 'name' then
    if char_length(btrim(coalesce(p_data ->> 'name', ''))) not between 2 and 120 then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.name := btrim(p_data ->> 'name');
  end if;
  if p_data ? 'category' then
    if char_length(btrim(coalesce(p_data ->> 'category', ''))) > 80 then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.category := btrim(coalesce(p_data ->> 'category', ''));
  end if;
  if p_data ? 'score' then
    begin v.score := round((p_data ->> 'score')::numeric, 2); exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
    if v.score is null or v.score < 0 or v.score > 5 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'priority' then
    if coalesce(p_data ->> 'priority', '') not in ('urgent', 'important', 'structural', 'circumstantial') then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.priority := p_data ->> 'priority';
  end if;
  if p_data ? 'status' then
    if coalesce(p_data ->> 'status', '') not in ('active', 'paused', 'done', 'cancelled') then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.status := p_data ->> 'status';
  end if;
  if p_data ? 'objective' then
    if char_length(btrim(coalesce(p_data ->> 'objective', ''))) > 1000 then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.objective := btrim(coalesce(p_data ->> 'objective', ''));
  end if;
  if p_data ? 'notes' then
    if char_length(btrim(coalesce(p_data ->> 'notes', ''))) > 2000 then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.notes := btrim(coalesce(p_data ->> 'notes', ''));
  end if;
  if p_data ? 'plan' then
    if jsonb_typeof(p_data -> 'plan') <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
    v_plan := v.plan;
    for r in select key, value from jsonb_each(p_data -> 'plan') loop
      if r.key not in ('what', 'why', 'where', 'when', 'who', 'how', 'how_much') or jsonb_typeof(r.value) <> 'string'
         or char_length(btrim(r.value #>> '{}')) > 1000 then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
      v_plan := v_plan || jsonb_build_object(r.key, btrim(r.value #>> '{}'));
    end loop;
    v.plan := v_plan;
  end if;
  if p_data ? 'stage_goals' then
    if jsonb_typeof(p_data -> 'stage_goals') <> 'array' or jsonb_array_length(p_data -> 'stage_goals') <> 5 then raise exception 'invalid_input' using errcode = '22023'; end if;
    select array_agg(btrim(x) order by o) into v_goals from jsonb_array_elements_text(p_data -> 'stage_goals') with ordinality as e(x, o);
    if exists (select 1 from unnest(v_goals) g where char_length(g) > 300) then raise exception 'invalid_input' using errcode = '22023'; end if;
    v.stage_goals := v_goals;
  end if;
  if p_data ? 'due_on' then
    if nullif(p_data ->> 'due_on', '') is null then v_due := null;
    else begin v_due := (p_data ->> 'due_on')::date; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
    end if;
    v.due_on := v_due;
  end if;
  v_owner := v.owner_id; v_support := v.support_ids;
  if p_data ? 'owner_id' then
    if nullif(p_data ->> 'owner_id', '') is null then v_owner := null;
    else
      begin v_owner := (p_data ->> 'owner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if not exists (select 1 from public.agency_members m where m.agency_id = v_g and m.user_id = v_owner and m.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
  end if;
  if p_data ? 'support_ids' then
    if jsonb_typeof(p_data -> 'support_ids') <> 'array' or jsonb_array_length(p_data -> 'support_ids') > 10 then raise exception 'invalid_input' using errcode = '22023'; end if;
    select coalesce(array_agg(distinct m.user_id), '{}') into v_support from public.agency_members m
    where m.agency_id = v_g and m.revoked_at is null and m.user_id::text in (select jsonb_array_elements_text(p_data -> 'support_ids'));
    if cardinality(v_support) <> (select count(distinct x) from jsonb_array_elements_text(p_data -> 'support_ids') x) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  end if;
  -- 0147: valor do projeto (centavos) e a organização parceira com o responsável dela
  v_value := v.value_cents;
  if p_data ? 'value_cents' then
    if nullif(p_data ->> 'value_cents', '') is null then v_value := null;
    else
      begin v_value := (p_data ->> 'value_cents')::bigint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v_value < 0 or v_value > 100000000000 then raise exception 'invalid_input' using errcode = '22023'; end if;
    end if;
  end if;
  v_partner := v.partner_id; v_powner := v.partner_owner_id;
  if p_data ? 'partner_id' then
    if nullif(p_data ->> 'partner_id', '') is null then v_partner := null;
    else
      begin v_partner := (p_data ->> 'partner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if not exists (select 1 from public.group_project_partners pp where pp.id = v_partner and pp.agency_id = v_g and pp.status = 'active') then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
    -- trocou de organização: o responsável antigo só fica se for da nova
    if v_partner is distinct from v.partner_id and not (p_data ? 'partner_owner_id') then v_powner := null; end if;
  end if;
  if p_data ? 'partner_owner_id' then
    if nullif(p_data ->> 'partner_owner_id', '') is null then v_powner := null;
    else
      begin v_powner := (p_data ->> 'partner_owner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v_partner is null or not exists (select 1 from public.group_project_partner_members pm
                                          where pm.partner_id = v_partner and pm.user_id = v_powner and pm.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
  end if;

  update public.group_projects set name = v.name, category = v.category, score = v.score, priority = v.priority, status = v.status,
    objective = v.objective, notes = v.notes, plan = v.plan, stage_goals = v.stage_goals, due_on = v.due_on,
    owner_id = v_owner, support_ids = v_support, value_cents = v_value, partner_id = v_partner, partner_owner_id = v_powner,
    updated_at = now(), updated_by = auth.uid()
  where id = v.id;

  -- quem entrou como responsável ou apoio recebe o aviso (uma vez por projeto e papel)
  if v_owner is not null and v_owner is distinct from v.owner_id and v_owner <> auth.uid() then
    perform public.inbox_notify(v_owner, 'group_project_assigned', '/agencia/plano-de-projetos/' || v.number,
      jsonb_build_object('project', left(v.name, 80), 'role', 'owner'), v_g, 'group_project', v.id, 'gp_owner:' || v.id || ':' || v_owner);
  end if;
  foreach v_new in array v_support loop
    if not (v_new = any (v.support_ids)) and v_new <> auth.uid() then
      perform public.inbox_notify(v_new, 'group_project_assigned', '/agencia/plano-de-projetos/' || v.number,
        jsonb_build_object('project', left(v.name, 80), 'role', 'support'), v_g, 'group_project', v.id, 'gp_support:' || v.id || ':' || v_new);
    end if;
  end loop;
  -- 0147: o responsável da organização parceira e, quando a organização entra no projeto, as pessoas dela
  if v_powner is not null and v_powner is distinct from v.partner_owner_id and v_powner <> auth.uid() then
    perform public.inbox_notify(v_powner, 'group_project_assigned', '/projetos/plano/' || v.number,
      jsonb_build_object('project', left(v.name, 80), 'role', 'partner_owner'), v_g, 'group_project', v.id, 'gp_powner:' || v.id || ':' || v_powner);
  end if;
  if v_partner is not null and v_partner is distinct from v.partner_id then
    for r in select pm.user_id from public.group_project_partner_members pm
             where pm.partner_id = v_partner and pm.revoked_at is null and pm.user_id is distinct from v_powner and pm.user_id <> auth.uid()
               -- quem já é responsável numa microetapa deste projeto já foi avisado
               and not exists (select 1 from public.group_project_steps s where s.project_id = v.id and s.partner_owner_id = pm.user_id) loop
      perform public.inbox_notify(r.user_id, 'group_project_assigned', '/projetos/plano/' || v.number,
        jsonb_build_object('project', left(v.name, 80), 'role', 'partner'), v_g, 'group_project', v.id, 'gp_partner:' || v.id || ':' || r.user_id);
    end loop;
  end if;
  perform public.audit_log('group_project.save', 'group_project', v.id::text, null, p_data - 'plan' - 'notes' - 'objective', null, 'agency');
end $$;
revoke execute on function public.group_project_save(uuid, jsonb) from public, anon;
grant execute on function public.group_project_save(uuid, jsonb) to authenticated, service_role;

-- 8) microetapa: gestor+ define título, responsáveis, prazo e valor -------------------------------------------------------
create or replace function public.group_project_step_save(p_step uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.group_project_steps%rowtype; g public.group_projects%rowtype; v_g uuid := public.groscove_agency_id(); r record;
        v_title text; v_owner uuid; v_partner uuid; v_powner uuid; v_due date; v_value bigint;
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  select st.* into s from public.group_project_steps st join public.group_projects p on p.id = st.project_id
   where st.id = p_step and p.agency_id = v_g for update of st;
  if s.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select * into g from public.group_projects where id = s.project_id;
  v_title := s.title; v_owner := s.owner_id; v_partner := s.partner_id; v_powner := s.partner_owner_id; v_due := s.due_on; v_value := s.value_cents;

  if p_data ? 'title' then
    v_title := btrim(coalesce(p_data ->> 'title', ''));
    if char_length(v_title) not between 2 and 160 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if p_data ? 'owner_id' then
    if nullif(p_data ->> 'owner_id', '') is null then v_owner := null;
    else
      begin v_owner := (p_data ->> 'owner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if not exists (select 1 from public.agency_members m where m.agency_id = v_g and m.user_id = v_owner and m.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
  end if;
  if p_data ? 'partner_id' then
    if nullif(p_data ->> 'partner_id', '') is null then v_partner := null;
    else
      begin v_partner := (p_data ->> 'partner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if not exists (select 1 from public.group_project_partners pp where pp.id = v_partner and pp.agency_id = v_g and pp.status = 'active') then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
    if v_partner is distinct from s.partner_id and not (p_data ? 'partner_owner_id') then v_powner := null; end if;
  end if;
  if p_data ? 'partner_owner_id' then
    if nullif(p_data ->> 'partner_owner_id', '') is null then v_powner := null;
    else
      begin v_powner := (p_data ->> 'partner_owner_id')::uuid; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v_partner is null or not exists (select 1 from public.group_project_partner_members pm
                                          where pm.partner_id = v_partner and pm.user_id = v_powner and pm.revoked_at is null) then
        raise exception 'invalid_input' using errcode = '22023';
      end if;
    end if;
  end if;
  if p_data ? 'due_on' then
    if nullif(p_data ->> 'due_on', '') is null then v_due := null;
    else begin v_due := (p_data ->> 'due_on')::date; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
    end if;
  end if;
  if p_data ? 'value_cents' then
    if nullif(p_data ->> 'value_cents', '') is null then v_value := null;
    else
      begin v_value := (p_data ->> 'value_cents')::bigint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
      if v_value < 0 or v_value > 100000000000 then raise exception 'invalid_input' using errcode = '22023'; end if;
    end if;
  end if;

  update public.group_project_steps set title = v_title, owner_id = v_owner, partner_id = v_partner, partner_owner_id = v_powner,
    due_on = v_due, value_cents = v_value, updated_at = now(), updated_by = auth.uid()
  where id = s.id;
  update public.group_projects set updated_at = now(), updated_by = auth.uid() where id = g.id;

  if v_owner is not null and v_owner is distinct from s.owner_id and v_owner <> auth.uid() then
    perform public.inbox_notify(v_owner, 'group_project_assigned', '/agencia/plano-de-projetos/' || g.number,
      jsonb_build_object('project', left(g.name, 80), 'step', left(v_title, 80), 'role', 'step_owner'), v_g, 'group_project', g.id,
      'gp_sowner:' || s.id || ':' || v_owner);
  end if;
  if v_powner is not null and v_powner is distinct from s.partner_owner_id and v_powner <> auth.uid() then
    perform public.inbox_notify(v_powner, 'group_project_assigned', '/projetos/plano/' || g.number,
      jsonb_build_object('project', left(g.name, 80), 'step', left(v_title, 80), 'role', 'step_partner_owner'), v_g, 'group_project', g.id,
      'gp_spowner:' || s.id || ':' || v_powner);
  end if;
  -- organização nova na microetapa: as pessoas dela ficam sabendo do projeto (um aviso por projeto e pessoa)
  if v_partner is not null and v_partner is distinct from s.partner_id then
    for r in select pm.user_id from public.group_project_partner_members pm
             where pm.partner_id = v_partner and pm.revoked_at is null and pm.user_id is distinct from v_powner and pm.user_id <> auth.uid()
               and pm.user_id is distinct from g.partner_owner_id
               and not exists (select 1 from public.group_project_steps x where x.project_id = g.id and x.partner_owner_id = pm.user_id) loop
      perform public.inbox_notify(r.user_id, 'group_project_assigned', '/projetos/plano/' || g.number,
        jsonb_build_object('project', left(g.name, 80), 'role', 'partner'), v_g, 'group_project', g.id, 'gp_partner:' || g.id || ':' || r.user_id);
    end loop;
  end if;
  perform public.audit_log('group_project.step_save', 'group_project', g.id::text, null,
    jsonb_build_object('step_id', s.id) || (p_data - 'title'), null, 'agency');
end $$;
revoke execute on function public.group_project_step_save(uuid, jsonb) from public, anon;
grant execute on function public.group_project_step_save(uuid, jsonb) to authenticated, service_role;

-- microetapa: situação e anotação (mesma assinatura da 0137; agora também o responsável da microetapa e a parceira)
create or replace function public.group_project_step_set(p_project uuid, p_stage int, p_position int, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.group_project_steps%rowtype; v_note text := btrim(coalesce(p_note, ''));
begin
  if public.group_project_side(p_project) is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from public.group_project_steps where project_id = p_project and stage = p_stage and position = p_position;
  if s.id is null then
    -- quem não marca nada no projeto não descobre quais microetapas existem
    if not public.group_project_can_contribute(p_project) then raise exception 'forbidden' using errcode = '42501'; end if;
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not public.group_project_step_can_mark(s.id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('todo', 'doing', 'done') or char_length(v_note) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.group_project_steps set status = p_status, note = v_note, updated_at = now(), updated_by = auth.uid() where id = s.id;
  update public.group_projects set updated_at = now(), updated_by = auth.uid() where id = p_project;
end $$;
revoke execute on function public.group_project_step_set(uuid, int, int, text, text) from public, anon;
grant execute on function public.group_project_step_set(uuid, int, int, text, text) to authenticated, service_role;

-- 9) comentários ----------------------------------------------------------------------------------------------------------
-- quem vê o projeto comenta nele e nas microetapas; "só equipe" (p_internal) é da Groscove
create or replace function public.group_project_comment_add(p_project uuid, p_step uuid, p_body text, p_internal boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_side text; v_body text := btrim(coalesce(p_body, '')); v_id uuid; v_partner uuid;
begin
  v_side := public.group_project_side(p_project);
  if v_side is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(v_body) not between 1 and 2000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_step is not null and not exists (select 1 from public.group_project_steps s where s.id = p_step and s.project_id = p_project) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if coalesce(p_internal, false) and v_side <> 'groscove' then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from public.group_project_comments c where c.author_id = auth.uid() and c.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_side = 'partner' then v_partner := public.group_project_my_partner(); end if;
  insert into public.group_project_comments (project_id, step_id, author_id, author_partner_id, audience, body)
  values (p_project, p_step, auth.uid(), v_partner, case when coalesce(p_internal, false) then 'internal' else 'all' end, v_body)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.group_project_comment_add(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.group_project_comment_add(uuid, uuid, text, boolean) to authenticated, service_role;

-- 10) anexos ---------------------------------------------------------------------------------------------------------------
create or replace function public.group_project_file_ext(p_mime text)
returns text language sql immutable set search_path = '' as $$
  select case p_mime when 'application/pdf' then 'pdf' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp'
    when 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' then 'docx'
    when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then 'xlsx'
    when 'text/csv' then 'csv' end
$$;
revoke execute on function public.group_project_file_ext(text) from public, anon;
grant execute on function public.group_project_file_ext(text) to authenticated, service_role;

-- reserva: o banco escolhe o caminho; o navegador envia ao Storage e depois publica
create or replace function public.group_project_file_reserve(p_project uuid, p_step uuid, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_side text; v_g uuid := public.groscove_agency_id(); v_id uuid := gen_random_uuid(); v_mime text; v_ext text; v_size bigint;
        v_name text; v_path text; v_kind text; v_internal boolean; v_partner uuid;
begin
  v_side := public.group_project_side(p_project);
  if v_side is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_step is not null then
    if not exists (select 1 from public.group_project_steps s where s.id = p_step and s.project_id = p_project) then
      raise exception 'not_found' using errcode = 'P0002';
    end if;
    if not public.group_project_step_can_mark(p_step) then raise exception 'forbidden' using errcode = '42501'; end if;
  elsif not public.group_project_can_contribute(p_project) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_meta is null or jsonb_typeof(p_meta) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_mime := coalesce(p_meta ->> 'mime_type', '');
  v_ext := public.group_project_file_ext(v_mime);
  if v_ext is null then raise exception 'invalid_file_type' using errcode = '22023'; end if;
  begin v_size := (p_meta ->> 'size_bytes')::bigint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
  if v_size is null or v_size < 1 or v_size > 20971520 then raise exception 'file_too_large' using errcode = '22023'; end if;
  v_name := left(btrim(coalesce(p_meta ->> 'name', '')), 120);
  if v_name = '' then v_name := 'arquivo.' || v_ext; end if;
  v_internal := coalesce(p_meta -> 'internal' = 'true'::jsonb, false);
  if v_internal and v_side <> 'groscove' then raise exception 'forbidden' using errcode = '42501'; end if;
  v_kind := case when v_ext in ('jpg', 'png', 'webp') then 'image' when v_ext in ('xlsx', 'csv') then 'spreadsheet'
                 when coalesce(p_meta -> 'contract' = 'true'::jsonb, false) then 'contract' else 'document' end;
  -- uma conta não segura mais que 10 reservas abertas por hora
  if (select count(*) from public.group_project_files f where f.uploaded_by = auth.uid() and f.status = 'pending' and f.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  if v_side = 'partner' then v_partner := public.group_project_my_partner(); end if;
  v_path := v_g::text || '/plan/' || p_project::text || '/' || v_id::text || '.' || v_ext;
  insert into public.group_project_files (id, project_id, step_id, agency_id, path, name, mime, kind, size_bytes, audience, uploaded_by, uploader_partner_id)
  values (v_id, p_project, p_step, v_g, v_path, v_name, v_mime, v_kind, v_size, case when v_internal then 'internal' else 'all' end, auth.uid(), v_partner);
  return jsonb_build_object('id', v_id, 'path', v_path);
end $$;
revoke execute on function public.group_project_file_reserve(uuid, uuid, jsonb) from public, anon;
grant execute on function public.group_project_file_reserve(uuid, uuid, jsonb) to authenticated, service_role;

-- publica a reserva depois do envio (o arquivo precisa estar no Storage)
create or replace function public.group_project_file_publish(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.group_project_files%rowtype;
begin
  select * into f from public.group_project_files where id = p_file and uploaded_by = auth.uid() and status = 'pending' for update;
  if f.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if public.group_project_side(f.project_id) is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if to_regclass('storage.objects') is not null then
    if not exists (select 1 from storage.objects o where o.bucket_id = 'agency-docs' and o.name = f.path) then
      raise exception 'file_missing' using errcode = 'P0001';
    end if;
  end if;
  update public.group_project_files set status = 'published', published_at = now() where id = f.id;
end $$;
revoke execute on function public.group_project_file_publish(uuid) from public, anon;
grant execute on function public.group_project_file_publish(uuid) to authenticated, service_role;

-- arquivo que a pessoa pode abrir: o servidor assina a URL (60 s) com o caminho devolvido
create or replace function public.group_project_file_open(p_file uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare f public.group_project_files%rowtype; v_side text;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into f from public.group_project_files where id = p_file and status = 'published';
  if f.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_side := public.group_project_side(f.project_id);
  if v_side is null or (f.audience = 'internal' and v_side <> 'groscove') then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('path', f.path, 'name', f.name, 'mime', f.mime);
end $$;
revoke execute on function public.group_project_file_open(uuid) from public, anon;
grant execute on function public.group_project_file_open(uuid) to authenticated, service_role;

-- política de leitura do Storage (URL assinada com o cliente da própria pessoa): mesma regra de group_project_file_open
create or replace function public.group_project_path_readable(p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or p_path is null then return false; end if;
  select f.id into v_id from public.group_project_files f where f.path = p_path and f.status = 'published';
  if v_id is null then return false; end if;
  perform public.group_project_file_open(v_id);
  return true;
exception when others then
  return false;
end $$;
revoke execute on function public.group_project_path_readable(text) from public, anon;
grant execute on function public.group_project_path_readable(text) to authenticated, service_role;

-- política de envio do Storage: só para a própria reserva pendente, feita há menos de 1 hora
create or replace function public.group_project_upload_allowed(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.group_project_files f where f.path = p_path and f.status = 'pending'
    and f.uploaded_by = auth.uid() and f.created_at > now() - interval '1 hour')
$$;
revoke execute on function public.group_project_upload_allowed(text) from public, anon;
grant execute on function public.group_project_upload_allowed(text) to authenticated, service_role;

-- remover: quem enviou ou gestor+; o arquivo sai da lista e o registro fica (auditoria)
create or replace function public.group_project_file_remove(p_file uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.group_project_files%rowtype; v_side text;
begin
  select * into f from public.group_project_files where id = p_file and status = 'published' for update;
  if f.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_side := public.group_project_side(f.project_id);
  if v_side is null or (f.audience = 'internal' and v_side <> 'groscove') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (f.uploaded_by = auth.uid() or (v_side = 'groscove' and public.group_project_can_edit())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.group_project_files set status = 'removed', removed_at = now(), removed_by = auth.uid() where id = f.id;
  perform public.audit_log('group_project.file_remove', 'group_project', f.project_id::text, jsonb_build_object('file_id', f.id, 'name', f.name), null, null,
    case when v_side = 'groscove' then 'agency' else 'consumer' end::public.actor_type);
end $$;
revoke execute on function public.group_project_file_remove(uuid) from public, anon;
grant execute on function public.group_project_file_remove(uuid) to authenticated, service_role;

-- reservas não publicadas há mais de 24 h (cron: apaga no Storage e depois as linhas)
create or replace function public.group_project_file_orphans(p_limit int default 200)
returns setof text language sql stable security definer set search_path = '' as $$
  select f.path from public.group_project_files f
  where f.status = 'pending' and f.created_at < now() - interval '24 hours'
  order by f.created_at limit greatest(1, least(coalesce(p_limit, 200), 1000))
$$;
create or replace function public.group_project_file_orphans_purge(p_paths text[])
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from public.group_project_files f where f.status = 'pending' and f.path = any (coalesce(p_paths, '{}'::text[]))
    and f.created_at < now() - interval '24 hours';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.group_project_file_orphans(int) from public, anon, authenticated;
revoke execute on function public.group_project_file_orphans_purge(text[]) from public, anon, authenticated;
grant execute on function public.group_project_file_orphans(int) to service_role;
grant execute on function public.group_project_file_orphans_purge(text[]) to service_role;

-- 11) organizações parceiras: a equipe Groscove vê; o Adm (ou o admin geral) cadastra --------------------------------------
create or replace function public.group_project_partners_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean := public.is_groscove_admin();
begin
  if not public.is_groscove_member() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'status', p.status, 'created_at', p.created_at,
      'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id,
          'name', coalesce(nullif(btrim(m.display_name), ''), nullif(btrim(pr.display_name), ''), u.email::text),
          'email', case when v_admin then u.email::text end, 'added_at', m.added_at)
          order by coalesce(nullif(btrim(m.display_name), ''), u.email::text))
        from public.group_project_partner_members m
        left join public.profiles pr on pr.id = m.user_id
        left join auth.users u on u.id = m.user_id
        where m.partner_id = p.id and m.revoked_at is null), '[]'::jsonb),
      'projects', (select count(*) from public.group_projects g where g.partner_id = p.id
                     or exists (select 1 from public.group_project_steps s where s.project_id = g.id and s.partner_id = p.id)))
      order by p.status, p.name)
    from public.group_project_partners p where p.agency_id = public.groscove_agency_id()), '[]'::jsonb);
end $$;
revoke execute on function public.group_project_partners_list() from public, anon;
grant execute on function public.group_project_partners_list() to authenticated, service_role;

-- cria (p_id null), renomeia ou arquiva/reativa
create or replace function public.group_project_partner_save(p_id uuid, p_name text, p_status text default 'active')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id(); v_name text := btrim(coalesce(p_name, '')); v_id uuid;
begin
  if not public.is_groscove_admin() or v_g is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(v_name) not between 2 and 80 or coalesce(p_status, '') not in ('active', 'archived') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if exists (select 1 from public.group_project_partners p where p.agency_id = v_g and lower(btrim(p.name)) = lower(v_name) and p.id is distinct from p_id) then
    raise exception 'partner_exists' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into public.group_project_partners (agency_id, name, status, created_by, updated_by)
    values (v_g, v_name, p_status, auth.uid(), auth.uid()) returning id into v_id;
  else
    update public.group_project_partners set name = v_name, status = p_status, updated_at = now(), updated_by = auth.uid()
    where id = p_id and agency_id = v_g returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform public.audit_log('group_project.partner_save', 'group_project_partner', v_id::text, null,
    jsonb_build_object('name', v_name, 'status', p_status), null, 'agency');
  return v_id;
end $$;
revoke execute on function public.group_project_partner_save(uuid, text, text) from public, anon;
grant execute on function public.group_project_partner_save(uuid, text, text) to authenticated, service_role;

-- adiciona uma pessoa pela conta que já existe (o e-mail do cadastro)
create or replace function public.group_project_partner_member_add(p_partner uuid, p_email text, p_name text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id(); v_email text := lower(btrim(coalesce(p_email, ''))); v_user uuid; v_name text; v_partner text;
        v_explicit text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if not public.is_groscove_admin() or v_g is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.name into v_partner from public.group_project_partners p where p.id = p_partner and p.agency_id = v_g and p.status = 'active';
  if v_partner is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_email_ok(v_email) or char_length(btrim(coalesce(p_name, ''))) > 80 then raise exception 'invalid_input' using errcode = '22023'; end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_email limit 1;
  if v_user is null then raise exception 'no_account' using errcode = 'P0002'; end if;
  if exists (select 1 from public.agency_members m where m.agency_id = v_g and m.user_id = v_user and m.revoked_at is null) then
    raise exception 'already_groscove' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.group_project_partner_members m where m.user_id = v_user and m.revoked_at is null and m.partner_id <> p_partner) then
    raise exception 'already_partner' using errcode = 'P0001';
  end if;
  v_name := coalesce(v_explicit, nullif(btrim((select pr.display_name from public.profiles pr where pr.id = v_user)), ''), '');
  -- de volta à organização: o nome que o Adm deu antes fica, a não ser que ele mande outro
  insert into public.group_project_partner_members (partner_id, user_id, display_name, added_by)
  values (p_partner, v_user, left(v_name, 80), auth.uid())
  on conflict (partner_id, user_id) do update set revoked_at = null, revoked_by = null, added_at = now(), added_by = auth.uid(),
    display_name = case when v_explicit is not null or public.group_project_partner_members.display_name = '' then excluded.display_name
                        else public.group_project_partner_members.display_name end;
  perform public.inbox_notify(v_user, 'group_project_partner_added', '/projetos/plano', jsonb_build_object('partner', left(v_partner, 80)),
    v_g, null, null, null);
  perform public.audit_log('group_project.partner_member_add', 'group_project_partner', p_partner::text, null,
    jsonb_build_object('user_id', v_user), null, 'agency');
  return v_user;
end $$;
revoke execute on function public.group_project_partner_member_add(uuid, text, text) from public, anon;
grant execute on function public.group_project_partner_member_add(uuid, text, text) to authenticated, service_role;

-- tira a pessoa (perde o acesso na hora; o que ela fez fica no histórico)
create or replace function public.group_project_partner_member_remove(p_partner uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_groscove_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.group_project_partner_members m set revoked_at = now(), revoked_by = auth.uid()
  where m.partner_id = p_partner and m.user_id = p_user and m.revoked_at is null
    and exists (select 1 from public.group_project_partners p where p.id = m.partner_id and p.agency_id = public.groscove_agency_id());
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform public.audit_log('group_project.partner_member_remove', 'group_project_partner', p_partner::text, jsonb_build_object('user_id', p_user), null, null, 'agency');
end $$;
revoke execute on function public.group_project_partner_member_remove(uuid, uuid) from public, anon;
grant execute on function public.group_project_partner_member_remove(uuid, uuid) to authenticated, service_role;

-- 12) a Belgos já entra como organização parceira (as pessoas, a Groscove adiciona pela tela) -----------------------------
insert into public.group_project_partners (agency_id, name)
select public.groscove_agency_id(), 'Belgos' where public.groscove_agency_id() is not null
on conflict do nothing;

-- 13) Storage: planilha e documento no bucket agency-docs; leitura e envio dos anexos do plano ---------------------------
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice '0147: schema storage ausente; bucket e políticas do plano não foram alterados';
    return;
  end if;
  execute $sql$
    update storage.buckets set allowed_mime_types = (
      select array_agg(distinct m order by m) from unnest(coalesce(allowed_mime_types, '{}'::text[])
        || array['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
                 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv']) m)
    where id = 'agency-docs'
  $sql$;
  execute 'drop policy if exists agency_docs_plan_select on storage.objects';
  execute $sql$
    create policy agency_docs_plan_select on storage.objects for select to authenticated
      using (bucket_id = 'agency-docs' and name like '%/plan/%' and public.group_project_path_readable(name))
  $sql$;
  execute 'drop policy if exists agency_docs_plan_insert on storage.objects';
  execute $sql$
    create policy agency_docs_plan_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'agency-docs' and name like '%/plan/%' and public.group_project_upload_allowed(name))
  $sql$;
end $$;

notify pgrst, 'reload schema';
