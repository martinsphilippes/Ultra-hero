# Números públicos, CONAR e entrada (Fase 7 do Roadmap Belgos + Groscove v2)

Itens A7, A15, A16 e A17 do roadmap de 13/11/2026, mais a decisão D7 (entrada depois do login), executados em 18/12/2026
na branch `claude/fase-7-numeros-conar-e-entrada` (sai da branch da Fase 6). Migração:
`supabase/migrations/0154_numeros_publicos_e_seguir.sql`. Cenários de banco: `S154` em `supabase/tests/rls_scenarios.sql`.
Unitários: `tests/unit/numeros-conar-entrada.test.ts` e `tests/unit/hero-campaign.test.ts`. E2E:
`tests/e2e/numeros-conar-entrada.spec.ts` e `tests/e2e/profile-signup.spec.ts` (Supabase local, ver
`scripts/e2e-local/README.md`).

## O que o roadmap pede e o que foi decidido

| Item | Pedido | Decisão |
| --- | --- | --- |
| A15 | "Números públicos das páginas (TikTok, YouTube, Spotify etc.) no template", com coleta por portal ou API | **D12**: YouTube, Instagram, TikTok e Spotify, sem serviço pago. O que não vier de API oficial, a equipe preenche à mão, com data e origem. |
| A7 | "Definir Portal como ponto de entrada; […] permitir busca de Creator pelo nome; corrigir o comportamento de seguir o próprio perfil." | **D7**: depois do login, o Portal para quem tem portal e a aba Hero para os demais. Busca por nome na aba Hero (resposta 5 da Fase 0). Ninguém segue a própria página. |
| A16 | "Regras de publicidade, a partir do material do CONAR, na parte de Social" | **D11**: fica em Ajuda / "Como trabalhamos", visível desde já, e aparece na área Social quando ela abrir. Acesso: equipe, Indústria e Heros. |
| A17 | Trocar "agência" por "indústria" | Já estava feito nos textos (0143 e `messages/*`). A fase corrige o E2E que ainda esperava os textos antigos. |

## Números públicos (A15, D12)

### Onde moram

Nenhuma tabela nova. As contas das redes já ficavam no Casting (`talent_social_accounts`, 0065), com o número, a data
(`as_of`) e quem declarou. A 0154 acrescenta:

| Campo | Para quê |
| --- | --- |
| rede `spotify` | só nas contas do Casting; campanhas, entregas e chamadas seguem com a lista delas |
| `monthly_listeners` | ouvintes mensais, só no Spotify |
| `origin` | de onde veio o número digitado ("Perfil público", "Spotify for Artists"…), de 2 a 140 caracteres, só para a equipe |
| `metric_source` | `manual` (digitado) ou `api` (lido pela API oficial) |
| `collected_at`, `collect_error` | a última leitura automática e o motivo quando ela não trouxe o número: perfil não achado, conta que não é profissional ou contagem escondida pelo canal |

### Quem preenche

- **Indústria** (Gestor+ e ADM da plataforma), em Casting › ficha › Redes. Ao gravar um número, a origem é obrigatória:
  a tela avisa ("Informe de onde veio o número") e o banco recusa sem ela (`talent_social_save`). Gravar à mão marca o
  número como `manual` e limpa o motivo da última leitura automática.
- **Hero**, no media kit: pode declarar os números, mas o que ele declara não vai para a página pública até a equipe
  conferir. É a mesma regra de antes para o que vem do próprio Hero.

### Leitura automática

O cron diário (`/api/cron/agency`) lê os números com o service role, por duas funções internas:
`talent_social_collect_queue` monta a fila e `talent_social_collected` grava o resultado. A fila começa pelas contas
nunca lidas, depois as da página no ar declaradas pela equipe, depois as mais antigas. São até 300 contas do YouTube e
150 do Instagram por dia.

| Rede | Como | Chave |
| --- | --- | --- |
| YouTube | Data API v3 (`channels`, inscritos do canal), pelo id do canal ou pelo @ | `YOUTUBE_API_KEY` |
| Instagram | Graph API, Business Discovery (seguidores). Só contas profissionais (Business ou Creator) devolvem o número | `INSTAGRAM_GRAPH_TOKEN` e `INSTAGRAM_BUSINESS_ACCOUNT_ID` (`INSTAGRAM_GRAPH_VERSION` opcional, padrão v25.0) |
| TikTok | à mão | não há API oficial gratuita para esse número |
| Spotify | à mão | a API tirou os seguidores dos apps em modo de desenvolvimento em fevereiro de 2026, e os ouvintes mensais nunca estiveram nela |

Os detalhes da leitura:

- Sem a chave, a rodada não faz nada e registra `not_configured`.
- Um 403 do YouTube (cota do dia ou chave recusada) para a rodada, e o resto fica para o dia seguinte. Um token
  recusado no Instagram também para a rodada.
- O número lido vale como o de hoje, no fuso da Groscove (`metric_source = 'api'`, sem origem digitada).
- Quando a API não traz o número, só o motivo é guardado, e o número que havia continua.

