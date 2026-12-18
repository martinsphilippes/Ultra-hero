# Rotina semanal da agenda (Fase 4 do Roadmap Belgos + Groscove v2)

Item A9 e seção 3 (item 9) do roadmap de 13/11/2026, executados em 17 e 18/12/2026 na branch
`claude/fase-4-agenda-recorrente` (sai da branch da Fase 3). Migração: `supabase/migrations/0151_rotina_semanal.sql`.
Cenários de banco: `S151` em `supabase/tests/rls_scenarios.sql` (o `scripts/db/test-rls.sh` passou a rodar no fuso de
Brasília, ver "Achados"). Unitários: `tests/unit/rotina.test.ts` e os que comparam listas do site com o banco
(`aprovacao-previa`, `gestao-fundacao`, `assinatura`, `gestao-midia`). E2E: `tests/e2e/rotina.spec.ts` (Supabase local,
ver `scripts/e2e-local/README.md`).

## O que o roadmap pede e as decisões que este trabalho segue

- Reuniões recorrentes por dia da semana, com participantes, responsável, lembretes e formato (presencial ou remoto).
- Lembrete antes da reunião e aviso aos participantes quando algo muda.
- Registro de decisões e encaminhamentos durante ou depois de cada reunião.
- Encaminhamento convertido em tarefa com responsáveis da Groscove e da Belgos.
- Tarefas e pendências da rotina à vista (planejado, feito, pendente).
- D10: horários e locais ainda não foram definidos; a rotina de segunda a sexta entra como modelo editável, sem inventar
  horário.
- Modelo do roadmap: segunda "provavelmente presencial", sexta "presencial". Os dois ficam como presencial **previsto**
  (não confirmado) até a Groscove confirmar (B5).

## A série e as datas

**Uma tabela nova, só para a série.** `agenda_routines` guarda o que se repete: nome, pauta, entrega esperada, dia da
semana, horário (ou "a definir"), duração, formato e se ele está confirmado, local, responsável, participantes, lembrete
(no dia, na véspera ou desligado) e situação (ativa, pausada ou encerrada). Até 40 rotinas não encerradas por Indústria.

**Cada data é um evento da agenda.** As datas viram linhas de `calendar_events` (colunas novas `routine_id`,
`routine_on`, `routine_custom` e `meeting_mode`), de hoje até 8 semanas à frente, e o cron diário estende a janela. Por
isso aparecem na grade, na lista e no feed `.ics` como as outras reuniões, sem leitura nova, e a regra de quem vê é a
da agenda (a data não é visível para marca nem Hero). Alternativa descartada: guardar só a regra de repetição (RRULE)
e montar as datas na hora da leitura. Isso exigiria refazer a grade, o feed, os lembretes e a ata para datas que não
existem como linha, e não teria onde guardar a mudança de uma data só.

**Uma data muda sem mexer na série.** Horário, duração, formato e local de uma data mudam à parte. A data também pode
ser cancelada com motivo: fica riscada na agenda e sai no `.ics` como `STATUS:CANCELLED`. O `status = 'cancelled'`, que
antes só existia no Calendário Groscove, passa a valer para a data da rotina. "Voltar ao padrão" desfaz a mudança.

Mudar a série acerta as próximas datas, menos as que foram mudadas à parte. O que já passou não muda. Pausar ou
encerrar tira da agenda as próximas datas que ainda não têm ata; o histórico fica.

## Ata e encaminhamentos

**Sem tabela nova.** A ata é a mesma da 0138 (`creator_meetings`, agora com `kind = 'routine'` e sem Hero; as decisões
ficam em `notes.decisions`). Os encaminhamentos são os mesmos `creator_meeting_actions`: até 20 por reunião, cada um com
responsável da equipe e prazo.

**A ata abre no dia da reunião.** Antes disso o banco recusa (`not_yet`). Qualquer pessoa da equipe registra a ata e
marca os encaminhamentos. Quem fica com um encaminhamento recebe aviso.

## Do encaminhamento ao Plano de projetos (tarefa com Groscove e Belgos)

