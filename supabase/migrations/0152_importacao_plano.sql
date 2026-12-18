-- =============================================================================
-- 0152 — Importação do Plano de projetos (Roadmap Belgos + Groscove v2, Fase 5: A12)
--   Os projetos do Will, o arquivo do Jon e as planilhas do dia a dia entram no plano pela própria ferramenta:
--   planilha (.xlsx ou .csv) → colunas → prévia → confirmação. Cada linha vira um projeto com as 30 microetapas e as
--   metas de passagem do modelo padrão da 0137 (o mesmo do 4WAY e do Bob Funk).
--   • Nada se repete: nome igual a um projeto que já existe (sem diferença de acento, maiúscula ou pontuação), nome
--     repetido na própria planilha e número já usado ficam de fora, cada um com o motivo no resultado.
--   • O arquivo original fica guardado (bucket privado agency-docs, <agência>/plan-imports/<importação>.<ext>, envio
--     direto do navegador para a própria reserva < 1 h) e o histórico mostra quem importou, quando e o que entrou.
--   • Só o Gestor+ da Groscove (group_project_can_edit), como criar projeto (resposta aceita na Fase 0).
--   • Projeto novo também pela tela, um de cada vez (group_project_create), com a mesma regra e as mesmas validações
--     da ficha (group_project_save).
--   • A importação é silenciosa projeto a projeto (app.group_project_quiet = on, da 0148): no fim, cada pessoa recebe
--     um aviso só, com a contagem ("você entrou em 3 projetos importados").
--   Compatível com o site publicado: as RPCs existentes mantêm nome e assinatura; group_project_save só ganha o
--   silêncio da importação. Idempotente: pode rodar de novo (a suíte de RLS reaplica).
-- =============================================================================

