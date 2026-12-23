-- =============================================================================
-- 0157 — O cadastro continua o perfil que a Groscove já criou (sem duplicar)
--
-- Pedido de 22/12/2026: a pessoa se cadastra com o próprio e-mail (ex.: Gmail) e o pedido vai para a aprovação. Se a
-- Groscove já criou o perfil dela (ex.: um famoso do casting), a conta nova tem que ser ligada a esse perfil: hoje duplica.
--
-- Como era: a 0126 já perguntava "É você?" no primeiro acesso, mas (a) só procurava pelo nome civil do cadastro, nunca pelo
-- artístico; (b) sem nenhum nome parecido, abria direto a criação, e um nome igual ao de um perfil do casting passava sem
-- aviso; (c) quem aprova a conta não via que o perfil já existia; (d) o pedido da pessoa ficava em outra tela
-- (Casting › Pedidos), só para o Adm da Indústria; (e) página criada sem ficha no casting nem aparecia.
--
-- O que muda (nenhuma tabela nova):
--   1. Nome artístico no pedido (account_approvals.stage_name): a pessoa diz como é conhecida; serve só para achar o perfil.
--   2. Quem aprova vê, em cada pedido, os perfis sem conta que podem ser da pessoa: mesmo e-mail do casting, mesmo nome ou
--      nome parecido. "Aprovar e ligar" faz tudo de uma vez: aprova, liga a conta ao perfil e fecha o passo a passo.
--      Vê também quando o nome já é de um Hero com conta: a pessoa pode estar se cadastrando pela segunda vez.
--   3. Uma função só liga conta a perfil (account_link_profile): ficha do casting com ou sem página, ou página sem ficha.
--      Se a conta já tinha criado a própria página: ficha sem página fica com a página da pessoa; ficha com página fica
--      com a da Groscove e a repetida sai do ar (os seguidores passam). Página com post publicado não sai: recusa.
--   4. profile_claims vira o registro de todas as ligações (pedido da pessoa ou decisão de quem aprova), inclusive "não é a
--      mesma pessoa", que tira o par da lista de possíveis repetidos.
--   5. Desfazer: a conta sai do perfil na hora, a autorização de imagem dada por ela é revogada, o pedido fica recusado e a
--      página que tinha saído do ar volta para a pessoa.
--   6. Criar um Hero com o nome (ou o e-mail) de um perfil que já existe é recusado (profile_exists; hero_exists quando ele
--      já tem conta); quem não é a pessoa confirma que é outra e segue. Quem já está ligado a uma ficha sem página cria a
--      página DELA (antes, nascia uma página solta).
--   7. O pedido "É você?" vai para quem aprova cadastros, na mesma tela.
-- Nada é ligado sozinho: nome igual não prova quem é a pessoa, e o perfil dá acesso a propostas, valores e documentos.
-- Idempotente.
-- =============================================================================

-- 1) nome artístico no pedido -------------------------------------------------------------------------------------------
alter table public.account_approvals add column if not exists stage_name text;
alter table public.account_approvals drop constraint if exists account_approvals_stage_name_check;
alter table public.account_approvals add constraint account_approvals_stage_name_check
  check (stage_name is null or char_length(stage_name) between 2 and 80);
comment on column public.account_approvals.stage_name is 'Como a pessoa é conhecida (0157): ajuda a achar o perfil que a Groscove já criou. Não é conferido.';

-- a própria pessoa informa (no cadastro ou na tela de espera); vazio limpa
create or replace function public.account_stage_name_set(p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_name text := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if v_name is not null and char_length(v_name) not between 2 and 80 then raise exception 'invalid_input' using errcode = '22023'; end if;
  update public.account_approvals set stage_name = v_name, updated_at = now() where user_id = auth.uid() and status <> 'rejected';
  if not found then raise exception 'not_pending' using errcode = 'P0001'; end if;
  return v_name;
end $$;
revoke execute on function public.account_stage_name_set(text) from public, anon;
grant execute on function public.account_stage_name_set(text) to authenticated, service_role;

-- a tela de espera mostra o que a pessoa informou (0141 + stage_name)
create or replace function public.account_access_status()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
        v_row public.account_approvals%rowtype;
        v_email text;
        v_name text;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select u.email, coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                          nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), p.display_name)
    into v_email, v_name
  from auth.users u left join public.profiles p on p.id = u.id where u.id = v_uid;
  select * into v_row from public.account_approvals a where a.user_id = v_uid;
  if v_row.user_id is null then
    -- conta sem registro (não deveria acontecer depois da 0141): entra na fila como pendente
    insert into public.account_approvals (user_id, email, status, origin) values (v_uid, lower(v_email), 'pending', 'other')
    on conflict (user_id) do nothing;
    insert into public.account_approval_events (user_id, action, status, requested_profile) values (v_uid, 'requested', 'pending', 'consumer');
    perform public.account_claims_sync(v_uid);
    select * into v_row from public.account_approvals a where a.user_id = v_uid;
  end if;
  return jsonb_build_object(
    'status', v_row.status, 'requested_profile', v_row.requested_profile, 'profile_confirmed', v_row.profile_confirmed,
    'origin', v_row.origin, 'requested_at', v_row.requested_at, 'decided_at', v_row.decided_at,
    'app_only', public.account_app_only(v_uid), 'email', v_email, 'name', v_name, 'stage_name', v_row.stage_name);
end $$;
revoke execute on function public.account_access_status() from public, anon;
grant execute on function public.account_access_status() to authenticated, service_role;

-- a trava da Data API libera a função nova para quem ainda espera (0141 + account_stage_name_set)
create or replace function public.api_access_gate()
returns void language plpgsql security invoker set search_path = '' as $$
declare v_claims jsonb;
        v_uid uuid;
        v_status text;
        v_fn text;
begin
  begin
    v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    if v_claims is null or (v_claims ->> 'role') is distinct from 'authenticated' then return; end if;
    v_uid := nullif(v_claims ->> 'sub', '')::uuid;
    if v_uid is null then return; end if;
    select a.status into v_status from public.account_approvals a where a.user_id = v_uid;
    if v_status = 'approved' then return; end if;
    v_fn := substring(coalesce(current_setting('request.path', true), '') from 'rpc/([A-Za-z0-9_]+)/?$');
  exception when others then
    return;
  end;
  if v_fn in ('account_access_status', 'account_request_profile', 'account_stage_name_set', 'public_settings') then return; end if;
  raise exception '%', 'account_' || coalesce(v_status, 'pending')
    using errcode = '42501', hint = 'Cadastro aguardando aprovação da Presidência.';
end $$;
revoke execute on function public.api_access_gate() from public;
grant execute on function public.api_access_gate() to anon, authenticated, service_role;

