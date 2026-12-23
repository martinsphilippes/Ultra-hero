# Plano de projetos com a Belgos (Fase 1 do Roadmap Belgos + Groscove v2)

Itens A2, A3 e A4 do roadmap de 13/11/2026, executados em 17/12/2026 na branch `claude/fase-1-plano-de-projetos`.
Migração: `supabase/migrations/0147_plano_belgos_anexos.sql` (sobre a 0137, que criou o plano com 25 projetos e 30
microetapas cada). Cenários de banco: `S147` em `supabase/tests/rls_scenarios.sql`. Unitários:
`tests/unit/plano-de-projetos.test.ts`. E2E: `tests/e2e/plano-belgos.spec.ts` (Supabase local, ver
`scripts/e2e-local/README.md`).

## Decisões

**Organização parceira leve, não uma Indústria.** A Belgos entra como `group_project_partners` (nome e situação) com
as pessoas em `group_project_partner_members` (conta existente + nome que aparece no plano). Ela não vira Indústria
nem marca, não ganha perfil de negócio e não vê nada fora do plano. Motivos: o que a Belgos precisa é acompanhar e
atualizar projetos combinados com a Groscove; criar outra Indústria daria a ela módulos, equipe e dados que não são
dela. A mesma tabela serve para outras parceiras no futuro.

**Dois responsáveis na mesma linha, sem registro duplicado.** Projeto e microetapa têm o responsável Groscove
(`owner_id`) e, ao lado, a organização parceira (`partner_id`) com a pessoa de lá (`partner_owner_id`, opcional:
sem pessoa, a organização toda responde). Um projeto com a organização parceira no nível do projeto vale para todas
as microetapas. Alternativa descartada: uma linha por responsável (duplicaria a microetapa e o progresso).

**O que a parceira vê e faz** (resposta 1 da Fase 0). Vê só os projetos em que tem responsável (no projeto ou em
alguma microetapa) e, neles, a ficha e todas as microetapas, sem e-mail de ninguém da Groscove e sem comentários e
anexos marcados "só equipe Groscove". Marca a situação e a anotação do que é dela, comenta e anexa. Criar projeto,
prioridade, valor, prazo e responsáveis seguem com o Gestor+ da Groscove. Quem é da equipe Groscove não pode entrar
como parceira, e uma pessoa fica em uma organização ativa só (o lado dela no plano nunca é ambíguo).

**Cadastro pela conta que já existe.** O Adm da Groscove (ou o admin geral) adiciona a pessoa pelo e-mail de uma
conta já criada (`no_account` quando não há). Não há convite por e-mail nesta fase: o cadastro de contas e a
aprovação prévia (0141/0146) ficam como estão (D2). Tirar a pessoa corta o acesso na hora; o que ela fez fica.

**Valor e prazo na microetapa; alertas na tela.** Valor em centavos de real no projeto e na microetapa; prazo
(`due_on`) na microetapa. "Vence em até 3 dias" e "Com atraso" são calculados no fuso de São Paulo e aparecem na
lista (filtros e contadores) e na ficha (caixa "Atenção"). O sino e o push desses eventos ficam para a Fase 2 (A8).
Cores das prioridades conforme D6: urgente vermelho, importante amarelo, estrutural e circunstancial azul.

**Comentários só acrescentam.** `group_project_comments` não tem edição nem exclusão: corrigir é escrever de novo
(histórico para a Fase 2 e para auditoria). Limite de 60 comentários por hora por pessoa.

**Anexos privados, com a mesma regra no banco e no Storage.** Bucket privado `agency-docs`, caminho
`<agência>/plan/<projeto>/<arquivo>.<ext>` escolhido pelo banco. Fluxo: reservar (RPC) → o navegador envia direto ao
Storage (política `agency_docs_plan_insert`: só a própria reserva pendente, feita há menos de 1 hora) → publicar
(RPC confere que o arquivo chegou). Abrir: RPC confere quem pode ver e o servidor assina uma URL de 60 s; a política
de leitura (`agency_docs_plan_select`) repete a mesma regra (`group_project_path_readable`). PDF, imagem (JPG, PNG,
WebP) e planilha (XLSX, CSV) até 20 MB; "contrato" é um PDF marcado como tal. Remover esconde da lista e mantém o
registro. Reservas não publicadas há mais de 24 h saem pelo cron da Indústria (`cleanupPlanOrphans`). Até 10
reservas abertas por hora por pessoa.

**Tipo do arquivo normalizado no navegador.** O Storage confere o tipo da parte do arquivo no envio (o `File.type`),
não a opção `contentType`. Um `.csv` que o Windows descreve como `application/vnd.ms-excel` era recusado pelo bucket;
o envio agora vai com o tipo que o banco reservou (`guessPlanMime`).

**Portal da parceira reaproveita `/projetos`.** A pessoa da Belgos tem o portal "Projetos" com o plano em
`/projetos/plano` (lista e ficha com o lado `partner`). A aba Portal descobre a organização pela RPC
`group_project_partner_me`; com um portal só, abre direto no plano. Avisos no sino: `group_project_partner_added`
(entrou na organização) e `group_project_assigned` (da 0137), que passa a avisar também o responsável da microetapa e as
pessoas da organização parceira, cada uma com o link do seu lado (`/agencia/...` ou `/projetos/plano/...`).

