# Supabase local para os E2E (sem Docker)

Sobe um Supabase mínimo nesta máquina para rodar specs que **gravam no banco** ou que dependem de migrações que
ainda não foram para produção (ex.: `tests/e2e/plano-belgos.spec.ts`, da 0147). Nada aqui toca o projeto publicado.

| Peça | O que é | Porta |
| --- | --- | --- |
| Postgres | cluster `16/main` do sistema, banco `ultra_hero_e2e` (recriado a cada `up.sh`) | 5432 |
| PostgREST | binário oficial v12.2.12 (release do GitHub, SHA-256 conferido) | 54330 |
| Supabase Auth | binário oficial v2.177.0 (release do GitHub, SHA-256 conferido) | 54331 |
| Portão (`gateway.mjs`) | faz o papel do Kong numa porta só: `/rest/v1`, `/auth/v1` e `/storage/v1` | 54321 |

O armazenamento de arquivos é do próprio portão (disco em `.e2e-stack/files`), mas a gravação e a leitura passam
pelo banco com o papel e as claims de quem chama, como a Storage API real: as políticas de `storage.objects` (por
exemplo, `agency_docs_plan_select` e `agency_docs_plan_insert` da 0147) valem de verdade, e o tamanho e os tipos do
bucket são conferidos. URL assinada e leitura pública também funcionam. Realtime não existe aqui (o sino cai na
consulta de reserva a cada 30 s).

## Uso

```bash
scripts/e2e-local/up.sh      # sobe (ou recria) tudo em ~15 s e grava .e2e-stack/env
PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium \
  scripts/e2e-local/run.sh tests/e2e/plano-belgos.spec.ts --project=desktop
scripts/e2e-local/down.sh    # para os processos (o banco fica até o próximo up.sh)
```

- `run.sh` lê `.e2e-stack/env`, faz o `next build` apontando para o banco local (log em `.e2e-stack/logs`) e chama o
  Playwright com os argumentos recebidos. `E2E_SKIP_BUILD=1` reaproveita o build anterior (só quando o código não
  mudou). `E2E_TRACE=on` grava o rastro de cada teste. A porta 3100 precisa estar livre: o Playwright sobe o
  `next start` deste build.
- `up.sh` recria o banco do zero: migrações do Auth, `supabase/local/shim_supabase.sql` e **todas** as migrações do
  repositório (log em `.e2e-stack/logs/migrations.log`), depois as contas de teste (`seed.mjs`). Rodar de novo
  devolve tudo ao estado inicial.
- Segredos locais (JWT, senhas do banco, senha das contas de teste) ficam em `.e2e-stack/secrets`, gerados uma vez,
  e só valem neste banco. `.e2e-stack/` está no `.gitignore`.

## Fluxos prioritários do roadmap (Fase 8, item 10)

`scripts/e2e-local/prioritarios.sh` roda a bateria dos fluxos que o roadmap pede para testar no banco que já está de
pé; `--banco-novo` recria o banco antes (`up.sh`). A bateria tem de passar nas duas situações: num banco novo e rodando
de novo no mesmo banco (cada rodada usa nomes e e-mails próprios e devolve ao estado inicial o que é compartilhado).
O `acessos` roda por último e sozinho: ele liga a regra de e-mail dos Heros, que vale para o banco todo, e recusaria os
cadastros dos outros testes.

```bash
PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium scripts/e2e-local/prioritarios.sh --banco-novo
PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium E2E_SKIP_BUILD=1 scripts/e2e-local/prioritarios.sh   # de novo
```