**O encaminhamento vira uma microetapa que já existe.** O Gestor+ da Groscove escolhe o projeto e a microetapa (a grade
fixa da 0137: 5 estágios × 6 microetapas) e define:

- o responsável da Groscove;
- a organização parceira (a Belgos) e o responsável dela;
- o prazo.

O comentário da microetapa registra a origem: reunião, data e encaminhamento, no idioma de quem leva, mais uma nota
opcional. Daí em diante o encaminhamento segue a microetapa: situação, responsável e prazo vêm dela, pelo gatilho
`agenda_routine_plan_step_follow`. Na ata, o encaminhamento levado ao plano fica travado e não pode ser tirado
(`linked_to_plan`).

**Por que não criar uma tarefa nova.** A Belgos só tem acesso ao Plano de projetos (Fase 1). Uma tarefa solta (as
tarefas da 0069) não chegaria a ela, e uma microetapa nova quebraria a grade fixa do plano. A Belgos participa da
rotina pelo plano: vê e atualiza a microetapa pelas regras da Fase 1, não as reuniões internas.

## Quem faz o quê

| Quem | Vê | Faz |
| --- | --- | --- |
| Adm e Gestor da Indústria | a semana, as reuniões e as atas | cria, muda, pausa e encerra a rotina; aplica o modelo; muda e cancela datas; registra a ata; leva ao plano (só na Groscove) |
| Responsável da rotina (equipe) | o mesmo | muda e cancela as datas da rotina dele; registra a ata |
| Colaborador da equipe | o mesmo | registra a ata e marca os encaminhamentos |
| Belgos | o que foi levado ao plano (Fase 1) | atualiza a microetapa dela |
| Marca, Hero e quem é de fora | nada | nada |

O banco confere tudo de novo. Responsável e participantes precisam estar na equipe; quem sai da equipe aparece como
"(saiu da equipe)" e não recebe mais avisos.

## Lembretes e avisos (A8)

Cinco tipos no sino, com push de trabalho e sem e-mail. Nunca vão para quem fez a mudança.

| Tipo | Quando |
| --- | --- |
| `routine_added` | a pessoa entrou numa rotina |
| `routine_changed` | a rotina ou uma data mudou, foi cancelada, pausada ou encerrada; mudanças ainda não lidas viram um aviso só, com a contagem |
| `routine_reminder` | lembrete no dia ou na véspera, conforme a rotina |
| `routine_action` | um encaminhamento ficou com a pessoa |
| `routine_action_due` | o encaminhamento vence hoje ou atrasou; o que está no plano segue os avisos do plano (0148) |

**Uma vez por dia.** O lembrete sai pelo cron da Indústria, às 07:50 de Brasília, antes do expediente. Lembrete com
antecedência em minutos (ex.: 15 minutos antes) pediria um cron frequente e ficou para depois.

**Formato previsto (B5).** O presencial do modelo nas segundas e sextas não está confirmado. O cartão, a página da
reunião e o lembrete mostram "Presencial (previsto)". Marcar "Formato confirmado" no editor tira o "previsto".

## Modelo de segunda a sexta (D10)

A 0151 grava na Groscove as cinco rotinas do roadmap, com a pauta e a entrega esperada de cada uma:

1. Planejamento geral
2. Execução individual
3. Financeiro e contratos
4. Execução individual
5. Força-tarefa de materiais para marcas

Nenhuma tem horário, local, responsável ou participante: a equipe completa.

Outra Indústria vê o botão "Usar o modelo de segunda a sexta", com os textos no idioma de quem cria. O botão só cria o
que falta: cada rotina do modelo tem uma chave própria.

## Sugestão aplicada (0155, decisão de 18/12/2026)

A resposta às pendências da agenda foi: "dá uma sugestão e faz" e "a Belgos não interessa nessa situação; no app, a relação
é sempre entre a Indústria e os Heros". A `supabase/migrations/0155_rotina_sugestao_groscove.sql` aplica a sugestão abaixo
nas cinco rotinas do modelo. A equipe muda qualquer item na tela da rotina (Gestor+), como em qualquer rotina.

