# Importação do Plano de projetos (Fase 5 do Roadmap Belgos + Groscove v2)

Item A12 e seção 3 (item 12) do roadmap de 13/11/2026, executados em 18/12/2026 na branch `claude/fase-5-importacao`
(sai da branch da Fase 4). Migração: `supabase/migrations/0152_importacao_plano.sql`. Cenários de banco: `S152` em
`supabase/tests/rls_scenarios.sql`. Unitários: `tests/unit/importacao-plano.test.ts` (regras da importação, modelo,
ações e avisos) e `tests/unit/planilha.test.ts` (leitura e escrita de planilhas). E2E: `tests/e2e/importacao-plano.spec.ts`
(Supabase local, ver `scripts/e2e-local/README.md`). Planilhas de teste: `tests/fixtures/planilhas/` (o `gerar.py` refaz).

## O que o roadmap pede

> Subir no app os projetos enviados pelo Will e o arquivo do Jon, transformando-os em projetos/tarefas (item 2) e
> anexos (item 4), sem duplicar registros. A importação deve ser fácil e intuitiva, para que os funcionários da
> Groscove consigam inserir novos dados no dia a dia, sem depender da Belgos.

Os arquivos ainda não chegaram (Pontos a confirmar, item 6). Por isso a fase entrega a ferramenta, não a carga: a
Groscove importa os arquivos quando eles existirem, e qualquer planilha nova depois deles, sem pedir nada à Belgos.

## Como cada arquivo entra

| O que chega | Por onde entra |
| --- | --- |
| Planilha de projetos (.xlsx ou .csv), uma linha por projeto | **Importar planilha** (esta fase): cada linha vira um projeto do plano |
| Projeto avulso | **Novo projeto** (esta fase), na tela do plano |
| Documento (PDF, Word, apresentação) ou planilha que não é uma lista de projetos | **Anexo** do projeto (Fase 1, `group_project_files`) |

**Linha = projeto.** Cada projeto importado nasce com o modelo padrão da 0137: 5 metas de passagem e as 30 microetapas
(5 estágios × 6), as mesmas do 4WAY e do Bob Funk. As "tarefas" do item 2 do roadmap são essas microetapas: o plano tem
uma grade fixa, e a equipe as ajusta na ficha. Importar microetapas de uma planilha fica para quando os arquivos
mostrarem que trazem tarefas (ver "O que depende da Groscove").

## O fluxo

1. **Modelo para baixar** (`/agencia/plano-de-projetos/importar/modelo?formato=xlsx|csv`), no idioma de quem baixa:
   - colunas: Nº, projeto, prioridade, categoria, nota, situação, objetivo, responsável, apoio, organização parceira,
     responsável da parceira, prazo, valor e observações;
   - no .xlsx: cabeçalho fixo, larguras, listas de escolha na prioridade e na situação, e uma aba "Instruções";
   - o .csv sai com `;` em pt-BR e es, e com `,` em en.
2. **Envio** de .xlsx ou .csv, até 5 MB e até 999 projetos. A planilha é lida no navegador, sem enviar nada antes da
   confirmação.
3. **Aba e linha do cabeçalho**: a primeira aba visível com conteúdo e a linha que parece cabeçalho são escolhidas
   sozinhas, e a pessoa pode trocar. Uma linha de título antes do cabeçalho não atrapalha.
4. **Colunas**: cada coluna recebe uma sugestão pelo nome do cabeçalho, em pt-BR, en ou es, sem diferença de acento ou
   maiúscula. A pessoa troca, junta numa observação ou ignora. Sem a coluna do nome, nada é importado e a tela avisa.
5. **Prévia**: cada linha mostra o que vai acontecer e por quê. Há filtros (todas, novas, fora e com aviso). Qualquer
   linha pode ser tirada da importação.
6. **Confirmar**: o resultado sai linha a linha, com links para os projetos criados ou que já existiam.
7. **Histórico**: quem importou, quando, quantas linhas, o que entrou e o que ficou de fora. O arquivo original fica
   para baixar.

## Nada se repete

- **Mesmo nome** = mesmo projeto, sem diferença de acento, maiúscula, pontuação ou espaços ("4WAY – Escola de Ingles" é
  "4WAY - Escola de Inglês"). A regra é uma função só no banco (`group_project_name_key`), e a tela usa a mesma regra na
  prévia. Os testes comparam as duas com as mesmas amostras.
- **Nome repetido na própria planilha**: entra a primeira linha, e as outras ficam de fora ("repetido, linha N").
- **Número já usado** por outro projeto: a linha fica de fora e diz de quem é o número. Sem número, o projeto ganha o
  próximo número livre.
- **O mesmo arquivo de novo**: o resumo do arquivo (SHA-256) acusa que ele já foi importado, quando e quantos projetos
  criou. As linhas aparecem como "já existe".
- **Nunca sobrescreve.** Um projeto que já existe fica como está. Atualizar projetos por planilha seria outra decisão,
  com o risco de apagar o que a equipe mudou na ficha.