-- 1) a importação e o arquivo original --------------------------------------------------------------------------------------
create table if not exists public.group_project_imports (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null constraint group_project_imports_agency_fk references public.agencies (id) on delete cascade,
  path text not null constraint group_project_imports_path_unique unique,
  name text not null constraint group_project_imports_name_check check (char_length(name) between 1 and 120),
  mime text not null constraint group_project_imports_mime_check check (mime in ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv')),
  size_bytes bigint not null constraint group_project_imports_size_check check (size_bytes between 1 and 5242880),
  sha256 text constraint group_project_imports_sha_check check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' constraint group_project_imports_status_check check (status in ('pending', 'done')),
  sheet text not null default '' constraint group_project_imports_sheet_check check (char_length(sheet) <= 120),
  settings jsonb not null default '{}'::jsonb constraint group_project_imports_settings_check check (jsonb_typeof(settings) = 'object'),
  rows_total int not null default 0 constraint group_project_imports_rows_check check (rows_total between 0 and 5000),
  created_count int not null default 0 constraint group_project_imports_created_check check (created_count between 0 and 999),
  skipped_count int not null default 0 constraint group_project_imports_skipped_check check (skipped_count between 0 and 5000),
  result jsonb not null default '[]'::jsonb constraint group_project_imports_result_check check (jsonb_typeof(result) = 'array'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  applied_at timestamptz,
  constraint group_project_imports_path_check check (path ~ ('^' || agency_id::text || '/plan-imports/' || id::text || '\.(xlsx|csv)$')),
  constraint group_project_imports_done_check check (status = 'pending' or (applied_at is not null and sha256 is not null))
);
create index if not exists group_project_imports_done_idx on public.group_project_imports (agency_id, applied_at desc) where status = 'done';
create index if not exists group_project_imports_pending_idx on public.group_project_imports (created_at) where status = 'pending';

alter table public.group_project_imports enable row level security;
revoke all on public.group_project_imports from public, anon, authenticated;
grant all on public.group_project_imports to service_role;

-- de onde veio o projeto (importação e linha da planilha); o projeto fica se a importação sumir
alter table public.group_projects add column if not exists import_id uuid;
alter table public.group_projects add column if not exists import_row int;
alter table public.group_projects drop constraint if exists group_projects_import_fk;
alter table public.group_projects add constraint group_projects_import_fk foreign key (import_id) references public.group_project_imports (id) on delete set null;
alter table public.group_projects drop constraint if exists group_projects_import_row_check;
alter table public.group_projects add constraint group_projects_import_row_check check (import_row is null or import_row between 1 and 100000);
create index if not exists group_projects_import_idx on public.group_projects (import_id) where import_id is not null;

-- 2) apoio ---------------------------------------------------------------------------------------------------------------------
-- chave do nome para "nada se repete": sem acento, minúscula, pontuação e espaços viram um espaço só
-- (a tela usa a mesma regra na prévia; o banco decide na hora de criar)
create or replace function public.group_project_name_key(p text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(lower(coalesce(public.f_unaccent(p), '')), '[^a-z0-9]+', ' ', 'g'))
$$;
revoke execute on function public.group_project_name_key(text) from public, anon;
grant execute on function public.group_project_name_key(text) to authenticated, service_role;

-- modelo padrão de projeto (0137): 5 metas de passagem e 30 microetapas; a equipe ajusta depois, na ficha
create or replace function public.group_project_template()
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'goals', jsonb_build_array(
      'Projeto claramente definido e aprovado internamente.',
      'Plano de execução completo e aprovado.',
      'Projeto pronto para entrar em execução.',
      'Escopo executado e resultados registrados.',
      'Projeto formalmente concluído e documentado.'),
    'steps', jsonb_build_array(
      'Definir objetivo final', 'Definir proposta de valor', 'Mapear envolvidos e decisores',
      'Definir escopo e limites', 'Levantar informações/documentos', 'Registrar pendências e premissas',
      'Definir estratégia de execução', 'Criar cronograma macro', 'Definir recursos necessários',
      'Mapear parceiros/oportunidades', 'Definir entregas e indicadores', 'Mapear riscos e dependências',
      'Produzir materiais necessários', 'Formalizar responsabilidades', 'Fechar parceiros/fornecedores',
      'Organizar documentação', 'Preparar comunicação/conteúdo', 'Realizar checklist de prontidão',
      'Iniciar operação/piloto', 'Acompanhar entregas', 'Resolver impedimentos',
      'Registrar decisões e mudanças', 'Medir resultados parciais', 'Concluir entregas previstas',
      'Validar resultado final', 'Resolver pendências', 'Fechar financeiro/documental',
      'Organizar arquivos e evidências', 'Realizar avaliação interna', 'Definir continuidade ou encerramento'))
$$;
revoke execute on function public.group_project_template() from public, anon;
grant execute on function public.group_project_template() to authenticated, service_role;

-- próximo número livre da ordem oficial (1 a 999): depois do maior; sem espaço no fim, o primeiro buraco
create or replace function public.group_project_next_number(p_agency uuid)
returns int language sql stable set search_path = '' as $$
  select coalesce(
    (select max(p.number) + 1 from public.group_projects p where p.agency_id = p_agency having coalesce(max(p.number), 0) < 999),
    (select min(n.n) from generate_series(1, 999) as n(n)
      where not exists (select 1 from public.group_projects p where p.agency_id = p_agency and p.number = n.n)))
$$;
revoke execute on function public.group_project_next_number(uuid) from public, anon, authenticated;
grant execute on function public.group_project_next_number(uuid) to service_role;

-- 3) ficha: a mesma regra da 0147, calada durante a importação em lote -----------------------------------------------------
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

  -- 0152: a importação em lote (app.group_project_quiet = on) não avisa projeto a projeto; no fim vai um aviso por pessoa
  if coalesce(current_setting('app.group_project_quiet', true), '') <> 'on' then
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
  end if;
  perform public.audit_log('group_project.save', 'group_project', v.id::text, null, p_data - 'plan' - 'notes' - 'objective', null, 'agency');