| Dia | Reunião | Horário | Formato | Local | Responsável | Participantes | Lembrete |
|---|---|---|---|---|---|---|---|
| Segunda | Planejamento geral | 09:00–10:30 | Presencial | Escritório da Groscove | Presidência | A equipe | No dia, às 07:50 |
| Terça | Execução individual | 09:00–09:15 | Remota | On-line | A definir | A equipe | No dia, às 07:50 |
| Quarta | Financeiro e contratos | 09:00–10:00 | Remota | On-line | Presidência | Adm e Gestor | No dia, às 07:50 |
| Quinta | Execução individual | 09:00–09:15 | Remota | On-line | A definir | A equipe | No dia, às 07:50 |
| Sexta | Força-tarefa de materiais para marcas | 09:00–12:00 | Presencial | Escritório da Groscove | Presidência | A equipe | Na véspera, às 07:50 |

Por quê:

- **Todas às 9h, no fuso de Brasília.** Um horário só é fácil de lembrar, e o lembrete do cron (07:50) chega 1h10 antes.
- **Segunda e sexta presenciais, agora confirmadas.** O roadmap já dava as duas como presenciais. São as reuniões que pedem
  a equipe junta: planejar a semana e fechar os materiais. O "(previsto)" sai.
- **Terça e quinta: 15 minutos, remotas, sem responsável fixo.** O dia é de execução individual. A reunião curta só
  atualiza o andamento e destrava pendências. A equipe escolhe quem conduz.
- **Quarta remota, com Adm e Gestor.** Financeiro e contratos tratam de valores: participa quem decide.
- **A Presidência conduz segunda, quarta e sexta.** É quem decide a aprovação prévia (D2), inclusive a dos materiais que
  saem na sexta (D4). Na migração, a Presidência é quem decide a aprovação prévia (`prior_approval_presidency_ids`, da
  0148) e está ativo na equipe da Groscove. Sem essa pessoa, o responsável fica a definir.
- **A equipe** é quem está ativo na Groscove, com Adm e Gestor primeiro, até 30 pessoas (o limite da rotina). O
  responsável não se repete na lista.
- **O lembrete da sexta chega na véspera.** Na quinta, a tempo de separar os materiais. O da segunda fica no dia, porque a
  véspera seria domingo.
- **Local.** "Escritório da Groscove" e "On-line" são textos para a equipe trocar pelo endereço e pelo link da chamada.
- **A Belgos sai da pauta da segunda.** A pauta passou a ser "Revisar prioridades, definir entregas da semana, organizar
  as tarefas e distribuí-las aos responsáveis." (também no modelo que outra Indústria aplica, nas três línguas). A Belgos
  não participa das reuniões. A organização parceira continua só no plano: o "Levar ao plano" ainda aceita um responsável
  dela (Fase 1).
- **Quem cancela uma data** continua sendo o responsável da rotina e o Gestor+.

Como a migração age:

- Só mexe na rotina do modelo que ninguém mexeu: ativa, sem horário, local, responsável nem participantes, e com o formato
  não confirmado. O que a equipe já definiu fica.
- Refaz as datas da agenda (hoje + 8 semanas) pela `agenda_routine_sync`. Data mudada à parte não muda.
- Não manda aviso, porque cada data já tem o lembrete do cron. A mudança fica no registro de auditoria
  (`agenda_routine.suggest`).
- A função `agenda_routine_groscove_suggest()` é interna (só o service role). Roda uma vez na migração; de novo, não muda
  nada.

Em produção, a 0151 e a 0155 entram na mesma publicação: a rotina já nasce com a sugestão.

Testes:

- `S155` em `supabase/tests/rls_scenarios.sql`: valores, pessoas, datas, pauta, auditoria, permissões, rotina já mexida,
  data mudada à parte e Groscove sem Presidência.
- A semana seguinte em `tests/e2e/rotina.spec.ts`. No banco local, a 0155 roda antes do seed, quando a Groscove ainda
  não tem equipe: o E2E vê o responsável a definir, e as pessoas ficam com a S155.
