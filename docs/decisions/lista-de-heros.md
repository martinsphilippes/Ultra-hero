# Lista de Heros: todos, com Brasil e EUA, e "Heros" no lugar de "Casting"

Pedido do responsável em 23/12/2026, feito na branch `claude/gallant-allen-mokfui`. Migração:
`0158_todos_os_heros.sql`. Cenários de banco: `S158` em `supabase/tests/rls_scenarios.sql`. Unitários: `heros-todos` e
`hero-categories`. E2E: `heros-todos`, `hero-categories`, `hero-follows` e `hero-cover` (Supabase local, ver
`scripts/e2e-local/README.md`).

## O que foi pedido e o que foi decidido

| # | Pedido | Decisão |
| --- | --- | --- |
| 1 | "tem que aparecer todos os heros, igual como ja aparece na aba Casting" | Todo Hero do casting ganha página pública e entra na lista do app, com o mesmo cartão do Portal. |
| 1 | "tem que ter a divisão Brasil e EUA" | Seletor Todos, Brasil e EUA no topo da lista, com o número de cada um. |
| 2 | "na aba Casting Troca o nome de Casting para Heros" | Menu, título, abas e textos dizem "Heros". O item que já se chamava "Heros" passou a "Páginas dos Heros". |

## Por que faltavam Heros

A lista do app mostra quem tem **página pública** (`creator_profiles`); o Portal mostra quem tem **ficha**
(`talent_profiles`). A 0123 criou a página dos primeiros 260. Os 835 do Casting Fonográfico (0145) entraram só com a
ficha. Não era um filtro errado: eles não tinham página para abrir.

Em produção, a lista passa de 270 para **1.105 Heros** (349 do Brasil e 756 dos EUA): os 1.095 ativos do casting e 10
que se cadastraram sozinhos. O casting tem 1.096 fichas; a arquivada fica de fora.

## Lista do app (`/personalities`)

- **Cartão:** o mesmo componente do Portal (`CastingCard`), com Seguir no lugar dos dados de gestão. Sem o selo azul de
  verificado: estar no casting não quer dizer que a pessoa confirmou o perfil.
- **País:** `creator_profiles.country` é uma cópia do país da ficha, mantida por gatilho. A lista pública não lê a ficha,
  que é interna. Página de quem está fora do casting nasce no Brasil.
- **Busca:** olha os dois países, sem acento, e o seletor mostra quantos resultados há em cada um. Quem começa com o que
  foi digitado vem primeiro.
- **Categorias:** os chips só aparecem quando alguma categoria tem Hero. Hoje nenhuma tem em produção, e o chip "Todos"
  sozinho parecia um filtro quebrado.
- **Rolagem:** 24 Heros por vez, e o resto chega sozinho. Quem abre um Hero e volta encontra a lista no mesmo ponto.
- **Banco:** `heroes_directory` filtra, conta e devolve só o bloco pedido. É `SECURITY INVOKER`: a RLS continua decidindo
  o que cada pessoa vê, inclusive os bloqueios.

## Portal

- **Menu:** "Heros" (a lista com as fichas) vem primeiro; "Páginas dos Heros" (as páginas que a equipe administra) logo
  abaixo. O endereço continua `/agencia/casting`, para não quebrar links e avisos já enviados.
- **Abas da tela:** Meus Heros, Outras indústrias e Pedidos.
- **Documentos antigos:** os registros anteriores desta pasta dizem "Casting" para a mesma tela. Eles ficam como estavam.
- **Aviso de quem está sem página:** o Gestor e o Adm veem quantos Heros da lista não aparecem no app, com "Ver quem
  falta". Criar a página continua sendo um botão na ficha.
- **Novo Hero:** a página pública já vem marcada. Quem ainda não pode ser publicado, a equipe desmarca.
- **Próxima importação:** chama `casting_publish_pages` no fim, e ninguém fica para trás de novo.

## Listas que parariam em mil

A API do banco devolve no máximo 1.000 linhas por consulta. Com 1.105 páginas, telas que liam "todos os Heros" passariam
a esconder os últimos, sem avisar.

| Tela | Como ficou |
| --- | --- |
| Páginas dos Heros | 24 por página, com busca |
| Heros do admin | 50 por página, com busca e situação |
| "Publicar como hero" (admin) | mostra 30 e busca pelo nome |
| Seletores de Hero (conteúdo, programas, vínculos, colecionáveis, convites, estratégias, publicar) | leitura completa, em blocos de mil (`allRows`) |
| Ligar uma página à ficha | só as páginas que ainda não têm ficha |

As buscas por nome da equipe também passaram a ignorar acento ("joao" acha "João").

## Capa do Hero

A capa (0042) só aparecia no cartão antigo da lista. Ela passou para o topo da página do Hero, só para quem enviou uma.
Os textos da tela de edição e da política de privacidade acompanham. Em produção, ninguém tinha capa em 23/12/2026.

## Páginas dos 835: o que elas têm e o que não têm

- Nome, foto, chamada e temas da ficha. Autorização de imagem **pendente**.
- A gravadora não vai para a página: é marca de terceiro, e a página não é dela.
- Quem já tem página com o mesmo nome é pulado e fica na auditoria. Ninguém é ligado pelo nome.
- Criar as páginas não manda aviso nem e-mail a ninguém.
- Para tirar do ar só estas páginas, o cabeçalho da migração traz a regra. A ficha no casting não muda.

### O risco, para o responsável decidir antes de publicar

São artistas de gravadoras, 755 deles internacionais, sem contato, contrato nem autorização de imagem registrados. Uma
página pública com foto e "Seguir" pode parecer que a pessoa faz parte do app ou é representada pela Groscove. Isso pesa
em pedido de retirada de imagem e na revisão da App Store e do Google Play.

Alternativas, se o responsável preferir:

1. Publicar agora só os 80 do Brasil (`casting_publish_pages('groscove', 'BR')`) e os demais conforme as autorizações.
2. Publicar todos e manter fora do Google as páginas sem autorização (`noindex`).

## Ordem em produção

1. Publicar o site. Sem a 0158 ele mostra a lista de antes, sem o seletor de país. Conferido no banco local.
2. Aplicar a 0158 em seguida. Ensaiada numa cópia completa do casting: 835 páginas em menos de um segundo, nenhuma pulada
   e nenhuma sem foto.

## O que depende da Groscove

- As autorizações de imagem, começando por quem vai aparecer nas capturas das lojas.
- Trocar a foto do Jonathas Groscove, o primeiro cartão da lista: a do documento traz a marca d'água da Getty Images. Já
  estava no ar antes desta mudança.
- Conferir nomes do documento das gravadoras que parecem trocados: "41" com o Instagram de Sum 41, "Joe" com o de Joe
  Rogan e "Dasha" com o de outra pessoa.
- Decidir se arquivar um Hero no Portal também tira a página dele do ar. Hoje a página continua.

## Encontrado no caminho, sem mudança aqui

- No celular, trocar de tela pelo menu do Portal com a página rolada, ou entrar com senha, abre a tela nova no meio, não no
  topo. A tela de carregamento é curta, o Next entende que o topo já está visível e não rola. Vale para telas que esta
  mudança não toca, como Marcas.
- Os botões "voltar" de um post e o de "Conteúdo não encontrado" levam à Onda, que fica fechada ao público até 01/01/2027.
