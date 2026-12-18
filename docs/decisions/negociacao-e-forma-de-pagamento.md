# Aba Negociação e forma de pagamento (Fase 3 do Roadmap Belgos + Groscove v2)

Item A14 (e os avisos dele, do A8) e a decisão D9 do roadmap de 13/11/2026, executados em 17/12/2026 na branch
`claude/fase-3-negociacao` (sai da branch da Fase 2). Migrações: `supabase/migrations/0149_forma_de_pagamento.sql` (D9)
e `supabase/migrations/0150_aba_negociacao.sql` (A14). Cenários de banco: `S149` e `S150` em
`supabase/tests/rls_scenarios.sql`. Unitários: `tests/unit/negociacao.test.ts`, `tests/unit/deal-offer.test.ts`,
`tests/unit/forma-de-pagamento.test.ts`, `tests/unit/forma-de-pagamento-campanha.test.ts`,
`tests/unit/patrocinio-forma-de-pagamento.test.ts` e os que comparam listas do site com o banco
(`aprovacao-previa`, `gestao-fundacao`, `assinatura`, `gestao-midia`). E2E: `tests/e2e/negociacao.spec.ts` (Supabase
local, ver `scripts/e2e-local/README.md`).

## Decisões do usuário que este trabalho segue

- D5: a negociação é uma aba dentro do Negócio. Registram o Adm e o Gestor da Indústria e a Marca do negócio; veem os
  participantes do negócio. Obrigatórios: valor, condição de pagamento e prazo.
- D9: avaliar a branch `forma-de-pagamento` (migração 0140) e, se ainda fizer sentido, trazê-la.
- D4: as propostas e contrapropostas para marcas passam pela aprovação prévia (Fase 2, 0148).
- Resposta 3 da Fase 0: os valores da aba aparecem para o Adm, o Gestor e a equipe do negócio, e para a Marca; não para
  o Hero (muda a regra de antes, em que só o Adm via valores).

## D9: a forma de pagamento entra como 0149

**Ainda faz sentido, então veio.** O "valor" do D5 não descreve todo negócio: em produção há negócios por valor fixo,
por permuta e por performance (4 negócios em 17/12/2026: 2, 1 e 1). A branch resolvia isso com um formato único
(`compensation`: valor, permuta e performance, combináveis) e nunca foi aplicada em produção; a 0140 dela entrou como
0149, ajustada às Fases 1 e 2: as respostas da Indústria às marcas recriadas por ela mantêm a trava da aprovação
prévia, a aprovação guarda, resume e reenvia a forma de pagamento, e os textos gerados pelo banco usam o vocabulário
novo (Heros, Indústria). Quem não vê valores recebe a forma sem números. O site publicado antes da migração continua
funcionando (a forma só vai ao banco quando não é "só valor"; a página esconde a forma até a 0149 existir).

## A14: a aba Negociação (0150)

**Sem tabela nova.** O histórico usa as rodadas da 0106 (`deal_offer_rounds`), com colunas novas: condição de
pagamento (`payment`), prazo de entrega (`deliver_by`), quem registrou (`recorded_side`), arquivos (`document_ids`) e a
proposta respondida (`reply_to`); as ações passam a ser proposta, contraproposta, aceite, recusa e comentário. A
condição de pagamento é o plano da 0108 sem o repasse ao Hero e sem as notas fiscais (que são da Indústria com o Hero
e ficam no plano de pagamento do negócio). Os arquivos são documentos do negócio (`documents`, bucket `agency-docs`);
os avisos usam o sino (0115) e o push de trabalho (0148); a aprovação usa a fila da 0148. As funções da 0106
(`deal_offer_state` e as leituras) ignoram os comentários e tratam a proposta como contraproposta, então o que já
existia segue igual.

**Registro amplo, em ordem, com autor e hora.** Cada linha guarda quem, quando, o lado (Indústria ou marca), os termos
(valor, forma e condição de pagamento, prazo de entrega, período), a mensagem e os arquivos. A Indústria também
registra o que a marca respondeu por e-mail ou telefone (aparece "registrado pela indústria"). Só se aceita uma
proposta completa; o pedido que a marca mandou pelo portal aparece como a proposta em aberto dela, incompleto (sem
condição e prazo), e se responde com uma proposta completa. Se a proposta em aberto mudou enquanto alguém respondia, o
banco recusa (`negotiation_changed`) em vez de aceitar a errada.

**Quem faz o quê.**