-- 2) profile_claims: o registro das ligações (pedido da pessoa ou decisão de quem aprova) -------------------------------------
alter table public.profile_claims alter column talent_id drop not null;
alter table public.profile_claims add column if not exists creator_id uuid;
alter table public.profile_claims drop constraint if exists profile_claims_creator_id_fkey;
alter table public.profile_claims add constraint profile_claims_creator_id_fkey
  foreign key (creator_id) references public.creator_profiles (id) on delete cascade;
alter table public.profile_claims drop constraint if exists profile_claims_target_check;
alter table public.profile_claims add constraint profile_claims_target_check check (num_nonnulls(talent_id, creator_id) = 1);
alter table public.profile_claims add column if not exists source text not null default 'self';
alter table public.profile_claims drop constraint if exists profile_claims_source_check;
alter table public.profile_claims add constraint profile_claims_source_check check (source in ('self', 'approver'));
alter table public.profile_claims add column if not exists undo jsonb;
create index if not exists profile_claims_user_idx on public.profile_claims (user_id, status);
comment on column public.profile_claims.creator_id is 'Página sem ficha no casting (0157). Com ficha, o alvo é talent_id.';
comment on column public.profile_claims.source is 'self = a pessoa pediu ("É você?"); approver = quem aprova o cadastro ligou ou disse que não é a mesma pessoa.';
comment on column public.profile_claims.undo is 'O que volta se a ligação for desfeita: {"own_page": true} (a página já era da conta e virou a da ficha) ou {"retired": id, "status": situação} (página repetida que saiu do ar).';
-- a própria pessoa vê o que pediu e o que foi ligado; "não é a mesma pessoa" (decisão de quem aprova) é interno
drop policy if exists profile_claims_select on public.profile_claims;
create policy profile_claims_select on public.profile_claims for select to authenticated
  using ((user_id = (select auth.uid()) and (source = 'self' or status = 'approved'))
         or agency_id = any ((select public.my_agency_ids('admin'))::uuid[])
         or (select public.is_platform_admin()));

-- 3) quem pode ser a pessoa: os perfis de Hero comparados com as contas, por e-mail e nome -----------------------------------------
-- palavras do nome, sem acento, sem partícula e sem "DJ"/"MC" (interno)
create or replace function public.hero_name_words(p text)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct w order by w), '{}'::text[])
  from regexp_split_to_table(lower(public.f_unaccent(coalesce(p, ''))), '[^a-z0-9]+') as w
  where char_length(w) >= 2 and w not in ('da', 'de', 'do', 'das', 'dos', 'di', 'del', 'la', 'the', 'dj', 'mc')
$$;
revoke execute on function public.hero_name_words(text) from public, anon, authenticated;
grant execute on function public.hero_name_words(text) to service_role;

-- os Heros de verdade, um por pessoa: ficha do casting (com ou sem página) e página sem ficha. Fora: demonstração, página da
-- casa (0156) e Indústria inativa. "open" = sem conta e sem suspensão: pode ser ligado (interno)
create or replace function public.hero_people()
returns table (profile_id uuid, talent_id uuid, creator_id uuid, agency_id uuid, name text, page_name text, contact_email text, owner_id uuid, open boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.id, t.creator_id, t.agency_id, t.display_name, c.name, lower(nullif(btrim(t.contact_email), '')), coalesce(t.user_id, c.user_id),
         coalesce(t.user_id, c.user_id) is null and coalesce(c.status::text, '') <> 'suspended'
  from public.talent_profiles t
  join public.agencies a on a.id = t.agency_id and a.status = 'active'
  left join public.creator_profiles c on c.id = t.creator_id
  where t.archived_at is null and not t.is_demo
  union all
  select c.id, null::uuid, c.id, (select public.groscove_agency_id()), c.name, c.name, null::text, c.user_id, c.user_id is null and c.status::text <> 'suspended'
  from public.creator_profiles c
  where not c.is_fictional and c.house_agency_id is null
    and not exists (select 1 from public.talent_profiles t where t.creator_id = c.id and t.archived_at is null)
$$;
revoke execute on function public.hero_people() from public, anon, authenticated;
grant execute on function public.hero_people() to service_role;

-- quem aprova já disse que esta conta não é deste perfil? (interno)
create or replace function public.profile_pair_refused(p_user uuid, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profile_claims k where k.user_id = p_user and k.status = 'rejected' and p_profile in (k.talent_id, k.creator_id))
$$;
revoke execute on function public.profile_pair_refused(uuid, uuid) from public, anon, authenticated;
grant execute on function public.profile_pair_refused(uuid, uuid) to service_role;

-- contas × perfis (interno). rank: 1 = mesmo e-mail do casting, 2 = mesmo nome (sem acento nem espaço), 3 = nome parecido
-- (todas as palavras de um estão no outro; só para quem pediu Hero, para um fã de nome comum não aparecer).
-- owner_id preenchido = o perfil já tem conta (só com o mesmo e-mail ou o mesmo nome): pode ser um segundo cadastro.
-- Conta que já é de uma ficha, de marca ou de Indústria não entra; par já recusado também não.
create or replace function public.account_profile_matches(p_users uuid[])
returns table (user_id uuid, profile_id uuid, agency_id uuid, name text, rank integer, owner_id uuid)
language sql stable security definer set search_path = '' as $$
  with accounts as materialized (
    select a.user_id, lower(u.email::text) as email, a.stage_name, p.full_name, u.raw_user_meta_data as meta, c.name as page,
           a.requested_profile = 'hero' or c.id is not null as hero
    from public.account_approvals a
    join auth.users u on u.id = a.user_id
    left join public.profiles p on p.id = a.user_id
    left join public.creator_profiles c on c.user_id = a.user_id
    where a.user_id = any (p_users)
      and coalesce(u.raw_app_meta_data ->> 'ultra_hero_demo', '') <> 'true'
      and not (public.account_business_kinds(a.user_id) && array['agency', 'brand'])
      and not exists (select 1 from public.talent_profiles t where t.archived_at is null
                        and (t.user_id = a.user_id or (c.id is not null and t.creator_id = c.id)))
  ),
  names as materialized (
    select distinct a.user_id, a.hero, public.brand_name_key(x.name) as key, public.hero_name_words(x.name) as words
    from accounts a cross join lateral (values (a.stage_name), (a.full_name), (a.meta ->> 'full_name'), (a.meta ->> 'name'), (a.page)) as x(name)
    where char_length(public.brand_name_key(x.name)) >= 2
  ),
  people as materialized (
    select h.profile_id, h.agency_id, h.name, h.contact_email, h.owner_id, h.open,
           public.brand_name_key(h.name) as key, public.brand_name_key(h.page_name) as page_key, public.hero_name_words(h.name) as words
    from public.hero_people() h where h.open or h.owner_id is not null
  ),
  pairs as (
    select a.user_id, h.profile_id, 1 as rank from accounts a join people h on h.contact_email = a.email
    union all
    select n.user_id, h.profile_id, 2 from names n join people h on h.key = n.key
    union all
    select n.user_id, h.profile_id, 2 from names n join people h on h.page_key = n.key
    union all
    select n.user_id, h.profile_id, 3 from names n cross join people h
    where n.hero and h.open
      and ((n.words <@ h.words and exists (select 1 from unnest(n.words) w where char_length(w) >= 4))
           or (h.words <@ n.words and exists (select 1 from unnest(h.words) w where char_length(w) >= 4)))
  ),
  best as (select p.user_id, p.profile_id, min(p.rank) as rank from pairs p group by p.user_id, p.profile_id)
  select b.user_id, b.profile_id, h.agency_id, h.name, b.rank, h.owner_id
  from best b join people h on h.profile_id = b.profile_id
  where h.owner_id is distinct from b.user_id and not public.profile_pair_refused(b.user_id, b.profile_id)
$$;
revoke execute on function public.account_profile_matches(uuid[]) from public, anon, authenticated;
grant execute on function public.account_profile_matches(uuid[]) to service_role;

-- o que quem aprova vê de um perfil (interno). Os e-mails (do casting e da conta que já é dele) vão mascarados: servem para
-- conferir, não para copiar
create or replace function public.hero_profile_card(p_profile uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('id', t.id, 'talent_id', t.id, 'name', t.display_name, 'slug', c.slug, 'page_status', c.status,
              'photo', coalesce(c.avatar_url, t.photo_url), 'category', t.category_label, 'city', t.city, 'state', t.state,
              'agency', a.name, 'contact', public.mask_email(t.contact_email), 'account', public.mask_email(u.email::text))
     from public.talent_profiles t join public.agencies a on a.id = t.agency_id
     left join public.creator_profiles c on c.id = t.creator_id
     left join auth.users u on u.id = coalesce(t.user_id, c.user_id)
     where t.id = p_profile),
    (select jsonb_build_object('id', c.id, 'talent_id', null, 'name', c.name, 'slug', c.slug, 'page_status', c.status,
              'photo', c.avatar_url, 'category', null, 'city', null, 'state', null, 'agency', null, 'contact', null, 'account', public.mask_email(u.email::text))
     from public.creator_profiles c left join auth.users u on u.id = c.user_id where c.id = p_profile))
