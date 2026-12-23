-- =============================================================================
-- 0156 — Toda a equipe Groscove publica: Onda (como Groscove) e Social (em nome dos Heros)
--
-- Pedido de 22/12/2026: ficam três abas (Social, Onda e Portal). Na Onda entra o que a Groscove publica; na Social, o que
-- os Heros publicam; "a Groscove publica tudo", então todos os usuários da Groscove precisam poder publicar.
--
-- Como era: só o admin da plataforma conseguia publicar em nome de um Hero. O Gestor da Indústria escolhia o Hero (0070),
-- mas a foto era recusada pelos gatilhos da 0043 (photo_media_forbidden: exigiam dono ou membro da página) e o nível do
-- conteúdo pela 0127 (forbidden). O Colaborador nem chegava à tela. E a Groscove não tinha página para publicar como ela
-- mesma: a Onda mostra as páginas marcadas (creator_profiles.onda), e nenhuma estava marcada.
--
-- O que muda (nenhuma tabela nova):
--   1. Página da casa: a Indústria ganha uma página própria em creator_profiles (house_agency_id). Reaproveita post, foto,
--      vídeo, curtida, comentário e denúncia. Não é um Hero: não liga a ficha do casting, conta, equipe nem convite, e não
--      aparece nas buscas de Heros. A da Groscove nasce aqui (slug "groscove"), já na Onda.
--   2. Dois níveis de "agir em nome de": administrar a página (acting_hero_id: admin da plataforma e Gestor+, como já era:
--      foto, capa, dados e tirar do ar) e publicar (acting_publisher_id: os mesmos e, com a chave da Indústria ligada, toda
--      a equipe ativa dela, pelos Heros do casting e pela página da casa).
--   3. Chave por Indústria (agencies.team_can_publish), ligada para a Groscove; o Adm desliga quando quiser voltar a só
--      Gestor+.
--   4. Os gatilhos da foto e o nível do conteúdo aceitam quem pode publicar em nome da página.
--   5. Quem publicou fica gravado pelo banco (content.created_by não vem da tela) e tira do ar o próprio post, com motivo.
--   6. Feeds: a Social (explore_feed) deixa a casa de fora; a Onda ganha a própria lista (onda_feed), do mais novo para o
--      mais antigo, com busca por texto.
-- Colaborador agindo por um Hero não pede credencial profissional nem mexe nos produtos dele (seguem com Gestor+).
-- Idempotente.
-- =============================================================================

-- 1) página da casa -----------------------------------------------------------------------------------------------------
alter table public.creator_profiles add column if not exists house_agency_id uuid;
alter table public.creator_profiles drop constraint if exists creator_profiles_house_agency_fk;
alter table public.creator_profiles add constraint creator_profiles_house_agency_fk
  foreign key (house_agency_id) references public.agencies (id) on delete restrict;
-- a página da casa não é de uma pessoa: ninguém vira dono dela
alter table public.creator_profiles drop constraint if exists creator_profiles_house_no_owner_check;
alter table public.creator_profiles add constraint creator_profiles_house_no_owner_check check (house_agency_id is null or user_id is null);
create unique index if not exists creator_profiles_house_agency_uq on public.creator_profiles (house_agency_id) where house_agency_id is not null;
comment on column public.creator_profiles.house_agency_id is 'Página própria da Indústria (0156): publica na Onda como ela mesma. Nulo = página de Hero.';

-- a casa não entra como Hero em casting, equipe de Hero nem convite
create or replace function public.house_page_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_page uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if v_page is not null and exists (select 1 from public.creator_profiles c where c.id = v_page and c.house_agency_id is not null) then
    raise exception 'house_page' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.house_page_guard() from public, anon, authenticated;
drop trigger if exists trg_talent_profiles_house on public.talent_profiles;
create trigger trg_talent_profiles_house before insert or update of creator_id on public.talent_profiles
  for each row execute function public.house_page_guard('creator_id');
drop trigger if exists trg_creator_team_house on public.creator_team_members;
create trigger trg_creator_team_house before insert or update of creator_profile_id on public.creator_team_members
  for each row execute function public.house_page_guard('creator_profile_id');
drop trigger if exists trg_invitations_house on public.invitations;
create trigger trg_invitations_house before insert or update of creator_profile_id on public.invitations
  for each row execute function public.house_page_guard('creator_profile_id');