| Fluxo (item 10) | Spec | O que confere |
| --- | --- | --- |
| Cadastro | `profile-signup`, `cadastro-aprovacao` | escolha do perfil, validação, conta nova esperando a Presidência, portais fechados enquanto espera |
| Cadastro sem duplicar perfil | `cadastro-continua-perfil` | aprovar e ligar ao perfil que já existe, "É você?" na criação do Hero, pedidos em Aprovações › Perfis, desfazer, perfil que já tem conta (0157) |
| Aprovação de cadastro | `cadastro-aprovacao` | a Presidência aprova; recusa com motivo; o ADM reconsidera em "Decididos"; as duas decisões ficam registradas com quem decidiu |
| Login e primeiro acesso | `cadastro-aprovacao`, `numeros-conar-entrada` | passo a passo da Marca e do Hero até o portal, boas-vindas uma vez, entrada na Social depois do login |
| Bloqueio de Creators na plataforma | unitário `aprovacao-presidencia.test.ts` | com `CREATOR_APP_ONLY=true` o portão manda o Hero ao app; desligado (D1), os E2E mostram o Hero entrando pelo site |
| Acessos e regra de e-mail | `acessos` | lista dos Heros, download auditado, regra por perfil (D8) |
| Tarefas e anexos | `plano-belgos`, `importacao-plano` | microetapas com responsável de cada organização, prazo, valor, anexo por URL assinada, comentário interno, importação sem duplicar |
| Notificações | `plano-belgos`, `aprovacao-previa`, `negociacao`, `rotina` | avisos no sino de cada perfil |
| Aprovação prévia | `aprovacao-previa` | fila do Jon, prazo de 24 h e substituição pelos ADMs (D2, D3, D4) |
| Negociação | `negociacao` | aba no negócio, campos obrigatórios e quem vê os valores (D5) |
| Agenda | `rotina` | rotina de segunda a sexta como modelo editável (D10) |
| Navegação | `navegacao-perfis`, `troca-de-tela`, `numeros-conar-entrada` | as três abas, achar Heros pela Social, menu por cargo na Indústria, escolha de portais e aba Portal (também na barra do celular), parceira Belgos, portal alheio pelo endereço, botões que saem de tela sem conteúdo (Social enquanto a Onda está fechada), tela nova no topo no celular |
| Publicar | `publicar-groscove` | toda a equipe publica na Onda e em nome dos Heros, rascunho, página trocada em outra aba, tirar do ar, chave da Indústria (0156) |
| Lista de Heros | `heros-todos` | todos os Heros com Todos, Brasil e EUA, busca nos dois países, lista que continua ao rolar, aviso de quem está sem página, Novo Hero com a página já marcada, buscas da equipe (0158) |

Contas criadas nos specs nascem pela API de administração do Auth (como no seed, com as boas-vindas já vistas) ou pelo
cadastro de verdade (`cadastro-aprovacao`). Este manda um IP próprio por rodada no `x-forwarded-for`, para não esbarrar
no limite de 10 cadastros por IP por hora quando a bateria roda várias vezes seguidas. Todas saem no fim do spec.

## Contas de teste (`seed.mjs`)

| Variável | Conta | Papel |
| --- | --- | --- |
| `E2E_GROSCOVE_EMAIL` | Gestora Groscove E2E | Adm da Indústria Groscove |
| `E2E_GROSCOVE_STAFF_EMAIL` | Equipe Groscove E2E | equipe (staff) da Groscove |
| `E2E_BELGOS_EMAIL` | Parceira Belgos E2E | conta comum; vira pessoa da Belgos pelo próprio spec |
| `E2E_OUTSIDER_EMAIL` | conta comum | sem portal |
| `E2E_PRESIDENCY_EMAIL` | Presidência E2E | Presidência (0141) e Adm da Groscove: decide a aprovação prévia (0148) |
| `E2E_BRAND_EMAIL` | Dona Marca E2E | conta comum; vira dona de uma marca pelo próprio spec (`tests/e2e/negociacao.spec.ts`) |
| `E2E_HERO_EMAIL` | Hero Casting E2E | conta comum; vira Hero do casting da Groscove pelo próprio spec |

`E2E_DB_URL` (banco local) também vai para o `.e2e-stack/env`: specs que precisam de um estado difícil de montar pela
tela (ex.: pedido de aprovação vencido, `tests/e2e/aprovacao-previa.spec.ts`) gravam direto nele.

Todas aprovadas (0141), com o cadastro PJ completo da Indústria e o tour de boas-vindas já visto. A senha é
`E2E_PASSWORD`.

## Requisitos

Postgres 16 com o cluster `16/main` (o mesmo do `npm run test:rls`), `curl`, `openssl`, `sha256sum` e acesso ao
GitHub para baixar os dois binários na primeira vez (ficam em `.e2e-stack/bin`). Linux x86-64.
