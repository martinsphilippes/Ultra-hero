-- =============================================================================
-- 0153 — Heros e acesso (Roadmap Belgos + Groscove v2, Fase 6: A5, A6 e A18)
--   A5: a Presidência e os ADMs (os mesmos que aprovam cadastros: can_approve_access, 0146) veem a lista dos Heros:
--       página, conta, se já entrou, último acesso, se usa o app (push da 0054) e a situação da ativação. A exportação
--       fica na auditoria.
--   A6: nada muda no banco. A regra "Hero só pelo app" continua atrás de CREATOR_APP_ONLY, desligada (D1).
--   A18 (D8): e-mail da Groscove Ultra por perfil, em app_settings 'email_rule'.
--       • Equipe (ADMs da plataforma e Presidência): ligada. Essas contas não se cadastram sozinhas, então a regra só
--         aparece no relatório.
--       • Indústria: ligada e fixa. É a regra da 0125 (domínio de cada Indústria), que também encaminha o pedido de acesso.
--       • Marcas e Heros: desligadas até a Groscove decidir. Ligada, o cadastro com outro e-mail é recusado com orientação
--         (cadastro pelo site, perfil escolhido depois do Google/Apple, convite e passo a passo de marca ou Hero).
--       • Contas que já existem: só relatório, nada é bloqueado.
--   Compatível com o site publicado: nenhuma função existente muda de nome, assinatura ou corpo; as travas novas são
--   gatilhos que só recusam quando a regra do perfil está ligada (marcas e Heros nascem desligadas). Idempotente.
-- =============================================================================

-- 1) a regra (valor inicial da D8; os domínios são os da Indústria Groscove na 0125) ---------------------------------------
insert into public.app_settings (key, value, description)
select 'email_rule',
       jsonb_build_object(
         'profiles', jsonb_build_object('team', true, 'agency', true, 'brand', false, 'hero', false),
         'domains', to_jsonb(coalesce((select a.email_domains from public.agencies a where a.slug = 'groscove' and cardinality(a.email_domains) > 0),
                                      array['groscovegroup.com', 'groscoveultra.com']))),
       'E-mail da Groscove Ultra por perfil (D8, 0153): equipe e Indústria ligadas; marcas e Heros desligadas até a Groscove decidir. Mude pela tela Acessos.'
on conflict (key) do nothing;

-- domínio do e-mail, minúsculo; vazio quando não é e-mail
create or replace function public.email_domain_of(p_email text)
returns text language sql immutable set search_path = '' as $$
  select case when p_email is null or position('@' in p_email) = 0 then ''
              else lower(btrim(split_part(btrim(p_email), '@', 2))) end
$$;
revoke execute on function public.email_domain_of(text) from public, anon, authenticated;
grant execute on function public.email_domain_of(text) to service_role;

