-- =============================================================================
-- 0150 — Aba Negociação do negócio (Roadmap Belgos + Groscove v2, Fase 3: A14, decisão D5, item 14 do A8)
--   "Aba de negociação com histórico e registro amplo: propostas, contrapropostas, valores, condições, comentários,
--   arquivos e decisões, cada um com autor, data e hora, em ordem cronológica e consultável pelos participantes
--   autorizados."
--   D5: aba dentro do Negócio. Registram: Adm e Gestor da Indústria e a Marca do negócio. Veem: os participantes do
--   negócio. Obrigatórios: valor, condição de pagamento e prazo.
--   Resposta 3 da Fase 0: valores visíveis para Adm, Gestor e equipe do negócio, e para a Marca; o Hero não vê.
--
--   • Sem tabela nova: o registro mora nas rodadas da 0106 (deal_offer_rounds), que ganham as ações "propose"
--     (proposta: a primeira de um lado ou a revisão da própria), "comment" (comentário) e a recusa dos dois lados, e as
--     colunas condição de pagamento (formato da 0108 sem repasse ao Hero e notas fiscais), prazo de entrega, quem
--     registrou (a Indústria registra também o que a marca mandou por e-mail ou telefone), arquivos do negócio
--     (documents, 0064) e a proposta respondida. Contraproposta ("counter") = proposta que responde à do outro lado.
--   • Vale para todo negócio com marca (não só o pedido que a marca mandou pelo portal, como na 0106). Negócio só do
--     Hero (sem marca) não tem a aba.
--   • Quem registra: Adm e Gestor da Indústria (propostas, aceites, recusas e comentários, inclusive em nome da marca);
--     da marca, quando o negócio está visível para ela: o dono decide (proposta, aceite, recusa) e a equipe comenta.
--     Equipe do negócio (colaborador) só consulta.
--   • Quem vê: Adm, Gestor e equipe do negócio, a marca (negócio visível) e o Hero escalado (proposto ou contratado).
--     O Hero vê o que aconteceu e quando, o prazo e a forma de pagamento sem números; sem valores, condição,
--     comentários e arquivos.
--   • Obrigatórios na proposta (D5): valor (sem dinheiro, a permuta/performance da 0149), condição de pagamento (quando
--     entra dinheiro: valor ou performance) e prazo de entrega.
--   • Aceite e recusa respondem à proposta em aberto do outro lado, a mesma que a pessoa viu (negotiation_changed se
--     chegou outra antes). Só se aceita proposta completa (os obrigatórios da D5): o pedido que a marca mandou pelo portal
--     não traz condição de pagamento e prazo, e a resposta a ele é uma proposta completa (incomplete_terms). O aceite
--     aplica os termos como na 0106 (valor, período, forma de pagamento, etapa) e, sem pedido de campanha, só no negócio.
--     Comentários não mudam a vez nem o acordo.
--   • Aprovação prévia (0148): a proposta da Indústria à marca pela aba passa pela Presidência quando a Indústria liga a
--     regra (ação nova deal_negotiation_proposal, grupo "propostas"). Registro da proposta da marca, aceite, recusa e
--     comentários não passam (mesma regra da 0148).
--   • Avisos (A8): tipo novo deal_negotiation no sino e no push de trabalho: Adms, dono e equipe do negócio e, com o
--     negócio visível, a marca (quem registrou não recebe). Sem valores (regra do sino).
--   • Segurança: a leitura direta da tabela pela marca passa a exigir o negócio visível para ela (antes bastava ser da
--     marca: com a aba, a Indústria registra também em negócio que a marca ainda não acompanha).
--
-- Compatibilidade: as funções da 0106/0149 mantêm nome, assinatura e retorno e passam a ignorar comentários. O site
-- novo usa deal_negotiation_json/deal_negotiation_record quando existem e, antes desta migração, segue com a 0106.
-- Publicar o site novo ANTES de aplicar esta migração. Idempotente; search_path fixo; nada novo para anon.
-- =============================================================================

-- 1) O registro da negociação nas rodadas da 0106 ------------------------------------------------------------------------
alter table public.deal_offer_rounds add column if not exists payment jsonb;
alter table public.deal_offer_rounds add column if not exists deliver_by date;
alter table public.deal_offer_rounds add column if not exists recorded_side text;
alter table public.deal_offer_rounds add column if not exists document_ids uuid[] not null default '{}'::uuid[];
alter table public.deal_offer_rounds add column if not exists reply_to uuid;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_reply_fk;
alter table public.deal_offer_rounds add constraint deal_offer_rounds_reply_fk foreign key (reply_to) references public.deal_offer_rounds (id) on delete set null;

