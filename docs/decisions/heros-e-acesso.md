# Heros e acesso (Fase 6 do Roadmap Belgos + Groscove v2)

Itens A5, A6 e A18 do roadmap de 13/11/2026, executados em 18/12/2026 na branch `claude/fase-6-heros-e-acesso` (sai da
branch da Fase 5). Migração: `supabase/migrations/0153_heros_e_acesso.sql`. Cenários de banco: `S153` em
`supabase/tests/rls_scenarios.sql`. Unitários: `tests/unit/acessos.test.ts`. E2E: `tests/e2e/acessos.spec.ts` (Supabase
local, ver `scripts/e2e-local/README.md`).

## O que o roadmap pede e o que foi decidido

| Item | Pedido | Decisão |
| --- | --- | --- |
| A5 | "No usuário do Jon, deve aparecer a lista dos Creators que fazem login (quem já entrou, data do último acesso e situação da ativação)." | Tela **Acessos › Heros**, para quem aprova cadastros. O perfil único (0116) já existia: a fase só fecha a lista. |
| A6 | Creators só pelo app | **D1**: continua desligado, como decidido em 17/11. A chave `CREATOR_APP_ONLY` segue existindo e a tela mostra o estado dela. Nada muda no código. |
| A18 | E-mail da Groscove Ultra no cadastro e no login, com orientação, cobrindo as contas que já existem | **D8**: regra configurável por perfil. Ligada para equipe e Indústria, desligada para marcas e Heros até a Groscove decidir. Contas que já existem: só relatório, sem bloqueio. |

"Equipe" na D8 são os ADMs da plataforma e a Presidência (resposta 4 da Fase 0). Essas contas não se cadastram sozinhas:
a Groscove cria cada uma. Por isso a regra da equipe só aparece no relatório.

## Quem vê a tela

A tela `/agencia/acessos` abre para as mesmas pessoas que aprovam cadastros (`can_approve_access`, 0146): a Presidência,
os ADMs da plataforma e o Adm da Indústria Groscove. No menu, "Acessos" vem logo depois de "Aprovações". O banco confere
a identidade de novo em cada leitura, em cada mudança e em cada download. Para os demais, a página manda para o painel
da Indústria e os downloads respondem 404.

## Acessos › Heros (A5)

Uma linha por página de Hero de pessoa real e uma por conta de Hero sem página (conta com papel de Hero, login do
casting ou cadastro que pediu o perfil Hero). Páginas fictícias, contas internas do sistema e contas excluídas ficam de
fora.

| Coluna | De onde vem |
| --- | --- |
| Hero | nome e link da página no ar, Indústrias do casting, situação da página (em análise, suspensa) |
| Situação da ativação | veja a tabela abaixo |
| Último acesso | `auth.users.last_sign_in_at` ("Nunca entrou" quando vazio) |
| App | aparelhos com aviso ativo (`push_tokens`, 0054): iPhone, Android e o último sinal |
| Conta | e-mail mascarado (`x•••@domínio`) e data da conta; sem conta, a validade do convite |

| Situação | Quando |
| --- | --- |
| Já entrou | tem conta aprovada e já entrou |
| Nunca entrou | tem conta aprovada e nunca entrou |
| Aguardando aprovação / Cadastro recusado | o cadastro está na fila da Presidência ou foi recusado |
| Conta suspensa | a conta está bloqueada |
| Convite enviado / Convite vencido | sem conta, com convite pela página ou pelo casting, no prazo ou vencido |
| Sem acesso | sem conta e sem convite |

**Filtros pela URL** (o link pode ser mandado a outra pessoa da equipe): busca por nome, endereço da página ou Indústria,
sem diferença de acento ou maiúscula; situação; último acesso (7 dias, 30 dias, mais de 30 dias, nunca); app; Indústria.
O resumo no alto conta a lista inteira: Heros, quem já entrou, quem tem conta e nunca entrou, quem não tem conta e quem
usa o app.

**Baixar a lista** (planilha .xlsx ou CSV) leva o que está filtrado, com as datas no idioma de quem baixa. Cada download
fica na auditoria (`access.heroes_export`, com o total de linhas da lista). O CSV neutraliza texto que começa com
`= + - @` (nome digitado não vira fórmula ao abrir no Excel). Os links de download são `<a>` comuns, e não `<Link>`,
para o navegador não pré-carregar uma ação auditada.

## Acessos › E-mail da Groscove Ultra (A18, D8)

### A regra

A regra fica em `app_settings` (`email_rule`), sem tabela nova:

| Perfil | Valor inicial | Pode mudar? |
| --- | --- | --- |
| Equipe (Presidência e ADMs da plataforma) | ligada | sim (efeito só no relatório) |
| Indústria | ligada | **não**: é a regra da 0125 (domínio de cada Indústria), que também leva o pedido de acesso a quem aprova |
| Marcas | desligada | sim |
| Heros | desligada | sim |

Os domínios iniciais são os da Indústria Groscove (`groscovegroup.com` e `groscoveultra.com`). A tela aceita até 10,
um por linha; o e-mail inteiro ou o endereço do site viram só o domínio.

Quem muda: a Presidência e os ADMs (`email_rule_save`). O banco valida de novo e grava na auditoria o antes e o depois
(`access.email_rule`). Ligar uma regra pede confirmação na tela, com a contagem de contas daquele perfil que hoje usam
outro e-mail (elas continuam funcionando). Desligar não pede.

### Onde a regra vale

Com a regra de marcas ou de Heros ligada, outro domínio é recusado com a orientação "use o e-mail da Groscove Ultra que a
Groscove liberou para você":