-- a regra lida de um jeito só: valor estranho (ex.: editado à mão em Configurações) cai no padrão da D8
create or replace function public.email_rule()
returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (select coalesce((select a.value from public.app_settings a where a.key = 'email_rule'), '{}'::jsonb) as v),
  p as (
    select case when jsonb_typeof(s.v -> 'profiles') = 'object' then s.v -> 'profiles' else '{}'::jsonb end as prof,
           case when jsonb_typeof(s.v -> 'domains') = 'array' then s.v -> 'domains' else '[]'::jsonb end as dom
    from s
  )
  select jsonb_build_object(
    'profiles', jsonb_build_object(
      'team', coalesce(case when jsonb_typeof(p.prof -> 'team') = 'boolean' then (p.prof ->> 'team')::boolean end, true),
      'agency', true,
      'brand', coalesce(case when jsonb_typeof(p.prof -> 'brand') = 'boolean' then (p.prof ->> 'brand')::boolean end, false),
      'hero', coalesce(case when jsonb_typeof(p.prof -> 'hero') = 'boolean' then (p.prof ->> 'hero')::boolean end, false)),
    'domains', (select coalesce(jsonb_agg(x.d order by x.d), '[]'::jsonb)
                  from (select distinct lower(btrim(e.value #>> '{}')) as d
                          from jsonb_array_elements(p.dom) e
                         where jsonb_typeof(e.value) = 'string'
                           and lower(btrim(e.value #>> '{}')) ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$') x))
  from p
$$;
revoke execute on function public.email_rule() from public, anon, authenticated;
grant execute on function public.email_rule() to service_role;

-- o e-mail pode entrar com esse perfil? Indústria: a regra da 0125 (domínio de alguma Indústria). Equipe, marca e Hero:
-- com a regra do perfil desligada, sempre; ligada, só com um dos domínios da Groscove Ultra.
create or replace function public.email_rule_allows(p_email text, p_profile text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_domain text := public.email_domain_of(p_email);
begin
  if p_profile = 'agency' then return public.agency_email_domain_allowed(p_email); end if;
  if p_profile is null or p_profile not in ('team', 'brand', 'hero') then return true; end if;
  r := public.email_rule();
  if not coalesce((r -> 'profiles' ->> p_profile)::boolean, false) then return true; end if;
  return v_domain <> '' and (r -> 'domains') ? v_domain;
end $$;
revoke execute on function public.email_rule_allows(text, text) from public, anon, authenticated;
grant execute on function public.email_rule_allows(text, text) to service_role;

-- 2) mudar a regra (Presidência e ADMs, como a aprovação de cadastros) --------------------------------------------------------
-- p_profiles: só as chaves que mudam ({"hero": true}); a Indústria não desliga (o pedido de acesso da 0125 depende dela)
create or replace function public.email_rule_save(p_profiles jsonb, p_domains text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old jsonb := public.email_rule(); v_profiles jsonb; v_domains text[]; v_new jsonb;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_profiles is null or jsonb_typeof(p_profiles) <> 'object' or p_domains is null
     or exists (select 1 from jsonb_each(p_profiles) e where e.key not in ('team', 'agency', 'brand', 'hero') or jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (p_profiles ->> 'agency') = 'false' then raise exception 'agency_rule_fixed' using errcode = '22023'; end if;
  select coalesce(array_agg(x.d order by x.d), '{}') into v_domains
    from (select distinct lower(btrim(d)) as d from unnest(p_domains) d where btrim(coalesce(d, '')) <> '') x;
  if cardinality(v_domains) > 10 then raise exception 'invalid_input' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_domains) d
              where char_length(d) > 253 or d !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$') then
    raise exception 'invalid_domain' using errcode = '22023';
  end if;
  v_profiles := (v_old -> 'profiles') || p_profiles || '{"agency": true}'::jsonb;
  if cardinality(v_domains) = 0 and ((v_profiles ->> 'team')::boolean or (v_profiles ->> 'brand')::boolean or (v_profiles ->> 'hero')::boolean) then
    raise exception 'domains_required' using errcode = '22023';
  end if;
  v_new := jsonb_build_object('profiles', v_profiles, 'domains', to_jsonb(v_domains));
  insert into public.app_settings (key, value, description, updated_by, updated_at)
  values ('email_rule', v_new, 'E-mail da Groscove Ultra por perfil (D8, 0153). Mude pela tela Acessos.', auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.audit_log('access.email_rule', 'app_setting', 'email_rule', v_old, v_new, null, 'admin');
  return public.email_rule();
end $$;
revoke execute on function public.email_rule_save(jsonb, text[]) from public, anon;
grant execute on function public.email_rule_save(jsonb, text[]) to authenticated, service_role;

-- 3) as travas (só recusam com a regra do perfil ligada) ---------------------------------------------------------------------
-- Valem para cadastro novo. Não recusam: convite para um e-mail que já tem conta (contas existentes ficam só no
-- relatório), convites enviados antes de a regra ser ligada (a trava é na criação) e o que a Presidência ou um ADM faz
-- pela fila de aprovação (a pessoa que decide vê o e-mail).
-- convite de Hero (papel creator: Hero, talento do casting e equipe do Hero) ou de marca
create or replace function public.invitations_email_rule_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_profile text := case new.role::text when 'creator' then 'hero' when 'brand' then 'brand' end;
begin
  if v_profile is not null and not public.email_rule_allows(new.email::text, v_profile)
     and not exists (select 1 from auth.users u where lower(u.email::text) = lower(btrim(new.email::text))) then
    raise exception 'email_domain_not_allowed' using errcode = 'P0001', hint = 'Use o e-mail da Groscove Ultra.';
  end if;
  return new;
end $$;
revoke execute on function public.invitations_email_rule_guard() from public, anon, authenticated;
grant execute on function public.invitations_email_rule_guard() to service_role;
drop trigger if exists invitations_email_rule_guard on public.invitations;
create trigger invitations_email_rule_guard before insert on public.invitations
  for each row execute function public.invitations_email_rule_guard();

-- perfil escolhido enquanto a conta espera a Presidência: pela própria pessoa (account_request_profile) ou pelo sistema
-- (na volta do Google/Apple, account_approval_annotate; no cadastro pelo site, o Auth grava o perfil logo depois de criar
-- a conta). Quem aprova pode mudar o perfil na fila sem passar por aqui.
create or replace function public.account_approvals_email_rule_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' and old.status = 'pending' and new.requested_profile in ('brand', 'hero')
     and new.requested_profile is distinct from old.requested_profile
     and (auth.uid() is null or auth.uid() = new.user_id)
     and not public.email_rule_allows((select u.email::text from auth.users u where u.id = new.user_id), new.requested_profile) then
    raise exception 'email_domain_not_allowed' using errcode = 'P0001', hint = 'Use o e-mail da Groscove Ultra.';
  end if;
  return new;
end $$;
revoke execute on function public.account_approvals_email_rule_guard() from public, anon, authenticated;
grant execute on function public.account_approvals_email_rule_guard() to service_role;
drop trigger if exists account_approvals_email_rule_guard on public.account_approvals;
create trigger account_approvals_email_rule_guard before update of requested_profile on public.account_approvals
  for each row execute function public.account_approvals_email_rule_guard();

-- passo a passo de marca ou Hero aberto pela própria pessoa (self_onboarding_start). O que vem de convite já passou pela
-- trava do convite; o que abre quando a Presidência ou um ADM aprova o cadastro é decisão de quem aprova.
create or replace function public.account_onboardings_email_rule_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'self' and new.kind in ('brand', 'hero')
     and (auth.uid() is null or auth.uid() = new.user_id)
     and not public.email_rule_allows((select u.email::text from auth.users u where u.id = new.user_id), new.kind) then
    raise exception 'email_domain_not_allowed' using errcode = 'P0001', hint = 'Use o e-mail da Groscove Ultra.';
  end if;
  return new;
end $$;
revoke execute on function public.account_onboardings_email_rule_guard() from public, anon, authenticated;
grant execute on function public.account_onboardings_email_rule_guard() to service_role;
drop trigger if exists account_onboardings_email_rule_guard on public.account_onboardings;
create trigger account_onboardings_email_rule_guard before insert on public.account_onboardings
  for each row execute function public.account_onboardings_email_rule_guard();

-- 4) relatório das contas (só relatório: nada é bloqueado) ---------------------------------------------------------------------
-- Perfil de cada conta, nesta ordem: equipe (Presidência ou ADM da plataforma), Indústria (membro ativo), marca (membro
-- ativo), Hero (papel creator, página própria, talento do casting ou pedido de Hero). Contas de demonstração e excluídas
-- ficam fora.
-- Fora do padrão: e-mail sem um domínio da Groscove Ultra (na Indústria, também vale o domínio da própria Indústria).
create or replace function public.email_rule_report(p_export boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_profiles jsonb; v_outside jsonb; v_meta jsonb;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  r := public.email_rule();
  with acc as (
    select u.id, u.email::text as email, u.created_at, u.last_sign_in_at, a.status as approval,
           coalesce(nullif(btrim(pr.display_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email::text, '@', 1)) as name,
           case
             when exists (select 1 from public.access_approvers x where x.user_id = u.id)
               or exists (select 1 from public.role_assignments ra where ra.user_id = u.id and ra.role = 'admin' and ra.revoked_at is null) then 'team'
             when exists (select 1 from public.agency_members m where m.user_id = u.id and m.revoked_at is null) then 'agency'
             when exists (select 1 from public.brand_members b where b.user_id = u.id and b.revoked_at is null) then 'brand'
             when exists (select 1 from public.role_assignments ra where ra.user_id = u.id and ra.role = 'creator' and ra.revoked_at is null)
               or exists (select 1 from public.creator_profiles c where c.user_id = u.id)
               or exists (select 1 from public.talent_profiles t where t.user_id = u.id and t.archived_at is null)
               or a.requested_profile = 'hero' then 'hero'
           end as profile
      from auth.users u
      left join public.account_approvals a on a.user_id = u.id
      left join public.profiles pr on pr.id = u.id
     where coalesce(u.raw_app_meta_data ->> 'ultra_hero_demo', '') <> 'true'
       and pr.anonymized_at is null
  ),
  ev as (
    select acc.*, public.email_domain_of(acc.email) as domain,
           (r -> 'domains') ? public.email_domain_of(acc.email)
           or (acc.profile = 'agency' and exists (
                 select 1 from public.agency_members m join public.agencies ag on ag.id = m.agency_id
                  where m.user_id = acc.id and m.revoked_at is null and public.email_domain_of(acc.email) = any (ag.email_domains))) as in_pattern
      from acc where acc.profile is not null
  ),
  counts as (
    select jsonb_object_agg(k.p, jsonb_build_object(
             'total', (select count(*) from ev where ev.profile = k.p),
             'outside', (select count(*) from ev where ev.profile = k.p and not ev.in_pattern),
             'on', coalesce((r -> 'profiles' ->> k.p)::boolean, false))) as v
      from unnest(array['team', 'agency', 'brand', 'hero']) as k(p)
  ),
  outside as (
    select coalesce(jsonb_agg(jsonb_build_object(
             'profile', ev.profile, 'name', ev.name, 'email', public.mask_email(ev.email), 'domain', ev.domain,
             'created_at', ev.created_at, 'last_sign_in_at', ev.last_sign_in_at, 'approval', ev.approval)
             order by array_position(array['team', 'agency', 'brand', 'hero'], ev.profile), ev.last_sign_in_at desc nulls last, ev.name), '[]'::jsonb) as v
      from (select * from ev where not ev.in_pattern
             order by array_position(array['team', 'agency', 'brand', 'hero'], ev.profile), ev.last_sign_in_at desc nulls last, ev.name
             limit 2000) ev
  )
  select counts.v, outside.v into v_profiles, v_outside from counts, outside;
  select jsonb_build_object('updated_at', s.updated_at,
           'updated_by', coalesce(nullif(btrim(pr.display_name), ''), nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email::text, '@', 1)))
    into v_meta
    from public.app_settings s
    left join auth.users u on u.id = s.updated_by
    left join public.profiles pr on pr.id = s.updated_by
   where s.key = 'email_rule';
  if p_export then
    perform public.audit_log('access.email_rule_export', 'app_setting', 'email_rule', null,
      jsonb_build_object('rows', jsonb_array_length(v_outside)), null, 'admin');
  end if;
  return jsonb_build_object('rule', r || coalesce(v_meta, '{}'::jsonb), 'profiles', v_profiles, 'outside', v_outside);
end $$;
revoke execute on function public.email_rule_report(boolean) from public, anon;
grant execute on function public.email_rule_report(boolean) to authenticated, service_role;

-- 5) lista dos Heros (A5) ------------------------------------------------------------------------------------------------------
-- Uma linha por página de Hero de pessoa real (as fictícias ficam fora) e uma por conta de Hero sem página (papel creator,
-- talento do casting com login ou pedido de Hero). O talento do casting aponta para a página ou para um login, nunca os
-- dois (0065); a Indústria aparece pelos dois caminhos.
-- Situação da ativação: sem conta → sem acesso, convite enviado ou convite vencido; com conta → suspensa, aguardando a
-- Presidência, recusada, nunca entrou ou já entrou.
create or replace function public.hero_access_list(p_export boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.can_approve_access() then raise exception 'forbidden' using errcode = '42501'; end if;
  with pages as (
    select c.id as creator_id, c.slug, c.name, c.status::text as page_status, c.user_id
      from public.creator_profiles c
     where not c.is_fictional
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
revoke execute on function public.hero_access_list(boolean) from public, anon;
grant execute on function public.hero_access_list(boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