-- a página da Groscove (a Indústria nasce na 0064, então existe em banco novo)
do $$
declare v_agency uuid := public.groscove_agency_id();
begin
  if v_agency is null or exists (select 1 from public.creator_profiles c where c.house_agency_id = v_agency) then return; end if;
  if exists (select 1 from public.creator_profiles c where c.slug = 'groscove') then
    raise exception 'house_slug_taken: já existe uma página com o endereço "groscove"; troque o endereço dela antes de aplicar a 0156';
  end if;
  insert into public.creator_profiles (slug, name, headline, pillars, avatar_url, is_fictional, status, rights_status, rights_holder, onda, house_agency_id)
  values ('groscove', 'Groscove', 'Novidades, campanhas e bastidores da Groscove.', '{routine}', '/icons/groscove-v2-192.png', false, 'active',
          'authorized', 'Groscove', true, v_agency);
end $$;

-- 2) chave por Indústria: toda a equipe publica (ligada para a Groscove; o Adm pode desligar) ---------------------------
alter table public.agencies add column if not exists team_can_publish boolean not null default false;
comment on column public.agencies.team_can_publish is 'Toda a equipe ativa publica (0156). Desligada, só Gestor+.';
grant select (team_can_publish) on public.agencies to authenticated;
do $$
begin
  -- só na primeira vez: se o Adm desligar depois, reaplicar a migração não religa
  if not exists (select 1 from public.admin_audit where action = 'agency.team_publishing' and resource_id = public.groscove_agency_id()::text) then
    update public.agencies set team_can_publish = true where id = public.groscove_agency_id() and not team_can_publish;
  end if;
end $$;

create or replace function public.agency_team_publishing_set(p_agency uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_before boolean;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_on is null then raise exception 'invalid_input' using errcode = '22023'; end if;
  if not public.agency_can(p_agency, 'admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if public.agency_is_demo(p_agency) then raise exception 'demo_locked' using errcode = 'P0001'; end if;
  select a.team_can_publish into v_before from public.agencies a where a.id = p_agency for update;
  if v_before is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_before is distinct from p_on then
    update public.agencies set team_can_publish = p_on where id = p_agency;
    perform public.audit_log('agency.team_publishing', 'agency', p_agency::text, jsonb_build_object('agency_id', p_agency, 'team_can_publish', v_before),
      jsonb_build_object('agency_id', p_agency, 'team_can_publish', p_on), null,
      case when public.agency_role_of(p_agency) is null then 'admin' else 'agency' end::public.actor_type);
  end if;
  return p_on;
end $$;
revoke execute on function public.agency_team_publishing_set(uuid, boolean) from public, anon;
grant execute on function public.agency_team_publishing_set(uuid, boolean) to authenticated, service_role;

-- 3) em nome de quem: administrar (Gestor+) e publicar (a equipe) -------------------------------------------------------
-- páginas que a Indústria administra: Heros do casting e, agora, a página da casa
create or replace function public.agency_hero_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.id), '{}'::uuid[]) from (
    select t.creator_id as id from public.talent_profiles t
     where t.creator_id is not null and t.archived_at is null and not t.is_demo
       and t.agency_id = any (public.my_agency_ids('manager'))
    union
    select c.id from public.creator_profiles c where c.house_agency_id = any (public.my_agency_ids('manager'))
  ) x
$$;
revoke execute on function public.agency_hero_ids() from public, anon;
grant execute on function public.agency_hero_ids() to authenticated, service_role;

-- páginas por onde a pessoa publica: as que administra e, com a chave ligada, as da Indústria em que ela trabalha
create or replace function public.publish_creator_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  with team as (
    select a.id from public.agencies a
     where a.team_can_publish and not a.is_demo and a.id = any (public.my_agency_ids('staff'))
  )
  select coalesce(array_agg(x.id), '{}'::uuid[]) from (
    select unnest(public.agency_hero_ids()) as id
    union
    select t.creator_id from public.talent_profiles t
     where t.creator_id is not null and t.archived_at is null and not t.is_demo and t.agency_id in (select id from team)
    union
    select c.id from public.creator_profiles c where c.house_agency_id in (select id from team)
  ) x
$$;
revoke execute on function public.publish_creator_ids() from public, anon;
grant execute on function public.publish_creator_ids() to authenticated, service_role;

