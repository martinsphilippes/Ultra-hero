-- =============================================================================
-- Groscove Ultra · 0158 · Todos os Heros na lista pública, com Brasil e EUA · cenário S158
-- Pedido do responsável (23/12/2026): "tem que aparecer todos os heros, igual como ja aparece na aba Casting [...] E tambem
-- tem que ter a divisão Brasil e EUA".
--
-- Por que faltavam Heros: a lista pública mostra quem tem página (creator_profiles). A ficha de todos fica no casting
-- (talent_profiles). A 0123 criou a página dos primeiros 260; os 835 do Casting Fonográfico (0145) entraram sem página.
--
-- Decisões:
--   • País (creator_profiles.country): a equipe continua editando na ficha (0144). A página guarda uma cópia, mantida por
--     gatilho: a lista pública não lê a ficha, que é interna, e o Hero que sai do casting não troca de país. Página de quem
--     está fora do casting nasce no Brasil.
--   • Lista (heroes_directory): o banco filtra por país, nome e categoria, conta e devolve só o bloco pedido. Antes o site
--     lia todas as páginas de uma vez, e a API corta em 1.000 linhas. É SECURITY INVOKER: a RLS continua decidindo o que cada
--     um vê (página no ar, sem os Heros que a pessoa bloqueou).
--   • Páginas (casting_publish_pages): o mesmo núcleo do botão "Criar página pública" (talent_page_create), com as regras da
--     0123: endereço, foto e chamada da ficha, autorização de imagem pendente. A gravadora não vai para a página (é marca de
--     terceiro, e a página não é dela). Quem já tem página com o mesmo nome é pulado e fica listado na auditoria: ninguém é
--     ligado pelo nome.
--   • Ordem: os Heros que já estavam na lista seguem na frente; depois os novos do Brasil (2000) e os dos EUA (3000), por nome.
-- Idempotente. Nenhuma função SECURITY DEFINER nova para visitante.
-- Para tirar do ar só as páginas criadas aqui: status = 'suspended' onde sort_order in (2000, 3000), user_id is null e
-- rights_status = 'pending' (a ficha no casting não muda).
-- =============================================================================

-- ---------------------------------------------------------------- País na página
alter table public.creator_profiles add column if not exists country text not null default 'BR';
alter table public.creator_profiles drop constraint if exists creator_profiles_country_check;
alter table public.creator_profiles add constraint creator_profiles_country_check check (country ~ '^[A-Z]{2}$');
comment on column public.creator_profiles.country is '0158: país na lista de Heros (ISO de 2 letras). Vem da ficha do casting (gatilho em talent_profiles).';

create or replace function public.talent_page_country()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_page text; v_trusted text := coalesce(current_setting('app.trusted', true), '');
begin
  if new.creator_id is null then return new; end if;
  select c.country into v_page from public.creator_profiles c where c.id = new.creator_id;
  if v_page is null or v_page = new.country then return new; end if;
  if tg_op = 'INSERT' and new.country = 'BR' then
    -- ficha nova sem país escolhido (o padrão é BR) para uma página que já tem o dela, ex.: Hero sugerido num negócio
    new.country := v_page;
    return new;
  end if;
  -- no resto vale a ficha, que é onde a equipe edita (a coluna é protegida contra edição direta: trg_a_creator_profiles_guard)
  perform set_config('app.trusted', 'on', true);
  update public.creator_profiles set country = new.country where id = new.creator_id;
  perform set_config('app.trusted', v_trusted, true);
  return new;
end $$;
revoke execute on function public.talent_page_country() from public, anon, authenticated;

drop trigger if exists trg_talent_profiles_page_country on public.talent_profiles;
create trigger trg_talent_profiles_page_country before insert or update of creator_id, country on public.talent_profiles
  for each row execute function public.talent_page_country();

-- as páginas que já estão ligadas a uma ficha
update public.creator_profiles c set country = t.country
from public.talent_profiles t
where t.creator_id = c.id and c.country <> t.country;