-- condição de pagamento proposta à marca: o formato da 0108 (forma, à vista / sinal + saldo / parcelas, vencimentos e
-- observações) sem o repasse ao Hero e as notas fiscais, que são da Indústria com o Hero (ficam no plano de pagamento)
create or replace function public.payment_condition_clean(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_strip constant text[] := array['payout_rule', 'payout_days', 'payout_on', 'payout_method', 'invoice_talent', 'invoice_agency'];
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'invalid_payment' using errcode = '22023'; end if;
  begin
    return public.payment_plan_clean(p - v_strip) - v_strip;
  exception when sqlstate '22023' then
    raise exception 'invalid_payment' using errcode = '22023';
  end;
end $$;

create or replace function public.payment_condition_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return public.payment_condition_clean(p) = p;
exception when others then return false;
end $$;

alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_action_check;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_amount_check;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_value_check;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_period_check;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_texts_check;
alter table public.deal_offer_rounds drop constraint if exists deal_offer_rounds_negotiation_check;
-- a recusa agora vale dos dois lados; o comentário não leva termos
alter table public.deal_offer_rounds add constraint deal_offer_rounds_action_check check (action in ('propose', 'counter', 'accept', 'decline', 'comment'));
alter table public.deal_offer_rounds add constraint deal_offer_rounds_amount_check check (
  (action in ('decline', 'comment') and amount_cents is null)
  or (action not in ('decline', 'comment') and case when public.compensation_money(compensation) then amount_cents between 1 and 10000000000 else amount_cents is null end));
alter table public.deal_offer_rounds add constraint deal_offer_rounds_value_check check (
  (action in ('decline', 'comment') and value_model is null and max_heroes is null)
  or (action not in ('decline', 'comment') and ((value_model = 'fixo' and max_heroes is null)
       or (value_model = 'por_heroi' and max_heroes between 1 and 50 and public.compensation_money(compensation)))));
alter table public.deal_offer_rounds add constraint deal_offer_rounds_period_check check (
  (period_end is null or period_start is not null) and (period_end is null or period_end >= period_start)
  and (action not in ('decline', 'comment') or (period_start is null and period_end is null)));
alter table public.deal_offer_rounds add constraint deal_offer_rounds_texts_check check (char_length(note) <= 2000 and char_length(actor_label) <= 80);
alter table public.deal_offer_rounds add constraint deal_offer_rounds_negotiation_check check (
  (recorded_side is null or recorded_side in ('agency', 'brand'))
  and (payment is null or (action in ('propose', 'counter', 'accept') and public.payment_condition_valid(payment)))
  and (deliver_by is null or action in ('propose', 'counter', 'accept'))
  and cardinality(document_ids) <= 10 and array_position(document_ids, null) is null
  and (action <> 'comment' or char_length(btrim(note)) >= 1 or cardinality(document_ids) >= 1)
  and (action in ('propose', 'counter', 'accept') or compensation = '{"money": true, "barter": null, "performance": null}'::jsonb));

-- a marca lê as linhas só de negócio visível para ela (antes bastava ser da marca; agora a Indústria registra também em
-- negócio que a marca ainda não acompanha)
drop policy if exists deal_offer_rounds_select_brand on public.deal_offer_rounds;
create policy deal_offer_rounds_select_brand on public.deal_offer_rounds for select to authenticated
  using (brand_id = any ((select public.my_brand_ids(false))::uuid[]) and deal_id = any ((select public.my_brand_deal_ids())::uuid[]));

-- 2) Regras comuns -----------------------------------------------------------------------------------------------------------
-- o que vem do site (ou do pedido de aprovação prévia) em forma canônica. Proposta: os obrigatórios da D5 (valor — sem
-- dinheiro, a permuta/performance —, condição de pagamento quando entra dinheiro e prazo de entrega); comentário: texto
-- ou arquivo; aceite e recusa: a proposta respondida ("request" = o pedido que a marca mandou pelo portal)
create or replace function public.deal_negotiation_input(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_kind text; v_side text; v_target text; v_amount bigint; v_model text; v_max int; v_comp jsonb; v_pay jsonb; v_by date;
        v_start date; v_end date; v_note text; v_docs uuid[] := '{}'::uuid[];
begin
  if p is null or jsonb_typeof(p) <> 'object' or pg_column_size(p) > 16384 then raise exception 'invalid_input' using errcode = '22023'; end if;
  begin
    v_kind := p ->> 'kind';
    v_side := nullif(btrim(coalesce(p ->> 'side', '')), '');
    v_target := lower(nullif(btrim(coalesce(p ->> 'target', '')), ''));
    v_amount := nullif(btrim(coalesce(p ->> 'amount_cents', '')), '')::bigint;
    v_model := coalesce(nullif(btrim(coalesce(p ->> 'value_model', '')), ''), 'fixo');
    v_max := nullif(btrim(coalesce(p ->> 'max_heroes', '')), '')::int;
    v_by := nullif(btrim(coalesce(p ->> 'deliver_by', '')), '')::date;
    v_start := nullif(btrim(coalesce(p ->> 'period_start', '')), '')::date;
    v_end := nullif(btrim(coalesce(p ->> 'period_end', '')), '')::date;
    v_note := btrim(coalesce(p ->> 'note', ''));
    if jsonb_typeof(p -> 'document_ids') = 'array' then
      select coalesce(array_agg(distinct nullif(btrim(e.x), '')::uuid), '{}'::uuid[]) into v_docs from jsonb_array_elements_text(p -> 'document_ids') as e(x);
    elsif p ? 'document_ids' and jsonb_typeof(p -> 'document_ids') <> 'null' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  exception when data_exception then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  if v_kind is null or v_kind not in ('proposal', 'accept', 'decline', 'comment')
     or (v_side is not null and v_side not in ('agency', 'brand'))
     or (v_target is not null and v_target <> 'request' and v_target !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     or char_length(v_note) > 2000 or array_position(v_docs, null) is not null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if cardinality(v_docs) > 10 then raise exception 'too_many_files' using errcode = '22023'; end if;
  if v_kind = 'proposal' then
    v_comp := public.compensation_clean(p -> 'compensation');
    if public.compensation_money(v_comp) then
      if v_model not in ('fixo', 'por_heroi') then raise exception 'invalid_input' using errcode = '22023'; end if;
      if v_model = 'fixo' then v_max := null; end if;
      if v_amount is null or v_amount < 1 then raise exception 'amount_required' using errcode = '22023'; end if;
      perform public.value_terms_check(v_model, v_amount, v_max);
    else
      v_amount := null; v_model := 'fixo'; v_max := null;
    end if;
    if jsonb_typeof(p -> 'payment') = 'object' then
      v_pay := public.payment_condition_clean(p -> 'payment');
    elsif p ? 'payment' and jsonb_typeof(p -> 'payment') <> 'null' then
      raise exception 'invalid_payment' using errcode = '22023';
    end if;
    -- condição de pagamento: obrigatória quando entra dinheiro (valor ou performance); na permuta pura é opcional
    if v_pay is null and (public.compensation_money(v_comp) or jsonb_typeof(v_comp -> 'performance') = 'object') then
      raise exception 'payment_required' using errcode = '22023';
    end if;
    if v_by is null then raise exception 'deadline_required' using errcode = '22023'; end if;
    if v_start is null then v_end := null; else v_end := coalesce(v_end, v_start); end if;
    if v_end < v_start then raise exception 'invalid_input' using errcode = '22023'; end if;
  else
    v_amount := null; v_model := null; v_max := null; v_comp := null; v_pay := null; v_by := null; v_start := null; v_end := null;
    if v_kind = 'comment' and v_note = '' and cardinality(v_docs) = 0 then raise exception 'note_required' using errcode = '22023'; end if;
  end if;
  if v_kind not in ('accept', 'decline') then
    v_target := null;
  elsif v_target is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return jsonb_build_object('kind', v_kind, 'side', v_side, 'target', v_target, 'amount_cents', v_amount, 'value_model', v_model,
    'max_heroes', v_max, 'compensation', v_comp, 'payment', v_pay, 'deliver_by', v_by, 'period_start', v_start, 'period_end', v_end,
    'note', v_note, 'document_ids', to_jsonb(v_docs));
end $$;

-- completa (D5): valor (quando entra dinheiro), condição de pagamento (quando entra dinheiro: valor ou performance) e prazo
create or replace function public.deal_negotiation_complete(p_amount bigint, p_comp jsonb, p_payment jsonb, p_deliver_by date)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_deliver_by is not null
     and (not public.compensation_money(p_comp) or coalesce(p_amount, 0) >= 1)
     and (coalesce(jsonb_typeof(p_payment) = 'object', false)
          or not (public.compensation_money(p_comp) or coalesce(jsonb_typeof(p_comp -> 'performance') = 'object', false))), false)
$$;

-- a proposta em aberto: a última proposta/contraproposta ainda sem aceite ou recusa (comentários não contam). Sem nada
-- registrado, o pedido que a própria marca mandou pelo portal (0106) conta como a primeira proposta dela (sem condição de
-- pagamento e prazo: incompleta, a resposta é uma proposta completa). "complete": dá para aceitar como está.
create or replace function public.deal_negotiation_open(p_deal uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.deal_offer_rounds%rowtype; v_terms jsonb; v_comp jsonb;
begin
  select * into r from public.deal_offer_rounds x where x.deal_id = p_deal and x.action <> 'comment' order by x.seq desc limit 1;
  if r.id is not null then
    if r.action not in ('propose', 'counter') then return null; end if;
    return jsonb_build_object('id', r.id::text, 'seq', r.seq, 'side', r.side, 'actor_label', r.actor_label, 'created_at', r.created_at,
      'amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes, 'compensation', r.compensation,
      'payment', r.payment, 'deliver_by', r.deliver_by, 'period_start', r.period_start, 'period_end', r.period_end,
      'complete', public.deal_negotiation_complete(r.amount_cents, r.compensation, r.payment, r.deliver_by));
  end if;
  if not exists (select 1 from public.deals d join public.campaign_requests q on q.id = d.request_id where d.id = p_deal and q.origin = 'brand') then
    return null;
  end if;
  v_terms := public.deal_offer_brand_terms(p_deal);
  if v_terms is null then return null; end if;
  v_comp := coalesce(v_terms -> 'compensation', '{"money": true, "barter": null, "performance": null}'::jsonb);
  return jsonb_build_object('id', 'request', 'seq', 0, 'side', 'brand', 'actor_label', '', 'created_at', null,
    'amount_cents', v_terms -> 'amount_cents', 'value_model', coalesce(v_terms ->> 'value_model', 'fixo'), 'max_heroes', v_terms -> 'max_heroes',
    'compensation', v_comp, 'payment', null, 'deliver_by', null, 'period_start', v_terms -> 'period_start', 'period_end', v_terms -> 'period_end',
    'complete', false);
end $$;

-- uma linha do histórico como cada um vê: Indústria e marca com valores, condição, comentários e arquivos (a marca, só os
-- arquivos compartilhados com ela); o Hero vê o que aconteceu e quando, o prazo e a forma de pagamento sem números
create or replace function public.deal_negotiation_entry(r public.deal_offer_rounds, p_viewer text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'seq', r.seq, 'kind', case r.action when 'propose' then 'proposal' else r.action end,
    'side', r.side, 'recorded_side', coalesce(r.recorded_side, r.side), 'actor_label', r.actor_label, 'created_at', r.created_at,
    'reply_to', r.reply_to,
    'amount_cents', case when p_viewer in ('agency', 'brand') then r.amount_cents end,
    'value_model', r.value_model, 'max_heroes', r.max_heroes,
    'compensation', case when r.action in ('propose', 'counter', 'accept') then
                      case when p_viewer in ('agency', 'brand') then r.compensation else public.compensation_public(r.compensation) end end,
    'payment', case when p_viewer in ('agency', 'brand') then r.payment end,
    'deliver_by', r.deliver_by, 'period_start', r.period_start, 'period_end', r.period_end,
    'note', case when p_viewer in ('agency', 'brand') then r.note else '' end,
    'documents', case when p_viewer in ('agency', 'brand') then (
        select coalesce(jsonb_agg(jsonb_build_object('id', doc.id, 'title', doc.title, 'mime_type', doc.mime_type, 'size_bytes', doc.size_bytes)
                                  order by array_position(r.document_ids, doc.id)), '[]'::jsonb)
          from public.documents doc
         where doc.id = any (r.document_ids) and doc.status = 'ready'
           and case when p_viewer = 'brand' then doc.share_brand else (not doc.restricted or public.agency_can(doc.agency_id, 'admin')) end)
      else '[]'::jsonb end)
$$;

-- 3) As funções da 0106/0149 passam a ignorar comentários (a proposta da aba conta como contraproposta) ------------------------
create or replace function public.deal_offer_state(p_deal uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when l.id is null then jsonb_build_object('turn', 'agency', 'agreed', false, 'last_action', null, 'last_side', null)
    when l.action = 'accept' then jsonb_build_object('turn', null, 'agreed', true, 'last_action', l.action, 'last_side', l.side)
    when l.side = 'agency' then jsonb_build_object('turn', 'brand', 'agreed', false, 'last_action', l.action, 'last_side', l.side)
    else jsonb_build_object('turn', 'agency', 'agreed', false, 'last_action', l.action, 'last_side', l.side) end
  from (select 1) one
  left join lateral (select r.id, r.side, case r.action when 'propose' then 'counter' else r.action end as action
                       from public.deal_offer_rounds r where r.deal_id = p_deal and r.action <> 'comment' order by r.seq desc limit 1) l on true
$$;

-- termos atuais da marca (0106/0149): também a proposta que ela registrou pela aba
CREATE OR REPLACE FUNCTION public.deal_offer_brand_terms(p_deal uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(
    (select jsonb_build_object('source', 'counter', 'amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                               'period_start', r.period_start, 'period_end', r.period_end, 'compensation', r.compensation)
     from public.deal_offer_rounds r where r.deal_id = p_deal and r.side = 'brand' and r.action in ('counter', 'propose') order by r.seq desc limit 1),
    (select jsonb_build_object('source', 'request', 'amount_cents', nullif(b.budget_max_cents, 0), 'value_model', coalesce(b.value_model, 'fixo'),
                               'max_heroes', case when b.value_model = 'por_heroi' then b.max_heroes end,
                               'period_start', q.period_start, 'period_end', case when q.period_start is not null then q.period_end end,
                               'compensation', coalesce(b.compensation, '{"money": true, "barter": null, "performance": null}'::jsonb))
     from public.deals d join public.campaign_requests q on q.id = d.request_id
     left join public.campaign_request_budgets b on b.request_id = q.id where d.id = p_deal))
$function$;

-- resposta da marca pelo fluxo da 0106 (o site novo usa a aba; esta segue para quem chama a API antiga)
CREATE OR REPLACE FUNCTION public.brand_deal_offer_reply(p_deal uuid, p_action text, p_amount_cents bigint DEFAULT NULL::bigint, p_value_model text DEFAULT NULL::text, p_max_heroes integer DEFAULT NULL::integer, p_period_start date DEFAULT NULL::date, p_period_end date DEFAULT NULL::date, p_note text DEFAULT NULL::text, p_compensation jsonb DEFAULT NULL::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.deals%rowtype; v_role text; v_note text := btrim(coalesce(p_note, '')); v_state jsonb; r public.deal_offer_rounds%rowtype;
        v_amount bigint; v_model text; v_max int; v_start date; v_end date; v_comp jsonb;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into d from public.deals where id = p_deal for update;
  v_role := case when d.id is null or not d.brand_visible then null else public.brand_member_of(d.brand_id) end;
  if v_role is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_role <> 'owner' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('accept', 'counter', 'decline') or char_length(v_note) > 500 then raise exception 'invalid_input' using errcode = '22023'; end if;
  perform public.deal_offer_open_check(p_deal);
  v_state := public.deal_offer_state(p_deal);
  if (v_state ->> 'turn') is distinct from 'brand' then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  -- 0150: a última proposta da Indústria (comentário não conta; depois de uma recusa dela não há o que aceitar)
  select * into r from public.deal_offer_rounds x where x.deal_id = p_deal and x.action <> 'comment' order by x.seq desc limit 1;
  if p_action = 'accept' and (r.id is null or r.action not in ('propose', 'counter')) then raise exception 'invalid_state' using errcode = 'P0001'; end if;
  if p_action = 'accept' then
    v_amount := r.amount_cents; v_model := r.value_model; v_max := r.max_heroes; v_start := r.period_start; v_end := r.period_end;
    v_comp := coalesce(r.compensation, '{"money": true, "barter": null, "performance": null}'::jsonb);
  elsif p_action = 'counter' then
    v_comp := public.compensation_clean(p_compensation);
    if public.compensation_money(v_comp) then
      v_amount := p_amount_cents; v_model := coalesce(p_value_model, 'fixo'); v_max := case when v_model = 'por_heroi' then p_max_heroes end;
    else
      v_amount := null; v_model := 'fixo'; v_max := null;
    end if;
    v_start := p_period_start; v_end := case when p_period_start is not null then coalesce(p_period_end, p_period_start) end;
    perform public.deal_offer_terms_check(v_amount, v_model, v_max, v_start, v_end, v_comp);
  end if;
  return public.deal_offer_record(p_deal, 'brand', p_action, v_amount, v_model, v_max, v_start, v_end, v_note, v_comp);
end $function$;

-- leitura da 0106/0149: sem os comentários; a proposta da aba aparece como contraproposta
CREATE OR REPLACE FUNCTION public.deal_offer_rounds_json(p_deal uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.deals%rowtype; v_viewer text; v_values boolean := false; v_can boolean := false; v_role text; v_state jsonb; v_open boolean;
        v_origin text; v_terms jsonb; v_agreed jsonb;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into d from public.deals where id = p_deal;
  if d.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if public.agency_can(d.agency_id, 'staff') and (public.agency_can(d.agency_id, 'manager') or d.id = any (public.my_staff_deal_ids())) then
    v_viewer := 'agency'; v_values := public.agency_can(d.agency_id, 'admin');
  elsif d.brand_visible then
    v_role := public.brand_member_of(d.brand_id);
    if v_role is not null then v_viewer := 'brand'; v_values := true; end if;
  end if;
  if v_viewer is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  select q.origin into v_origin from public.campaign_requests q where q.id = d.request_id;
  v_state := public.deal_offer_state(d.id);
  v_open := d.stage <> 'closed' and d.outcome is null and public.deal_stage_index(d.stage) < 8 and coalesce(v_origin = 'brand', false) and d.brand_visible;
  v_can := coalesce(v_open and v_values and (v_state ->> 'turn') = v_viewer and (v_viewer = 'agency' or v_role = 'owner'), false);
  v_terms := public.deal_offer_brand_terms(d.id);
  select jsonb_build_object('amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes, 'period_start', r.period_start,
                            'period_end', r.period_end, 'side', r.side, 'created_at', r.created_at, 'compensation', r.compensation)
    into v_agreed from public.deal_offer_rounds r where r.deal_id = d.id and r.action = 'accept' order by r.seq desc limit 1;
  if not v_values then
    v_terms := v_terms - 'amount_cents';
    v_agreed := v_agreed - 'amount_cents';
    -- 0149: sem permissão para valores, a forma de pagamento vai sem números
    if v_terms ? 'compensation' then v_terms := jsonb_set(v_terms, '{compensation}', coalesce(public.compensation_public(v_terms -> 'compensation'), 'null'::jsonb)); end if;
    if v_agreed ? 'compensation' then v_agreed := jsonb_set(v_agreed, '{compensation}', coalesce(public.compensation_public(v_agreed -> 'compensation'), 'null'::jsonb)); end if;
  end if;
  return jsonb_build_object('enabled', coalesce(v_origin = 'brand', false), 'viewer', v_viewer, 'values', v_values, 'open', v_open, 'can_reply', v_can,
    'role', v_role, 'turn', case when v_open then v_state -> 'turn' else 'null'::jsonb end, 'agreed', (v_state ->> 'agreed')::boolean,
    'last_action', v_state -> 'last_action', 'last_side', v_state -> 'last_side', 'brand_terms', v_terms, 'agreed_terms', v_agreed,
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'seq', r.seq, 'side', r.side, 'action', case r.action when 'propose' then 'counter' else r.action end,
                 'amount_cents', case when v_values then r.amount_cents end, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                 'period_start', r.period_start, 'period_end', r.period_end, 'note', case when v_values then r.note else '' end,
                 'actor_label', r.actor_label, 'created_at', r.created_at,
                 'compensation', case when v_values then r.compensation else public.compensation_public(r.compensation) end) order by r.seq), '[]'::jsonb)
               from public.deal_offer_rounds r where r.deal_id = d.id and r.action <> 'comment'));
end $function$;

-- 4) Avisos: tipo novo no sino e no push de trabalho --------------------------------------------------------------------------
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
  -- 0150
  'deal_negotiation'));