create or replace function public.can_publish_as(p_creator uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_creator is not null and (public.is_admin() or p_creator = any (public.publish_creator_ids()))
$$;
revoke execute on function public.can_publish_as(uuid) from public, anon;
grant execute on function public.can_publish_as(uuid) to authenticated, service_role;

-- página do cabeçalho x-acting-hero, conferida para publicar (a acting_hero_id da 0070 segue conferindo para administrar)
create or replace function public.acting_publisher_id()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_headers text; v_raw text; v_id uuid;
begin
  v_headers := nullif(current_setting('request.headers', true), '');
  if v_headers is null or position('x-acting-hero' in v_headers) = 0 then return null; end if;
  begin
    v_raw := v_headers::json ->> 'x-acting-hero';
  exception when others then
    return null;
  end;
  -- regex completa antes do cast: valor estranho não vira erro 22P02
  if v_raw is null or v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return null; end if;
  if not public.can_publish_as(v_raw::uuid) then return null; end if;
  select c.id into v_id from public.creator_profiles c where c.id = v_raw::uuid and c.status = 'active';
  return v_id;
end $$;
revoke execute on function public.acting_publisher_id() from public, anon;
grant execute on function public.acting_publisher_id() to authenticated, service_role;

-- agindo só para publicar (Colaborador): publica, mas não administra a página
create or replace function public.acting_publish_only()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.acting_publisher_id() is not null and public.acting_hero_id() is null
$$;
revoke execute on function public.acting_publish_only() from public, anon;
grant execute on function public.acting_publish_only() to authenticated, service_role;

-- a página em uso começa por quem a pessoa representa para publicar (o resto é o da 0092)
create or replace function public.my_creator_id()
returns uuid language sql stable security definer set search_path = 'public' as $$
  select coalesce(
    public.acting_publisher_id(),
    public.my_hero_header_id(),
    (select c.id from public.creator_profiles c where c.user_id = auth.uid() and c.status = 'active' limit 1),
    (select m.creator_profile_id from public.creator_team_members m
     join public.creator_profiles c on c.id = m.creator_profile_id and c.status = 'active'
     where m.user_id = auth.uid() and m.status = 'active' order by m.created_at limit 1),
    -- 0092: Hero pendente (ainda sem aprovação) só para preparar rascunhos; publicar exige Hero ativo
    (select c.id from public.creator_profiles c where c.user_id = auth.uid() and c.status = 'pending' limit 1),
    (select m.creator_profile_id from public.creator_team_members m
     join public.creator_profiles c on c.id = m.creator_profile_id and c.status = 'pending'
     where m.user_id = auth.uid() and m.status = 'active' order by m.created_at limit 1))
$$;

create or replace function public.agency_act_as_hero(p_creator uuid)
returns jsonb language plpgsql security definer set search_path = 'public' as $$
declare c public.creator_profiles%rowtype;
begin
  if auth.uid() is null or not (public.is_platform_admin() or p_creator = any (public.publish_creator_ids())) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into c from public.creator_profiles where id = p_creator and status = 'active';
  if not found then raise exception 'not_found'; end if;
  perform public.audit_log('hero_act.select', 'creator_profile', c.id::text, null,
    jsonb_build_object('acting_creator', c.id, 'slug', c.slug, 'name', c.name, 'by', 'agency'), null, 'creator');
  return jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'avatar_url', c.avatar_url);
end $$;

-- histórico do que foi feito em nome de alguém: vale também para quem só publica
create or replace function public.acting_hero_audit()
returns trigger language plpgsql security definer set search_path = 'public' as $$
declare v_acting uuid; v_row jsonb; v_old jsonb; v_actor public.actor_type;
begin
  v_acting := public.acting_publisher_id();
  if v_acting is null then return null; end if;
  v_actor := case when public.is_admin() then 'admin' else 'creator' end;
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  if tg_table_name = 'content' then
    if tg_op = 'UPDATE' and old.status is not distinct from new.status and old.review_status is not distinct from new.review_status
       and old.publish_at is not distinct from new.publish_at and old.creator_id is not distinct from new.creator_id then
      return null;
    end if;
    perform public.audit_log('hero_act.content.' || lower(tg_op), 'content', v_row ->> 'id',
      case when v_old is null then null else jsonb_build_object('status', v_old -> 'status', 'review_status', v_old -> 'review_status', 'publish_at', v_old -> 'publish_at', 'creator_id', v_old -> 'creator_id') end,
      jsonb_build_object('acting_creator', v_acting, 'type', v_row -> 'type', 'title', v_row -> 'title', 'status', v_row -> 'status',
                         'review_status', v_row -> 'review_status', 'publish_at', v_row -> 'publish_at', 'creator_id', v_row -> 'creator_id'),
      null, v_actor);
  else
    perform public.audit_log('hero_act.' || tg_table_name || '.' || lower(tg_op), tg_table_name, v_row ->> 'id', null,
      jsonb_build_object('acting_creator', v_acting, 'content_id', v_row -> 'content_id', 'product_id', v_row -> 'product_id', 'status', v_row -> 'status'),
      null, v_actor);
  end if;
  return null;