-- ---------------------------------------------------------------- Lista de Heros
-- Devolve {total, countries: {all, BR, US}, categories: {id: n}, items: [...]}. As contagens por país respeitam a busca e a
-- categoria (as abas mostram onde estão os resultados); as das categorias são da lista inteira (só aparece a que tem Hero).
create or replace function public.heroes_directory(p_q text default null, p_country text default null, p_category uuid default null,
  p_limit integer default 24, p_offset integer default 0)
returns jsonb language sql stable set search_path = '' as $$
  with q as materialized (
    -- sem acento e sem maiúsculas; todas as palavras precisam aparecer
    select array(select w from regexp_split_to_table(lower(public.f_unaccent(left(coalesce(p_q, ''), 60))), '[^[:alnum:]]+') as w where w <> '') as words
  ), heroes as materialized (
    select c.id, c.slug, c.name, c.headline, c.bio, c.avatar_url, c.country, c.is_fictional, c.sort_order,
           coalesce(btrim(c.avatar_url), '') = '' as no_photo, lower(public.f_unaccent(c.name)) as name_key
    from public.creator_profiles c
    where c.status = 'active' and c.house_agency_id is null
  ), found as materialized (
    select h.*, coalesce(strpos(h.name_key, q.words[1]) = 1, false) as starts
    from heroes h cross join q
    where not exists (
        -- no nome, no endereço ou no começo do nome sem separadores ("tpain" acha T-Pain)
        select 1 from unnest(q.words) as w
        where strpos(h.name_key || ' ' || h.slug, w) = 0 and strpos(regexp_replace(h.name_key, '[^[:alnum:]]+', '', 'g'), w) <> 1)
      and (p_category is null or exists (select 1 from public.creator_category_links l where l.creator_id = h.id and l.category_id = p_category))
  ), listed as (
    -- na busca, quem começa com o que foi digitado; depois quem tem foto e a ordem editorial
    select f.*, row_number() over (order by not f.starts, f.no_photo, f.sort_order, f.name, f.id) as n
    from found f where p_country is null or f.country = p_country
  )
  select jsonb_build_object(
    'total', (select count(*) from listed),
    'countries', (select jsonb_build_object('all', count(*), 'BR', count(*) filter (where f.country = 'BR'), 'US', count(*) filter (where f.country = 'US')) from found f),
    'categories', (select coalesce(jsonb_object_agg(x.category_id, x.n), '{}'::jsonb)
                   from (select l.category_id, count(*) as n from public.creator_category_links l join heroes h on h.id = l.creator_id group by 1) x),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'id', i.id, 'slug', i.slug, 'name', i.name, 'headline', i.headline, 'bio', left(i.bio, 200), 'avatar_url', i.avatar_url,
                'country', i.country, 'is_fictional', i.is_fictional,
                'categories', (select coalesce(jsonb_agg(l.category_id order by l.position), '[]'::jsonb) from public.creator_category_links l where l.creator_id = i.id))
                order by i.n), '[]'::jsonb)
              from listed i
              where i.n > greatest(coalesce(p_offset, 0), 0) and i.n <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 24), 1), 60)))