end $$;
revoke execute on function public.group_project_save(uuid, jsonb) from public, anon;
grant execute on function public.group_project_save(uuid, jsonb) to authenticated, service_role;

-- 4) criar projeto ------------------------------------------------------------------------------------------------------------
-- núcleo (sem checar quem chama nem travar a numeração: quem chama faz as duas coisas). Nome e prioridade obrigatórios;
-- número livre ou o próximo; o resto passa por group_project_save (responsáveis, parceira, valor, prazo, situação...).
create or replace function public.group_project_create_core(p_data jsonb, p_import uuid, p_row int)
returns public.group_projects language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id(); v_name text; v_priority text; v_number int; v_t jsonb; v_rest jsonb;
        v public.group_projects%rowtype; i int;
begin
  if v_g is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_name := btrim(coalesce(p_data ->> 'name', ''));
  if char_length(v_name) not between 2 and 120 or public.group_project_name_key(v_name) = '' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_priority := coalesce(p_data ->> 'priority', '');
  if v_priority not in ('urgent', 'important', 'structural', 'circumstantial') then raise exception 'invalid_input' using errcode = '22023'; end if;
  if exists (select 1 from public.group_projects p where p.agency_id = v_g and public.group_project_name_key(p.name) = public.group_project_name_key(v_name)) then
    raise exception 'duplicate_name' using errcode = 'P0001';
  end if;
  if nullif(p_data ->> 'number', '') is not null then
    begin v_number := (p_data ->> 'number')::int; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
    if v_number is null or v_number not between 1 and 999 then raise exception 'invalid_input' using errcode = '22023'; end if;
    if exists (select 1 from public.group_projects p where p.agency_id = v_g and p.number = v_number) then
      raise exception 'number_taken' using errcode = 'P0001';
    end if;
  else
    v_number := public.group_project_next_number(v_g);
    if v_number is null then raise exception 'plan_full' using errcode = 'P0001'; end if;
  end if;
  v_t := public.group_project_template();
  insert into public.group_projects (agency_id, number, name, priority, stage_goals, import_id, import_row, updated_by)
  values (v_g, v_number, v_name, v_priority,
          array(select x from jsonb_array_elements_text(v_t -> 'goals') with ordinality as e(x, o) order by o),
          p_import, p_row, auth.uid())
  returning * into v;
  for i in 1 .. 30 loop
    insert into public.group_project_steps (project_id, stage, position, title, updated_by)
    values (v.id, ((i - 1) / 6) + 1, ((i - 1) % 6) + 1, v_t -> 'steps' ->> (i - 1), auth.uid());
  end loop;
  v_rest := p_data - 'name' - 'priority' - 'number';
  if v_rest <> '{}'::jsonb then
    perform public.group_project_save(v.id, v_rest);
  end if;
  perform public.audit_log('group_project.create', 'group_project', v.id::text, null,
    jsonb_build_object('number', v_number, 'name', v_name, 'priority', v_priority, 'import_id', p_import, 'import_row', p_row), null, 'agency');
  select * into v from public.group_projects p where p.id = v.id;
  return v;
end $$;
revoke execute on function public.group_project_create_core(jsonb, uuid, int) from public, anon, authenticated;
grant execute on function public.group_project_create_core(jsonb, uuid, int) to service_role;

