# Aprovação prévia pela Presidência e avisos de trabalho (Fase 2 do Roadmap Belgos + Groscove v2)

Itens A13 e A8 do roadmap de 13/11/2026, executados em 17/12/2026 na branch `claude/fase-2-aprovacao-e-avisos` (sai
da branch da Fase 1). Migração: `supabase/migrations/0148_aprovacao_previa_avisos.sql`. Cenários de banco: `S148` em
`supabase/tests/rls_scenarios.sql`. Unitários: `tests/unit/aprovacao-previa.test.ts` e `tests/unit/icu-arguments.test.ts`.
E2E: `tests/e2e/aprovacao-previa.spec.ts` e o aviso do plano em `tests/e2e/plano-belgos.spec.ts` (Supabase local, ver
`scripts/e2e-local/README.md`).

## Decisões do usuário que este trabalho segue

- D2: quem aprova é o Jon (Presidência, `public.access_approvers`, 0141); os ADMs entram só como substitutos.
- D3: sem decisão em 24 h, o pedido vai também aos ADMs e o Jon é avisado.
- D4: passam pela aprovação as propostas e contrapropostas para marcas, os materiais e entregas enviados às marcas e
  os contratos e termos.
- Resposta 2 da Fase 0: só a Indústria Groscove, com chave por Indústria.

## Decisões

**Uma trava no banco, nas funções de envio que já existem.** As sete funções que mandam algo para a marca
(contraproposta do negócio, do pedido da marca e das cotas, proposta ao pedido da marca, oferta de cotas, entrega e
termos) perguntam `prior_approval_gate` antes de agir. Com a regra ligada, quem não é a Presidência recebe
`approval_required` e o site guarda o pedido com os mesmos argumentos (`withPriorApproval`). Motivo: a regra vale para
qualquer cliente (site, app, chamada direta à API), e as conferências de cada envio continuam onde sempre estiveram.
Alternativa descartada: travar só nas telas (a API ficaria aberta).

**Pedir valida a seco; aprovar envia como quem pediu.** O pedido roda a função de envio de verdade dentro de um
ponto de restauração, com um token que libera a trava só para aquela chamada, e desfaz: o que não passaria no envio
(prazo vencido, item fechado, checklist incompleto) é recusado na hora, não depois da aprovação. Aprovado, o banco
troca a identidade para a de quem pediu, roda o envio e volta para a de quem decidiu, conferindo a volta. Se o item
mudou depois do pedido (impressão digital dos argumentos e do estado), ou quem pediu perdeu o acesso, nada é enviado
e o pedido fica "Aprovado, mas não enviado", com o motivo.

**Decidir sempre com comentário; histórico que não se apaga.** Aprovar, recusar e pedir ajuste exigem comentário (2 a
1000 caracteres). `prior_approvals` só muda de situação uma vez (pendente → decidido, retirado ou substituído) e cada
passo vira uma linha em `prior_approval_events`; um gatilho recusa apagar ou reescrever o que define o pedido (as
referências só caem para nulo quando a conta ou o item é apagado). O pedido ajustado aponta para o anterior
(`previous_id`).