end $$;

-- 4) o que barrava o post da Indústria: os gatilhos da foto (0043/0091) e o nível do conteúdo (0127) --------------------
create or replace function public.content_post_photo_cover_guard()
returns trigger language plpgsql security definer set search_path = 'public' as $$
declare v_uid uuid := auth.uid();
begin
  if new.cover_url is null or position('/post-photos/' in new.cover_url) = 0 then return new; end if;
  if tg_op = 'UPDATE' and old.cover_url is not distinct from new.cover_url and old.creator_id is not distinct from new.creator_id then return new; end if;
  if v_uid is null or public.is_admin() or public.is_trusted_call() then return new; end if;
  if (public.creator_team_role(new.creator_id, v_uid) is null and not public.can_publish_as(new.creator_id))
     or not public.post_photo_usable(public.post_photo_path(new.cover_url), v_uid) then
    raise exception 'photo_media_forbidden' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.content_bodies_post_photo_guard()
returns trigger language plpgsql security definer set search_path = 'public' as $$
declare v_uid uuid := auth.uid();
begin
  if new.media_provider is distinct from 'upload' then return new; end if;
  -- update que não mexe na mídia (ex.: texto do corpo) não precisa revalidar
  if tg_op = 'UPDATE' and old.media_provider = new.media_provider and old.media_ref is not distinct from new.media_ref then return new; end if;
  if v_uid is null or public.is_admin() or public.is_trusted_call() then return new; end if;
  if not exists (
    select 1 from public.content c
    where c.id = new.content_id and (public.creator_team_role(c.creator_id, v_uid) is not null or public.can_publish_as(c.creator_id))
  ) or not public.post_photo_usable(new.media_ref, v_uid)
    or exists (select 1 from public.content_bodies b where b.media_provider = 'upload' and b.media_ref = new.media_ref and b.content_id <> new.content_id) then
    raise exception 'photo_media_forbidden' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.content_declare_level(p_content uuid, p_level integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_creator uuid;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_level is null or p_level not in (400, 500, 540, 600, 700) then raise exception 'invalid_level' using errcode = '22023'; end if;
  select c.creator_id into v_creator from public.content c where c.id = p_content;
  if v_creator is null and not public.is_platform_admin() then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not (public.is_platform_admin()
          or exists (select 1 from public.creator_profiles cp where cp.id = v_creator and cp.user_id = auth.uid())
          or exists (select 1 from public.creator_team_members m where m.creator_profile_id = v_creator and m.user_id = auth.uid() and m.status = 'active')
          -- 0156: quem publica em nome da página declara o nível do post que está publicando por ela (coalesce: sem
          -- página escolhida a comparação é nula, e "not nulo" não pode virar "pode")
          or coalesce(public.acting_publisher_id() = v_creator, false)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform set_config('app.trusted', 'on', true);
  update public.content set content_level = p_level, responsibility_accepted_at = now() where id = p_content;
  perform set_config('app.trusted', 'off', true);
  perform public.audit_log('content.level_declared', 'content', p_content::text, null, jsonb_build_object('level', p_level), null, 'creator');
  return true;
end $$;

-- 5) quem publicou: gravado pelo banco, e o autor tira do ar o próprio post ---------------------------------------------
create or replace function public.content_author_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- com a equipe toda publicando, o autor não pode vir da tela (o admin da plataforma e o sistema seguem livres)
  if auth.uid() is not null and not public.is_admin() then new.created_by := auth.uid(); end if;
  return new;
end $$;
revoke execute on function public.content_author_guard() from public, anon, authenticated;
drop trigger if exists trg_a_content_author on public.content;
create trigger trg_a_content_author before insert on public.content for each row execute function public.content_author_guard();

create or replace function public.content_takedown(p_content uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare c public.content%rowtype; v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 300), ''); v_admin boolean := public.is_groscove_admin(); v_by text;
begin
  select * into c from public.content where id = p_content for update;
  -- ADM da Groscove tira qualquer post; quem publicou em nome da página tira o próprio (sem revelar o que não é dele)
  if not v_admin and not coalesce(c.created_by = auth.uid() and public.can_publish_as(c.creator_id), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_reason is null then raise exception 'reason_required' using errcode = '22023'; end if;
  if c.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if c.status = 'archived' then return true; end if;
  v_by := case when v_admin then 'admin' else 'creator' end;
  perform set_config('app.trusted', 'on', true);
  update public.content set status = 'archived', archived_at = now(), archived_by = v_by, publish_at = null where id = c.id;
  perform set_config('app.trusted', 'off', true);
  perform public.audit_log('content.takedown', 'content', c.id::text, jsonb_build_object('status', c.status),
    jsonb_build_object('status', 'archived', 'archived_by', v_by), v_reason, (case when v_admin then 'admin' else 'creator' end)::public.actor_type);
  return true;
end $$;

-- 6) quem só publica não administra: credenciais e produtos do Hero seguem com Gestor+ ----------------------------------
drop policy if exists creator_credentials_requests_owner on public.creator_credentials_requests;
create policy creator_credentials_requests_owner on public.creator_credentials_requests
  for all to authenticated
  using ((creator_id = (select public.my_creator_id()) and not (select public.acting_publish_only())) or (select public.is_admin()))
  with check ((creator_id = (select public.my_creator_id()) and not (select public.acting_publish_only())) or (select public.is_admin()));