-- o aviso da negociação também vira push de trabalho (preferência "Avisos de trabalho", 0148)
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
    'deal_negotiation')
$$;

-- registrou na aba: avisa os Adms, o dono e a equipe do negócio e, com o negócio visível, a marca (menos quem registrou).
-- Sem valores (regra do sino); um aviso por registro e pessoa.
create or replace function public.deal_negotiation_notify(p_deal uuid, p_round uuid, p_kind text, p_side text, p_label text)
returns integer language plpgsql security definer set search_path = '' as $$
declare d public.deals%rowtype; v_params jsonb; v_brand text; u uuid; v_n int := 0; v_uid uuid := auth.uid();
begin
  select * into d from public.deals where id = p_deal;
  if d.id is null then return 0; end if;
  select b.name into v_brand from public.brands b where b.id = d.brand_id;
  v_params := jsonb_build_object('deal', left(d.title, 120), 'brand', left(coalesce(v_brand, ''), 120), 'status', p_kind, 'side', p_side,
    'name', left(coalesce(p_label, ''), 80));
  for u in
    select x.user_id from (
      select m.user_id from public.agency_members m where m.agency_id = d.agency_id and m.revoked_at is null and m.role = 'admin'
      union select d.owner_id
      union select t.user_id from public.deal_team t where t.deal_id = d.id) x
    where x.user_id is not null and x.user_id is distinct from v_uid
      and exists (select 1 from public.agency_members m where m.agency_id = d.agency_id and m.user_id = x.user_id and m.revoked_at is null)
  loop
    if public.inbox_notify(u, 'deal_negotiation', '/agencia/negocios/' || d.id::text || '/negociacao', v_params, d.agency_id, 'deal', d.id,
                           'neg:' || p_round::text || ':' || u::text) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  if d.brand_visible and d.brand_id is not null and d.request_id is not null then
    for u in select bm.user_id from public.brand_members bm where bm.brand_id = d.brand_id and bm.revoked_at is null and bm.user_id is distinct from v_uid loop
      if public.inbox_notify(u, 'deal_negotiation', '/marca/campanhas/' || d.request_id::text || '#negociacao', v_params, d.agency_id, 'deal', d.id,
                             'neg:' || p_round::text || ':' || u::text) is not null then
        v_n := v_n + 1;
      end if;
    end loop;
  end if;
  return v_n;