| Quem | Vê | Registra |
| --- | --- | --- |
| Adm e Gestor da Indústria | tudo, com valores | propostas, aceite, recusa, comentários e as respostas da marca dadas fora da plataforma |
| Colaborador da equipe do negócio | tudo, com valores | nada (só consulta) |
| Dono da marca (negócio visível para a marca) | tudo, com valores; só os arquivos compartilhados | propostas, aceite, recusa e comentários |
| Equipe da marca | tudo, com valores | comentários |
| Hero proposto ou contratado | o andamento, autor, data, prazo de entrega e a forma (sem números) | nada |

O Hero não recebe valores, condição de pagamento, mensagens, arquivos nem os comentários (nem a linha vazia). A marca
só vê a aba com o negócio visível para ela (0121); a política de leitura direta da 0106 para a marca passou a exigir
isso também.

**Obrigatórios (D5).** Valor quando entra dinheiro (no valor por Hero, também o número máximo de Heros); condição de
pagamento quando entra dinheiro (valor ou performance) — permuta pura dispensa; prazo de entrega sempre. O período
da campanha é opcional. O banco confere tudo de novo (`deal_negotiation_input`), com os mesmos códigos de erro da tela.

**Aprovação prévia (D4).** A proposta e a contraproposta da Indústria (pela aba) viram o pedido
`deal_negotiation_proposal` quando a regra da Groscove está ligada: a Presidência vê valor, condição, prazo, arquivos e
a proposta da marca que está sendo respondida, e ao aprovar o envio sai em nome de quem pediu. Aceite, recusa,
comentários e a resposta da marca registrada pela Indústria não passam pela aprovação (como na Fase 2: responder não é
uma oferta nova).

**Arquivos.** Até 10 por registro, PDF, JPG, PNG ou WebP até 20 MB. O arquivo anexado a um registro passa a ser
compartilhado com a marca; arquivo restrito, ainda subindo ou de outro negócio é recusado (`invalid_document`).

**Avisos (A8).** Tipo `deal_negotiation` no sino, com push de trabalho (sem e-mail): para os Adms, o dono e a equipe do
negócio e, com o negócio visível, para a marca; nunca para quem registrou. O aviso não traz valores. O link abre a aba
(Indústria) ou a seção da campanha (marca).

**Próximo passo e acordo.** O "Próximo passo" e a fila de vez usam a situação da aba (de quem é a vez); o Gestor passa a
responder às propostas da marca. Com o acordo e sem plano de pagamento, o editor do plano começa da condição e do
valor acordados (o Adm confere o repasse ao Hero e as notas antes de salvar; nada é criado sozinho).

**Telas.** Aba "Negociação" no negócio (`/agencia/negocios/<id>/negociacao`) e um cartão na visão geral; na campanha
da marca, a seção `#negociacao`; na oportunidade do Hero, a mesma seção só para consulta. Os formulários só são
montados para quem registra. Sem rolagem lateral no celular (390 px) e sem violações graves de acessibilidade (axe,
WCAG 2 AA).

## Achados no E2E

- A página do Hero carregava os formulários fechados de proposta (com as opções da condição de pagamento): agora só
  quem registra recebe os formulários.
- Anteriores a esta fase, corrigidos por aparecerem nas telas testadas: o link "Ver catálogo" da campanha da marca não
  se distinguia do texto (WCAG 1.4.1, agora sublinhado) e os contadores de não lidos (sino e conversas) usavam texto
  branco fixo sobre a cor de destaque, sem contraste em temas claros (agora `text-accent-fg`, a cor de texto de cada
  tema).

## Ordem de publicação

O site sai antes das migrações. Sem a 0150, a aba mostra a contraproposta da 0106 como antes (ou "em atualização"), a
visão geral e a campanha da marca seguem com o painel da 0106 e o Hero não vê a seção. Ordem quando autorizado:
publicar o site e aplicar a 0146 (ainda não aplicada), a 0147, a 0148, a 0149 e a 0150.

## O que depende da Groscove

- "Prazo" foi lido como prazo de entrega. Se for outro (validade da proposta, prazo de pagamento), muda o campo
  obrigatório.
- Hoje só o dono da marca decide; a equipe da marca comenta. Confirmar.
- Aceite e recusa da Indústria não passam pela aprovação prévia. Confirmar se a Presidência quer aprovar também o
  aceite.
- Avisos por e-mail (hoje sino e push).

## Melhorias futuras

- Validade da proposta, com lembrete antes de vencer.
- Comparar duas propostas lado a lado (o que mudou).
- Resumo do acordo em PDF para anexar ao contrato.
- Resumo da negociação por IA para quem chega depois no negócio.