-- um projeto pela tela (Gestor+): devolve id e número; quem virou responsável ou apoio recebe o aviso da ficha
create or replace function public.group_project_create(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.group_projects%rowtype; v_g uuid := public.groscove_agency_id();
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_g is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- uma numeração por vez (dois gestores criando ao mesmo tempo não pegam o mesmo número)
  perform pg_advisory_xact_lock(hashtext('group_projects:' || v_g::text));
  v := public.group_project_create_core(p_data, null, null);
  return jsonb_build_object('id', v.id, 'number', v.number);
end $$;
revoke execute on function public.group_project_create(jsonb) from public, anon;
grant execute on function public.group_project_create(jsonb) to authenticated, service_role;

-- 5) importação: reserva → envio do navegador → aplicar -----------------------------------------------------------------------
-- o que a prévia precisa (Gestor+): a equipe e as parceiras com e-mail (para reconhecer o responsável pelo nome ou
-- e-mail), os projetos que já existem e as importações feitas (para avisar quando o mesmo arquivo volta)
create or replace function public.group_project_import_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id();
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', coalesce(nullif(btrim(m.display_name), ''), u.email),
                                                            'email', lower(coalesce(u.email, ''))) order by coalesce(nullif(btrim(m.display_name), ''), u.email))
                           from public.agency_members m join auth.users u on u.id = m.user_id
                          where m.agency_id = v_g and m.revoked_at is null), '[]'::jsonb),
    'partners', coalesce((select jsonb_agg(jsonb_build_object('id', pp.id, 'name', pp.name, 'members',
                             coalesce((select jsonb_agg(jsonb_build_object('id', pm.user_id, 'name', coalesce(nullif(btrim(pm.display_name), ''), u.email),
                                                                           'email', lower(coalesce(u.email, ''))) order by pm.added_at)
                                         from public.group_project_partner_members pm join auth.users u on u.id = pm.user_id
                                        where pm.partner_id = pp.id and pm.revoked_at is null), '[]'::jsonb)) order by pp.name)
                            from public.group_project_partners pp where pp.agency_id = v_g and pp.status = 'active'), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'name', p.name) order by p.number)
                            from public.group_projects p where p.agency_id = v_g), '[]'::jsonb),
    'imports', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'sha256', i.sha256, 'applied_at', i.applied_at,
                                                           'created_count', i.created_count) order by i.applied_at desc)
                           from public.group_project_imports i where i.agency_id = v_g and i.status = 'done'), '[]'::jsonb));
end $$;
revoke execute on function public.group_project_import_context() from public, anon;
grant execute on function public.group_project_import_context() to authenticated, service_role;