end $$;

-- 5) Registrar e ler -----------------------------------------------------------------------------------------------------------
-- p_entry: {"kind": "proposal" | "accept" | "decline" | "comment", "side": "agency" | "brand" (a Indústria registra também o
-- lado da marca), "target": id da proposta respondida | "request", "amount_cents", "value_model", "max_heroes", "compensation"
-- (0149), "payment" (condição), "deliver_by" (prazo), "period_start", "period_end", "note", "document_ids"}
create or replace function public.deal_negotiation_record(p_deal uuid, p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.deals%rowtype; v_uid uuid := auth.uid(); e jsonb; v_rec text; v_role text; v_kind text; v_side text; v_open jsonb;
        v_action text; v_reply uuid; v_amount bigint; v_model text; v_max int; v_comp jsonb; v_pay jsonb; v_by date; v_start date;
        v_end date; v_note text; v_docs uuid[]; v_seq int; v_label text; v_round uuid; v_stage text; v_code text; v_kind_out text;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into d from public.deals where id = p_deal for update;
  if d.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- quem registra (D5): Adm e Gestor da Indústria; da marca (negócio visível), o dono decide e a equipe comenta
  if public.agency_can(d.agency_id, 'staff') and (public.agency_can(d.agency_id, 'manager') or d.id = any (public.my_staff_deal_ids())) then
    if not public.agency_can(d.agency_id, 'manager') then raise exception 'forbidden' using errcode = '42501'; end if;
    v_rec := 'agency';
  elsif d.brand_visible and d.brand_id is not null and public.brand_member_of(d.brand_id) is not null then
    v_role := public.brand_member_of(d.brand_id);
    v_rec := 'brand';
  else
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if d.brand_id is null then raise exception 'no_brand' using errcode = 'P0001'; end if;
  if d.stage = 'closed' or d.outcome is not null then raise exception 'invalid_stage' using errcode = 'P0001'; end if;

  e := public.deal_negotiation_input(p_entry);
  v_kind := e ->> 'kind';
  if v_rec = 'brand' then
    if coalesce(e ->> 'side', 'brand') <> 'brand' or (v_kind <> 'comment' and v_role <> 'owner') then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    v_side := 'brand';
  elsif v_kind = 'comment' then
    v_side := 'agency';
  else
    v_side := coalesce(e ->> 'side', 'agency');
  end if;
  -- 0148: a proposta da Indústria à marca passa antes pela Presidência (aprovação prévia, quando a Indústria liga)
  if v_kind = 'proposal' and v_side = 'agency' and public.prior_approval_gate(d.agency_id, 'offers', 'deal_negotiation_proposal', d.id) then
    raise exception 'approval_required' using errcode = 'P0001';
  end if;

  v_open := public.deal_negotiation_open(d.id);
  v_note := e ->> 'note';
  select coalesce(array_agg(t.x::uuid order by t.n), '{}'::uuid[]) into v_docs from jsonb_array_elements_text(e -> 'document_ids') with ordinality as t(x, n);
  if v_kind = 'proposal' then
    -- responde à proposta em aberto do outro lado = contraproposta; senão, proposta (a primeira ou a revisão da própria)
    v_action := case when v_open is not null and v_open ->> 'side' <> v_side then 'counter' else 'propose' end;
    v_reply := case when v_action = 'counter' and v_open ->> 'id' <> 'request' then (v_open ->> 'id')::uuid end;
    v_amount := (e ->> 'amount_cents')::bigint; v_model := e ->> 'value_model'; v_max := (e ->> 'max_heroes')::int;
    v_comp := e -> 'compensation'; v_pay := case when jsonb_typeof(e -> 'payment') = 'object' then e -> 'payment' end;
    v_by := (e ->> 'deliver_by')::date; v_start := (e ->> 'period_start')::date; v_end := (e ->> 'period_end')::date;
  elsif v_kind in ('accept', 'decline') then
    if v_open is null then raise exception 'nothing_to_answer' using errcode = 'P0001'; end if;
    -- responde exatamente à proposta que a pessoa viu (se outra chegou antes, a tela recarrega)
    if (e ->> 'target') is distinct from (v_open ->> 'id') then raise exception 'negotiation_changed' using errcode = 'P0001'; end if;
    if v_open ->> 'side' = v_side then raise exception 'invalid_state' using errcode = 'P0001'; end if;
    v_action := v_kind;
    v_reply := case when v_open ->> 'id' <> 'request' then (v_open ->> 'id')::uuid end;
    if v_kind = 'accept' then
      v_comp := coalesce(v_open -> 'compensation', '{"money": true, "barter": null, "performance": null}'::jsonb);
      v_amount := (v_open ->> 'amount_cents')::bigint; v_model := coalesce(v_open ->> 'value_model', 'fixo');
      v_max := case when v_model = 'por_heroi' then (v_open ->> 'max_heroes')::int end;
      v_pay := case when jsonb_typeof(v_open -> 'payment') = 'object' then v_open -> 'payment' end;
      v_by := (v_open ->> 'deliver_by')::date; v_start := (v_open ->> 'period_start')::date; v_end := (v_open ->> 'period_end')::date;
      -- acordo só com os obrigatórios da D5 (valor, condição de pagamento e prazo): sem eles, a resposta é uma proposta completa
      if not public.deal_negotiation_complete(v_amount, v_comp, v_pay, v_by) then raise exception 'incomplete_terms' using errcode = 'P0001'; end if;
    elsif v_open ->> 'id' = 'request' then
      -- o pedido da própria marca não se recusa por aqui (o negócio é que se perde)
      raise exception 'invalid_state' using errcode = 'P0001';
    end if;
  else
    v_action := 'comment';
  end if;

  -- arquivos: do próprio negócio, prontos e não restritos (contrato tem a própria trilha); a marca só anexa o que vê.
  -- Anexar à negociação é mostrar a quem participa: o arquivo passa a ser compartilhado com a marca (com o Hero, não).
  if cardinality(v_docs) > 0 then
    if exists (select 1 from unnest(v_docs) as x(id) where not exists (
         select 1 from public.documents doc where doc.id = x.id and doc.deal_id = d.id and doc.status = 'ready' and not doc.restricted
            and doc.kind <> 'contract' and (v_rec = 'agency' or doc.share_brand))) then
      raise exception 'invalid_document' using errcode = '22023';
    end if;
    update public.documents set share_brand = true where id = any (v_docs) and not share_brand;
  end if;

  select coalesce(max(r.seq), 0) + 1 into v_seq from public.deal_offer_rounds r where r.deal_id = d.id;
  v_label := case when v_rec = 'agency' then public.actor_label(d.agency_id, null) else public.actor_label(null, d.brand_id) end;
  insert into public.deal_offer_rounds (deal_id, request_id, agency_id, brand_id, seq, side, action, amount_cents, value_model, max_heroes,
    period_start, period_end, note, actor_id, actor_label, compensation, payment, deliver_by, recorded_side, document_ids, reply_to)
  values (d.id, d.request_id, d.agency_id, d.brand_id, v_seq, v_side, v_action, v_amount, v_model, v_max, v_start, v_end, v_note, v_uid, v_label,
    coalesce(v_comp, '{"money": true, "barter": null, "performance": null}'::jsonb), v_pay, v_by, v_rec, v_docs, v_reply)
  returning id into v_round;

  if v_action = 'accept' then
    -- termos acordados (mesmo caminho da 0106/0149); sem pedido de campanha, só no negócio
    if d.request_id is not null then
      -- em dois passos para o gatilho da 0096 não dividir o valor por Hero
      if exists (select 1 from public.campaign_request_budgets b where b.request_id = d.request_id) then
        update public.campaign_request_budgets set value_model = 'fixo', max_heroes = null, budget_min_cents = null, budget_max_cents = v_amount,
          compensation = v_comp, updated_by = v_uid where request_id = d.request_id;
      else
        insert into public.campaign_request_budgets (agency_id, brand_id, request_id, budget_min_cents, budget_max_cents, value_model, max_heroes, updated_by, compensation)
        values (d.agency_id, d.brand_id, d.request_id, null, v_amount, 'fixo', null, v_uid, v_comp);
      end if;
      if v_model = 'por_heroi' then
        update public.campaign_request_budgets set value_model = 'por_heroi', max_heroes = v_max where request_id = d.request_id;
      else
        update public.campaign_request_budgets set budget_min_cents = v_amount where request_id = d.request_id;
      end if;
      if v_start is not null then
        update public.campaign_requests set period_start = v_start, period_end = coalesce(v_end, v_start) where id = d.request_id;
      end if;
    end if;
    if v_start is not null then
      update public.deals set expected_start = v_start, expected_end = coalesce(v_end, v_start) where id = d.id;
    end if;
    update public.deals set compensation = v_comp where id = d.id;
    perform public.deal_max_heroes_check(d.id);
    v_stage := 'negotiation';
  elsif v_action in ('propose', 'counter') then
    v_stage := case when v_side = 'agency' then 'proposal_sent' else 'negotiation' end;
  end if;
  if v_stage is not null and public.deal_stage_index(d.stage) < public.deal_stage_index(v_stage) then
    update public.deals set stage = v_stage, stage_changed_at = now() where id = d.id;
  end if;

  v_kind_out := case v_action when 'propose' then 'proposal' else v_action end;
  if v_action <> 'comment' then
    v_code := case v_action when 'propose' then 'proposal' when 'counter' then 'counter' when 'accept' then 'accepted' else 'declined' end;
    insert into public.activities (agency_id, subject_type, deal_id, kind, body, author_id, author_label)
    values (d.agency_id, 'deal', d.id, 'system', 'negotiation_' || v_code || '|' || v_side, v_uid, v_label);
  end if;
  perform public.audit_log('deal.negotiation_' || v_kind_out, 'deal', d.id::text, jsonb_build_object('agency_id', d.agency_id, 'stage', d.stage),
    jsonb_build_object('agency_id', d.agency_id, 'brand_id', d.brand_id, 'side', v_side, 'recorded_side', v_rec, 'action', v_action,
      'round_id', v_round, 'seq', v_seq, 'reply_to', v_reply, 'documents', to_jsonb(v_docs)),
    nullif(v_note, ''), case when v_rec = 'brand' then 'brand'::public.actor_type else public.talent_audit_actor('agency', d.agency_id) end);
  perform public.deal_negotiation_notify(d.id, v_round, v_kind_out, v_side, v_label);
  return jsonb_build_object('id', v_round, 'seq', v_seq, 'kind', v_kind_out, 'side', v_side,
    'status', case v_action when 'accept' then 'agreed' when 'decline' then 'declined' when 'comment' then 'commented' else 'open' end);
end $$;

-- a aba: quem vê, o que pode fazer, a proposta em aberto, o último acordo e o histórico em ordem cronológica
create or replace function public.deal_negotiation_json(p_deal uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d public.deals%rowtype; v_uid uuid := auth.uid(); v_viewer text; v_role text; v_record boolean := false; v_comment boolean := false;
        v_open boolean; v_live jsonb; v_last public.deal_offer_rounds%rowtype; v_agreed public.deal_offer_rounds%rowtype; v_status text;
        v_pending public.prior_approvals%rowtype; v_values boolean;
begin
  if v_uid is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into d from public.deals where id = p_deal;
  if d.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if public.agency_can(d.agency_id, 'staff') and (public.agency_can(d.agency_id, 'manager') or d.id = any (public.my_staff_deal_ids())) then
    v_viewer := 'agency'; v_record := public.agency_can(d.agency_id, 'manager'); v_comment := v_record;
  elsif d.brand_visible and d.brand_id is not null and public.brand_member_of(d.brand_id) is not null then
    v_viewer := 'brand'; v_role := public.brand_member_of(d.brand_id); v_record := v_role = 'owner'; v_comment := true;
  elsif exists (select 1 from public.deal_talents x where x.deal_id = d.id and x.talent_id = public.my_talent_id() and x.status in ('proposed', 'contracted')) then
    v_viewer := 'talent';
  end if;
  if v_viewer is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  v_values := v_viewer in ('agency', 'brand');
  v_open := d.brand_id is not null and d.stage <> 'closed' and d.outcome is null;
  if not v_open then v_record := false; v_comment := false; end if;
  v_live := public.deal_negotiation_open(d.id);
  select * into v_last from public.deal_offer_rounds x where x.deal_id = d.id and x.action <> 'comment' order by x.seq desc limit 1;
  select * into v_agreed from public.deal_offer_rounds x where x.deal_id = d.id and x.action = 'accept' order by x.seq desc limit 1;
  v_status := case when v_live is not null then 'open' when v_last.action = 'accept' then 'agreed' when v_last.action = 'decline' then 'declined' else 'empty' end;
  if v_viewer = 'agency' then
    select * into v_pending from public.prior_approvals a where a.action = 'deal_negotiation_proposal' and a.subject_id = d.id and a.status = 'pending'
     order by a.created_at desc limit 1;
  end if;
  return jsonb_build_object(
    'viewer', v_viewer, 'values', v_values, 'role', v_role,
    'has_brand', d.brand_id is not null, 'brand_visible', d.brand_visible, 'request_id', d.request_id,
    -- a Indústria do negócio: os arquivos da negociação são reservados nela (document_reserve, escopo deal); o Hero não anexa
    'agency_id', case when v_values then d.agency_id end,
    'open', v_open, 'can_record', v_record, 'can_comment', v_comment,
    -- responde (aceita, recusa, contrapropõe) a proposta em aberto: o dono da marca, à da Indústria; a Indústria, à da marca
    -- e também registra a resposta que a marca deu fora da plataforma
    'can_answer', v_record and v_live is not null and (v_viewer = 'agency' or v_live ->> 'side' = 'agency'),
    'status', v_status,
    'needs_approval', v_viewer = 'agency' and v_record and public.prior_approval_gate(d.agency_id, 'offers', 'deal_negotiation_proposal', d.id),
    'pending_approval', case when v_pending.id is not null then jsonb_build_object('id', v_pending.id, 'requester_label', v_pending.requester_label,
        'created_at', v_pending.created_at, 'mine', coalesce(v_pending.requester_id = v_uid, false)) end,
    'live', case when v_live is null then null
                 when v_values then v_live
                 else (v_live - 'amount_cents' - 'payment') || jsonb_build_object('compensation', public.compensation_public(v_live -> 'compensation')) end,
    'agreed', case when v_agreed.id is null then null else public.deal_negotiation_entry(v_agreed, v_viewer) end,
    -- o Hero não recebe os comentários (ficam entre a Indústria e a marca): nem a linha vazia, nem quando houve
    'entries', (select coalesce(jsonb_agg(public.deal_negotiation_entry(r, v_viewer) order by r.seq), '[]'::jsonb)
                  from public.deal_offer_rounds r where r.deal_id = d.id and (v_values or r.action <> 'comment')));
end $$;

-- 6) Aprovação prévia (0148/0149): a proposta da Indústria pela aba --------------------------------------------------------------
alter table public.prior_approvals drop constraint if exists prior_approvals_action_check;
alter table public.prior_approvals add constraint prior_approvals_action_check check (action in (
  'deal_offer_counter', 'brand_call_proposal_send', 'brand_call_counter', 'sponsorship_counter', 'sponsorship_publish',
  'deliverable_submit', 'terms_send',
  -- 0150
  'deal_negotiation_proposal'));

-- argumentos, contexto, resumo, impressão e envio (mesmas funções da 0148/0149, com a ação nova)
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
    elsif p_action = 'deal_negotiation_proposal' then
      a := jsonb_build_object('deal', (p_args ->> 'deal')::uuid);
      v_id := (a ->> 'deal')::uuid;
    else
      raise exception 'invalid_input' using errcode = '22023';
    end if;
  exception when data_exception then
    raise exception 'invalid_input' using errcode = '22023';
  end;
  -- 0149: a forma de pagamento da contraproposta, conferida como no envio (sem ela, o envio decide como sempre: só valor no
  -- negócio, a forma atual na chamada e na cota). Fica fora do bloco acima para o erro seguir invalid_compensation.
  if p_action in ('deal_offer_counter', 'brand_call_counter', 'sponsorship_counter') and jsonb_typeof(p_args -> 'compensation') = 'object' then
    a := a || jsonb_build_object('compensation', public.compensation_clean(p_args -> 'compensation'));
  end if;
  -- 0150: a proposta da aba Negociação, conferida como no registro (fora do bloco acima para os erros seguirem os do registro:
  -- valor, condição de pagamento e prazo); só proposta da própria Indústria passa por aqui
  if p_action = 'deal_negotiation_proposal' then
    a := a || jsonb_build_object('entry', public.deal_negotiation_input(p_args -> 'entry'));
    if a -> 'entry' ->> 'kind' <> 'proposal' or coalesce(a -> 'entry' ->> 'side', 'agency') <> 'agency' then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    a := jsonb_set(a, '{entry,side}', '"agency"'::jsonb);
  end if;
  if v_id is null then raise exception 'invalid_input' using errcode = '22023'; end if;

  if p_action in ('deal_offer_counter', 'deal_negotiation_proposal') then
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


create or replace function public.prior_approval_fingerprint(p_action text, a jsonb)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  -- 0150: comentário na negociação não muda a mesa (só propostas, aceites e recusas contam)
  if p_action in ('deal_offer_counter', 'deal_negotiation_proposal') then
    v := jsonb_build_array(a, (select count(*) from public.deal_offer_rounds r where r.deal_id = (a ->> 'deal')::uuid and r.action <> 'comment'));
  elsif p_action = 'brand_call_counter' then
    v := jsonb_build_array(a, (select count(*) from public.brand_call_rounds r where r.proposal_id = (a ->> 'proposal')::uuid));
  elsif p_action = 'sponsorship_counter' then
    v := jsonb_build_array(a, (select count(*) from public.sponsorship_rounds r where r.proposal_id = (a ->> 'proposal')::uuid));
  elsif p_action = 'brand_call_proposal_send' then
    select jsonb_build_array(p.amount_cents, p.value_model, p.max_heroes, p.deliverables, p.deliver_by, p.note, p.status,
             (select coalesce(jsonb_agg(jsonb_build_array(t.talent_id, t.position, t.deliverables, t.media_kit_url) order by t.position, t.talent_id), '[]'::jsonb)
                from public.brand_call_proposal_talents t where t.proposal_id = p.id))
           || case when p.compensation is distinct from '{"money": true, "barter": null, "performance": null}'::jsonb then jsonb_build_array(p.compensation) else '[]'::jsonb end
      into v from public.brand_call_proposals p where p.id = (a ->> 'proposal')::uuid;
  elsif p_action = 'sponsorship_publish' then
    select jsonb_build_array(o.title, o.description, o.location, o.starts_at, o.ends_at, o.all_day, o.expected_reach, o.perks, o.networks, o.respond_by,
             o.audience, o.target_audience, o.target_age_bands, o.target_states, o.region_note, o.status, o.talent_id,
             (select coalesce(jsonb_agg(jsonb_build_array(t.position, t.name, t.price_cents, t.perks, t.slots, t.value_model)
                                || case when t.compensation is distinct from '{"money": true, "barter": null, "performance": null}'::jsonb then jsonb_build_array(t.compensation) else '[]'::jsonb end
                                order by t.position, t.id), '[]'::jsonb)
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


create or replace function public.prior_approval_summary(p_action text, a jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := '{}'::jsonb; r record;
begin
  if p_action = 'deal_offer_counter' then
    select d.title, b.name as brand into r from public.deals d left join public.brands b on b.id = d.brand_id where d.id = (a ->> 'deal')::uuid;
    v := jsonb_build_object('deal', r.title, 'brand', r.brand,
      'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'value_model', coalesce(a ->> 'value_model', 'fixo'), 'max_heroes', a -> 'max_heroes',
                                     'period_start', a -> 'period_start', 'period_end', a -> 'period_end', 'note', a ->> 'note',
                                     'compensation', coalesce(a -> 'compensation', '{"money": true, "barter": null, "performance": null}'::jsonb)),
      'current', public.deal_offer_brand_terms((a ->> 'deal')::uuid));
  elsif p_action in ('brand_call_counter', 'brand_call_proposal_send') then
    select c.title, b.name as brand, p.amount_cents, p.value_model, p.max_heroes, p.deliverables, p.deliver_by, p.note, p.compensation into r
      from public.brand_call_proposals p join public.brand_calls c on c.id = p.call_id left join public.brands b on b.id = p.brand_id
     where p.id = (a ->> 'proposal')::uuid;
    v := jsonb_build_object('call', r.title, 'brand', r.brand,
      'heroes', (select coalesce(jsonb_agg(coalesce(t.display_name, '') order by pt.position, pt.talent_id), '[]'::jsonb)
                   from public.brand_call_proposal_talents pt join public.talent_profiles t on t.id = pt.talent_id where pt.proposal_id = (a ->> 'proposal')::uuid));
    if p_action = 'brand_call_counter' then
      v := v || jsonb_build_object(
        'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'value_model', coalesce(nullif(a ->> 'value_model', ''), r.value_model),
                                       'max_heroes', coalesce(a -> 'max_heroes', to_jsonb(r.max_heroes)), 'deliverables', a -> 'deliverables',
                                       'deliver_by', a -> 'deliver_by', 'note', a ->> 'note', 'compensation', coalesce(a -> 'compensation', r.compensation)),
        'current', jsonb_build_object('amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                                      'deliverables', r.deliverables, 'deliver_by', r.deliver_by, 'compensation', r.compensation));
    else
      v := v || jsonb_build_object('proposal', jsonb_build_object('amount_cents', r.amount_cents, 'value_model', r.value_model, 'max_heroes', r.max_heroes,
                                                                  'deliverables', r.deliverables, 'deliver_by', r.deliver_by, 'note', r.note,
                                                                  'compensation', r.compensation));
    end if;
  elsif p_action = 'sponsorship_counter' then
    select o.title, b.name as brand, p.amount_cents, p.perks, tr.name as tier, p.compensation into r
      from public.sponsorship_proposals p join public.sponsorship_opportunities o on o.id = p.opportunity_id
      left join public.brands b on b.id = p.brand_id left join public.sponsorship_tiers tr on tr.id = p.tier_id
     where p.id = (a ->> 'proposal')::uuid;
    v := jsonb_build_object('opportunity', r.title, 'brand', r.brand, 'tier', r.tier,
      'proposal', jsonb_build_object('amount_cents', a -> 'amount_cents', 'perks', a -> 'perks', 'note', a ->> 'note',
                                     'compensation', coalesce(a -> 'compensation', r.compensation)),
      'current', jsonb_build_object('amount_cents', r.amount_cents, 'perks', to_jsonb(r.perks), 'compensation', r.compensation));
  elsif p_action = 'sponsorship_publish' then
    select o.id, o.title, o.description, o.location, o.starts_at, o.ends_at, o.all_day, o.respond_by, o.audience, o.perks, o.networks,
           t.display_name as hero into r
      from public.sponsorship_opportunities o left join public.talent_profiles t on t.id = o.talent_id where o.id = (a ->> 'opportunity')::uuid;
    v := jsonb_build_object('opportunity', r.title, 'hero', r.hero, 'description', left(coalesce(r.description, ''), 500), 'location', r.location,
      'starts_at', r.starts_at, 'ends_at', r.ends_at, 'all_day', r.all_day, 'respond_by', r.respond_by, 'audience', r.audience,
      'perks', to_jsonb(r.perks), 'networks', to_jsonb(r.networks),
      'tiers', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'value_model', t.value_model, 'price_cents', t.price_cents, 'slots', t.slots,
                                                             'perks', to_jsonb(t.perks), 'compensation', t.compensation) order by t.position, t.id), '[]'::jsonb)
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
  elsif p_action = 'deal_negotiation_proposal' then
    -- 0150: proposta da aba Negociação: o que vai (valor, forma e condição de pagamento, prazo, período, observação e arquivos)
    -- e, se houver, a proposta da marca em aberto
    select d.title, b.name as brand into r from public.deals d left join public.brands b on b.id = d.brand_id where d.id = (a ->> 'deal')::uuid;
    v := jsonb_build_object('deal', r.title, 'brand', r.brand,
      'proposal', jsonb_build_object('amount_cents', a -> 'entry' -> 'amount_cents', 'value_model', a -> 'entry' -> 'value_model',
        'max_heroes', a -> 'entry' -> 'max_heroes', 'compensation', a -> 'entry' -> 'compensation', 'payment', a -> 'entry' -> 'payment',
        'deliver_by', a -> 'entry' -> 'deliver_by', 'period_start', a -> 'entry' -> 'period_start', 'period_end', a -> 'entry' -> 'period_end',
        'note', a -> 'entry' ->> 'note',
        'documents', (select coalesce(jsonb_agg(doc.title order by doc.created_at, doc.id), '[]'::jsonb) from public.documents doc
                       where doc.id in (select t.x::uuid from jsonb_array_elements_text(coalesce(a -> 'entry' -> 'document_ids', '[]'::jsonb)) as t(x)))),
      'current', (select case when s.o ->> 'side' = 'brand' then s.o - 'id' - 'seq' - 'side' - 'actor_label' - 'created_at' end
                    from (select public.deal_negotiation_open((a ->> 'deal')::uuid) as o) s));
  end if;
  return jsonb_strip_nulls(v);
end $$;


create or replace function public.prior_approval_dispatch(p_action text, a jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_action = 'deal_offer_counter' then
    perform public.agency_deal_offer_reply((a ->> 'deal')::uuid, 'counter', (a ->> 'amount_cents')::bigint, a ->> 'value_model',
      (a ->> 'max_heroes')::int, (a ->> 'period_start')::date, (a ->> 'period_end')::date, a ->> 'note', nullif(a -> 'compensation', 'null'::jsonb));
  elsif p_action = 'brand_call_counter' then
    perform public.agency_brand_call_reply((a ->> 'proposal')::uuid, 'counter', (a ->> 'amount_cents')::bigint, nullif(a -> 'deliverables', 'null'::jsonb),
      (a ->> 'deliver_by')::date, a ->> 'note', a ->> 'value_model', (a ->> 'max_heroes')::int, nullif(a -> 'compensation', 'null'::jsonb));
  elsif p_action = 'brand_call_proposal_send' then
    perform public.agency_brand_call_proposal_send((a ->> 'proposal')::uuid);
  elsif p_action = 'sponsorship_counter' then
    perform public.agency_sponsorship_reply((a ->> 'proposal')::uuid, 'counter', (a ->> 'amount_cents')::bigint,
      case when jsonb_typeof(a -> 'perks') = 'array' then array(select jsonb_array_elements_text(a -> 'perks')) end, a ->> 'note',
      nullif(a -> 'compensation', 'null'::jsonb));
  elsif p_action = 'sponsorship_publish' then
    perform public.agency_sponsorship_publish((a ->> 'opportunity')::uuid);
  elsif p_action = 'deliverable_submit' then
    perform public.deliverable_submit_checked((a ->> 'deliverable')::uuid, a ->> 'url', (a ->> 'document')::uuid, a ->> 'note',
      nullif(a -> 'checks', 'null'::jsonb));
  elsif p_action = 'terms_send' then
    perform public.agency_terms_send((a ->> 'terms')::uuid);
  elsif p_action = 'deal_negotiation_proposal' then
    perform public.deal_negotiation_record((a ->> 'deal')::uuid, a -> 'entry');
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end $$;


create or replace function public.prior_approval_link(a public.prior_approvals, p_side text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  return case
    when p_side = 'talent' and a.deal_talent_id is not null then '/creator/escritorio/oportunidades/' || a.deal_talent_id::text
    -- 0150: a contraproposta e a proposta da aba levam à aba Negociação do negócio
    when a.action in ('deal_offer_counter', 'deal_negotiation_proposal') and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '/negociacao'
    when a.action = 'deliverable_submit' and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '/entregas'
    when a.action = 'terms_send' and a.deal_id is not null then '/agencia/negocios/' || a.deal_id::text || '/termos'
    when a.scope_type = 'brand_call' then '/agencia/oportunidades/pedidos/' || a.scope_id::text
    when a.scope_type = 'sponsorship' then '/agencia/oportunidades/' || a.scope_id::text
    else '/agencia' end;
end $$;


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
    -- 0150: na proposta da aba Negociação, Gestor e equipe do negócio também veem os valores (resposta 3 da Fase 0)
    select jsonb_agg(public.prior_approval_view(a, v_role is not null or public.agency_can(a.agency_id, 'admin')
             or (a.action = 'deal_negotiation_proposal' and (public.agency_can(a.agency_id, 'manager') or a.deal_id = any (v_staff_deals))),
             v_uid, v_role) order by a.created_at desc)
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


-- 7) Permissões ------------------------------------------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- só dentro do banco
  foreach f in array array['public.deal_negotiation_open(uuid)', 'public.deal_negotiation_entry(public.deal_offer_rounds, text)',
                           'public.deal_negotiation_notify(uuid, uuid, text, text, text)', 'public.inbox_kind_work_pushes(text)',
                           'public.deal_offer_state(uuid)', 'public.deal_offer_brand_terms(uuid)',
                           'public.prior_approval_resolve(text, jsonb)', 'public.prior_approval_fingerprint(text, jsonb)',
                           'public.prior_approval_summary(text, jsonb)', 'public.prior_approval_dispatch(text, jsonb)',
                           'public.prior_approval_link(public.prior_approvals, text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- regras sem dados (o site confere antes de mandar) e o que a aba chama
  foreach f in array array['public.payment_condition_clean(jsonb)', 'public.payment_condition_valid(jsonb)', 'public.deal_negotiation_input(jsonb)',
                           'public.deal_negotiation_complete(bigint, jsonb, jsonb, date)',
                           'public.deal_negotiation_record(uuid, jsonb)', 'public.deal_negotiation_json(uuid)',
                           'public.brand_deal_offer_reply(uuid, text, bigint, text, int, date, date, text, jsonb)',
                           'public.deal_offer_rounds_json(uuid)', 'public.prior_approvals_for(text, uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
