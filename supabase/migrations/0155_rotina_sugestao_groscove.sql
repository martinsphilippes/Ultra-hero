-- 0155 — Rotina semanal da Groscove: a sugestão de horário, formato, local e pessoas. Roadmap Belgos + Groscove v2,
-- seção 3 e B5; decisão de 18/12/2026 ("dá uma sugestão e faz"; a Belgos não entra nas reuniões: no app a relação é entre
-- a Indústria e os Heros).
--
-- A 0151 criou o modelo de segunda a sexta sem horário, local nem pessoas (D10). Aqui entra a sugestão, que a equipe muda
-- na tela da rotina (Gestor+), como qualquer rotina:
--
--   dia      reunião                                 horário       formato     local                   responsável   participantes   lembrete
--   segunda  Planejamento geral                      09:00–10:30   presencial  Escritório da Groscove  Presidência   a equipe        no dia
--   terça    Execução individual                     09:00–09:15   remota      On-line                 a definir     a equipe        no dia
--   quarta   Financeiro e contratos                  09:00–10:00   remota      On-line                 Presidência   Adm e Gestor    no dia
--   quinta   Execução individual                     09:00–09:15   remota      On-line                 a definir     a equipe        no dia
--   sexta    Força-tarefa de materiais para marcas   09:00–12:00   presencial  Escritório da Groscove  Presidência   a equipe        na véspera
--
--   • Horário de Brasília (o fuso da Indústria). O lembrete sai com o cron da Indústria, às 07:50: no dia, 1h10 antes da
--     reunião; o da sexta, na quinta, para separar os materiais (o da segunda fica no dia: a véspera seria domingo).
--   • Formatos confirmados: segunda e sexta deixam de ser "previsto".
--   • Presidência = quem decide a aprovação prévia (prior_approval_presidency_ids, 0148) e está ativo na equipe da Groscove;
--     havendo mais de uma, a mais antiga. Sem ela, o responsável fica a definir. Terça e quinta são de execução individual:
--     15 minutos para o andamento e os bloqueios, sem responsável fixo (a equipe escolhe quem conduz).
--   • A equipe = membros ativos da Groscove (Adm e Gestor primeiro), até 30; o responsável não se repete nos participantes.
--   • A pauta da segunda deixa de citar a Belgos. A organização parceira continua só no plano: o encaminhamento levado ao
--     plano pode ter responsável dela, como na 0151.
--   • Só mexe na rotina do modelo que ninguém mexeu (ativa, sem horário, local, responsável nem participantes e com o
--     formato não confirmado); o que a equipe já definiu fica. As datas da agenda (hoje + 8 semanas) são refeitas pela
--     agenda_routine_sync; data mudada à parte não muda. Sem avisos (cada data já tem o lembrete do cron); a mudança fica no
--     registro de auditoria.
--   • A função é interna (só o service role). Roda uma vez aqui; de novo, não muda nada (a rotina deixa de estar intocada).
--
-- Ordem de publicação: depois da 0151 (e da 0148, de onde vem a Presidência). O site não muda de contrato: as telas da 0151
-- já mostram horário, formato confirmado, local e pessoas.

create or replace function public.agenda_routine_groscove_suggest()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_g uuid := public.groscove_agency_id();
        v_head uuid; v_owner uuid; v_people uuid[]; r record; v_n int := 0;
        v_old_focus constant text := 'Revisar prioridades, definir entregas da semana, organizar tarefas e encaminhar/subir as tarefas para a Belgos.';
        v_new_focus constant text := 'Revisar prioridades, definir entregas da semana, organizar as tarefas e distribuí-las aos responsáveis.';
begin
  if v_g is null then return 0; end if;
  select a.user_id into v_head
    from public.access_approvers a
   where a.user_id in (select x.id from public.prior_approval_presidency_ids() as x(id))
     and exists (select 1 from public.agency_members m where m.agency_id = v_g and m.user_id = a.user_id and m.revoked_at is null)
   order by a.granted_at, a.user_id
   limit 1;
  for r in select ro.id, ro.template_key, ro.focus
             from public.agenda_routines ro
            where ro.agency_id = v_g and ro.status = 'active'
              and ro.template_key in ('mon_planning', 'tue_execution', 'wed_finance', 'thu_execution', 'fri_materials')
              and ro.start_time is null and ro.location = '' and ro.owner_id is null and cardinality(ro.participant_ids) = 0
              and not ro.mode_confirmed
            order by ro.weekday
            for update loop
    v_owner := case when r.template_key in ('mon_planning', 'wed_finance', 'fri_materials') then v_head end;
    v_people := array(
      select m.user_id from public.agency_members m
       where m.agency_id = v_g and m.revoked_at is null and m.user_id is distinct from v_owner
         and (r.template_key <> 'wed_finance' or m.role in ('admin', 'manager'))
       order by case m.role when 'admin' then 0 when 'manager' then 1 else 2 end, m.created_at, m.user_id
       limit 30);
    update public.agenda_routines
       set start_time = '09:00',
           duration_min = case r.template_key when 'mon_planning' then 90 when 'wed_finance' then 60 when 'fri_materials' then 180 else 15 end,
           mode = case when r.template_key in ('mon_planning', 'fri_materials') then 'in_person' else 'remote' end,
           mode_confirmed = true,
           location = case when r.template_key in ('mon_planning', 'fri_materials') then 'Escritório da Groscove' else 'On-line' end,
           owner_id = v_owner,
           participant_ids = v_people,
           reminder = case when r.template_key = 'fri_materials' then 'day_before' else 'same_day' end,
           focus = case when r.template_key = 'mon_planning' and r.focus = v_old_focus then v_new_focus else r.focus end,
           updated_at = now()
     where id = r.id;
    perform public.agenda_routine_sync(r.id);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    perform public.audit_log('agenda_routine.suggest', 'agency', v_g::text, null,
      jsonb_build_object('routines', v_n, 'presidency', v_head is not null), null, 'system');
  end if;
  return v_n;
end $$;
revoke execute on function public.agenda_routine_groscove_suggest() from public, anon, authenticated;
grant execute on function public.agenda_routine_groscove_suggest() to service_role;

do $$
begin
  perform public.agenda_routine_groscove_suggest();
end $$;

notify pgrst, 'reload schema';