### Na página do Hero

A seção "Nas redes" mostra só os números que a equipe confirmou:

- conta declarada pela Indústria ou criada por integração;
- página no ar, ficha ativa, com consentimento e fora do ambiente de demonstração.

A ordem é a da D12 (YouTube, Instagram, TikTok, Spotify). Cada número traz a data e a fonte ("API oficial" ou
"informado pela equipe"), e o texto da origem fica interno. O número aparece compacto ("15,3 mil"), com o número inteiro
para o leitor de tela. Os links saem com `rel="noopener noreferrer nofollow"`.

A leitura pública é uma função só do service role (`hero_public_numbers`), chamada pelo servidor do site. A lista de
funções que o visitante executa continua com 18 (S14).

## Seguir e busca (A7)

- **Seguir a própria página:** a dona ou o dono não vê o botão Seguir na própria página nem no próprio card da aba Hero,
  e o banco recusa (`hero_favorites_insert_own`). Os registros antigos saem; em 17/12/2026 não havia nenhum em produção.
- **Busca por nome na aba Hero** (`/personalities?q=`):
  - procura no nome e no endereço da página, sem diferença de acento ou maiúscula, e exige todas as palavras;
  - combina com a categoria e com o "Ver mais";
  - mostra quantos Heros achou e, sem resultado, um estado vazio com "Limpar busca".
- **Heros e Casting:** cada um mantém o seu papel. A aba Hero é a vitrine pública, com a busca nova. O Casting é o
  diretório interno da Indústria e já tinha busca por nome.

## Entrada depois do login (D7)

> **Substituída em 22/12/2026:** todos entram na Social, e a aba Hero saiu da barra. O que segue é o registro de como era;
> a regra atual está em `social-onda-portal.md`.

A página `/entrada` decide para onde a pessoa vai:

| Situação | Destino |
| --- | --- |
| tem um portal | esse portal |
| tem mais de um portal | a escolha de portais (`/portais`), a mesma regra da aba Portal |
| não tem portal, ou não entrou | a aba Hero (`/personalities`) |

Passam por ela:

- todo login sem destino pedido (`LOGIN_HOME`): senha, Apple e os links de confirmação de e-mail;
- o "/" com sessão;
- o app das lojas, cuja página inicial agora é `/entrada`.

Um destino pedido continua valendo (por exemplo, `/personalities?q=ana`). Só a aba Hero sem nada, que era o destino
padrão antigo, conta como "sem preferência" (`safeLoginNext`).

É uma página, e não uma rota de API, para o redirecionamento valer também na navegação dentro do app.

## Publicidade e CONAR (A16, D11)

### O conteúdo

A base é o guia do CONAR para publicidade por influenciadores, publicado em maio de 2026. A tela organiza em blocos:

1. **Antes de publicar:** uma lista curta para conferir.
2. **Quando é publicidade:** há marca e contrapartida. O controle editorial da marca deixou de ser exigido.
3. **As três situações:** publicidade, mensagem ativada e orgânico. O orgânico vira publicidade se a marca republicar
   ou impulsionar.
4. **Como identificar:** a ferramenta "parceria paga" da rede, ou "publicidade", "publi" ou #publi. A identificação vem
   no começo, visível sem abrir "ver mais", e o contrato diz onde ela fica.
5. **O que não basta:** "parceria" ou "em colaboração com" sozinhos; "#ad" depende do público; a identificação escondida.
6. **Casos especiais:** promoções (com a mecânica), afiliados (contam como publicidade), IA e avatares (mesmas regras),
   menores de idade (cuidado redobrado, ECA Digital, Lei 15.211/2025) e setores com regras próprias.
7. **Responsabilidade:** é dividida entre anunciante, Indústria e Hero.