$$;
revoke execute on function public.hero_profile_card(uuid) from public, anon, authenticated;
grant execute on function public.hero_profile_card(uuid) to service_role;

-- quem decide sobre um perfil: quem aprova cadastros, para os da Groscove; os de outra Indústria, o Adm dela (interno)
create or replace function public.can_link_profile(p_agency uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (public.can_approve_access() and p_agency = public.groscove_agency_id()) or public.agency_can(p_agency, 'admin')
$$;
revoke execute on function public.can_link_profile(uuid) from public, anon, authenticated;
grant execute on function public.can_link_profile(uuid) to service_role;

create or replace function public.linkable_agency_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(a.id), '{}'::uuid[]) from public.agencies a where a.status = 'active' and public.can_link_profile(a.id)
$$;
revoke execute on function public.linkable_agency_ids() from public, anon, authenticated;
grant execute on function public.linkable_agency_ids() to service_role;

-- 4) para a tela de aprovação --------------------------------------------------------------------------------------------------
-- perfis que podem ser de cada conta (até 5 por conta, os mais prováveis primeiro): {user_id: [perfil + match]}
create or replace function public.access_profile_matches(p_users uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_agencies uuid[];
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_users is null or cardinality(p_users) > 300 then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_agencies := public.linkable_agency_ids();
  return coalesce((
    select jsonb_object_agg(s.user_id, s.items) from (
      select r.user_id, jsonb_agg(public.hero_profile_card(r.profile_id) || jsonb_build_object('match', (array['email', 'name', 'partial'])[r.rank]) order by r.n) as items
      from (select m.*, row_number() over (partition by m.user_id order by m.rank, m.owner_id is not null, m.name, m.profile_id) as n
            from public.account_profile_matches(p_users) m where m.agency_id = any (v_agencies)) r
      where r.n <= 5
      group by r.user_id) s), '{}'::jsonb);
end $$;
revoke execute on function public.access_profile_matches(uuid[]) from public, anon;
grant execute on function public.access_profile_matches(uuid[]) to authenticated, service_role;

-- quando a sugestão não acha: quem aprova procura o perfil pelo nome (sem acento, palavras em qualquer ordem)
create or replace function public.access_profile_search(p_query text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_agencies uuid[];
        v_words text[] := array(select w from regexp_split_to_table(lower(public.f_unaccent(left(coalesce(p_query, ''), 80))), '[^a-z0-9]+') as w where w <> '');
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(array_to_string(v_words, '')) < 2 then return '[]'::jsonb; end if;
  v_agencies := public.linkable_agency_ids();
  return coalesce((
    select jsonb_agg(public.hero_profile_card(s.profile_id) order by s.n) from (
      select h.profile_id, row_number() over (order by not h.open, h.name, h.profile_id) as n from public.hero_people() h
      where (h.open or h.owner_id is not null) and h.agency_id = any (v_agencies)
        and not exists (select 1 from unnest(v_words) w
                        where lower(public.f_unaccent(h.name || ' ' || coalesce(h.page_name, ''))) not like '%' || w || '%')
      order by n limit 10) s), '[]'::jsonb);
end $$;
revoke execute on function public.access_profile_search(text) from public, anon;
grant execute on function public.access_profile_search(text) to authenticated, service_role;

-- 5) ligar a conta ao perfil (interno; quem chama confere quem decide) -----------------------------------------------------------
create or replace function public.account_link_profile(p_user uuid, p_profile uuid, p_claim uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_email text; v_demo boolean; v_talent uuid; v_page uuid; v_agency uuid; v_name text; v_owner uuid; v_page_status text;
        v_old uuid; v_old_name text; v_old_status text; v_undo jsonb; v_result jsonb; v_claim uuid := p_claim; v_matches boolean;
begin
  select lower(u.email::text), coalesce(u.raw_app_meta_data ->> 'ultra_hero_demo', '') = 'true' into v_email, v_demo from auth.users u where u.id = p_user;
  if v_email is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_demo then raise exception 'demo_account_forbidden' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('hero_person:' || p_user::text));

  -- o alvo: a ficha do casting (pelo id dela ou pelo da página) ou a página sem ficha
  select t.id, t.creator_id into v_talent, v_page from public.talent_profiles t
  where t.archived_at is null and not t.is_demo and (t.id = p_profile or t.creator_id = p_profile) order by (t.id = p_profile) desc limit 1;
  if v_talent is null then
    select c.id into v_page from public.creator_profiles c where c.id = p_profile and c.house_agency_id is null;
    if v_page is null then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  end if;
  -- duas pessoas ligando o mesmo perfil ao mesmo tempo: a segunda lê a situação depois da primeira
  perform pg_advisory_xact_lock(hashtext('hero_profile:' || coalesce(v_talent, v_page)::text));
  if v_talent is not null then
    select t.agency_id, t.display_name, coalesce(t.user_id, c.user_id), c.status::text, lower(coalesce(t.contact_email, '')) = v_email
      into v_agency, v_name, v_owner, v_page_status, v_matches
    from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id where t.id = v_talent;
  else
    select public.groscove_agency_id(), c.name, c.user_id, c.status::text, false into v_agency, v_name, v_owner, v_page_status, v_matches
    from public.creator_profiles c where c.id = v_page;
  end if;
  if v_owner is not null and v_owner <> p_user then raise exception 'already_claimed' using errcode = 'P0001'; end if;
  if v_page_status = 'suspended' then raise exception 'partner_suspended' using errcode = 'P0001'; end if;
  -- uma pessoa, uma ficha do casting
  if exists (select 1 from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id
             where t.archived_at is null and (t.user_id = p_user or c.user_id = p_user) and t.id is distinct from v_talent) then
    raise exception 'user_has_talent' using errcode = 'P0001';
  end if;

  if v_owner is null then
    select c.id, c.name, c.status::text into v_old, v_old_name, v_old_status from public.creator_profiles c where c.user_id = p_user;
    if v_old is not null and v_page is null then
      -- ficha sem página: a página que a pessoa criou passa a ser a da ficha (nada se perde)
      update public.talent_profiles set creator_id = v_old where id = v_talent;
      update public.invitations set status = 'revoked', revoked_at = now() where status = 'pending' and talent_id = v_talent;
      v_page := v_old; v_undo := jsonb_build_object('own_page', true);
      perform public.inbox_notify(p_user, 'hero_account_linked', '/heroi',
        jsonb_build_object('talent', left(v_name, 80), 'name', left(coalesce((select a.name from public.agencies a where a.id = v_agency), ''), 80)),
        v_agency, 'talent', v_talent, 'hero_account_linked:' || v_talent::text || ':' || p_user::text);
    else
      if v_old is not null then
        -- a página repetida sai do ar; com post publicado (ou programa, ou colecionável), ninguém decide sozinho por ela
        if exists (select 1 from public.content k where k.creator_id = v_old and k.status = 'published')
           or exists (select 1 from public.programs g where g.creator_id = v_old)
           or exists (select 1 from public.collectibles l where l.creator_id = v_old) then
          raise exception 'page_has_posts' using errcode = 'P0001';
        end if;
        perform set_config('app.trusted', 'on', true);
        update public.creator_profiles set user_id = null, status = 'suspended' where id = v_old;
        update public.creator_team_members set status = 'removed', removed_at = now(), updated_at = now()
        where creator_profile_id = v_old and user_id = p_user and status = 'active';
        update public.role_assignments set revoked_at = now()
        where user_id = p_user and role = 'creator' and scope_type = 'creator' and scope_id = v_old and revoked_at is null;
        perform set_config('app.trusted', 'off', true);
        insert into public.hero_favorites (user_id, creator_id)
        select f.user_id, v_page from public.hero_favorites f where f.creator_id = v_old and f.user_id <> p_user
        on conflict do nothing;
        v_undo := jsonb_build_object('retired', v_old, 'status', v_old_status);
      end if;
      if v_talent is not null then
        -- o mesmo caminho do acesso criado pela Indústria (0112): dá o papel, revoga convite pendente e avisa a pessoa
        v_result := public.access_provision('talent', v_talent, v_agency, v_email);
        if coalesce(v_result ->> 'account', '') <> 'linked' then raise exception 'claim_link_failed' using errcode = 'P0001'; end if;
      else
        perform set_config('app.trusted', 'on', true);
        update public.creator_profiles set user_id = p_user where id = v_page and user_id is null;
        if not found then raise exception 'already_claimed' using errcode = 'P0001'; end if;
        insert into public.role_assignments (user_id, role, scope_type, scope_id, granted_by)
        values (p_user, 'creator', 'creator', v_page, auth.uid())
        on conflict (user_id, role, scope_id) do update set revoked_at = null;
        perform set_config('app.trusted', 'off', true);
        update public.invitations set status = 'revoked', revoked_at = now() where status = 'pending' and creator_profile_id = v_page and role::text = 'creator';
        perform public.inbox_notify(p_user, 'hero_account_linked', '/heroi',
          jsonb_build_object('talent', left(v_name, 80), 'name', left(coalesce((select a.name from public.agencies a where a.id = v_agency), ''), 80)),
          v_agency, 'account', p_user, 'hero_account_linked:' || v_page::text || ':' || p_user::text);
      end if;
    end if;
  end if;

  -- o cadastro terminou: nada de criar outro Hero depois
  update public.account_onboardings set completed_at = now(), result_id = coalesce(v_page, v_talent)
  where user_id = p_user and kind = 'hero' and completed_at is null;
  update public.account_approvals set requested_profile = 'hero', profile_confirmed = true, updated_at = now()
  where user_id = p_user and requested_profile = 'consumer';

  -- o registro: o pedido da pessoa (se havia) vira aprovado; os outros dela caem
  if v_claim is null then
    select k.id into v_claim from public.profile_claims k
    where k.user_id = p_user and k.status = 'pending' and coalesce(k.talent_id, k.creator_id) = coalesce(v_talent, v_page);
  end if;
  update public.profile_claims set status = 'cancelled' where user_id = p_user and status = 'pending' and id is distinct from v_claim;
  if v_claim is not null then
    update public.profile_claims set status = 'approved', decided_by = auth.uid(), decided_at = now(), undo = v_undo where id = v_claim;
  elsif v_owner is null then
    insert into public.profile_claims (talent_id, creator_id, agency_id, user_id, email, email_matches, status, decided_by, decided_at, source, undo)
    values (v_talent, case when v_talent is null then v_page end, v_agency, p_user, v_email, v_matches, 'approved', auth.uid(), now(), 'approver', v_undo)
    returning id into v_claim;
  end if;
  if v_owner is null then
    perform public.audit_log('hero.account_linked', 'account', p_user::text, null,
      jsonb_strip_nulls(jsonb_build_object('talent_id', v_talent, 'creator_id', v_page, 'claim_id', v_claim, 'email_matches', v_matches, 'undo', v_undo)), null, null);
  end if;
  return jsonb_build_object('linked', true, 'changed', v_owner is null, 'name', v_name,
    'slug', (select c.slug from public.creator_profiles c where c.id = v_page),
    'retired', case when v_undo ? 'retired' then v_old_name end, 'own_page', coalesce((v_undo ->> 'own_page')::boolean, false));
end $$;
revoke execute on function public.account_link_profile(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.account_link_profile(uuid, uuid, uuid) to service_role;

-- a Indústria do perfil (nulo = perfil que não existe mais) (interno)
create or replace function public.hero_profile_agency(p_profile uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select t.agency_id from public.talent_profiles t where t.archived_at is null and (t.id = p_profile or t.creator_id = p_profile) order by (t.id = p_profile) desc limit 1),
    (select public.groscove_agency_id() from public.creator_profiles c where c.id = p_profile and c.house_agency_id is null))
$$;
revoke execute on function public.hero_profile_agency(uuid) from public, anon, authenticated;
grant execute on function public.hero_profile_agency(uuid) to service_role;

-- "Aprovar e ligar a este perfil": aprova (com as mesmas travas da 0146) e liga, tudo ou nada. Conta já aprovada: só liga
create or replace function public.access_profile_link(p_user uuid, p_profile uuid, p_note text default null,
  p_expected_profile text default null, p_expected_status text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_status text; v_agency uuid := public.hero_profile_agency(p_profile);
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user is null or p_profile is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  if p_user = auth.uid() then raise exception 'cannot_decide_self' using errcode = 'P0001'; end if;
  if v_agency is null then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  if not public.can_link_profile(v_agency) then raise exception 'forbidden' using errcode = '42501'; end if;
  select a.status into v_status from public.account_approvals a where a.user_id = p_user for update;
  if v_status is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_status <> 'approved' then
    perform public.presidency_access_decide(p_user, 'approved', p_note, p_expected_profile, p_expected_status);
  elsif coalesce(p_expected_status, 'approved') <> 'approved' then
    raise exception 'already_decided' using errcode = 'P0001';
  end if;
  return public.account_link_profile(p_user, p_profile) || jsonb_build_object('status', 'approved');
end $$;
revoke execute on function public.access_profile_link(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.access_profile_link(uuid, uuid, text, text, text) to authenticated, service_role;

-- "Não é a mesma pessoa": o par sai das sugestões
create or replace function public.access_profile_dismiss(p_user uuid, p_profile uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_agency uuid := public.hero_profile_agency(p_profile); v_talent uuid; v_email text;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_agency is null then raise exception 'profile_not_found' using errcode = 'P0002'; end if;
  if not public.can_link_profile(v_agency) then raise exception 'forbidden' using errcode = '42501'; end if;
  select lower(u.email::text) into v_email from auth.users u where u.id = p_user;
  if v_email is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select t.id into v_talent from public.talent_profiles t where t.archived_at is null and (t.id = p_profile or t.creator_id = p_profile) order by (t.id = p_profile) desc limit 1;
  if exists (select 1 from public.profile_claims k where k.user_id = p_user and k.status = 'rejected' and coalesce(k.talent_id, k.creator_id) = coalesce(v_talent, p_profile)) then
    return false;
  end if;
  insert into public.profile_claims (talent_id, creator_id, agency_id, user_id, email, status, decided_by, decided_at, source)
  values (v_talent, case when v_talent is null then p_profile end, v_agency, p_user, v_email, 'rejected', auth.uid(), now(), 'approver');
  perform public.audit_log('hero.account_not_same', 'account', p_user::text, null, jsonb_build_object('profile_id', coalesce(v_talent, p_profile)), null, null);
  return true;
end $$;
revoke execute on function public.access_profile_dismiss(uuid, uuid) from public, anon;
grant execute on function public.access_profile_dismiss(uuid, uuid) to authenticated, service_role;

-- 6) desfazer: ligou a conta errada ---------------------------------------------------------------------------------------------
-- só ligações feitas por aqui (profile_claims aprovado). A conta perde o perfil na hora; a autorização de imagem que ela deu é
-- revogada (0112); a página que tinha saído do ar volta para ela e, se não havia nenhuma, o cadastro volta para o "É você?".
create or replace function public.access_profile_unlink(p_user uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare k public.profile_claims%rowtype; v_page uuid; v_name text; v_reason text := btrim(coalesce(p_reason, ''));
        v_own boolean; v_retired uuid;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'cannot_decide_self' using errcode = 'P0001'; end if;
  if char_length(v_reason) not between 5 and 500 then raise exception 'justification_required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('hero_person:' || p_user::text));
  select c.* into k from public.profile_claims c where c.user_id = p_user and c.status = 'approved' order by c.decided_at desc nulls last limit 1 for update;
  if k.id is null then raise exception 'not_linked' using errcode = 'P0001'; end if;
  if not public.can_link_profile(k.agency_id) then raise exception 'forbidden' using errcode = '42501'; end if;

  if k.talent_id is not null then
    select t.creator_id, t.display_name into v_page, v_name from public.talent_profiles t where t.id = k.talent_id;
  else
    select c.id, c.name into v_page, v_name from public.creator_profiles c where c.id = k.creator_id;
  end if;
  v_own := coalesce((k.undo ->> 'own_page')::boolean, false);
  v_retired := (k.undo ->> 'retired')::uuid;
  perform set_config('app.trusted', 'on', true);
  if v_own then
    -- a página é da pessoa: volta a ser só dela, e a ficha fica sem página
    update public.talent_profiles set creator_id = null where id = k.talent_id and creator_id = v_page;
    perform public.talent_revoke_for_person_change(k.talent_id);
    perform public.talent_reset_person_data(k.talent_id);
  else
    update public.creator_profiles set user_id = null where id = v_page and user_id = p_user;
    update public.talent_profiles set user_id = null where id = k.talent_id and user_id = p_user;
    update public.creator_team_members set status = 'removed', removed_at = now(), updated_at = now()
    where creator_profile_id = v_page and user_id = p_user and status = 'active';
    update public.role_assignments set revoked_at = now()
    where user_id = p_user and role = 'creator' and scope_id in (v_page, k.talent_id) and revoked_at is null;
    if v_retired is not null then
      -- a página que a pessoa tinha criado volta para ela, na situação em que estava
      update public.creator_profiles set user_id = p_user, status = (k.undo ->> 'status')::public.partner_status where id = v_retired and user_id is null;
      insert into public.role_assignments (user_id, role, scope_type, scope_id, granted_by)
      values (p_user, 'creator', 'creator', v_retired, auth.uid())
      on conflict (user_id, role, scope_id) do update set revoked_at = null;
    end if;
  end if;
  perform set_config('app.trusted', 'off', true);
  update public.profile_claims set status = 'rejected', decided_by = auth.uid(), decided_at = now(), undo = null where id = k.id;
  if not v_own and v_retired is null
     and not exists (select 1 from public.account_onboardings o where o.user_id = p_user and o.kind = 'hero' and o.completed_at is null) then
    insert into public.account_onboardings (user_id, kind, source) values (p_user, 'hero', 'self');
  end if;
  perform public.inbox_notify(p_user, 'profile_claim_decided', case when v_own or v_retired is not null then '/heroi' else '/primeiro-acesso' end,
    jsonb_build_object('talent', left(v_name, 80), 'approved', false), k.agency_id, 'profile_claim', k.id, 'claim_undo:' || k.id::text);
  perform public.audit_log('hero.account_unlinked', 'account', p_user::text,
    jsonb_strip_nulls(jsonb_build_object('talent_id', k.talent_id, 'creator_id', v_page, 'undo', k.undo)), null, v_reason, null);
  return true;
end $$;
revoke execute on function public.access_profile_unlink(uuid, text) from public, anon;
grant execute on function public.access_profile_unlink(uuid, text) to authenticated, service_role;

-- 7) a aba "Perfis" de quem aprova: os pedidos "É você?" e as contas que podem estar repetidas -------------------------------------
create or replace function public.access_profile_review()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_agencies uuid[];
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  v_agencies := public.linkable_agency_ids();
  return jsonb_build_object(
    'claims', coalesce((
      select jsonb_agg(jsonb_build_object('id', k.id, 'user_id', k.user_id, 'email', k.email, 'email_matches', k.email_matches,
               'email_verified', ((u.raw_app_meta_data -> 'providers') ?| array['google', 'apple'])
                 or coalesce(u.raw_app_meta_data ->> 'provider', '') in ('google', 'apple')
                 or coalesce(u.raw_app_meta_data ->> 'quick_signup_unverified', '') = 'false',
               'account_name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(p.display_name), '')),
               'stage_name', a.stage_name, 'created_at', k.created_at,
               'profile', public.hero_profile_card(coalesce(k.talent_id, k.creator_id))) order by k.created_at)
      from public.profile_claims k
      join auth.users u on u.id = k.user_id
      left join public.profiles p on p.id = k.user_id
      left join public.account_approvals a on a.user_id = k.user_id
      where k.status = 'pending' and k.agency_id = any (v_agencies)), '[]'::jsonb),
    -- contas aprovadas sem ficha, com o mesmo e-mail ou o mesmo nome de um perfil sem conta (nome só parecido não entra).
    -- Só quem pediu Hero, já tem página ou usa o e-mail que está no casting: fã com nome igual não aparece
    'duplicates', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'email', u.email,
               'account_name', coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(p.display_name), '')),
               'stage_name', a.stage_name,
               'page', case when c.id is not null then jsonb_build_object('name', c.name, 'slug', c.slug, 'status', c.status) end,
               'profiles', s.items) order by a.requested_at)
      from (select m.user_id, jsonb_agg(public.hero_profile_card(m.profile_id) || jsonb_build_object('match', (array['email', 'name'])[m.rank]) order by m.rank, m.name) as items
            from public.account_profile_matches(array(
                   select x.user_id from public.account_approvals x join auth.users e on e.id = x.user_id
                   where x.status = 'approved'
                     and (x.requested_profile = 'hero' or exists (select 1 from public.creator_profiles y where y.user_id = x.user_id)
                          or lower(e.email::text) in (select h.contact_email from public.hero_people() h where h.open and h.contact_email is not null))
                     and not exists (select 1 from public.profile_claims k where k.user_id = x.user_id and k.status = 'pending'))) m
            where m.rank <= 2 and m.owner_id is null and m.agency_id = any (v_agencies)
            group by m.user_id limit 100) s
      join auth.users u on u.id = s.user_id
      join public.account_approvals a on a.user_id = s.user_id
      left join public.profiles p on p.id = s.user_id
      left join public.creator_profiles c on c.user_id = s.user_id), '[]'::jsonb));