**Um pedido aguardando por item.** Se outra pessoa já pediu a aprovação do mesmo item, o novo pedido é recusado
(`approval_pending`, com texto próprio). Um novo pedido da mesma pessoa substitui o dela ("Substituído por um pedido
novo"). Quem pediu pode retirar enquanto aguarda.

**Prazo e escalada (D3).** Cada pedido nasce com `escalate_at` = agora + horas da regra (24 por padrão, 1 a 168). O ADM
pode decidir a partir desse instante, mesmo antes de a varredura rodar. A varredura (`prior_approval_escalate_scan`)
marca o pedido, avisa os ADMs e avisa a Presidência; roda na rotina diária da Indústria, na do push, depois de cada
ação que dispara push e sempre que alguém abre a fila ou faz um pedido (as rotinas da Vercel são diárias neste plano).

**Quem decide e quem vê.** Presidência = `access_approvers` com o cadastro aprovado; ADMs = os mesmos ADMs da fila de
cadastros (0146: admin da plataforma e Adm da Groscove), sem a Presidência. Quem pediu não decide o próprio pedido.
Os valores (valor, total, preço de cota, plano de pagamento) aparecem só para quem decide e para o Adm da Indústria;
para o resto, o banco tira esses campos do resumo. A regra só a Presidência muda, só a da Groscove, e cada mudança vai
para a auditoria.

**O que não passa pela aprovação.** Aceitar ou recusar uma proposta da marca, mensagens, a sala do projeto, "mostrar
para a marca" (0121) e salvar o plano de pagamento: não mandam uma oferta, material ou contrato novo. Se a Groscove
quiser incluir algum, é uma linha a mais em `prior_approval_resolve`.

**Telas.** A fila fica na mesma tela das aprovações de cadastro (`/agencia/aprovacoes`), numa seção "Envios para
marcas" (`?aba=envios`, `&ver=decididos`), com a regra embaixo para a Presidência. O painel da Indústria ganha o
cartão "Envios para marcas esperando aprovação". Cada item (negócio, termos, entregas, pedido da marca, patrocínio e a
oportunidade do Hero) mostra o painel "Aprovação da Presidência" com os pedidos dele e o histórico; sem pedido, só a
linha da regra para quem ela vale. O envio que caiu na aprovação mostra "Foi para a aprovação da Presidência" no lugar
de "enviado".

**Avisos (A8).** Sino para: pedido de aprovação (Presidência; ADMs na escalada), prazo vencido (Presidência) e
decisão (quem pediu; a Presidência também, quando um ADM decidiu). Plano de projetos por gatilho: mudança de
situação, prazo ou responsáveis (`group_project_updated`), comentário ou arquivo (`group_project_activity`, respeitando
o "só equipe Groscove") e prazo chegando ou vencido (`group_project_due`, varredura diária). Novos responsáveis e a
entrada na organização parceira seguem com os avisos da 0147. Sem aviso repetido: chave de deduplicação por
item, pessoa e dia, e um aviso só com a contagem quando a mesma pessoa recebe vários do mesmo projeto. Importações em
massa (Fase 5) podem calar os gatilhos com `app.group_project_quiet = 'on'` na transação.

**Push de trabalho.** Os avisos de trabalho (lista em `public.inbox_kind_work_pushes`, espelhada em `WORK_PUSH_KINDS`)
também viram push com o mesmo texto do sino, quando a pessoa tem o canal Push e "Avisos de trabalho" ligados (nova
coluna `notification_preferences.work_updates`, ligada por padrão; o canal Push continua desligado por padrão). A
opção aparece para quem trabalha numa Indústria, é Hero dela, é parceiro do plano ou aprova.

**Verificador de mensagens.** `scripts/check-messages.ts` passou a ler as mensagens como ICU
(`scripts/icu-arguments.ts`): o texto de um ramo de `select` com uma palavra só ("{contraproposta}") era confundido com
um argumento. Conferido contra o parser do formatjs em todas as 44 877 mensagens: mesmos argumentos.

## Achado no E2E

O `FormData` da ação do React não trouxe o botão que enviou (`name="decision"`): chegavam só o id e o comentário, e a
decisão voltava "Confira os campos". O formulário da decisão grava a escolha num campo oculto no clique. O formulário
de cadastros (`src/app/agencia/aprovacoes/DecisionForm.tsx`, anterior a esta fase) usa o mesmo padrão de botão com
`name`/`value` e não tem E2E; vale conferir.

## Ordem de publicação

O site sai antes da migração: sem a 0148, as leituras devolvem vazio, a fila mostra "ainda não disponível" e as funções
de envio nunca pedem aprovação. Ordem quando autorizado: publicar o site, aplicar a 0146 (ainda não aplicada), a 0147 e
a 0148. A 0148 já nasce com a regra da Groscove ligada (ofertas, materiais e contratos; 24 h).

## Melhorias futuras

- Campo "nota para a Presidência" no envio (o banco já guarda `request_note`).
- Rotina de hora em hora para a escalada, se o plano da Vercel permitir.
- E-mail para a Presidência no pedido e na escalada (hoje: sino e push).