| Caminho | Onde é conferido |
| --- | --- |
| Cadastro pelo site e pelo app (o app abre o site) | `profileSignupAction`, antes de criar a conta; a tela mostra os domínios aceitos embaixo do campo de e-mail |
| Google ou Apple com o perfil escolhido na entrada | gatilho em `account_approvals`: o perfil não fica gravado; na tela de status, escolher Hero ou Marca mostra a orientação |
| Perfil escolhido na tela de status | o mesmo gatilho (`account_request_profile` como a própria pessoa) |
| Passo a passo de marca ou Hero aberto pela pessoa | gatilho em `account_onboardings` (`self_onboarding_start`) |
| Convites novos de Hero (página, casting, equipe do Hero) e de marca | gatilho em `invitations`; o erro aparece na tela do convite |

O que **não** é bloqueado:

- **contas que já existem** (D8): só relatório. Um convite para um e-mail que já tem conta também passa;
- **convites já enviados** antes de ligar a regra: continuam valendo. Reenviar cria um convite novo, que segue a regra;
- **decisões de quem aprova**: a Presidência e os ADMs podem aprovar ou mudar o perfil na fila, e o passo a passo que
  abre com a aprovação segue. Quem aprova é quem decide a exceção.

**Apple com e-mail escondido.** Quem entra pela Apple escondendo o e-mail recebe um endereço `@privaterelay.appleid.com`.
Com a regra do perfil ligada, essa entrada é recusada com a orientação. A tela avisa isso embaixo dos domínios.

### O relatório

Cada conta aparece uma vez, no perfil principal (equipe, depois Indústria, marca e Hero), com o total e quantas usam
outro e-mail. A lista das contas fora do padrão mostra o e-mail mascarado, o último acesso e a situação do cadastro, e
também baixa em .xlsx ou CSV (`access.email_rule_export` na auditoria).

## Por que assim

| Alternativa | Por que não |
| --- | --- |
| Tabela nova para a regra | `app_settings` já guarda as chaves do sistema; a regra é um valor só, com auditoria própria |
| Mudar as funções de cadastro e convite (0103, 0141, 0146) | o site publicado chama essas funções; gatilhos novos protegem todos os caminhos sem mudar nome, assinatura ou corpo de nenhuma |
| Bloquear as contas que já existem fora do padrão | a D8 pede só relatório; bloquear tiraria do ar Heros e marcas ativos sem aviso |
| Conferir só na tela de cadastro | o app, o Google/Apple e os convites passariam por fora; a tela orienta e o banco garante |
| Lista dos Heros dentro da fila de Aprovações | são perguntas diferentes (quem pode entrar × quem já entrou); a tela própria tem filtros e exportação |

## Achados

- **O casting liga um talento a uma página ou a um login, nunca aos dois** (`talent_profiles_one_login`, 0065). A
  primeira versão da lista procurava a conta pelo talento da página, o que nunca acontece. A lista usa a conta da
  própria página e mostra o login do casting como "conta de Hero sem página".
- **Convite vencido sem data.** O banco marcava "vencido" mas a tela não dizia quando. Agora mostra "Convite venceu em".
- **O código de erro novo contém o antigo.** `email_domain_not_allowed` contém `domain_not_allowed` (o erro da
  Indústria). As mensagens procuram o código por trecho, então o novo vem antes na lista; há teste para isso.
- **Texto proibido.** A decisão de 11/2026 tira "demonstração" de qualquer texto do sistema. O relatório diz "contas
  internas do sistema".

## Ordem de publicação

O site sai antes da migração. Sem a 0153:

- "Acessos" aparece no menu de quem aprova cadastros, e as duas abas mostram "ainda não disponível";
- o cadastro segue como hoje (sem a regra no banco, o servidor deixa passar) e a tela de cadastro não mostra orientação;
- convites e passo a passo seguem iguais: os gatilhos só existem depois da 0153.

Ordem quando autorizado: publicar o site e aplicar a 0146 (ainda não aplicada), a 0147, a 0148, a 0149, a 0150, a 0151,
a 0152 e a 0153.

## O que depende da Groscove

Decidido em 18/12/2026 ("segue o recomendado"), sem mudança no que foi feito:

- **Marcas e Heros:** a regra segue desligada até existir o processo que cria os e-mails para eles. Ligar é uma chave na
  tela Acessos, sem publicar nada.
- **Domínios:** `groscoveultra.com` e `groscovegroup.com`.
- **Contas que já existem fora do padrão:** só no relatório. Ninguém perde o acesso.
- **Apple com e-mail escondido:** recusado onde a regra está ligada, com a orientação na tela. Onde está desligada,
  entra normalmente.
- **Quem muda a regra:** a Presidência e os ADMs, os mesmos que aprovam cadastros.

Ainda com a Groscove:

- **Como a pessoa ganha o e-mail.** A orientação diz "use o e-mail da Groscove Ultra que a Groscove liberou para você.
  Ainda não tem? Fale com a Groscove". Falta o processo para criar esses e-mails para Heros e marcas; com ele, a regra
  pode ser ligada para os dois.

## Melhorias futuras

- Filtrar e paginar no banco quando a lista passar de alguns milhares de linhas (hoje são cerca de 300 páginas e a
  tela filtra no servidor).
- Reenviar convites vencidos e lembrar quem nunca entrou, direto da lista.
- Guardar na auditoria também a quantidade de linhas baixadas com o filtro.
- Resumo semanal para o Jon: quem entrou pela primeira vez e quem tem conta e nunca entrou.