end $$;
revoke execute on function public.access_profile_review() from public, anon;
grant execute on function public.access_profile_review() to authenticated, service_role;

-- quantos pedidos "É você?" esperam (para o aviso dos painéis)
create or replace function public.access_profile_pending_count()
returns integer language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select count(*)::integer from public.profile_claims k where k.status = 'pending' and k.agency_id = any (public.linkable_agency_ids()));
end $$;
revoke execute on function public.access_profile_pending_count() from public, anon;
grant execute on function public.access_profile_pending_count() to authenticated, service_role;

-- 8) a fila (0146) ganha o nome artístico e o perfil a que a conta ficou ligada ------------------------------------------------------
create or replace function public.presidency_access_queue(p_view text default 'pending')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_view is null or p_view not in ('pending', 'decided') then raise exception 'invalid_input' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(q)::jsonb order by
             case when p_view = 'pending' then extract(epoch from q.requested_at) else -extract(epoch from q.decided_at) end)
    from (
      select a.user_id, coalesce(u.email, a.email) as email,
             coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                      nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), nullif(btrim(p.display_name), '')) as name,
             a.stage_name,
             -- e-mail comprovado: Google/Apple provam a posse; senha e cadastro rápido não (e-mail nunca verificado pelo app)
             ((u.raw_app_meta_data -> 'providers') ?| array['google', 'apple'])
               or (u.raw_app_meta_data ->> 'provider') in ('google', 'apple')
               or ((u.raw_app_meta_data ? 'quick_signup_unverified') and (u.raw_app_meta_data ->> 'quick_signup_unverified') = 'false')
               as email_verified,
             a.requested_profile, a.profile_confirmed, a.origin, a.requested_at, a.status,
             a.decided_at, a.decision_note,
             coalesce(nullif(btrim(d.full_name), ''), d.display_name) as decided_by_name,
             u.last_sign_in_at,
             (select coalesce(t.display_name, c.name) from public.profile_claims k
                left join public.talent_profiles t on t.id = k.talent_id left join public.creator_profiles c on c.id = k.creator_id
               where k.user_id = a.user_id and k.status = 'approved' order by k.decided_at desc nulls last limit 1) as linked_profile,
             exists (select 1 from public.creator_profiles c where c.user_id = a.user_id)
               or exists (select 1 from public.talent_profiles t where t.user_id = a.user_id and t.archived_at is null) as has_hero
      from public.account_approvals a
      join auth.users u on u.id = a.user_id
      left join public.profiles p on p.id = a.user_id
      left join public.profiles d on d.id = a.decided_by
      where (p_view = 'pending' and a.status = 'pending')
         or (p_view = 'decided' and a.status <> 'pending' and a.decided_by is not null)
      order by case when p_view = 'pending' then a.requested_at end asc, a.decided_at desc
      limit 300
    ) q), '[]'::jsonb);