**Compatibilidade com o site publicado.** As 4 RPCs da 0137 mantêm nome, assinatura e campos; só ganham campos
novos. A tela só mostra e envia valor, prazo e organização parceira quando a resposta traz o lado de quem vê
(`viewer_side`, que só existe com a 0147): o site novo funciona com o banco antigo durante a publicação.
Ordem de publicação (quando o responsável mandar): publicar o site, aplicar a 0146 (pendente em produção) e depois a
0147.

## Correções que vieram junto

- **Sino mostrando a chave do texto.** `InboxItemView` passava à tradução só 11 parâmetros fixos; 10 tipos de aviso
  que usam outros (aprovação interna, shortlist, patrocínio, resposta do Hero, plano de projetos, ata, aprovação de
  cadastro) apareciam como `inbox.kinds.<tipo>.title`. Agora vão todos os parâmetros do aviso, com os conhecidos
  vazios por padrão (`INBOX_TOKENS` e `inboxValues` em `src/lib/inbox/kinds.ts`); um teste confere que todo parâmetro
  usado nos textos está na lista.
- **Suíte de RLS em dezembro.** A S106 falhava neste mês: o tema "Natal 2026" criado pela 0102 está em vigor e entrava
  na conta do "restaurar padrão". O cenário tira esses temas do ar antes e a S108 os publica de novo; passa em
  qualquer data.
- **`router.refresh()` a mais.** A ficha do projeto (`ProjectControls`) chamava `router.refresh()` depois de ações que
  já revalidam a página (a resposta da ação traz a página nova). O segundo pedido, logo depois de outra ação, deixava
  a tela em "Carregando". Saiu, e as telas novas não usam, como já era na sala do projeto.

## Tela que não atualizava (defeito do React no Next 15.5)

No E2E, às vezes a tela não mostrava o resultado de uma ação que o banco já tinha gravado, nem trocava de página
depois de um clique, e ficava assim até a próxima atualização de estado qualquer (o sino perguntando de novo 30 s
depois, ou uma tecla). Medido com um navegador automatizado contra o Supabase local:

- anexos seguidos na mesma microetapa: 3 de 36 ficaram parados mais de 10 s; comentários também, mais raro;
- tirar o envio de dentro da transição do React não resolveu (continuou parando), então não é o jeito de chamar a ação;
- no travamento, a raiz do React tinha a faixa da transição em `pendingLanes` e `suspendedLanes`, `pingedLanes = 0` e
  nada agendado: a transição foi suspensa e o aviso de retomada nunca chegou. O pedaço do roteador do Next que
  suspende "para sempre" quando falta parte da página foi instrumentado e não participa;
- uma tecla no campo de comentário destravou a tela em ~0,2 s nas 3 vezes.

O Next 15.5.28 usa internamente o React 19.2 canary de 18/08/2025 (o `react` do `package.json` não vale para o App
Router). Atualizar o Next fica para uma decisão à parte. Contorno, pequeno e reversível:

- `src/components/ui/use-commit-nudge.ts`: depois de cada ação, o componente chama `nudge()`, que faz duas
  atualizações vazias de estado (0,3 s e 1,5 s depois). Se a tela já mudou, só ele re-renderiza; se a transição
  ficou suspensa, o React tenta de novo e conclui. Usado na conversa e nos anexos, na situação e no editor da
  microetapa, na ficha do projeto e nas organizações parceiras. Com ele: 56 de 56 anexos seguidos apareceram, o mais
  lento em 1,2 s.
- `NavigationProgress` (barra fina do topo, já presente no site todo): enquanto a barra corre depois de um clique em
  link, empurra a cada 0,7 s até a tela nova chegar. Em rodadas completas do spec, um clique logo depois do login e um
  no filtro "Com atraso" ficaram parados uma vez cada; isolado, sem o empurrão, não reproduziu (0 de 100 cliques). É
  prevenção pelo mesmo mecanismo comprovado nas ações.
- **Desde 23/12/2026, no `Spinner`:** o mesmo defeito apareceu na tela de Aprovações (13 de 128 recusas ficaram paradas; com a
  correção, nenhuma de 128, a mais lenta em 0,95 s).
  Todo indicador de carregamento passou a empurrar a cada 0,7 s, então botão com `loading` e lista que carrega mais já
  nascem cobertos. O hook fica para a ação que não mostra o `Spinner`.
- O spec espera a rede assentar depois do login e espera o próprio item (arquivo, comentário) em vez do aviso.
- Resultado: com tudo isso, 5 de 5 rodadas completas do spec passaram, cada uma com o banco recriado do zero.

A sala do projeto (`RoomThread`) e outras telas que fazem várias ações seguidas usam o mesmo padrão e provavelmente
têm o mesmo sintoma; ficaram fora desta fase. Tirar o contorno quando o Next trouxer um React que não perca o aviso
(conferir rodando `scripts/e2e-local` com o spec do plano).

## Ambiente de teste local

`scripts/e2e-local/` sobe Postgres do sistema + PostgREST + Supabase Auth (binários oficiais, SHA-256 conferido) +
um portão Node que faz o papel do Kong e do Storage, sem Docker. Motivo: o spec grava no banco e depende da 0147,
que não está em produção, e o banco local é recriado com todas as migrações em ~15 s. As políticas do Storage rodam
de verdade (o portão grava e lê pelo banco com o papel e as claims de quem chama).
