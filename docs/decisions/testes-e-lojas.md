# Testes dos fluxos prioritários e ficha das lojas (Fase 8 do Roadmap Belgos + Groscove v2)

Itens A10 e A11 do roadmap de 13/11/2026, executados em 18/12/2026 na branch `claude/fase-8-testes-e-lojas` (sai da
branch da Fase 7). **Sem migração.** Unitários: `tests/unit/primeiro-acesso-pronto.test.ts` e
`tests/unit/store-listing.test.ts`. E2E: `tests/e2e/cadastro-aprovacao.spec.ts`, `tests/e2e/navegacao-perfis.spec.ts` e
ajustes em `tests/e2e/plano-belgos.spec.ts` e `tests/e2e/importacao-plano.spec.ts`; a bateria toda roda com
`scripts/e2e-local/prioritarios.sh` (Supabase local, ver `scripts/e2e-local/README.md`). Ficha das lojas:
`docs/lojas.md`, §8 e §10.

## O que o roadmap pede e o que foi decidido

| Item | Pedido | Decisão |
| --- | --- | --- |
| A10 | "Corrigir problemas que bloqueiem os fluxos prioritários e testar cadastro, login (inclusive o bloqueio de Creators na plataforma), tarefas, anexos, notificações, aprovações, negociação, agenda e navegação." | Uma bateria só dos fluxos prioritários, que tem de passar num banco novo e de novo no mesmo banco. O que ela achou de errado no produto foi corrigido na fase. O bloqueio de Creators fica no unitário, porque D1 mantém a chave `CREATOR_APP_ONLY` desligada. |
| A11 | "Revisar categoria, nome/subtítulo, descrição, palavras-chave, capturas de tela e materiais da App Store e preparar as informações para a atualização […] nas duas lojas, mantendo-as consistentes." | Ficha da atualização em `docs/lojas.md` §10, em pt-BR, en e es, com um teste que guarda os limites de cada loja e os termos. A conta de revisão substitui a conta demo (§8). Enviar às lojas fica fora desta execução. |

## A bateria dos fluxos prioritários (A10)

`scripts/e2e-local/prioritarios.sh` roda 10 specs, 41 testes no projeto `desktop` do Playwright. `--banco-novo` recria o
banco antes (`up.sh`). O mapa fluxo → spec está no README do `scripts/e2e-local`:

| Fluxo | Onde |
| --- | --- |
| Cadastro, aprovação de cadastro, primeiro acesso | `profile-signup`, `cadastro-aprovacao` (novo) |
| Login e entrada depois do login (D7) | `cadastro-aprovacao`, `numeros-conar-entrada` |
| Bloqueio de Creators na plataforma | unitário `aprovacao-presidencia.test.ts` (ligado e desligado) |
| Acessos e regra de e-mail (D8) | `acessos` |
| Tarefas, anexos e importação | `plano-belgos`, `importacao-plano` |
| Notificações | `plano-belgos`, `aprovacao-previa`, `negociacao`, `rotina` |
| Aprovação prévia (D2–D4) | `aprovacao-previa` |
| Negociação (D5) | `negociacao` |
| Agenda (D10) | `rotina` |
| Navegação por perfil | `navegacao-perfis` (novo), `numeros-conar-entrada` |

### Os dois specs novos

- **`cadastro-aprovacao`**: o cadastro de verdade, pela tela, de uma Marca e de um Hero.
  - A conta nova espera a Presidência, e `/marca`, `/agencia` e `/primeiro-acesso` levam de volta à espera.
  - A Presidência aprova a Marca. A Marca faz o passo a passo (CNPJ validado, segundo passo com o resumo), chega ao
    portal e vê as boas-vindas uma vez. No login seguinte, cai direto no portal (D7).
  - O Hero é recusado com motivo, vê a recusa e continua sem entrar. Um ADM reconsidera em "Decididos". As duas
    decisões ficam em `account_approval_events`, com quem decidiu. O Hero então faz o primeiro acesso até o portal.
  - axe em cada tela e uma passada em 390 px.
- **`navegacao-perfis`**: o menu da Indústria por cargo.
  - ADM, Presidência e equipe veem só o que o cargo pode. A equipe que tenta abrir Aprovações, Acessos, Funcionários
    ou o cadastro de Casting volta ao início.
  - O ADM da plataforma, com três portais, vê a escolha de portais e a aba Portal na barra do celular.
  - Uma parceira nova da Belgos só vê o plano de projetos.
  - Quem não tem portal fica na aba Hero, e qualquer portal pelo endereço o devolve para lá.