-- reserva: o banco escolhe o caminho; planilha .xlsx ou .csv de até 5 MB
create or replace function public.group_project_import_reserve(p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id(); v_id uuid := gen_random_uuid(); v_mime text; v_ext text; v_size bigint; v_name text; v_path text;
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_g is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p_meta is null or jsonb_typeof(p_meta) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_mime := coalesce(p_meta ->> 'mime_type', '');
  v_ext := case v_mime when 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' then 'xlsx' when 'text/csv' then 'csv' end;
  if v_ext is null then raise exception 'invalid_file_type' using errcode = '22023'; end if;
  begin v_size := (p_meta ->> 'size_bytes')::bigint; exception when others then raise exception 'invalid_input' using errcode = '22023'; end;
  if v_size is null or v_size < 1 or v_size > 5242880 then raise exception 'file_too_large' using errcode = '22023'; end if;
  v_name := left(btrim(coalesce(p_meta ->> 'name', '')), 120);
  if v_name = '' then v_name := 'planilha.' || v_ext; end if;
  -- uma conta não segura mais que 10 reservas abertas por hora
  if (select count(*) from public.group_project_imports i where i.created_by = auth.uid() and i.status = 'pending'
        and i.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  v_path := v_g::text || '/plan-imports/' || v_id::text || '.' || v_ext;
  insert into public.group_project_imports (id, agency_id, path, name, mime, size_bytes, created_by)
  values (v_id, v_g, v_path, v_name, v_mime, v_size, auth.uid());
  return jsonb_build_object('id', v_id, 'path', v_path);
end $$;
revoke execute on function public.group_project_import_reserve(jsonb) from public, anon;
grant execute on function public.group_project_import_reserve(jsonb) to authenticated, service_role;

-- aplicar (quem reservou, em até 1 h, com o arquivo já no Storage): p_data = {sha256, sheet, settings, rows_total,
-- projects: [{row, data: {name, priority, number?, category?, score?, objective?, notes?, owner_id?, support_ids?,
-- partner_id?, partner_owner_id?, value_cents?, due_on?, status?}}]}. Cada linha vira projeto ou fica de fora com o
-- motivo (exists, repeated, number_taken, invalid); uma linha com problema não derruba as outras.
create or replace function public.group_project_import_apply(p_import uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id(); imp public.group_project_imports%rowtype; v_actor uuid := auth.uid();
        r record; v_item jsonb; v_data jsonb; v_row int; v_key text; v_keys text[] := '{}'; v_number int; v_existing int;
        v_p public.group_projects%rowtype; v_result jsonb := '[]'::jsonb; v_created uuid[] := '{}'; v_n_created int := 0;
        v_n_skipped int := 0; v_code text; v_rows int := 0; v_settings jsonb := '{}'::jsonb;
        u uuid; v_count int; v_first uuid; v_partner_side boolean;
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data -> 'projects') is distinct from 'array'
     or jsonb_array_length(p_data -> 'projects') > 999 or coalesce(p_data ->> 'sha256', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if jsonb_typeof(p_data -> 'settings') = 'object' then
    v_settings := p_data -> 'settings';
    if octet_length(v_settings::text) > 20000 then raise exception 'invalid_input' using errcode = '22023'; end if;
  end if;
  if jsonb_typeof(p_data -> 'rows_total') = 'number' then
    v_rows := least(greatest(floor((p_data ->> 'rows_total')::numeric), 0), 5000)::int;
  end if;
  select * into imp from public.group_project_imports i where i.id = p_import and i.agency_id = v_g for update;
  if imp.id is null or imp.created_by is distinct from v_actor or imp.status <> 'pending' then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if imp.created_at < now() - interval '1 hour' then raise exception 'import_expired' using errcode = 'P0001'; end if;
  if to_regclass('storage.objects') is not null then
    if not exists (select 1 from storage.objects o where o.bucket_id = 'agency-docs' and o.name = imp.path) then
      raise exception 'file_missing' using errcode = 'P0001';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('group_projects:' || v_g::text));
  perform set_config('app.group_project_quiet', 'on', true);
  for r in select e.value as item from jsonb_array_elements(p_data -> 'projects') with ordinality as e(value, o) order by e.o loop
    v_item := r.item;
    v_data := case when jsonb_typeof(v_item) = 'object' then v_item -> 'data' end;
    v_row := case when jsonb_typeof(v_item -> 'row') = 'number' and (v_item ->> 'row') ~ '^[0-9]{1,6}$' then (v_item ->> 'row')::int end;
    if v_row is null or v_row < 1 or v_row > 100000 or v_data is null or jsonb_typeof(v_data) <> 'object' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    v_key := public.group_project_name_key(v_data ->> 'name');
    if v_key <> '' and v_key = any (v_keys) then
      v_result := v_result || jsonb_build_object('row', v_row, 'outcome', 'repeated');
      v_n_skipped := v_n_skipped + 1;
      continue;
    end if;
    select p.number into v_existing from public.group_projects p
     where p.agency_id = v_g and v_key <> '' and public.group_project_name_key(p.name) = v_key order by p.number limit 1;
    if v_existing is not null then
      v_result := v_result || jsonb_build_object('row', v_row, 'outcome', 'exists', 'number', v_existing);
      v_n_skipped := v_n_skipped + 1;
      continue;
    end if;
    v_number := case when (v_data ->> 'number') ~ '^[0-9]{1,3}$' then (v_data ->> 'number')::int end;
    if v_number is not null and exists (select 1 from public.group_projects p where p.agency_id = v_g and p.number = v_number) then
      v_result := v_result || jsonb_build_object('row', v_row, 'outcome', 'number_taken', 'number', v_number);
      v_n_skipped := v_n_skipped + 1;
      continue;
    end if;
    begin
      v_p := public.group_project_create_core(v_data, imp.id, v_row);
      v_keys := v_keys || v_key;
      v_created := v_created || v_p.id;
      v_n_created := v_n_created + 1;
      v_result := v_result || jsonb_build_object('row', v_row, 'outcome', 'created', 'number', v_p.number);
    exception when others then
      get stacked diagnostics v_code = message_text;
      v_result := v_result || jsonb_build_object('row', v_row, 'outcome', 'invalid', 'code', left(coalesce(v_code, ''), 40));
      v_n_skipped := v_n_skipped + 1;
    end;
  end loop;
  perform set_config('app.group_project_quiet', '', true);

  -- um aviso por pessoa (responsável, apoio e, do lado parceiro, a pessoa responsável ou a organização), menos quem importou
  for u, v_count, v_first, v_partner_side in
    select x.id, count(distinct p.id)::int, (array_agg(p.id order by p.number))[1],
           not exists (select 1 from public.agency_members m where m.agency_id = v_g and m.user_id = x.id and m.revoked_at is null)
      from public.group_projects p, unnest(public.group_project_people(p.owner_id, p.support_ids, p.partner_id, p.partner_owner_id)) as x(id)
     where p.id = any (v_created) and x.id is distinct from v_actor
     group by x.id
  loop
    perform public.inbox_notify(u, 'group_project_imported', case when v_partner_side then '/projetos/plano' else '/agencia/plano-de-projetos' end,
      jsonb_build_object('count', v_count::text, 'file', left(imp.name, 80)), v_g, 'group_project', v_first,
      'gp_import:' || imp.id::text || ':' || u::text);
  end loop;

  update public.group_project_imports set status = 'done', sha256 = p_data ->> 'sha256', sheet = left(coalesce(p_data ->> 'sheet', ''), 120),
    settings = v_settings, rows_total = greatest(v_rows, jsonb_array_length(p_data -> 'projects')), created_count = v_n_created,
    skipped_count = v_n_skipped, result = v_result, applied_at = now()
  where id = imp.id;
  perform public.audit_log('group_project.import', 'group_project_import', imp.id::text, null,
    jsonb_build_object('file', imp.name, 'sha256', p_data ->> 'sha256', 'created', v_n_created, 'skipped', v_n_skipped), null, 'agency');
  return jsonb_build_object('id', imp.id, 'created', v_n_created, 'skipped', v_n_skipped, 'result', v_result);
end $$;
revoke execute on function public.group_project_import_apply(uuid, jsonb) from public, anon;
grant execute on function public.group_project_import_apply(uuid, jsonb) to authenticated, service_role;

-- histórico (Gestor+): as importações feitas, com quem importou, o que entrou e o que ficou de fora
create or replace function public.group_project_imports_list(p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id();
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.applied_at desc) from (
    select i.id, i.name, i.mime, i.size_bytes, i.sha256, i.sheet, i.rows_total, i.created_count, i.skipped_count, i.applied_at, i.result,
           coalesce((select nullif(btrim(m.display_name), '') from public.agency_members m
                      where m.agency_id = i.agency_id and m.user_id = i.created_by order by m.revoked_at nulls first limit 1),
                    (select u.email from auth.users u where u.id = i.created_by)) as created_by_name,
           coalesce((select jsonb_agg(jsonb_build_object('number', p.number, 'name', p.name, 'row', p.import_row) order by p.number)
                       from public.group_projects p where p.import_id = i.id), '[]'::jsonb) as projects
      from public.group_project_imports i
     where i.agency_id = v_g and i.status = 'done'
     order by i.applied_at desc
     limit greatest(1, least(coalesce(p_limit, 20), 100))) x), '[]'::jsonb);
