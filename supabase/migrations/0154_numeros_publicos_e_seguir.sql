-- =============================================================================
-- 0154 — Fase 7 do Roadmap Belgos + Groscove v2: números públicos das redes (A15, D12) e seguir a própria página (A7)
--
-- Números públicos (D12: YouTube, Instagram, TikTok e Spotify, sem serviço pago; o que não vier de API oficial a equipe
-- preenche à mão, com data e origem). Nada de tabela nova: as contas das redes já moram no Casting
-- (talent_social_accounts, 0065), com o número, a data (as_of) e quem declarou. Esta migração acrescenta:
--   • a rede Spotify (só nas contas do Casting; campanhas, entregas e chamadas seguem com a lista delas);
--   • ouvintes mensais (só Spotify);
--   • a origem do número digitado (texto curto, só para a equipe: "perfil público", "painel da rede", "Spotify for
--     Artists"...); a Indústria (Gestor+ ou ADM da plataforma) passa a ter de informar a origem quando grava um número;
--   • de onde veio o número atual (metric_source: 'manual' ou 'api'), a última leitura automática e o motivo quando a API
--     não devolveu o número (perfil não achado, conta que não é profissional, contagem escondida pelo canal).
-- A leitura automática (YouTube pela Data API v3; Instagram pela Business Discovery, quando a Groscove ligar a conta)
-- roda no cron diário com o service role, por duas funções internas. TikTok e Spotify não têm API oficial gratuita para
-- esses números (o Spotify tirou os seguidores dos apps em modo de desenvolvimento em fevereiro de 2026; "ouvintes
-- mensais" nunca esteve na API): ficam à mão.
--
-- Na página pública do Hero aparecem só os números que a equipe confirmou: conta declarada pela Indústria (ou criada
-- por integração), Hero ativo, talento ativo, fora do ambiente de demonstração e sem consentimento revogado. O que o
-- próprio Hero declara no media kit continua interno até a equipe conferir. A leitura pública é uma função só do
-- service role (o servidor do site chama): a lista de funções do visitante (S14, 18) não muda.
--
-- Seguir (A7): a dona ou o dono da página não segue a si mesmo (a política de inserção recusa; os registros antigos,
-- nenhum em produção em 17/12/2026, saem e a contagem pública acompanha pelo gatilho da 0056).
-- Idempotente.
-- =============================================================================

-- 1) contas das redes (0065) -----------------------------------------------------------------------------------------
alter table public.talent_social_accounts add column if not exists monthly_listeners integer;
alter table public.talent_social_accounts add column if not exists origin text;
alter table public.talent_social_accounts add column if not exists metric_source text not null default 'manual';
alter table public.talent_social_accounts add column if not exists collected_at timestamptz;
alter table public.talent_social_accounts add column if not exists collect_error text;

alter table public.talent_social_accounts drop constraint if exists talent_social_accounts_network_check;
alter table public.talent_social_accounts add constraint talent_social_accounts_network_check check (network in (
  'instagram', 'tiktok', 'youtube', 'x', 'facebook', 'kwai', 'twitch', 'linkedin', 'pinterest', 'threads', 'other', 'groscove_ultra', 'spotify'));
alter table public.talent_social_accounts drop constraint if exists talent_social_accounts_listeners_check;
alter table public.talent_social_accounts add constraint talent_social_accounts_listeners_check
  check (monthly_listeners is null or (network = 'spotify' and monthly_listeners between 0 and 1000000000));
alter table public.talent_social_accounts drop constraint if exists talent_social_accounts_origin_check;
alter table public.talent_social_accounts add constraint talent_social_accounts_origin_check
  check (origin is null or (char_length(origin) between 2 and 140 and origin = btrim(origin) and origin !~ '[[:cntrl:]]'));
alter table public.talent_social_accounts drop constraint if exists talent_social_accounts_metric_source_check;
alter table public.talent_social_accounts add constraint talent_social_accounts_metric_source_check check (metric_source in ('manual', 'api'));
alter table public.talent_social_accounts drop constraint if exists talent_social_accounts_collect_error_check;
alter table public.talent_social_accounts add constraint talent_social_accounts_collect_error_check
  check (collect_error is null or collect_error in ('not_found', 'not_available', 'hidden'));

-- 2) gravar uma conta (mesma assinatura da 0065) -----------------------------------------------------------------------
-- Novidades: ouvintes mensais (Spotify) e origem. A Indústria informa a origem sempre que grava um número; o Hero pode
-- deixar em branco (o que ele declara não vai para a página pública). Gravar à mão marca o número como 'manual' e
-- limpa o motivo da última leitura automática (a próxima tenta de novo com a conta corrigida).
create or replace function public.talent_social_save(p_talent uuid, p_id uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_side text; v_agency uuid; v_id uuid; v_before jsonb; v_after jsonb; v_network text; v_handle text; v_url text;
  v_followers int; v_views int; v_reach int; v_eng int; v_audience jsonb; v_as_of date; v_listeners int; v_origin text;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
  v_side := public.talent_actor_side(p_talent);
  select t.agency_id into v_agency from public.talent_profiles t where t.id = p_talent;
  if p_id is not null then
    -- D19: a conta precisa ser deste talento
    select to_jsonb(a) - 'created_at' - 'updated_at' into v_before from public.talent_social_accounts a
    where a.id = p_id and a.talent_id = p_talent for update;
    if v_before is null then raise exception 'not_found' using errcode = 'P0002'; end if;
    if v_before ->> 'source' <> 'declared' then raise exception 'forbidden' using errcode = '42501'; end if;
  elsif (select count(*) from public.talent_social_accounts a where a.talent_id = p_talent) >= 15 then
    raise exception 'too_many_networks' using errcode = 'P0001';
  end if;
  v_network := lower(btrim(coalesce(p_data ->> 'network', '')));
  v_handle := regexp_replace(btrim(coalesce(p_data ->> 'handle', '')), '^@', '');
  v_url := nullif(btrim(coalesce(p_data ->> 'url', '')), '');
  v_origin := nullif(btrim(coalesce(p_data ->> 'origin', '')), '');
  begin
    v_followers := nullif(btrim(coalesce(p_data ->> 'followers', '')), '')::int;
    v_views := nullif(btrim(coalesce(p_data ->> 'avg_views', '')), '')::int;
    v_reach := nullif(btrim(coalesce(p_data ->> 'avg_reach', '')), '')::int;
    v_eng := nullif(btrim(coalesce(p_data ->> 'engagement_bp', '')), '')::int;
    v_listeners := nullif(btrim(coalesce(p_data ->> 'monthly_listeners', '')), '')::int;
    v_as_of := (p_data ->> 'as_of')::date;
  exception when others then raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_as_of is null or v_as_of > current_date or v_as_of < current_date - interval '2 years' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_listeners is not null and v_network <> 'spotify' then raise exception 'invalid_input' using errcode = '22023'; end if;
  -- D12: número digitado pela equipe tem data (as_of) e origem
  if v_side = 'agency' and v_origin is null and (v_followers is not null or v_listeners is not null) then
    raise exception 'origin_required' using errcode = 'P0001';
  end if;
  v_audience := case when p_data ? 'audience' and jsonb_typeof(p_data -> 'audience') = 'object' then p_data -> 'audience'
                     when not (p_data ? 'audience') or jsonb_typeof(p_data -> 'audience') = 'null' then '{}'::jsonb end;
  if v_audience is null or not public.talent_audience_ok(v_audience) then raise exception 'invalid_input' using errcode = '22023'; end if;
  begin
    if p_id is null then
      insert into public.talent_social_accounts (agency_id, talent_id, network, handle, url, followers, avg_views, avg_reach, engagement_bp,
                                                 audience, source, as_of, declared_by, declared_side, monthly_listeners, origin,
                                                 metric_source, collect_error)
      values (v_agency, p_talent, v_network, v_handle, v_url, v_followers, v_views, v_reach, v_eng, v_audience, 'declared', v_as_of,
              auth.uid(), v_side, v_listeners, v_origin, 'manual', null)
      returning id into v_id;
    else
      update public.talent_social_accounts set network = v_network, handle = v_handle, url = v_url, followers = v_followers,
        avg_views = v_views, avg_reach = v_reach, engagement_bp = v_eng, audience = v_audience, source = 'declared', as_of = v_as_of,
        declared_by = auth.uid(), declared_side = v_side, monthly_listeners = v_listeners, origin = v_origin,
        metric_source = 'manual', collect_error = null
      where id = p_id returning id into v_id;
    end if;
  exception
    when unique_violation then raise exception 'duplicate_network' using errcode = '23505';
    when check_violation or not_null_violation then raise exception 'invalid_input' using errcode = '22023';
  end;
  select to_jsonb(a) - 'created_at' - 'updated_at' into v_after from public.talent_social_accounts a where a.id = v_id;
  perform public.audit_log('talent.social_save', 'talent_social_account', v_id::text,
    case when v_before is null then null else v_before || jsonb_build_object('agency_id', v_agency) end,
    v_after || jsonb_build_object('agency_id', v_agency), null, public.talent_audit_actor(v_side, v_agency));
  return v_id;
end $$;
revoke execute on function public.talent_social_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.talent_social_save(uuid, uuid, jsonb) to authenticated, service_role;

-- 3) leitura automática (cron diário, service role) ------------------------------------------------------------------
-- Fila: as contas de uma rede com leitura automática. Primeiro as nunca lidas (na frente, as que vão para a página pública:
-- conta da Indústria de um Hero ativo), depois as lidas há mais tempo; assim, com o teto diário, todas giram. Fora: talento
-- arquivado, com consentimento revogado, de demonstração ou de Indústria suspensa ou de demonstração.
create or replace function public.talent_social_collect_queue(p_network text, p_limit integer default 200)
returns table (id uuid, handle text, url text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.handle, a.url
  from public.talent_social_accounts a
  join public.talent_profiles t on t.id = a.talent_id
  join public.agencies ag on ag.id = t.agency_id
  left join public.creator_profiles c on c.id = t.creator_id
  where p_network in ('youtube', 'instagram') and a.network = p_network
    and t.archived_at is null and not t.is_demo and t.consent_revoked_at is null and ag.status = 'active' and not ag.is_demo
  order by (a.collected_at is not null),
           (case when c.status = 'active' and a.declared_side in ('agency', 'integration') then 0 else 1 end),
           a.collected_at, a.id
  limit greatest(1, least(coalesce(p_limit, 200), 1000))
$$;
revoke execute on function public.talent_social_collect_queue(text, integer) from public, anon, authenticated;
grant execute on function public.talent_social_collect_queue(text, integer) to service_role;

-- Resultado da leitura: [{ "id": uuid, "followers": n }] grava o número de hoje (fuso da Groscove) como 'api', sem origem
-- digitada; [{ "id": uuid, "error": "not_found" | "not_available" | "hidden" }] guarda só o motivo e mantém o número que
-- havia. Só YouTube e Instagram. Devolve quantas contas mudaram.
create or replace function public.talent_social_collected(p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e jsonb; v_id uuid; v_followers bigint; v_error text; v_today date := (now() at time zone 'America/Sao_Paulo')::date; v_count int := 0; v_n int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(e) <> 'object' then raise exception 'invalid_input' using errcode = '22023'; end if;
    begin
      v_id := (e ->> 'id')::uuid;
      v_followers := case when jsonb_typeof(e -> 'followers') = 'number' then (e ->> 'followers')::bigint end;
    exception when others then raise exception 'invalid_input' using errcode = '22023';
    end;
    v_error := e ->> 'error';
    if v_id is null or (v_followers is null) = (v_error is null)
       or (v_followers is not null and (v_followers < 0 or v_followers > 1000000000))
       or (v_error is not null and v_error not in ('not_found', 'not_available', 'hidden')) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if v_followers is not null then
      update public.talent_social_accounts set followers = v_followers::int, as_of = v_today, metric_source = 'api', origin = null,
        collected_at = now(), collect_error = null
      where id = v_id and network in ('youtube', 'instagram');
    else
      update public.talent_social_accounts set collected_at = now(), collect_error = v_error
      where id = v_id and network in ('youtube', 'instagram');
    end if;
    get diagnostics v_n = row_count;
    v_count := v_count + v_n;
  end loop;
  return v_count;
end $$;
revoke execute on function public.talent_social_collected(jsonb) from public, anon, authenticated;
grant execute on function public.talent_social_collected(jsonb) to service_role;

-- 4) números da página pública do Hero (A15) ---------------------------------------------------------------------------
-- Só o service role (o servidor do site) chama; devolve as contas das quatro redes da D12 com número, na ordem da D12
-- (YouTube, Instagram, TikTok, Spotify) e, na mesma rede, a maior primeiro. Sem a origem digitada (é da equipe).
create or replace function public.hero_public_numbers(p_creator uuid)
returns table (network text, handle text, url text, followers integer, monthly_listeners integer, as_of date, metric_source text)
language sql stable security definer set search_path = '' as $$
  select a.network, a.handle, a.url, a.followers, a.monthly_listeners, a.as_of, a.metric_source
  from public.creator_profiles c
  join public.talent_profiles t on t.creator_id = c.id
  join public.agencies ag on ag.id = t.agency_id
  join public.talent_social_accounts a on a.talent_id = t.id
  where c.id = p_creator and c.status = 'active'
    and t.archived_at is null and not t.is_demo and t.consent_revoked_at is null
    and ag.status = 'active' and not ag.is_demo
    and a.network in ('youtube', 'instagram', 'tiktok', 'spotify')
    and a.declared_side in ('agency', 'integration')
    and (a.followers is not null or a.monthly_listeners is not null)
  order by array_position(array['youtube', 'instagram', 'tiktok', 'spotify'], a.network),
           coalesce(a.followers, a.monthly_listeners) desc nulls last, a.handle
  limit 8
$$;
revoke execute on function public.hero_public_numbers(uuid) from public, anon, authenticated;
grant execute on function public.hero_public_numbers(uuid) to service_role;

-- 5) seguir (A7): ninguém segue a própria página ----------------------------------------------------------------------
drop policy if exists hero_favorites_insert_own on public.hero_favorites;
create policy hero_favorites_insert_own on public.hero_favorites
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.creator_profiles c where c.id = creator_id and c.status = 'active'
                and c.user_id is distinct from (select auth.uid()))
  );
-- quem já seguia a si mesmo deixa de seguir (o gatilho da 0056 desconta da contagem pública)
delete from public.hero_favorites f using public.creator_profiles c where c.id = f.creator_id and c.user_id = f.user_id;

notify pgrst, 'reload schema';