As contas desses specs nascem pela API de administração do Auth (como no seed, com as boas-vindas já vistas) ou pelo
cadastro de verdade, e saem no fim do spec. O cadastro manda um IP próprio por rodada no `x-forwarded-for`: o limite é de
10 cadastros por IP por hora, e a bateria rodando várias vezes seguidas esbarraria nele.

### Resultado

| Rodada | Resultado |
| --- | --- |
| Banco novo (`--banco-novo`, com o build do Next) | 41 passaram (2,0 min) |
| De novo no mesmo banco (`E2E_SKIP_BUILD=1`) | 41 passaram (2,0 min) |

Fora da bateria, rodados à parte: `cadastro-aprovacao` duas vezes seguidas (estável); `importacao-plano` três vezes
seguidas; `plano-belgos` com `importacao-plano` no banco reaproveitado.

## O que a bateria achou e foi corrigido

### Primeiro acesso: a tela de "pronto" sumia (produto)

Depois de "Criar" no passo a passo do primeiro acesso, a pessoa não via a confirmação nem o botão para o portal. Via
"Nada para criar / Você não tem nenhum primeiro acesso em aberto.", sem caminho adiante. Valia para Marca, Hero,
Indústria, vendedor e profissional.

- **Causa**: `done()` em `src/app/primeiro-acesso/actions.ts` chamava `revalidatePath("/", "layout")`. Com ele, a
  resposta da server action redesenha a página atual. `/primeiro-acesso` voltava já sem passo em aberto, e o passo a
  passo, com a tela de "pronto", era desmontado.