drop policy if exists creator_products_insert on public.creator_products;
create policy creator_products_insert on public.creator_products
  for insert to authenticated
  with check ((select public.is_admin()) or (creator_id = (select public.my_creator_id()) and not (select public.acting_publish_only())
              and status = 'suggested' and created_by = (select auth.uid())));
drop policy if exists creator_products_delete on public.creator_products;
create policy creator_products_delete on public.creator_products
  for delete to authenticated
  using ((select public.is_admin()) or (creator_id = (select public.my_creator_id()) and not (select public.acting_publish_only()) and status = 'suggested'));

-- 7) feeds --------------------------------------------------------------------------------------------------------------
-- Social: o que os Heros publicam (a casa fica na Onda; quem segue a Groscove vê os posts dela em "Seguindo")
create or replace function public.explore_feed(p_pillar public.pillar default null, p_type public.content_type default null, p_access public.access_level default null,
  p_difficulty text default null, p_seed integer default 0, p_limit integer default 15, p_offset integer default 0)
returns setof public.content language sql stable set search_path = 'public' as $$
  with live as (
    select c.id, c.creator_id
    from public.content c
    where public.content_is_live(c.status, c.publish_at)
      and (p_pillar is null or c.pillar = p_pillar)
      and (p_type is null or c.type = p_type)
      and (p_access is null or c.access_level = p_access)
      and (p_difficulty is null or c.difficulty = p_difficulty)
      and not exists (select 1 from public.creator_profiles h where h.id = c.creator_id and h.house_agency_id is not null)
  ), ranked as (
    select l.id, l.creator_id,
           row_number() over (partition by coalesce(l.creator_id, l.id) order by md5(p_seed::text || ':' || l.id::text)) as round
    from live l
  )
  select c.*
  from public.content c
  join ranked r on r.id = c.id
  order by r.round,
           md5(p_seed::text || ':' || r.round::text || ':' || coalesce(r.creator_id, r.id)::text),
           r.id
  limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
$$;

-- Onda: páginas liberadas pela Groscove (a casa e as escolhidas), do mais novo para o mais antigo. Com texto, por
-- relevância. Roda com as permissões de quem chama: a RLS de content e creator_profiles vale como em qualquer tela.
create or replace function public.onda_feed(p_query text default null, p_limit integer default 15, p_offset integer default 0)
returns setof public.content language sql stable set search_path = 'public', 'extensions' as $$
  with q as (select left(nullif(btrim(coalesce(p_query, '')), ''), 120) as raw)
  select c.*
  from public.content c
  join public.creator_profiles cp on cp.id = c.creator_id and cp.onda and cp.status = 'active'
  cross join q
  where public.content_is_live(c.status, c.publish_at)
    and (q.raw is null
         or c.search @@ plainto_tsquery('simple', public.f_unaccent(q.raw))
         or public.f_unaccent(c.title) ilike '%' || public.f_unaccent(q.raw) || '%'
         or public.f_unaccent(cp.name) ilike '%' || public.f_unaccent(q.raw) || '%')
  order by (case when q.raw is null then 0 else ts_rank(c.search, plainto_tsquery('simple', public.f_unaccent(q.raw))) end) desc,
           c.published_at desc nulls last, c.id
  limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
