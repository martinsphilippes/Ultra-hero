# Três abas, publicação pela equipe e cadastro sem perfil duplicado

Pedido do responsável em 22/12/2026, feito na branch `claude/gallant-allen-mokfui`. Migrações:
`0156_publicacao_groscove.sql` e `0157_cadastro_continua_perfil.sql`. Cenários de banco: `S156` e `S157` em
`supabase/tests/rls_scenarios.sql`. Unitários: `nav`, `institucional`, `publicar-groscove` e `cadastro-continua-perfil`.
E2E: `navegacao-perfis`, `numeros-conar-entrada`, `publicar-groscove` e `cadastro-continua-perfil` (Supabase local, ver
`scripts/e2e-local/README.md`).

## O que foi pedido e o que foi decidido

| # | Pedido | Decisão |
| --- | --- | --- |
| 1 | "Tirar a aba hero […] a aba social sirva para tb achar os heroes […] Quando entra vai abrir social" | Só Social, Onda e, para quem tem, Portal. A Social tem a busca de Heros no topo. Todo login abre nela. Substitui a D7. |
| 2 | "A de Social liberada […] Groscove publica td […] todos os usuários que forem groscove" | A Social sai do "Em breve". Toda a equipe da Groscove publica: na Onda, como Groscove; na Social, em nome dos Heros. |
| 3 | "cadastrar com seu email proprio […] tem que ser associado ao perfil dele, pra nao [d]uplicar" | O e-mail próprio já era aceito. Quem aprova vê o perfil que já existe e liga a conta a ele. |
| 4 | "Melhorar os copys de onde baixa o app […] sugira 3 para poder avaliar" | Das 3 opções, vai a 3, "As três abas" (23/12/2026). Os textos estão em `docs/lojas.md` §10, para enviar a partir de 01/01/2027. |

## Abas e entrada

- **Barra:** Social (`/inicio`), Onda (`/explore`) e Portal. A aba Portal só aparece para quem tem portal: com um só, abre
  direto nele; com mais de um, abre a escolha (`/portais`).
- **Perfil e Comprar** saíram da barra e ficam no menu do avatar. Os endereços são os mesmos.
- **Achar Heros:** o topo da Social tem a busca por nome, uma fileira de Heros com foto e "Ver todos". A busca abre a
  lista completa (`/personalities?q=`), que já tinha categorias e "Ver mais": não há uma segunda busca para manter.
- **Entrada:** `/entrada` leva todos à Social. Um destino pedido continua valendo.
- **Portal de outro perfil** (link encaminhado, endereço digitado): a pessoa vai ao próprio portal; sem portal, à Social.
  É o caso de alguém da Belgos que recebe o endereço do plano de projetos da Groscove.
- **App publicado nas lojas:** ele abre em `/personalities`. O middleware reconhece essa abertura e leva à Social, sem
  precisar de versão nova.
- **Ordem do feed:** do mais novo para o mais antigo. Antes ele era embaralhado todo dia, e um post novo podia sumir no
  meio dos antigos.

## Social e Onda

| | Social | Onda |
| --- | --- | --- |
| O que entra | o que os Heros publicam, ou a equipe em nome deles | o que a Groscove publica como ela mesma |
| Quem publica | o próprio Hero e a equipe da Indústria dele | a equipe da Groscove |
| Quando abre | já | 01/01/2027, com a loja; a equipe da Groscove entra antes, para publicar e conferir |

- **Página da casa:** a Groscove ganha uma página própria (`creator_profiles.house_agency_id`, endereço `groscove`).
  Ela aproveita post, foto, vídeo, curtida, comentário e denúncia. Não é um Hero: não aparece nas buscas, não liga a
  ficha do casting e não pode ter dono.
- **Dois níveis de "agir em nome de":** administrar a página (foto, capa, dados) continua com Gestor, Adm e admin da
  plataforma; publicar passa a valer também para o Colaborador.
- **Chave por Indústria** (`agencies.team_can_publish`, em Configurações): nasce ligada para a Groscove. O Adm desliga
  quando quiser voltar a só Gestor e Adm ("inicialmente", no pedido).
- **Tela Publicar** (`/agencia/publicar`): escolher a página, publicar, continuar um rascunho e ver o que a equipe
  publicou. A Social e a Onda têm um botão que leva direto a ela.
- **Quem publicou fica gravado pelo banco**, não pela tela, e pode tirar o próprio post do ar, com motivo.
- **Página trocada em outra aba:** a tela compara a página aberta com a escolhida e para antes de publicar no nome errado.
- **Hero sem autorização de imagem:** a tela avisa a equipe antes de publicar. O aviso não impede.