- **Desde quando**: o `revalidatePath` entrou no commit 8b47962c (#21, aba Portal), que está na master.
- **Correção**: sair o `revalidatePath` de `done()` e o de `createHeroAction`. O botão da tela de "pronto" (e o "Agora
  não") já faz uma navegação completa, que carrega tudo de novo, inclusive o cache do roteador. Por isso o portal abre
  atualizado sem ele.
- **Teste**: `primeiro-acesso-pronto.test.ts` confere o destino de cada perfil, as RPCs chamadas e que nenhuma ação
  revalida. O E2E `cadastro-aprovacao` cobre o caminho na tela.

### Testes que não aguentavam rodar de novo

| Spec | Problema | Correção |
| --- | --- | --- |
| `plano-belgos` | A Belgos anda a microetapa 1.1 de "a fazer" para "em andamento". Na segunda rodada ela já estava "em andamento", foi para "concluída", e o teste falhava. | `beforeAll` devolve a microetapa a "a fazer" no banco, sem aviso a ninguém (`app.group_project_quiet`), como numa carga. |
| `importacao-plano` | Na segunda importação, com o servidor ocupado, o arquivo às vezes entrava antes de a tela hidratar, e a prévia não aparecia. | Espera a tela ficar pronta (`networkidle`) antes do arquivo. |

## Achados sem correção nesta fase

- **Fila de aprovações de cadastro**: a mensagem de "decisão registrada" (`decision-done`) nunca aparece. A decisão tira
  a pessoa de "Aguardando" na hora, e quem usa leitor de tela não ouve nada. Melhoria: um aviso `aria-live` no topo da
  fila ("Aprovado: <nome>").
- **E2E das contas demo**: 44 specs ainda usam `loginAs`/`demo-access` e são pulados desde 01/11/2026, quando as contas
  demo saíram (`docs/testing.md`). A bateria cobre os fluxos do roadmap. Os outros specs, de antes do roadmap, pedem
  migração para as contas do seed.
- **Limite de cadastros por IP**: `clientIp()` lê o primeiro `x-forwarded-for`, e o Next mantém o que o cliente mandou.
  Na Vercel não dá para forjar esse cabeçalho: a documentação dela diz que a plataforma o reescreve com o IP real. Fora
  dela, como no Supabase local, dá, e é isso que o teste usa. Se o site sair da Vercel, o limite precisa ler o IP do
  proxy de confiança.

## Ficha das lojas (A11)

O roadmap diz que o app já está nas duas lojas e que a entrega é atualizar as informações. `docs/lojas.md` ganhou:

- **§10, a ficha da atualização**:
  - o que muda;
  - a proposta de categoria;
  - a lista de capturas por conta;
  - a tabela de campos de cada loja;
  - os textos em pt-BR, en e es.
- **§8, a conta de revisão**: substitui a conta demo, com o modelo da nota ao revisor em inglês.
- **§5 a §7 atualizados**: abertura em `/entrada`, conta nova esperando a aprovação, "Hero" no lugar de "herói" e
  nenhum "agência" na tela.

### Por que assim

- **Um texto só para as duas lojas**: o nome, a descrição e as novidades valem para as duas. Só os campos que existem
  numa loja só mudam: subtítulo, promocional e palavras-chave na App Store; descrição breve no Play. As novidades seguem
  o limite do Play (500), para o mesmo texto servir às duas. É o que o roadmap pede ("consistentes").
- **De onde vêm os textos**: da apresentação (`messages/*/aboutClassic.json`), que já foi revisada com "Hero" e
  "indústria" (Fase 7). A ficha não inventa recurso. Fica de fora o que está "Em breve" (Social, Onda, Hoje,
  Colecionáveis) e o que não existe no app (Comprar).
- **Categoria Business, com Lifestyle de secundária na App Store**: o roadmap põe no centro marca, Hero e indústria
  fechando negócio. O lado do público vem em segundo. É proposta; a Groscove decide, porque mudar a categoria muda onde
  o app aparece.
- **Conta de revisão de público, sem portal**: toda conta nova espera a Presidência (0141/0146), então o revisor
  precisa de uma conta aprovada antes. Os portais mostram negócios reais. Por isso as capturas 1 a 7 usam só o que essa
  conta alcança. O Portal do Hero (captura 8) depende de um Hero de revisão fora do catálogo público, e isso ainda não
  existe.
- **Abas Social e Onda**: com a contagem de "Em breve" ativa, elas abrem desfocadas. A Apple costuma recusar conteúdo
  provisório (2.1). Por isso a ficha registra o risco e a recomendação (esconder as duas no app até abrirem, ou abrir
  antes do envio), sem mudar o app nesta fase.

### O teste da ficha

`tests/unit/store-listing.test.ts` lê os blocos `loja <língua> <campo>` do §10 e confere:

- os sete campos nas três línguas;
- os limites de cada loja (palavras-chave em bytes);
- nenhum "agência", "demonstração", "Creator" (exceto nas palavras-chave, que ninguém vê), recurso "Em breve", compra
  ou nome de plataforma;
- sem preço ou "grátis" nos campos curtos;
- palavras-chave sem espaço, sem repetição e sem repetir o nome e o subtítulo;
- a mesma estrutura nas três línguas (mesmas seções e mesmo número de itens);
- nenhum "demo" no roteiro.

Uma cópia com erros de propósito fez o teste falhar em cada regra estragada.

## Ordem de publicação

A Fase 8 não tem migração. A correção do primeiro acesso vai com o site. A ordem continua a das fases anteriores:
publicar o site, aplicar a 0146 e depois a 0147, a 0148, a 0149, a 0150, a 0151, a 0152, a 0153 e a 0154. A ficha das
lojas entra depois do site e das migrações, porque descreve o que elas trazem: aba Negociação, aprovação prévia, plano,
rotina, números e guia.

Depois da Fase 8 entrou a 0155, com a sugestão de horários da rotina da Groscove (decisão de 18/12/2026; ver
`rotina-semanal.md`). Ela vai depois da 0154, na mesma publicação.

## O que depende da Groscove

- Validar os textos da ficha nas três línguas, a categoria e as palavras-chave.
- Criar a conta de revisão com um e-mail da Groscove e aprová-la na Presidência antes do envio. Guardar a senha.
  Decidir se a revisão vê o Portal do Hero.
- Decidir as abas Social e Onda antes do envio: esconder no app, abrir, ou explicar na nota com a data.
- Fazer as capturas do §10.3 com Heros autorizados e anexar as autorizações de uso de imagem (5.2.1).
- A validação operacional do roadmap: testar os fluxos com usuários selecionados (os Creators, pelo app) e aprovar ou
  registrar pendências.
- O envio às lojas e o acompanhamento da revisão de cada uma (fora desta execução).

## Melhorias futuras

- Aviso `aria-live` na fila de aprovações de cadastro.
- Migrar os 44 specs das contas demo para as contas do seed.
- Rodar a bateria também no projeto `mobile` do Playwright e num CI (hoje o repositório não tem workflow). Hoje ela roda
  no `desktop`, com passadas em 390 px nos specs novos.
- Subir a ficha da App Store por `eas metadata:push` (EAS Metadata, `store.config.json`), gerada dos blocos do §10, em vez
  de copiar e colar no App Store Connect.