- A `S151` recria o modelo como a 0151 o deixa antes de testá-lo.

## Telas

- **Aba "Rotina" na agenda** (`/agencia/agenda/rotina`):
  - a semana, com navegação;
  - a contagem de encaminhamentos: planejados, feitos, pendentes e atrasados;
  - os cartões de cada dia: horário ou "Horário a definir", formato ou "(previsto)", local, responsável, participantes,
    lembrete e situação da data;
  - os encaminhamentos da semana e as pendências de semanas anteriores.
- **Página da reunião** (`/agencia/agenda/rotina/<id>`): pauta, quem participa, mudar ou cancelar a data, ata com
  encaminhamentos e "Levar ao plano".
- **Agenda principal**: a data da rotina abre a reunião, sem horário aparece "Horário a definir" e cancelada aparece
  riscada. O contador de próximos compromissos ignora as datas canceladas.

Sem rolagem lateral no celular (390 px) e sem violações graves de acessibilidade (axe, WCAG 2 AA).

## Achados

- **O lembrete dizia "presencial" para um formato só previsto.** Agora leva `tentative` e mostra "(previsto)", como a
  tela.
- **O "Levar ao plano" ficava dentro do formulário da ata.** O diálogo é um `<dialog>` nativo na página, e o Enter
  dentro dele enviava a ata. O diálogo saiu do formulário. O botão também fica desligado enquanto a ata tem mudança não
  salva, para não levar ao plano um texto diferente do salvo.
- **Os cenários de banco falhavam entre 21h e meia-noite.** Em UTC, o `current_date` já é o dia seguinte (S97). O
  `scripts/db/test-rls.sh` passou a rodar no fuso de Brasília e a contar como falha um erro que pare o `psql`.
- **Cada cartão da semana montava o próprio editor escondido.** O formulário (com a lista da equipe) e os botões só
  existem enquanto a caixa está aberta. A página ficou mais leve e sem `data-testid` repetido.
- **Marcar um encaminhamento como feito não confirmava nada.** Só o erro aparecia. Agora aparece "Encaminhamento
  feito." ou "Encaminhamento reaberto.", e quem usa leitor de tela também ouve a confirmação.

## Ordem de publicação

O site sai antes da migração. Sem a 0151:

- a aba "Rotina" mostra "em atualização";
- a agenda principal segue igual, porque só lê colunas que a produção já tem (`source_key` e `status`, da 0098);
- o passo da rotina no cron pula com `not_migrated`.

Ordem quando autorizado: publicar o site e aplicar a 0146 (ainda não aplicada), a 0147, a 0148, a 0149, a 0150 e a 0151.

A sugestão da Groscove (0155) entra depois da 0154, na mesma publicação. Ela não muda o contrato do site.

## O que depende da Groscove

Respondido em 18/12/2026 (ver "Sugestão aplicada"):

- Horário, formato, responsável e participantes: a sugestão da 0155.
- Segunda e sexta: presenciais, confirmadas.
- Belgos: não participa das reuniões; segue só no plano.
- Lembrete: no dia, às 07:50; o da sexta, na véspera.
- Quem cancela uma data: segue o responsável da rotina e o Gestor+.

Ainda com a Groscove:

- Trocar "Escritório da Groscove" pelo endereço e "On-line" pelo link da chamada.
- Escolher quem conduz terça e quinta, se quiserem alguém fixo.
- Lembrete minutos antes (fica nas melhorias futuras).

## Melhorias futuras

- Lembrete com antecedência em minutos e convite por reunião (`.ics`) com o link da chamada.
- Ata assistida por IA: transcrição da reunião resumida em decisões e encaminhamentos sugeridos, que a equipe confirma.
- Datas dos avisos no formato de cada idioma (hoje vão como AAAA-MM-DD, como os outros avisos).
- Indicadores da rotina: reuniões com ata, encaminhamentos no prazo e pendências por semana e por pessoa.
- Participante de fora da Indústria com acesso só à reunião em que foi chamado. Por ora fica de fora: em 18/12/2026 a
  Groscove decidiu que as reuniões são da equipe da Indústria.