**O banco decide, a tela só antecipa.** O servidor lê de novo o arquivo guardado no Storage, refaz a prévia com as
escolhas da pessoa (aba, cabeçalho, colunas, prioridades, linhas tiradas) e manda os projetos ao banco. O banco confere
tudo outra vez, com uma trava por Indústria (`pg_advisory_xact_lock`), de modo que duas importações ao mesmo tempo não
criam o mesmo projeto. Cada linha roda num bloco próprio: uma linha recusada não derruba as outras e volta com o motivo
(`invalid`).

## O que a tela entende sozinha e o que ela pergunta

| Campo | Entende | Quando não entende |
| --- | --- | --- |
| Prioridade | as 4 do plano (D6) e variações ("urgente", "Urgent", "estrutural"…) | **pergunta**: a pessoa diz a que nível cada valor corresponde (ex.: "Alta" → Importante) ou tira as linhas. A confirmação fica travada até decidir. |
| Prioridade vazia | — | usa o padrão que a pessoa escolher |
| Responsável e apoio (até 10) | e-mail ou nome completo de alguém da equipe; parte do nome só quando aponta uma pessoa, com aviso para conferir | aviso, e o projeto fica sem essa pessoa. Um nome que aponta duas pessoas não é atribuído. |
| Organização parceira e responsável dela | nome da organização cadastrada (Fase 1), ou a organização deduzida pelo responsável dela; e-mail ou nome da pessoa | aviso, e o projeto fica sem parceira |
| Situação | em andamento, pausado, concluído, cancelado e variações | aviso; o projeto entra Em andamento |
| Prazo | data do Excel (sistemas 1900 e 1904), DD/MM/AAAA e AAAA-MM-DD; DD/MM entra no ano atual e MM/DD/AAAA só quando o dia passa de 12, os dois com aviso | aviso; o projeto entra sem prazo |
| Valor | número, "R$ 2.500,00", "2,500.00", "50 mil", "2k" | aviso; o projeto entra sem valor |
| Nota | de 0 a 5 | aviso; o projeto entra sem nota |
| Linha de total ("Total", "Subtotal", "Total geral") | sai sozinha da importação | a pessoa pode pôr de volta |

O que não foi reconhecido não se perde: o texto da célula vai para as Observações do projeto, com o nome da coluna. A
pessoa também pode mandar uma coluna inteira para as Observações ("Juntar às Observações").

## Quem faz o quê

| Quem | Faz |
| --- | --- |
| Adm e Gestor da Groscove | importa planilhas, cria projeto pela tela, vê o histórico e baixa o original |
| Equipe da Groscove (Colaborador) | baixa o modelo; recebe o aviso dos projetos em que entrou |
| Belgos (organização parceira) | recebe o aviso se ficou responsável por um projeto importado e vê o projeto pelas regras da Fase 1 |
| Outra Indústria, Marca, Hero e quem é de fora | nada: a página manda para fora e o modelo responde 404 |

Criar projeto, prioridade, valor, prazo e responsáveis continuam com o Gestor+ da Groscove (resposta 1 da Fase 0). A
importação segue a mesma regra (`group_project_can_edit`).

## Avisos

**Um aviso por pessoa e por importação**, com a contagem: "Você entrou em 3 projetos importados. Planilha X.". O tipo
`group_project_imported` vai para o sino, com push de trabalho e sem e-mail. Quem importou não recebe aviso.

Durante a importação, os avisos de "você é responsável" de cada projeto ficam calados (`app.group_project_quiet`, da
0148), para não chegar uma enxurrada de avisos. Fora da importação, a ficha volta a avisar como antes.

## O arquivo original

- Fica no bucket privado `agency-docs`, em `<agência>/plan-imports/<importação>.(xlsx|csv)`.
- O navegador envia o arquivo direto para uma **reserva**: um caminho escolhido pelo banco, só de quem reservou e válido
  por 1 hora. Cada conta tem no máximo 10 reservas abertas por hora.
- Depois de aplicada, só o Gestor+ baixa, por link assinado de 60 segundos e com o nome original.
- O cron diário da Indústria apaga as reservas não aplicadas há mais de 24 horas: primeiro no Storage, depois a linha.
- O projeto guarda de onde veio (`import_id` e `import_row`). Se a importação sumir, o projeto fica.

## Ler .xlsx sem biblioteca de planilha

O .xlsx é um zip de XMLs. A leitura e a escrita são nossas (`src/lib/spreadsheet/`), com `fflate` (0.8.3, versão
exata) só para o zip.

| Alternativa | Por que não |
| --- | --- |
| SheetJS (`xlsx` do npm) | a versão do npm está parada com vulnerabilidades conhecidas; a corrigida só sai do site da própria empresa |
| `read-excel-file` | só lê; o modelo para baixar precisaria de outra biblioteca |
| `exceljs` | pesada para o navegador e com dependências antigas |

O que a leitura cobre:

- textos compartilhados e textos dentro da célula;
- números, datas pelo formato da célula (sistemas 1900 e 1904) e o valor já calculado das fórmulas;
- abas ocultas (marcadas na escolha da aba);
- CSV em UTF-8 (com ou sem BOM), UTF-16 e Windows-1252, separado por `;`, `,` ou tabulação.

As planilhas de teste (`tests/fixtures/planilhas/`) foram geradas pelo openpyxl e salvas de novo pelo LibreOffice, com
título antes do cabeçalho, datas, aba oculta e linha de total com fórmula.

Os limites protegem o navegador e o servidor:

- arquivo de até 5 MB;
- zip com até 32 MB por arquivo interno e 64 MB no total (contra zip bomb);
- até 5.000 linhas com conteúdo e 100 colunas lidas por aba;
- até 999 projetos por importação.

O `.xls` antigo e o `.ods` são recusados com a dica de salvar como .xlsx.

O `parseCsvRecords` do calendário ganhou duas opções (manter linhas vazias e aceitar tabulação). O padrão não mudou: o
ImportWizard do calendário lê como antes, e há teste para isso.

## Projeto novo pela tela

O botão **Novo projeto** fica no Plano de projetos, só para o Gestor+. Ele pede:

- nome e prioridade (obrigatórios);
- Nº, prazo, categoria e responsável (opcionais).

Valem as mesmas regras da importação: nome igual não se repete, número usado é recusado e, sem número, o projeto pega o
próximo livre. O projeto nasce com o modelo padrão e abre na ficha. Ali avisa o responsável, como a ficha já fazia.

## Achados

- **Nome parcial atribuía a pessoa errada.** "Ana" casava em silêncio com o e-mail ana@, mesmo havendo "Ana Paula" na
  equipe. Agora um nome que aponta mais de uma pessoa fica sem atribuição, com aviso.
- **Linhas vazias contavam no limite.** O corte de 5.000 linhas contava linhas em branco. Agora conta só as linhas com
  conteúdo.
- **As escolhas podiam passar do limite do banco.** As escolhas da importação (colunas, prioridades, linhas tiradas)
  ficam guardadas para o histórico, e o banco aceita até 20.000 bytes. Uma planilha muito larga passaria disso. Agora o
  servidor encurta o que é menos útil antes de enviar.
- **A linha tirada da importação ficava sem contraste.** Ela usava transparência. O axe (WCAG 2 AA) apontou, e agora ela
  aparece com borda tracejada.
- **Um erro passageiro aparecia como "sem permissão".** Agora só a recusa do banco mostra "sem permissão"; o resto
  mostra "ainda não disponível".
- **O Storage local de teste ignorava o `?download`.** Ele não mandava o arquivo com o nome original, como o Storage de
  verdade faz. O `scripts/e2e-local/gateway.mjs` agora segue o Storage.

## Ordem de publicação

O site sai antes da migração. Sem a 0152:

- o Plano de projetos não mostra "Importar planilha" nem "Novo projeto";
- a página de importação mostra "ainda não disponível";
- o passo de limpeza no cron pula com `not_migrated`;
- o resto do plano segue igual: as funções da ficha mantêm nome e assinatura.

Ordem quando autorizado: publicar o site e aplicar a 0146 (ainda não aplicada), a 0147, a 0148, a 0149, a 0150, a 0151
e a 0152.

## O que depende da Groscove

Decidido em 18/12/2026 ("faz o recomendado"), sem mudança no que foi feito:

- **Só projetos.** As microetapas continuam pela ficha do projeto. Se os arquivos trouxerem tarefas por projeto, a
  importação ganha um segundo passo para elas (melhoria futura).
- **O arquivo do Jon:** planilha de projetos entra pela importação; documento entra como anexo do projeto.
- **Só o Gestor+ importa**, como criar projeto. A equipe sem cargo de Gestor baixa o modelo e preenche.
- **Prioridade fora dos 4 níveis:** a tela continua perguntando a cada importação. "Alta" pode ser urgente ou
  importante: uma regra automática erraria em silêncio, e a pergunta aparece uma vez por valor, não por linha. As
  escolhas de cada importação já ficam guardadas (`settings.priority_map`), então lembrar a última resposta da Indústria
  não precisa de tabela nova (ver "Melhorias futuras").

Ainda com a Groscove:

- Enviar os projetos do Will e o arquivo do Jon (Pontos a confirmar, item 6). Até lá, a carga não foi feita.

## Melhorias futuras

- Lembrar as escolhas por formato de planilha: um arquivo com as mesmas colunas já vem mapeado. A prioridade fora dos 4
  níveis viria preenchida com a última resposta da Indústria (lida de `settings.priority_map` das importações feitas),
  ainda com a opção de trocar.
- Atualizar projetos existentes por planilha, com prévia do que muda, campo a campo, e confirmação.
- Importar microetapas (projeto, estágio, microetapa, responsável e prazo) e comentários.
- Leitura assistida por IA de arquivos sem formato de tabela (PDF, e-mail, apresentação), que viram uma prévia para a
  equipe conferir.
- Exportar o plano no mesmo formato do modelo, para editar fora e importar de volta.