$$;
revoke execute on function public.onda_feed(text, integer, integer) from public;
grant execute on function public.onda_feed(text, integer, integer) to anon, authenticated, service_role;

-- 8) a casa não é um Hero nas buscas e listas da Indústria --------------------------------------------------------------
create or replace function public.agency_hero_search(p_deal uuid, p_q text default '', p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_agency uuid; v_q text; v_like text; v_limit int; v_off int; v_rows jsonb; v_more boolean;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select d.agency_id into v_agency from public.deals d where d.id = p_deal;
  if v_agency is null or not public.agency_can(v_agency, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(v_agency, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- D6: a agência de demonstração não enxerga Heros reais
  if public.agency_is_demo(v_agency) then return jsonb_build_object('items', '[]'::jsonb, 'has_more', false); end if;
  v_limit := greatest(1, least(coalesce(p_limit, 20), 50));
  v_off := greatest(0, least(coalesce(p_offset, 0), 5000));
  v_q := left(btrim(regexp_replace(coalesce(p_q, ''), '[[:cntrl:]]', '', 'g')), 60);
  v_like := '%' || replace(replace(replace(lower(public.f_unaccent(v_q)), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with base as (
    select c.id, c.slug, c.name, c.avatar_url, c.headline, c.pillars, c.socials,
           (select f.followers from public.creator_follower_counts f where f.creator_id = c.id) as followers,
           case
             when exists (select 1 from public.talent_profiles t where t.creator_id = c.id and t.archived_at is null) then 'other_agency'
             when c.user_id is not null and exists (
                    select 1 from public.talent_profiles t left join public.creator_profiles c2 on c2.id = t.creator_id
                    where t.archived_at is null and t.agency_id <> v_agency and (t.user_id = c.user_id or c2.user_id = c.user_id)) then 'other_agency'
             when c.user_id is not null and exists (
                    select 1 from public.talent_profiles t left join public.creator_profiles c2 on c2.id = t.creator_id
                    where t.archived_at is null and t.agency_id = v_agency and (t.user_id = c.user_id or c2.user_id = c.user_id)) then 'person_in_casting'
             else 'outside'
           end as scope
    from public.creator_profiles c
    where c.status = 'active' and c.house_agency_id is null
      and not exists (select 1 from public.talent_profiles t where t.creator_id = c.id and t.agency_id = v_agency and t.archived_at is null)
      and (v_q = '' or lower(public.f_unaccent(c.name)) like v_like escape '\' or lower(c.slug) like v_like escape '\')
  ), ranked as (
    -- selecionáveis primeiro, depois os indisponíveis; nome e id desempatam (paginação estável)
    select b.*, row_number() over (order by (b.scope <> 'outside'), lower(b.name), b.id) as rn from base b
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'slug', r.slug, 'name', r.name, 'avatar_url', r.avatar_url, 'headline', r.headline,
           'pillars', to_jsonb(r.pillars), 'followers', r.followers, 'scope', r.scope,
           'socials', jsonb_build_object('instagram', r.socials ->> 'instagram', 'youtube', r.socials ->> 'youtube', 'site', r.socials ->> 'site'))
         order by r.rn) filter (where r.rn > v_off and r.rn <= v_off + v_limit), '[]'::jsonb),
         coalesce(bool_or(r.rn > v_off + v_limit), false)
    into v_rows, v_more
  from ranked r where r.rn <= v_off + v_limit + 1;
  return jsonb_build_object('items', v_rows, 'has_more', v_more);
end $$;

create or replace function public.agency_opportunity_hero_search(p_agency uuid, p_q text default '', p_limit integer default 20, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_q text; v_like text; v_limit int; v_off int; v_rows jsonb; v_more boolean; v_demo boolean;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if not public.agency_can(p_agency, 'staff') then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.agency_can(p_agency, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
  v_demo := public.agency_is_demo(p_agency);
  v_limit := greatest(1, least(coalesce(p_limit, 20), 50));
  v_off := greatest(0, least(coalesce(p_offset, 0), 5000));
  v_q := left(btrim(regexp_replace(coalesce(p_q, ''), '[[:cntrl:]]', '', 'g')), 60);
  v_like := '%' || replace(replace(replace(lower(public.f_unaccent(v_q)), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with casting as (
    -- fichas do casting (com Hero ativo ou sem Hero); Hero suspenso/pendente some
    select 'talent'::text as kind, t.id as talent_id, c.id as creator_id, c.slug, coalesce(c.name, t.display_name) as name, c.avatar_url, c.headline,
           coalesce(c.pillars, '{}'::public.pillar[]) as pillars, coalesce(c.socials, '{}'::jsonb) as socials,
           (select f.followers from public.creator_follower_counts f where f.creator_id = c.id) as followers,
           'casting'::text as scope,
           case when t.consent_at is not null and t.consent_revoked_at is null then 'active' when t.consent_revoked_at is not null then 'revoked' else 'none' end as consent,
           lower(public.f_unaccent(t.display_name)) as n1, lower(public.f_unaccent(coalesce(c.name, ''))) as n2, lower(coalesce(c.slug, '')) as n3
    from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id
    where t.agency_id = p_agency and t.archived_at is null and (c.id is null or c.status = 'active')
  ), platform as (
    -- D6: a agência de demonstração não enxerga Heros reais
    select 'hero'::text as kind, null::uuid as talent_id, c.id as creator_id, c.slug, c.name, c.avatar_url, c.headline,
           coalesce(c.pillars, '{}'::public.pillar[]) as pillars, coalesce(c.socials, '{}'::jsonb) as socials,
           (select f.followers from public.creator_follower_counts f where f.creator_id = c.id) as followers,
           case
             when exists (select 1 from public.talent_profiles t where t.creator_id = c.id and t.archived_at is null) then 'other_agency'
             when c.user_id is not null and exists (
                    select 1 from public.talent_profiles t left join public.creator_profiles c2 on c2.id = t.creator_id
                    where t.archived_at is null and t.agency_id <> p_agency and (t.user_id = c.user_id or c2.user_id = c.user_id)) then 'other_agency'
             when c.user_id is not null and exists (
                    select 1 from public.talent_profiles t left join public.creator_profiles c2 on c2.id = t.creator_id
                    where t.archived_at is null and t.agency_id = p_agency and (t.user_id = c.user_id or c2.user_id = c.user_id)) then 'person_in_casting'
             else 'outside'
           end as scope,
           null::text as consent,
           lower(public.f_unaccent(c.name)) as n1, ''::text as n2, lower(c.slug) as n3
    from public.creator_profiles c
    where not v_demo and c.status = 'active' and c.house_agency_id is null
      and not exists (select 1 from public.talent_profiles t where t.creator_id = c.id and t.agency_id = p_agency and t.archived_at is null)
  ), base as (
    select * from casting union all select * from platform
  ), filtered as (
    select b.* from base b
    where v_q = '' or b.n1 like v_like escape '\' or b.n2 like v_like escape '\' or b.n3 like v_like escape '\'
  ), ranked as (
    -- no casting primeiro, depois fora do casting, depois os indisponíveis; nome e id desempatam (paginação estável)
    select f.*, row_number() over (order by (case f.scope when 'casting' then 0 when 'outside' then 1 else 2 end), lower(coalesce(f.name, '')),
                                            coalesce(f.talent_id, f.creator_id)) as rn
    from filtered f
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', r.kind, 'talent_id', r.talent_id, 'creator_id', r.creator_id, 'slug', r.slug, 'name', r.name, 'avatar_url', r.avatar_url,
           'headline', r.headline, 'pillars', to_jsonb(r.pillars), 'followers', r.followers, 'scope', r.scope, 'consent', r.consent,
           'socials', jsonb_build_object('instagram', r.socials ->> 'instagram', 'youtube', r.socials ->> 'youtube', 'site', r.socials ->> 'site'))
         order by r.rn) filter (where r.rn > v_off and r.rn <= v_off + v_limit), '[]'::jsonb),
         coalesce(bool_or(r.rn > v_off + v_limit), false)
    into v_rows, v_more
  from ranked r where r.rn <= v_off + v_limit + 1;
  return jsonb_build_object('items', v_rows, 'has_more', v_more);
end $$;

-- lista de Heros e acessos (0153): a página da casa não é um Hero "sem acesso"
create or replace function public.hero_access_list(p_export boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  with pages as (
    select c.id as creator_id, c.slug, c.name, c.status::text as page_status, c.user_id
      from public.creator_profiles c
     where not c.is_fictional and c.house_agency_id is null
  ),
  real_users as (
    select u.* from auth.users u
     where coalesce(u.raw_app_meta_data ->> 'ultra_hero_demo', '') <> 'true'
       and not exists (select 1 from public.profiles pr where pr.id = u.id and pr.anonymized_at is not null)
  ),
  orphans as (
    select u.id as user_id from real_users u
     where (exists (select 1 from public.role_assignments ra where ra.user_id = u.id and ra.role = 'creator' and ra.revoked_at is null)
            or exists (select 1 from public.talent_profiles t where t.user_id = u.id and t.archived_at is null)
            or exists (select 1 from public.account_approvals a where a.user_id = u.id and a.requested_profile = 'hero'))
       and not exists (select 1 from pages p where p.user_id = u.id)
  ),
  hero_rows as (
    select p.creator_id, p.slug, p.name, p.page_status, case when exists (select 1 from real_users u where u.id = p.user_id) then p.user_id end as user_id
      from pages p
    union all
    select null::uuid, null::text, null::text, null::text, o.user_id from orphans o
  ),
  enriched as (
    select r.*, u.email::text as email, u.created_at as account_created_at, u.last_sign_in_at, u.banned_until, a.status as approval,
           coalesce(r.name, nullif(btrim(pr.display_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
                    (select t.display_name from public.talent_profiles t where t.user_id = r.user_id and t.archived_at is null order by t.created_at limit 1),
                    split_part(u.email::text, '@', 1)) as display_name,
           ag.names as agencies, app.platforms, app.seen_at, inv.status as invite_status, inv.expires_at as invite_expires_at
      from hero_rows r
      left join auth.users u on u.id = r.user_id
      left join public.account_approvals a on a.user_id = r.user_id
      left join public.profiles pr on pr.id = r.user_id
      left join lateral (
        select coalesce(array_agg(distinct g.name order by g.name), '{}') as names
          from public.talent_profiles t join public.agencies g on g.id = t.agency_id
         where t.archived_at is null and ((r.creator_id is not null and t.creator_id = r.creator_id) or (r.user_id is not null and t.user_id = r.user_id))
      ) ag on true
      left join lateral (
        select coalesce(array_agg(distinct pt.platform order by pt.platform), '{}') as platforms, max(pt.last_seen_at) as seen_at
          from public.push_tokens pt where r.user_id is not null and pt.user_id = r.user_id
      ) app on true
      left join lateral (
        select i.status::text as status, i.expires_at from public.invitations i
         where r.user_id is null and i.role::text = 'creator' and i.status in ('pending', 'expired')
           and (i.creator_profile_id = r.creator_id
                or i.talent_id in (select t.id from public.talent_profiles t where t.creator_id = r.creator_id and t.archived_at is null))
         order by i.created_at desc limit 1
      ) inv on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', coalesce('c:' || e.creator_id::text, 'u:' || e.user_id::text),
           'name', e.display_name, 'slug', e.slug, 'page_status', e.page_status, 'agencies', to_jsonb(e.agencies),
           'has_account', e.user_id is not null,
           'state', case
             when e.user_id is null then
               case when e.invite_status = 'pending' and e.invite_expires_at >= now() then 'invited'
                    when e.invite_status in ('pending', 'expired') then 'invite_expired'
                    else 'no_access' end
             when e.banned_until is not null and e.banned_until > now() then 'suspended'
             when e.approval = 'pending' then 'awaiting_approval'
             when e.approval = 'rejected' then 'rejected'
             when e.last_sign_in_at is null then 'never_signed_in'
             else 'active' end,
           'email', public.mask_email(e.email), 'domain', nullif(public.email_domain_of(e.email), ''),
           'account_created_at', e.account_created_at, 'last_sign_in_at', e.last_sign_in_at,
           'app_platforms', to_jsonb(e.platforms), 'app_seen_at', e.seen_at,
           'invite_expires_at', case when e.user_id is null then e.invite_expires_at end)
           order by e.last_sign_in_at desc nulls last, e.display_name), '[]'::jsonb)
    into v
    from enriched e;
  if p_export then
    perform public.audit_log('access.heroes_export', 'hero_access', null, null, jsonb_build_object('rows', jsonb_array_length(v)), null, 'admin');
  end if;
  return v;
end $$;

notify pgrst, 'reload schema';