## Cadastro continua o perfil

### Como era

A 0126 perguntava "É você?" no primeiro acesso, mas procurava só pelo nome civil. Um famoso cadastrado com o nome de
batismo não era achado e criava uma segunda página. Quem aprovava a conta não via que o perfil já existia, e o pedido
"Sou eu" ficava em outra tela.

### Como fica

1. A pessoa se cadastra com o próprio e-mail e pode dizer o **nome artístico** (no cadastro ou na tela de espera).
2. Em **Aprovações**, cada pedido mostra os perfis que podem ser dela: mesmo e-mail do casting, mesmo nome ou nome
   parecido. Também dá para procurar pelo nome.
3. **"Aprovar e ligar a este perfil"** aprova, liga a conta e encerra o passo a passo. A pessoa entra já no perfil dela.
4. Se ninguém percebeu na aprovação, a criação do Hero com um nome que já existe pergunta **"É você?"**. O "Sou eu" vira um
   pedido em **Aprovações › Perfis**, com aviso no sino de quem aprova. Enquanto espera, a pessoa usa a Social.
5. A aba **Perfis** lista também as contas já aprovadas que parecem repetidas.
6. **Desfazer** (em Decididos, com motivo): a conta sai do perfil na hora.

### Casos especiais

| Caso | O que acontece |
| --- | --- |
| Ficha do casting sem página | a conta é ligada à ficha; a página nasce quando a pessoa criar |
| A conta já tinha criado a própria página | fica a da Groscove; a repetida sai do ar e os seguidores passam. Ficha sem página fica com a página da pessoa |
| A página repetida tem post publicado | a ligação é recusada, com a explicação: alguém decide antes o que fazer com os posts |
| O perfil já tem conta | a tela avisa que pode ser um segundo cadastro e não deixa ligar |
| É outra pessoa com o mesmo nome | "Não é a mesma pessoa" tira o par da lista; a pessoa confirma e cria a página dela |
| Outra pessoa decidiu enquanto a tela estava aberta | a ligação é recusada e a tela pede para conferir de novo |
| Conta da equipe da Groscove | não entra na comparação: decisão manual |

### Regras que não mudam

- **Nada é ligado sozinho.** Nome igual não prova quem é a pessoa, e o perfil dá acesso a propostas, valores e documentos.
  A tela lembra isso na confirmação e avisa quando o e-mail da conta não foi comprovado.
- Quem decide é quem já aprova cadastros (Presidência e ADMs). O e-mail de quem pede aparece inteiro, como já era. O do
  casting e o da conta que já é dona do perfil aparecem mascarados.
- A regra de e-mail por perfil (D8) não mudou: Heros, marcas e público entram com qualquer e-mail; a equipe da Groscove e a
  Indústria, com o da Groscove.

## Decisões de 23/12/2026

O responsável autorizou a publicação e ficou com o recomendado:

- **Textos das lojas:** opção 3, "As três abas". Como o texto cita a Onda, ele só vai às lojas quando ela abrir.
- **Quem aprova cadastros:** continuam as 10 pessoas de hoje (Presidência e ADMs), entre elas Jon e Will. Só com os dois, a
  fila pararia quando ambos estivessem fora. Cada decisão guarda quem decidiu.
- **Onda:** abre ao público em 01/01/2027, com a loja. A equipe já entra antes, para publicar e conferir.

## Ordem em produção

1. Publicar o site. Ele tolera o banco sem as duas migrações: o admin da plataforma segue publicando em nome dos Heros, e o
   que depende delas (a equipe publicar, a página da casa na Onda e ligar contas) só funciona depois.
2. Aplicar logo em seguida a 0156 e depois a 0157.

Conferido em 23/12/2026 com o banco local parado na 0155: 212 telas abertas por perfil no site publicado e no novo. As
diferenças foram só as pedidas (a entrada na Social e a tela Publicar). Cadastro, aprovação e navegação também passaram.

## O que depende da Groscove

- Enviar os textos e as capturas novas às lojas a partir de 01/01/2027 (`docs/lojas.md` §10), conferindo antes o inglês e o
  espanhol.
- Publicar na Onda antes de 01/01/2027, para ela não abrir vazia, e os primeiros posts reais na Social.
- Resolver o perfil "Jonathas Groscove", que tem duas páginas no ar.
- Autorizações de imagem dos Heros em nome de quem a equipe vai publicar.