end $$;
revoke execute on function public.presidency_access_queue(text) from public, anon;
grant execute on function public.presidency_access_queue(text) to authenticated, service_role;

-- 9) "É você?" (0126) ----------------------------------------------------------------------------------------------------------------
-- a busca da própria pessoa: pelo e-mail, pelo nome (também o curto: "Ney", "IZA") ou por parte dele; inclui página sem ficha.
-- Só para quem está virando Hero: o casting não é uma lista aberta para qualquer conta. O que já foi recusado não volta.
create or replace function public.hero_claim_candidates(p_name text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_key text := public.brand_name_key(p_name); v_words text[] := public.hero_name_words(p_name); v_email text;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if not exists (select 1 from public.account_approvals a where a.user_id = auth.uid() and a.requested_profile = 'hero')
     and not exists (select 1 from public.account_onboardings o where o.user_id = auth.uid() and o.kind = 'hero' and o.completed_at is null)
     and not exists (select 1 from public.role_assignments r where r.user_id = auth.uid() and r.role::text = 'creator' and r.revoked_at is null) then
    return '[]'::jsonb;
  end if;
  select lower(u.email::text) into v_email from auth.users u where u.id = auth.uid();
  return coalesce((
    select jsonb_agg((public.hero_profile_card(s.profile_id) - array['contact', 'account', 'talent_id', 'page_status', 'slug'])
                     || jsonb_build_object('email_matches', s.rank = 1) order by s.rank, s.name)
    from (
      select r.profile_id, r.name, r.rank from (
        select h.profile_id, h.name,
               case when h.contact_email = v_email then 1
                    when v_key <> '' and v_key in (h.key, h.page_key) then 2
                    when cardinality(v_words) > 0 and v_words <@ h.words then 3
                    when h.words <@ v_words and exists (select 1 from unnest(h.words) w where char_length(w) >= 4) then 3
                    when char_length(v_key) >= 4 and h.key like '%' || v_key || '%' then 4
                    when char_length(h.key) >= 6 and v_key like '%' || h.key || '%' then 4
               end as rank
        from (select x.*, public.brand_name_key(x.name) as key, public.brand_name_key(x.page_name) as page_key, public.hero_name_words(x.name) as words
              from public.hero_people() x where x.open) h) r
      where r.rank is not null and (r.rank = 1 or not public.profile_pair_refused(auth.uid(), r.profile_id))
      order by r.rank, r.name limit 5) s), '[]'::jsonb);
end $$;
revoke execute on function public.hero_claim_candidates(text) from public, anon;
grant execute on function public.hero_claim_candidates(text) to authenticated, service_role;

-- "Sou eu": o pedido (p_talent = id da ficha ou da página sem ficha) vai para quem aprova cadastros
create or replace function public.hero_claim_request(p_talent uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare o record; v_email text; v_name text; v_id uuid; v_user uuid;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select x.* into o from public.hero_people() x where x.profile_id = p_talent;
  if o.profile_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not o.open then raise exception 'already_claimed' using errcode = 'P0001'; end if;
  if exists (select 1 from public.creator_profiles c where c.user_id = auth.uid())
     or exists (select 1 from public.talent_profiles t where t.user_id = auth.uid() and t.archived_at is null) then
    raise exception 'has_hero' using errcode = 'P0001';
  end if;
  select lower(u.email::text), coalesce(nullif(btrim(p.full_name), ''), u.email::text) into v_email, v_name
  from auth.users u left join public.profiles p on p.id = u.id where u.id = auth.uid();
  update public.profile_claims set status = 'cancelled' where user_id = auth.uid() and status = 'pending';
  insert into public.profile_claims (talent_id, creator_id, agency_id, user_id, email, email_matches)
  values (o.talent_id, case when o.talent_id is null then o.creator_id end, o.agency_id, auth.uid(), v_email, coalesce(o.contact_email = v_email, false))
  returning id into v_id;
  if o.agency_id = public.groscove_agency_id() then
    for v_user in select a from public.access_approver_ids() as a loop
      perform public.inbox_notify(v_user, 'profile_claim_requested', '/agencia/aprovacoes?aba=perfis',
        jsonb_build_object('talent', left(o.name, 80), 'name', left(v_name, 80)), o.agency_id, 'profile_claim', v_id, 'claim:' || v_id::text || ':' || v_user::text);
    end loop;
  else
    perform public.inbox_notify_agency(o.agency_id, 'admin', 'profile_claim_requested', '/agencia/casting?aba=pedidos',
      jsonb_build_object('talent', left(o.name, 80), 'name', left(v_name, 80)), 'profile_claim', v_id, 'claim:' || v_id::text);
  end if;
  perform public.audit_log('hero.claim_requested', 'talent', o.profile_id::text, null, jsonb_build_object('email_matches', coalesce(o.contact_email = v_email, false)), null, 'consumer');
  return v_id;
end $$;
revoke execute on function public.hero_claim_request(uuid) from public, anon;
grant execute on function public.hero_claim_request(uuid) to authenticated, service_role;

create or replace function public.my_hero_claim()
returns jsonb language sql stable security definer set search_path = '' as $$
  select (select jsonb_build_object('id', k.id, 'status', k.status, 'talent', coalesce(t.display_name, c.name), 'agency', a.name, 'created_at', k.created_at)
          from public.profile_claims k
          left join public.talent_profiles t on t.id = k.talent_id
          left join public.creator_profiles c on c.id = k.creator_id
          join public.agencies a on a.id = k.agency_id
          -- "não é a mesma pessoa" dito por quem aprova não foi pedido por ela: não aparece como recusa
          where k.user_id = auth.uid() and (k.status in ('pending', 'approved') or (k.status = 'rejected' and k.source = 'self'))
          order by k.created_at desc limit 1)
$$;
revoke execute on function public.my_hero_claim() from public, anon;
grant execute on function public.my_hero_claim() to authenticated, service_role;

create or replace function public.profile_claim_inbox(p_agency uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.agency_can(p_agency, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'talent', t.display_name, 'talent_id', t.id, 'email', k.email,
      'email_matches', k.email_matches, 'created_at', k.created_at) order by k.created_at)
    from public.profile_claims k join public.talent_profiles t on t.id = k.talent_id
    where k.agency_id = p_agency and k.status = 'pending'), '[]'::jsonb);