A tela avisa que não substitui orientação jurídica e leva ao site oficial (https://www.conar.org.br/). Os textos estão
em pt-BR, en e es (`messages/*/adRules.json`).

### Onde aparece e quem vê

Não existe uma área "Ajuda" no app. Por isso o guia fica dentro de cada portal, com um componente só (`AdRulesGuide`),
e o texto não se repete.

| Onde | Para quem |
| --- | --- |
| Menu do portal da Indústria › "Publicidade (CONAR)" (`/agencia/publicidade`) | equipe (Presidência e ADMs) e Indústria |
| Portal do Hero › Como trabalhamos › Publicidade (`/heroi/como-trabalhamos/publicidade`) | Heros |
| Configurações › Como funciona | quem tem acesso a um dos dois acima |
| Área Social (`/inicio`): um cartão que a pessoa pode fechar | os mesmos; aparece quando a área Social abrir (hoje ela está em "Em breve") |
| Faixa da campanha no Portal do Hero: lembrete com link | Heros em campanha |

A marca e quem não tem portal não veem o guia: o endereço manda para o portal da pessoa ou para a aba Hero.

### A regra do #publi

A legenda de campanha agora começa pela identificação:

- `campaignTags` põe a tag de publicidade primeiro;
- `withCampaignTags` coloca a tag no começo do texto quando ela falta.

"#parceria" e "#ad" sozinhos deixaram de contar como identificação. Nesses casos entra "#publi". O checklist do
briefing diz "no começo, visível sem abrir ‘ver mais’".

## Textos "agência" (A17)

Não sobrou "Agência" visível. O que resta é a agência do banco, nos dados bancários, e isso fica. O E2E
`profile-signup.spec.ts` falhava desde antes da Fase 6 porque esperava os textos antigos e não conhecia o botão "Mostrar
senha". Agora ele confere "Indústria" e acha a senha pelo campo. Os modelos de e-mail do login ficam no painel do
Supabase e as fichas das lojas ficam nas lojas: não dá para conferir nenhum dos dois daqui (os textos das lojas são o
A11, na Fase 8).

## Por que assim

- **Sem tabela nova:** as contas das redes, com número e data, já existiam no Casting.
- **Origem obrigatória só para a Indústria:** a D12 pede data e origem no que a equipe digita. O que o Hero declara não
  vai a público, então não precisa da origem.
- **Leitura pública só pelo service role:** a página mostra só o que passou pela equipe, e a superfície do visitante
  não cresce.
- **Só APIs oficiais e gratuitas:** a D12 descarta serviço pago. Raspar páginas quebra e fere os termos das redes.
- **Guia num componente só, dentro dos portais:** cada público lê no lugar onde já trabalha, e o conteúdo é o mesmo
  para todos.
- **Identificação no começo:** o guia de 2026 pede a identificação visível sem abrir "ver mais", e a legenda que o app
  monta já sai certa.

## Achados

- A `YOUTUBE_API_KEY` não está na Vercel (Fase 0). Até ela entrar, nenhum número é lido automaticamente.
- Uma pessoa tem uma ficha de casting: o portal do Hero lê uma só (`my_talent_id`). Quando o login passa da ficha para
  uma página de outra pessoa, o banco revoga o consentimento e os números somem da página. Isso está certo e vem do
  gatilho `talent_login_changed`. Quando é a mesma pessoa, o caminho é `talent_page_create` (0112), que mantém tudo.
  Os E2E agora seguem essa regra: os specs que mexem na ficha do Hero de teste usam uma ficha só e uma trava no banco.
- Dois E2E antigos falham se rodarem de novo no mesmo banco sem `up.sh`:
  - `plano-belgos.spec.ts` usa o projeto 3 da carga e supõe a microetapa ainda não iniciada;
  - `importacao-plano.spec.ts` envia o segundo arquivo antes de a página ficar interativa.
  Num banco novo, toda a bateria das fases passa (35 de 35). A correção entra na Fase 8 (A10).

## Ordem de publicação

Publicar o site antes e aplicar a migração depois: 0146, 0147, 0148, 0149, 0150, 0151, 0152, 0153 e 0154, nessa ordem.
Entre a publicação e a 0154, o site novo funciona com o banco antigo:

- o editor de redes esconde Spotify, ouvintes mensais e origem (`numbersReady = false`);
- o cron registra `not_migrated`;
- a página do Hero fica sem "Nas redes";
- o botão Seguir já some da própria página (a recusa no banco vem com a 0154).

O app das lojas passa a abrir em `/entrada` só no próximo build enviado às lojas. Até lá, ele abre na aba Hero, como
antes.

## O que depende da Groscove

Decidido em 18/12/2026 ("segue o recomendado"), sem mudança no que foi feito: as redes do template são as da D12
(YouTube, Instagram, TikTok e Spotify, e as outras à mão, com data e origem); quem preenche continua sendo o Gestor+ e o
ADM; o guia do CONAR segue visível para a equipe, a Indústria e os Heros (D11).

Ainda com a Groscove (ações dela, sem código):

- **B10:** os números de cada Hero.
- **Chave do YouTube:** criar a chave da YouTube Data API v3 num projeto do Google Cloud e colocá-la na Vercel
  (`YOUTUBE_API_KEY`).
- **Instagram:** um app da Meta, uma conta profissional da Groscove ligada a ele e as chaves `INSTAGRAM_GRAPH_TOKEN` e
  `INSTAGRAM_BUSINESS_ACCOUNT_ID`.
- **B11:** validar o texto do guia do CONAR (de preferência com o jurídico) e confirmar quem vê.
- **Área Social:** a data de abertura. O cartão do guia aparece nela quando abrir.
- **B6:** confirmar o glossário e revisar os modelos de e-mail do login no painel do Supabase.

## Melhorias futuras

- Histórico dos números por rede (tendência) e aviso quando um número passar de 90 dias sem atualização.
- Ler TikTok e Spotify se as redes abrirem API oficial gratuita para esses números.
- Conferir a legenda antes de "Enviar como entrega": avisar quando a identificação não estiver no começo.
- Busca por nome também no Explorar.