$$;
revoke execute on function public.heroes_directory(text, text, uuid, integer, integer) from public;
grant execute on function public.heroes_directory(text, text, uuid, integer, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- Página pública para quem está no casting sem página
-- Só os lotes importados de documento: foto local em /casting/ (a mesma marca da 0123). Ficha criada à mão pela equipe
-- (ex.: um nome sugerido numa negociação) não vira página sozinha. A próxima importação chama esta função no fim.
-- p_country: só um país (nulo = todos).
create or replace function public.casting_publish_pages(p_agency_slug text, p_country text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_agency uuid; r record; v_base text; v_id uuid; v_labels text[]; v_skipped jsonb := '[]'::jsonb; v_result jsonb; n_br int := 0; n_other int := 0;
begin
  select a.id into v_agency from public.agencies a where a.slug = p_agency_slug and a.status = 'active' and not public.agency_is_demo(a.id);
  if v_agency is null then
    return jsonb_build_object('agency', null, 'note', 'indústria não encontrada: nada a publicar');
  end if;
  -- gravadoras do lote, como a importação anotou na ficha: "(p. 12, Sony Music, Nacional)"
  select coalesce(array_agg(distinct x.label), '{}'::text[]) into v_labels
  from (select substring(t.internal_notes from '\(p\. [^,()]+, ([^()]+), (?:Nacional|Internacional)\)') as label
        from public.talent_profiles t where t.agency_id = v_agency) x
  where x.label is not null;

  for r in
    with pages as materialized (select distinct public.slugify(c.name) as name_key from public.creator_profiles c where c.status <> 'suspended')
    select t.id, t.display_name, t.country, t.photo_url, t.category_label, t.topics,
           substring(t.photo_url from '^/casting/([a-z0-9]+(?:-[a-z0-9]+)*)\.(?:webp|jpg|png)$') as photo_slug,
           (select s.slug from public.talent_segment_links l join public.talent_segments s on s.id = l.segment_id
            where l.talent_id = t.id order by s.sort_order limit 1) as segment,
           (select a.handle from public.talent_social_accounts a where a.talent_id = t.id and a.network = 'instagram' order by a.created_at limit 1) as handle,
           public.slugify(t.display_name) in (select p.name_key from pages p) as same_name
    from public.talent_profiles t
    where t.agency_id = v_agency and t.archived_at is null and not t.is_demo and t.creator_id is null and t.photo_url ~ '^/casting/'
      and (p_country is null or t.country = p_country)
    order by t.country, t.display_name, t.id
  loop
    begin
      if r.same_name then raise exception 'same_name_page' using errcode = 'P0001'; end if;
      v_base := left(coalesce(r.photo_slug, public.slugify(r.display_name)), 50);
      -- endereço curto demais ("U2"): usa o @ do Instagram, como na 0123
      if char_length(v_base) < 3 then v_base := coalesce(left(nullif(public.slugify(r.handle), ''), 50), v_base); end if;
      v_id := public.talent_page_create(r.id, v_agency, jsonb_build_object(
        'slug', public.free_slug(v_base, 'creator'),
        'pillars', to_jsonb(public.casting_pillars(r.segment, r.topics)),
        'headline', public.casting_category_headline(r.category_label),
        'bio', (select string_agg(x.topic, ' · ' order by x.n) from unnest(r.topics) with ordinality as x(topic, n) where x.topic <> all (v_labels))));
      -- o núcleo cria como autorizada pela indústria; aqui a autorização de imagem ainda não foi registrada
      update public.creator_profiles
      set avatar_url = r.photo_url, rights_status = 'pending', rights_holder = null, sort_order = case r.country when 'BR' then 2000 else 3000 end
      where id = v_id;
      if r.country = 'BR' then n_br := n_br + 1; else n_other := n_other + 1; end if;
    exception when others then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('name', r.display_name, 'talent_id', r.id, 'reason', sqlerrm));
    end;
  end loop;

  v_result := jsonb_build_object('created', n_br + n_other, 'brasil', n_br, 'outros_paises', n_other, 'skipped', v_skipped);
  -- rodar de novo sem nada para publicar não enche a auditoria
  if n_br + n_other > 0 or v_skipped <> '[]'::jsonb then
    perform public.audit_log('casting.publish', 'agency', v_agency::text, null, v_result, null, 'system');
  end if;
  return jsonb_build_object('agency', v_agency) || v_result;
end $$;
revoke execute on function public.casting_publish_pages(text, text) from public, anon, authenticated;
grant execute on function public.casting_publish_pages(text, text) to service_role;

-- publica (sem a indústria no banco, não faz nada)
do $$
begin
  raise notice 'casting_publish_pages: %', public.casting_publish_pages('groscove');
end $$;

notify pgrst, 'reload schema';