end $$;
revoke execute on function public.profile_claim_inbox(uuid) from public, anon;
grant execute on function public.profile_claim_inbox(uuid) to authenticated, service_role;

-- decidir o pedido: quem aprova cadastros (perfis da Groscove) ou o Adm da Indústria. Perfil que nesse meio-tempo ganhou
-- outra conta é recusado (antes, o pedido saía como aprovado sem ligar nada)
create or replace function public.profile_claim_decide(p_claim uuid, p_approve boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare k public.profile_claims%rowtype;
begin
  select * into k from public.profile_claims where id = p_claim for update;
  if k.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.can_link_profile(k.agency_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if k.user_id = auth.uid() then raise exception 'cannot_decide_self' using errcode = 'P0001'; end if;
  if k.status <> 'pending' then raise exception 'already_decided' using errcode = 'P0001'; end if;
  if coalesce(p_approve, false) then
    perform public.account_link_profile(k.user_id, coalesce(k.talent_id, k.creator_id), k.id);
  else
    update public.profile_claims set status = 'rejected', decided_by = auth.uid(), decided_at = now() where id = k.id;
  end if;
  perform public.inbox_notify(k.user_id, 'profile_claim_decided', case when coalesce(p_approve, false) then '/heroi' else '/primeiro-acesso' end,
    jsonb_build_object('talent', left(coalesce((select t.display_name from public.talent_profiles t where t.id = k.talent_id),
                                               (select c.name from public.creator_profiles c where c.id = k.creator_id)), 80), 'approved', coalesce(p_approve, false)),
    k.agency_id, 'profile_claim', k.id, 'claim_dec:' || k.id::text);
  update public.inbox_notifications n set read_at = now()
   where n.kind = 'profile_claim_requested' and n.entity_type = 'profile_claim' and n.entity_id = k.id and n.read_at is null;
  perform public.audit_log(case when coalesce(p_approve, false) then 'hero.claim_approved' else 'hero.claim_rejected' end, 'talent', coalesce(k.talent_id, k.creator_id)::text,
    null, jsonb_build_object('user_id', k.user_id, 'email_matches', k.email_matches), null, 'agency');
  return true;
end $$;
revoke execute on function public.profile_claim_decide(uuid, boolean) from public, anon;
grant execute on function public.profile_claim_decide(uuid, boolean) to authenticated, service_role;

-- 10) criar o próprio Hero: não repete um perfil que já existe ---------------------------------------------------------------------------
-- interno: p_confirmed = a pessoa viu que já existe e disse que é outra. Quem já está ligado a uma ficha sem página cria a
-- página da própria ficha
create or replace function public.create_my_hero(p_name text, p_confirmed boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_onb uuid; v_email text; v_key text := public.brand_name_key(p_name); v_talent uuid; v_same boolean;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select o.id into v_onb from public.account_onboardings o
  where o.user_id = auth.uid() and o.kind = 'hero' and o.completed_at is null for update;
  if v_onb is null and not exists (select 1 from public.role_assignments r where r.user_id = auth.uid() and r.role::text = 'creator' and r.revoked_at is null) then
    raise exception 'creator_role_required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('hero_person:' || auth.uid()::text));
  if exists (select 1 from public.creator_profiles c where c.user_id = auth.uid())
     or exists (select 1 from public.creator_team_members m where m.user_id = auth.uid() and m.status = 'active') then
    raise exception 'has_hero' using errcode = 'P0001';
  end if;
  select t.id into v_talent from public.talent_profiles t where t.user_id = auth.uid() and t.archived_at is null;
  if v_talent is null and not p_confirmed then
    -- mesmo nome ou mesmo e-mail de um perfil que já existe: com um sem conta (pode ser o dela) a tela pergunta "É você?";
    -- com um que já tem conta, avisa que talvez seja o segundo cadastro
    select lower(u.email::text) into v_email from auth.users u where u.id = auth.uid();
    select bool_or(h.open) into v_same from public.hero_people() h
    where (h.open or h.owner_id is not null)
      and (h.contact_email = v_email or (v_key <> '' and v_key in (public.brand_name_key(h.name), public.brand_name_key(h.page_name))))
      and not public.profile_pair_refused(auth.uid(), h.profile_id);
    if v_same is not null then
      raise exception '%', case when v_same then 'profile_exists' else 'hero_exists' end using errcode = 'P0001';
    end if;
  end if;
  v_id := public.create_pending_hero(p_name, null);
  perform set_config('app.trusted', 'on', true);
  if v_talent is not null then
    -- o login passa da ficha para a página da MESMA pessoa (como em talent_page_create, 0112)
    perform set_config('app.talent_same_person', 'on', true);
    update public.talent_profiles set user_id = null, creator_id = v_id where id = v_talent;
    perform set_config('app.talent_same_person', 'off', true);
    update public.role_assignments set revoked_at = now()
    where user_id = auth.uid() and role = 'creator' and scope_type = 'talent' and scope_id = v_talent and revoked_at is null;
  end if;
  update public.creator_profiles set user_id = auth.uid() where id = v_id;
  insert into public.role_assignments (user_id, role, scope_type, scope_id, granted_by)
  values (auth.uid(), 'creator', 'creator', v_id, auth.uid())
  on conflict (user_id, role, scope_id) do update set revoked_at = null;
  perform set_config('app.trusted', 'off', true);
  if v_onb is not null then
    update public.account_onboardings set completed_at = now(), result_id = v_id where id = v_onb;
  end if;
  perform public.audit_log('hero.self_create', 'creator_profile', v_id::text, null,
    jsonb_strip_nulls(jsonb_build_object('name', btrim(p_name), 'status', 'pending', 'self_signup', v_onb is not null, 'confirmed_new', p_confirmed, 'talent_id', v_talent)), null, 'creator');
  return v_id;
end $$;
revoke execute on function public.create_my_hero(text, boolean) from public, anon, authenticated;
grant execute on function public.create_my_hero(text, boolean) to service_role;

create or replace function public.creator_create_my_hero(p_name text)
returns uuid language sql security definer set search_path = '' as $$
  select public.create_my_hero(p_name, false)
$$;
revoke execute on function public.creator_create_my_hero(text) from public, anon;
grant execute on function public.creator_create_my_hero(text) to authenticated, service_role;

-- "Não sou nenhum deles": cria mesmo com o nome igual (a conta aparece em Aprovações › Perfis para a Groscove conferir)
create or replace function public.creator_create_new_hero(p_name text)
returns uuid language sql security definer set search_path = '' as $$
  select public.create_my_hero(p_name, true)
$$;
revoke execute on function public.creator_create_new_hero(text) from public, anon;
grant execute on function public.creator_create_new_hero(text) to authenticated, service_role;

notify pgrst, 'reload schema';