end $$;
revoke execute on function public.group_project_imports_list(int) from public, anon;
grant execute on function public.group_project_imports_list(int) to authenticated, service_role;

-- baixar o original (Gestor+): o servidor assina a URL (60 s) com o caminho devolvido
create or replace function public.group_project_import_open(p_import uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare i public.group_project_imports%rowtype;
begin
  if not public.group_project_can_edit() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into i from public.group_project_imports x where x.id = p_import and x.agency_id = public.groscove_agency_id() and x.status = 'done';
  if i.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('path', i.path, 'name', i.name, 'mime', i.mime);
end $$;
revoke execute on function public.group_project_import_open(uuid) from public, anon;
grant execute on function public.group_project_import_open(uuid) to authenticated, service_role;

-- políticas do Storage: ler (Gestor+ as feitas; quem reservou, a própria reserva, para o servidor conferir na hora de
-- aplicar) e enviar (só a própria reserva pendente, feita há menos de 1 hora)
create or replace function public.group_project_import_readable(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_path is not null and exists (
    select 1 from public.group_project_imports i
     where i.path = p_path
       and ((i.status = 'done' and public.group_project_can_edit())
            or (i.status = 'pending' and i.created_by = auth.uid() and i.created_at > now() - interval '1 hour')))
$$;
revoke execute on function public.group_project_import_readable(text) from public, anon;
grant execute on function public.group_project_import_readable(text) to authenticated, service_role;

create or replace function public.group_project_import_upload_allowed(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (select 1 from public.group_project_imports i where i.path = p_path and i.status = 'pending'
    and i.created_by = auth.uid() and i.created_at > now() - interval '1 hour')
$$;
revoke execute on function public.group_project_import_upload_allowed(text) from public, anon;
grant execute on function public.group_project_import_upload_allowed(text) to authenticated, service_role;

-- reservas não aplicadas há mais de 24 h (cron: apaga no Storage e depois as linhas)
create or replace function public.group_project_import_orphans(p_limit int default 200)
returns setof text language sql stable security definer set search_path = '' as $$
  select i.path from public.group_project_imports i
  where i.status = 'pending' and i.created_at < now() - interval '24 hours'
  order by i.created_at limit greatest(1, least(coalesce(p_limit, 200), 1000))
$$;
revoke execute on function public.group_project_import_orphans(int) from public, anon, authenticated;
grant execute on function public.group_project_import_orphans(int) to service_role;

create or replace function public.group_project_import_orphans_purge(p_paths text[])
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from public.group_project_imports i where i.status = 'pending' and i.path = any (coalesce(p_paths, '{}'::text[]))
    and i.created_at < now() - interval '24 hours';
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.group_project_import_orphans_purge(text[]) from public, anon, authenticated;
grant execute on function public.group_project_import_orphans_purge(text[]) to service_role;

-- 6) aviso novo: projetos importados (um por pessoa e importação) ----------------------------------------------------------------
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
  'routine_added', 'routine_changed', 'routine_reminder', 'routine_action', 'routine_action_due',
  -- 0152
  'group_project_imported'));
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
    'routine_added', 'routine_changed', 'routine_reminder', 'routine_action', 'routine_action_due',
    -- 0152: projetos importados (um aviso por pessoa e importação)
    'group_project_imported')
$$;

-- 7) Storage: o original da importação no bucket agency-docs -------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise notice '0152: schema storage ausente; políticas da importação não foram criadas';
    return;
  end if;
  -- planilha (.xlsx e .csv) no bucket: já entrou na 0147; repete aqui para não depender dela
  execute $sql$
    update storage.buckets set allowed_mime_types = (
      select array_agg(distinct m order by m) from unnest(coalesce(allowed_mime_types, '{}'::text[])
        || array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv']) m)
    where id = 'agency-docs'
  $sql$;
  execute 'drop policy if exists agency_docs_plan_import_select on storage.objects';
  execute $sql$
    create policy agency_docs_plan_import_select on storage.objects for select to authenticated
      using (bucket_id = 'agency-docs' and name like '%/plan-imports/%' and public.group_project_import_readable(name))
  $sql$;
  execute 'drop policy if exists agency_docs_plan_import_insert on storage.objects';
  execute $sql$
    create policy agency_docs_plan_import_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'agency-docs' and name like '%/plan-imports/%' and public.group_project_import_upload_allowed(name))
  $sql$;
end $$;

notify pgrst, 'reload schema';
