# Publicação nas lojas — App Store e Google Play

Roteiro do app **Groscove Ultra** (`mobile/`, identificador `com.groscove.ultra`). O porquê de cada escolha
está em [`decisions/app-nas-lojas.md`](decisions/app-nas-lojas.md). Os passos marcados **(dono)**
pedem conta, pagamento ou assinatura de quem responde pela empresa; o resto é do time.

## 0. Antes de tudo (irreversível)

- [x] Identificador `com.groscove.ultra` (`mobile/app.config.ts`, `APP_ID`), decisão do responsável
  (30/10/2026). Depois do primeiro envio ele não muda em nenhuma das lojas.
- [ ] **(dono)** App **gratuito** nas duas lojas (no Google, gratuito → pago não volta).
- [ ] Domínio e marca: `EXPO_PUBLIC_WEB_URL` aponta para a web (hoje `https://ultra-hero.vercel.app`).
  O nome do app (Groscove Ultra) é o mesmo da web.

## 1. Contas

| Conta | Situação | O que fazer |
|---|---|---|
| Expo (EAS) | organização `groscove` | organização `groscove`: `cd mobile && npx eas-cli login && npx eas-cli init` (cria `@groscove/groscove-ultra`) → copie o `projectId` para `EAS_PROJECT_ID` em `mobile/app.config.ts` e commite |
| Google Play Console | organização (Quantso) | criar o app "Groscove Ultra" na mesma conta; conta de organização **não** tem a regra dos 12 testadores por 14 dias |
| Apple Developer | pessoal | **(dono)** US$ 99/ano; criar o app no App Store Connect com o bundle `com.groscove.ultra`; habilitar **Sign in with Apple** no identificador (Certificates, Identifiers & Profiles) |

## 2. Configuração do projeto EAS

```bash
cd mobile
npm ci
npx eas-cli env:set --name EXPO_PUBLIC_WEB_URL --value https://ultra-hero.vercel.app --visibility plaintext --environment production --environment preview --environment development
```

### Push (`docs/decisions/push-notifications.md`)

- [ ] **Android (FCM)**: criar projeto no Firebase com o app Android `com.groscove.ultra`, baixar o
  `google-services.json` para `mobile/` e **commitar** (não é segredo; vai no APK). Gerar a chave da
  conta de serviço do FCM v1 e subir com `npx eas-cli credentials -p android` (essa sim é segredo:
  nunca no repositório). Build de produção sem o arquivo falha de propósito (`app.config.ts`).
- [ ] **iOS (APNs)**: `npx eas-cli credentials -p ios` → "Push Notifications" → deixar o EAS gerar a
  chave `.p8` (a Apple entrega uma vez só; o EAS guarda).
- [ ] Opcional: ligar a "segurança reforçada" no projeto Expo e cadastrar `EXPO_ACCESS_TOKEN` na
  Vercel (Production), marcada como Sensitive.
- [ ] Banco: aplicar a `0054_push_notifications.sql` no projeto Supabase depois do merge
  (`node scripts/db/remote-apply.mjs`, README).
- [ ] Conferir no primeiro build, no manifest **mesclado** (`aapt dump permissions` no APK), que
  entraram só INTERNET, VIBRATE, POST_NOTIFICATIONS e as do próprio FCM: o `check:permissions` lê
  a config, não as permissões que as bibliotecas trazem no manifest delas.

Lição do Quantso: variável faltando no EAS **não quebra o build**, quebra a tela na frente do
revisor. `env:set` cria ou atualiza (o `env:create` antigo falhava se a variável já existia). `EXPO_PUBLIC_*` vai como `plaintext`, nunca
`secret` (vai no binário de qualquer jeito).

## 3. Supabase (login no app)

- [ ] **Apple**: Authentication → Providers → Apple → ligar; em **Client IDs** incluir
  `com.groscove.ultra` (login nativo por token de identidade; não precisa de Services ID nem de chave
  enquanto não houver "Entrar com Apple" na web).
- [ ] **Google**: nada novo. A volta passa por `/auth/native`, já coberto por `https://<site>/**` nas
  Redirect URLs. Se o domínio mudar, atualizar a Site URL e as Redirect URLs.

### Avisos do `npm ci` em `mobile/` (conferido em 31/10/2026)

O `npm audit` lista vulnerabilidades, quase todas moderadas, em pacotes de **ferramenta de build**
do Expo SDK 54 (`glob`, `minimatch`, `rimraf`, `image-size` do Metro, `@expo/cli`, codegen do React
Native). Eles rodam só na máquina de quem compila e no EAS, sobre os nossos próprios arquivos; não
vão para dentro do app e não recebem dado de quem usa. O conserto que o `npm audit` sugere é subir
para o Expo SDK 58 (troca de versão maior, com revalidação do app inteiro) — e o `npm audit fix`
sem `--force` instala um segundo React Native por baixo do primeiro, o que quebra o build nativo:
**não rode**. Os avisos "deprecated" (`inflight`, `glob@7`, `rimraf@3`) vêm das mesmas ferramentas.
O que foi corrigido: `vitest` 5 (o 3 tinha falhas críticas, só no ambiente de teste) e `postcss`
8.5 por `overrides` no `package.json`. Subir o SDK do Expo fica para depois da primeira publicação.

## 4. Builds

```bash
cd mobile
npm run check                                   # typecheck + testes + permissões do manifest final
npx eas-cli build --profile preview --platform android   # APK para instalar direto no aparelho
npx eas-cli build --profile production --platform all     # AAB (Play) + IPA (App Store)
```

- Credenciais: deixe o EAS gerar e guardar (keystore Android, certificados iOS). No Google, o
  **Play App Signing** guarda a chave de assinatura; o EAS guarda a de **upload**.
- O EAS recusa build com a árvore suja (`requireCommit`): build de loja sai de um commit que existe.
- O número do build é do EAS (`autoIncrement`); a versão que a pessoa vê é `version` em
  `app.config.ts`, decisão humana.
- Primeiro build: conferir que o EAS instala as dependências **em `mobile/`** (o repositório tem
  outro `package-lock.json` na raiz) e que o Metro achou `../src/lib/native-app/bridge-contract.ts`.

## 5. Teste no aparelho antes de enviar

Roteiro mínimo, nas duas plataformas, contra o endereço de produção:

- [ ] Sem sessão, abre a apresentação (`/sobre`) com "Criar conta" e "Entrar", sem "Pular e explorar". Com sessão, abre
  na Social, com ou sem portal (vale também para o build publicado, que abre em `/personalities`). A barra inferior tem
  Social, Onda e, para quem tem portal, Portal.
- [ ] Conta nova: o cadastro cai em "aguardando aprovação" (a tela tem "Excluir conta"); aprovada, "Continuar" leva ao
  primeiro acesso. A revisão das lojas usa a conta de revisão pré-aprovada (§8), nunca uma conta criada na hora.
- [ ] `/shop`, `/cart`, `/profile/plan` digitados num link voltam para a Social.
- [ ] Conteúdo bloqueado mostra o aviso **sem** botão de planos.
- [ ] Entrar com Google abre o navegador do sistema e volta logado; cancelar devolve o botão.
- [ ] (iOS) Entrar com Apple; (Android) o botão da Apple não aparece.
- [ ] Sair e entrar de novo; fechar e reabrir o app mantém a sessão.
- [ ] Foto de perfil/post: o seletor do sistema abre (câmera e galeria).
- [ ] Vídeo toca inline e em tela cheia.
- [ ] Certificado do programa (PDF) abre no iOS e baixa no Android 10+. No Android 7–9 o download
  pede uma permissão de armazenamento que o app bloqueia: conhecido, sem correção nesta versão.
- [ ] Link externo (Instagram do Hero) abre no navegador do app, não dentro da casca.
- [ ] Modo avião: aparece "Sem conexão" com "Tentar de novo".
- [ ] (Android) voltar do sistema navega no histórico antes de sair.
- [ ] Nenhum "demonstração", "simulado" ou "fictício" na tela (Hero, página do Hero, conteúdo,
  Perfil, Conta e privacidade, Notificações, Receitas); sem "Hoje" de relógio simulado.
- [ ] Nenhum "agência" na tela: o perfil se chama Indústria (roadmap v2, item 17).
- [ ] Push: favoritar um Hero pede a permissão do sistema; aceitar e publicar um post desse Hero
  (outra conta) faz o aviso chegar com o app fechado; tocar abre o post. Recusar não desfaz o favorito.
- [ ] Push: concluir um conteúdo que dá conquista com o app em segundo plano mostra o aviso; com o app
  aberto, só o aviso da tela (sem banner repetido).
- [ ] Sair da conta: o aparelho deixa de receber os avisos dela.
- [ ] Excluir conta por Perfil › Conta e privacidade (com uma conta de teste — por último).

## 6. Google Play — ficha e formulários

- **Ficha**: ícone 512 (`mobile/assets/store-icon-512.png`), feature graphic 1024×500
  (`mobile/assets/feature-graphic-1024x500.png`), capturas do app **das lojas** (sem comércio). Os
  dois arquivos são gerados da marca em `docs/brand/`: `npm run assets` em `mobile/` regenera.
  Capturas que o revisor não consegue alcançar com a conta de revisão contam como propaganda enganosa:
  a lista do §10 já está separada por conta.
- **Acesso ao app**: a conta de revisão pré-aprovada (§8), com e-mail e senha (o revisor está fora do
  Brasil; conta nova fica aguardando a aprovação e não serve). Nota em inglês (§8). Garantir que a conta
  alcança os conteúdos que as capturas mostram.
- **Exclusão de conta**: "URL de exclusão de conta" = `https://<site>/legal/account-deletion`;
  "URL de exclusão de dados" = `https://<site>/legal/privacy`. Conferir com `curl -I` que as duas
  respondem 200 **depois** do deploy (no Quantso a URL deu 404 após o merge).
- **Data Safety**: declarar o que a **web** coleta (a casca não coleta nada próprio), a partir de
  `docs/privacy-and-retention.md`: nome, e-mail, celular (opcional, só em Perfil › Conta; o cadastro não pede), foto de perfil, conteúdo gerado
  (posts, receitas, listas), atividade no app (progresso, favoritos, Heros favoritos),
  identificadores de conta e **IDs do dispositivo** (token de push, para "Funcionalidade do app").
  Operadores (Supabase, Vercel, Cloudflare Stream, Expo/FCM/APNs) não contam como "compartilhamento".
  Criptografia em trânsito: sim. Exclusão a pedido: sim.
- **Classificação etária**: público adulto (os Termos dizem 18+). **Anúncios**: não. **App de saúde**:
  responder o questionário de saúde/condicionamento (treino e nutrição), sem alegação médica.
- **Trilha**: `eas submit --profile production --platform android` envia para **teste interno** como
  rascunho (`eas.json`); promover para produção pelo Console depois do roteiro do §5.
- **Conta de serviço** para o `eas submit`: criar no Google Cloud do Play Console, dar acesso ao app,
  baixar o JSON para `mobile/play-service-account.json` (ignorado pelo git) ou subir com
  `eas credentials`. Nunca versionar.

## 7. App Store — ficha e formulários

- **Capturas**: só iPhone (`supportsTablet: false`), 6,9" (1320×2868) e 6,5" (1284×2778).
- **Privacidade (rótulos)**: os mesmos dados do Data Safety, marcados como "vinculados à pessoa",
  **sem rastreamento**. O `PrivacyInfo.xcprivacy` da casca é gerado de `ios.privacyManifests` em
  `app.config.ts` (nenhum dado coletado pela casca; motivos das APIs de sistema do React Native).
- **Criptografia de exportação**: `ITSAppUsesNonExemptEncryption = false` já vai no binário.
- **Sign-in de revisão**: a mesma conta de revisão (§8); a Apple testa a exclusão de conta (5.1.1(v)):
  peça que exclua uma conta criada por ela mesma (a tela de "aguardando aprovação" já tem "Excluir conta"),
  não a de revisão, e tenha a de revisão recuperável.
- **Direitos de imagem (5.2.1)**: anexar na nota ao revisor os contratos/autorizações de uso de nome
  e imagem dos Heros.
- `eas submit --profile production --platform ios` cai no **TestFlight**; o envio para revisão é
  pelo App Store Connect. Para o `submit` não perguntar, preencha `ascAppId` e `appleTeamId` em
  `eas.json` depois de criar o app.

## 8. Conta de revisão e nota ao revisor

As contas de demonstração saíram em 01/11/2026 e toda conta nova espera a aprovação da Presidência
(0141/0146) antes do primeiro acesso. Por isso o revisor das duas lojas precisa de uma **conta de revisão
pré-aprovada** (a confirmar pela Groscove):

- uma conta só para as lojas, criada em produção com um e-mail da Groscove e aprovada pela Presidência
  **antes** do envio; a senha fica no cofre da Groscove e vai só nos campos de acesso das lojas, nunca no
  repositório;
- perfil de público (sem portal): os portais de Marca, Indústria e Hero mostram negócios reais, e a conta de
  revisão não deve vê-los. Mostrar o Portal do Hero na revisão pediria um Hero de revisão fora do catálogo
  público; hoje a lista de Heros mostra todo Hero ativo, então isso exige decisão e ajuste antes;
- a mesma conta nas duas lojas (Play: "Acesso ao app"; App Store: "Informações de login").

Nota ao revisor (modelo, em inglês; vale para as duas lojas):

```text
Groscove Ultra connects brands, heroes (content creators) and industries (the companies that manage them) to close deals: opportunities, schedule, terms and deliverables in one place. It is also where the audience follows the heroes through content, programs and recipes.

The app requires an account. New accounts are approved by our team before first use, so please sign in with the pre-approved review account below (Sign in › email and password).

Review account: <email> / <password>

The app opens on the Social tab: the feed of the heroes' posts, with a name search and the full list of heroes at the top. With this account you can also open hero pages, content, programs and recipes (with Cook mode), and Profile (from the avatar menu). The Brand, Industry and Hero portals hold real business data and are opened only to professional accounts approved by Groscove.

There are no purchases in the app. Ultra records deal amounts for tracking only; it does not charge or move money.

Names and images of the heroes are used under license; the agreements are attached.

Account deletion: Profile › Account & privacy › Delete my account. A new account can also be deleted from the "waiting for approval" screen. Please test deletion with an account you create, so the review account stays available.
```

A **Social** abriu em 22/12/2026. A **Onda** segue com a contagem de "Em breve" até 01/01/2027 e abre desfocada para quem
não é da equipe; a Apple costuma recusar abas sem conteúdo (2.1, app completo). Recomendação: enviar a versão nova
depois que a Onda abrir com posts, ou abri-la antes; se não der, acrescentar à nota uma frase com a data de abertura.

## 9. Atualizações depois da publicação

- **Mudança na web** (quase tudo): deploy normal na Vercel; o app pega na hora, sem loja.
- **Mudança na casca** (`mobile/`): `eas update --channel production` só alcança builds com o mesmo
  fingerprint; mudou dependência nativa ou `app.config.ts` → novo build e envio às lojas.
- **Rotas novas de comércio** na web precisam entrar em `isBlockedInNativeApp`
  (`src/lib/native-app/surface.ts`) e o botão novo em `native:hidden`, senão aparecem no app.

## 10. Ficha das lojas: textos da atualização (roadmap v2, item 11)

> **Em espera (22/12/2026).** O responsável pediu 3 opções de texto para escolher. Não envie os textos abaixo: eles são
> anteriores às três abas (falam da aba Hero e da entrada no Portal) e serão trocados pela opção escolhida.

O app já está nas duas lojas; esta seção traz o que muda na ficha, igual nas duas (mesmo nome, mesma descrição,
mesmas novidades; só os campos próprios de cada loja mudam). Tudo aqui é **proposta a confirmar pela Groscove**
(textos institucionais e imagens da loja são o item 6 das dependências dela). Os textos saem da apresentação
(`messages/*/aboutClassic.json`, a página `/sobre`): quando ela mudar, revise esta ficha.
`tests/unit/store-listing.test.ts` lê os blocos `loja` abaixo e confere limites, termos e palavras proibidas.

### 10.1 O que muda em relação à ficha publicada

- **Posicionamento**: a plataforma onde marca, Hero e indústria fecham negócio, e o app onde o público
  acompanha os Heros (no lugar de "companheiro de treino, nutrição e culinária").
- **Termos**: "Hero"/"Heros" (en "hero"/"heroes" no meio da frase, como no site) e "indústria" no lugar de
  "agência" (item 17), também nas palavras-chave e nas capturas.
- **Fora da ficha**: o que ainda está "Em breve" (Social, Onda, Hoje, Colecionáveis) e o que não existe no app
  (Comprar). Sem preço, "grátis" ou "free" no nome, no subtítulo, na descrição breve e nas palavras-chave; sem
  nome de plataforma (Android, iPhone, Apple, Google) nos textos que valem para as duas lojas.
- **Quando entra**: na App Store, nome, subtítulo, descrição, palavras-chave, categoria e capturas só mudam com
  uma versão nova em revisão; o texto promocional muda a qualquer hora. No Google Play, a ficha muda sem build
  (Presença na loja › Página principal da loja) e passa pela revisão do Play; as notas vão com a versão. A abertura
  em `/entrada` (Fase 7) mudou só `mobile/src/App.tsx` (JS): se o build publicado tiver o mesmo fingerprint, ela
  chega por `eas update`; se não, vai no próximo build.

### 10.2 Categoria e classificação (a confirmar pela Groscove)

| Loja | Proposta | Por quê |
|---|---|---|
| App Store | principal **Business** (Negócios); secundária **Lifestyle** (Estilo de vida) | o roadmap põe o fechamento de negócio no centro; o lado do público (conteúdos, programas, receitas) vem em segundo |
| Google Play | **Business** | a mesma leitura; o Play aceita uma categoria só |

A classificação etária e o questionário de saúde do Play não mudam (§6): público adulto, sem alegação médica.
Se a categoria publicada hoje for Saúde e fitness, a troca muda onde o app aparece nas buscas: decisão da Groscove.

### 10.3 Capturas de tela

Mesma ordem nas duas lojas e nas três línguas, com o app na língua da ficha (o site segue a língua do aparelho).
iPhone 6,9" (1320×2868) e 6,5" (1284×2778) (§7); Android em retrato 9:16, de 1080×1920 para cima, até 8. Só Heros
com autorização de uso de nome e imagem (5.2.1) e nenhum dado pessoal de terceiros (e-mail, celular).

| # | Tela | Conta |
|---|---|---|
| 1 | Apresentação (`/sobre`): "A plataforma onde marca, Hero e indústria fecham negócio rápido." | sem sessão |
| 2 | Aba Hero: catálogo com a busca por nome | revisão |
| 3 | Página do Hero: capa, apresentação, números públicos das redes (com data) e conteúdos | revisão |
| 4 | Conteúdo de um Hero com vídeo real (nunca o player sem vídeo) | revisão |
| 5 | Programa: as etapas para seguir no seu ritmo | revisão |
| 6 | Receita com a lista de compras ou o Modo Cozinha | revisão |
| 7 | Perfil, com Avisos e Conta e privacidade | revisão |
| 8 | Portal do Hero: o início com o que precisa dele hoje | só se a Groscove abrir o Portal do Hero à revisão (§8) |

Não entram: Social, Onda e Hoje ("Em breve"), Comprar e Colecionáveis, os portais de Marca e Indústria (dados reais
de negócio) e a tela de "aguardando aprovação". O ícone 512 e a feature graphic 1024×500 (só a logomarca, sem
frase) continuam valendo (`npm run assets` em `mobile/`).

### 10.4 Campos

| Campo | App Store Connect | Google Play Console | Limite |
|---|---|---|---|
| `nome` | Nome | Título do app | 30 |
| `subtitulo` | Subtítulo | — | 30 |
| `descricao-breve` | — | Descrição breve | 80 |
| `promocional` | Texto promocional | — | 170 |
| `palavras-chave` | Palavras-chave | — (o Play busca no texto da ficha) | 100 bytes |
| `descricao` | Descrição | Descrição completa | 4000 |
| `novidades` | Novidades desta versão | Notas da versão | 500 (limite do Play; a App Store aceita 4000) |

As palavras-chave não aparecem para ninguém: usam os termos de busca do mercado (influenciadores, influencers,
creators) e não repetem palavras do nome e do subtítulo, que a App Store já indexa. Acentos contam 2 bytes.

### 10.5 Português (pt-BR)

Nome (App Store) e título (Google Play), até 30 caracteres:

```loja pt-BR nome
Groscove Ultra
```

Subtítulo (App Store), até 30:

```loja pt-BR subtitulo
Marca e Hero fecham negócio
```

Descrição breve (Google Play), até 80:

```loja pt-BR descricao-breve
Marca, Hero e indústria fecham negócio rápido, com tudo num só lugar.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja pt-BR promocional
Oportunidades, agenda, termos e entregas num só lugar, com a indústria no meio de cada negócio. E o público acompanha os Heros: conteúdos, programas e receitas.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja pt-BR palavras-chave
influenciadores,campanhas,publicidade,parcerias,patrocínio,casting,agenda,receitas,programas,publi
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja pt-BR descricao
Groscove Ultra é a plataforma onde marca, Hero e indústria fecham negócio rápido: oportunidades, agenda, termos e entregas num só lugar. E é o app onde o público acompanha os Heros com conteúdos, programas e receitas.

Cada perfil vê só o que precisa. A marca não fala direto com o Hero: a indústria fica no meio e responde pelos dois lados.

PARA HEROS
• Portal do Hero: um início com o que precisa de você hoje, tarefas e avisos.
• Oportunidades: propostas das marcas, trazidas pela indústria, para aceitar ou recusar.
• Agenda: ações, prazos e disponibilidade, com link para o calendário do celular.
• Página pública com capa, apresentação, conteúdos e os números públicos das suas redes.
• Guia de publicidade com as regras para conteúdo patrocinado.

PARA MARCAS
• Catálogo de Heros: busque por segmento, compare lado a lado e guarde sua pré-seleção.
• Campanhas: cada entrega por etapa, do pedido à aprovação, numa tela só.
• Negociação: valor, condição de pagamento e prazo registrados em cada negócio.
• Relatório da campanha e biblioteca com os conteúdos aprovados.

PARA A INDÚSTRIA
• Casting: perfis dos Heros com media kit, redes, documentos, disponibilidade e histórico.
• Negócios: do pedido ao fechamento, com termos, conversa, tarefas e entregas.
• Plano de projetos com prioridades, prazos, responsáveis, comentários e anexos.
• Aprovação prévia, se a indústria quiser: propostas, materiais e contratos são aprovados antes de seguir para a marca.
• Agenda central com a rotina semanal da equipe.

PARA O PÚBLICO
• Conteúdos dos Heros: vídeos, posts e artigos organizados por tema.
• Programas para seguir no seu ritmo, do começo ao fim.
• Receitas com lista de compras e Modo Cozinha.

SUA CONTA
• Escolha o seu perfil ao criar a conta: Hero, Marca, Indústria ou só usar o app. Cada conta nova é aprovada pela equipe Groscove antes do primeiro acesso.
• Usar o app é gratuito: não há plano nem assinatura. O Ultra registra valores de negócios para controle, sem cobrar nem movimentar dinheiro.
• Avisos no app e no celular, e exclusão da conta quando quiser, em Perfil › Conta e privacidade.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja pt-BR novidades
• Depois de entrar, o app abre no seu Portal ou, sem portal, na aba Hero.
• Aba Negociação no negócio: valor, condição de pagamento e prazo, com histórico.
• Aprovação prévia de propostas, materiais e contratos, com avisos no app.
• Plano de projetos com prioridades por cor, prazos, comentários e anexos.
• Rotina semanal na agenda da indústria.
• Busca por nome na aba Hero e números públicos das redes na página do Hero.
• Guia de publicidade para Heros e indústria.
```

### 10.6 Inglês (en)

Nome (App Store) e título (Google Play), até 30 caracteres:

```loja en nome
Groscove Ultra
```

Subtítulo (App Store), até 30:

```loja en subtitulo
Brands and heroes close deals
```

Descrição breve (Google Play), até 80:

```loja en descricao-breve
Brands, heroes and industries close deals fast, all in one place.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja en promocional
Opportunities, schedule, terms and deliverables in one place, with the industry in the middle of every deal. Plus the heroes' content, programs and recipes.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja en palavras-chave
influencers,creators,campaigns,sponsorship,partnerships,advertising,talent,casting,schedule,recipes
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja en descricao
Groscove Ultra is the platform where brands, heroes and industries close deals fast: opportunities, schedule, terms and deliverables in one place. It is also the app where people follow the heroes through content, programs and recipes.

Each profile sees only what it needs. The brand doesn't talk to the hero directly: the industry sits in the middle and answers for both sides.

FOR HEROES
• Hero Portal: a home with what needs you today, tasks and notices.
• Opportunities: brand proposals, brought by the industry, to accept or decline.
• Schedule: actions, deadlines and availability, with a link to your phone's calendar.
• A public page with cover, introduction, content and the public numbers of your social networks.
• An advertising guide with the rules for sponsored content.

FOR BRANDS
• Hero catalog: search by segment, compare side by side and keep your shortlist.
• Campaigns: every deliverable by stage, from request to approval, on one screen.
• Negotiation: amount, payment terms and deadline recorded in each deal.
• The campaign report and the library of approved content.

FOR INDUSTRIES
• Casting: hero profiles with media kit, networks, documents, availability and history.
• Deals: from request to close, with terms, conversation, tasks and deliverables.
• Project plan with priorities, deadlines, owners, comments and attachments.
• Prior approval, if the industry wants it: proposals, materials and contracts are approved before they go to the brand.
• A central schedule with the team's weekly routine.

FOR THE AUDIENCE
• Content from the heroes: videos, posts and articles organized by topic.
• Programs to follow at your own pace, from start to finish.
• Recipes with a shopping list and Cook mode.

YOUR ACCOUNT
• Choose your profile when you sign up: Hero, Brand, Industry or just use the app. Every new account is approved by the Groscove team before first access.
• Using the app is free: there's no plan or subscription. Ultra records deal amounts for tracking, without charging or moving money.
• Notices in the app and on your phone, and account deletion whenever you want, in Profile › Account & privacy.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja en novidades
• After sign-in, the app opens on your Portal or, without one, on the Hero tab.
• Negotiation tab in each deal: amount, payment terms and deadline, with history.
• Prior approval of proposals, materials and contracts, with in-app notices.
• Project plan with color-coded priorities, deadlines, comments and attachments.
• Weekly routine in the industry schedule.
• Name search on the Hero tab and public social numbers on hero pages.
• Advertising guide for heroes and industries.
```

### 10.7 Espanhol (es)

Nome (App Store) e título (Google Play), até 30 caracteres:

```loja es nome
Groscove Ultra
```

Subtítulo (App Store), até 30:

```loja es subtitulo
Marca y Hero cierran negocios
```

Descrição breve (Google Play), até 80:

```loja es descricao-breve
Marca, Hero e industria cierran negocios rápido, todo en un solo lugar.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja es promocional
Oportunidades, agenda, términos y entregas en un solo lugar, con la industria en el medio de cada negocio. Y los contenidos, programas y recetas de los Heros.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja es palavras-chave
influencers,creadores,campañas,publicidad,patrocinio,alianzas,talentos,casting,agenda,recetas
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja es descricao
Groscove Ultra es la plataforma donde marca, Hero e industria cierran negocios rápido: oportunidades, agenda, términos y entregas en un solo lugar. Y es la app donde el público sigue a los Heros con contenidos, programas y recetas.

Cada perfil ve solo lo que necesita. La marca no habla directo con el Hero: la industria está en el medio y responde por ambos lados.

PARA HEROS
• Portal del Hero: un inicio con lo que te necesita hoy, tareas y avisos.
• Oportunidades: propuestas de las marcas, traídas por la industria, para aceptar o rechazar.
• Agenda: acciones, plazos y disponibilidad, con enlace al calendario del celular.
• Página pública con portada, presentación, contenidos y los números públicos de tus redes.
• Guía de publicidad con las reglas para contenido patrocinado.

PARA MARCAS
• Catálogo de Heros: busca por segmento, compara lado a lado y guarda tu preselección.
• Campañas: cada entrega por etapa, del pedido a la aprobación, en una sola pantalla.
• Negociación: valor, condición de pago y plazo registrados en cada negocio.
• Informe de la campaña y biblioteca con los contenidos aprobados.

PARA LA INDUSTRIA
• Casting: perfiles de los Heros con media kit, redes, documentos, disponibilidad e historial.
• Negocios: del pedido al cierre, con términos, conversación, tareas y entregas.
• Plan de proyectos con prioridades, plazos, responsables, comentarios y adjuntos.
• Aprobación previa, si la industria lo desea: propuestas, materiales y contratos se aprueban antes de llegar a la marca.
• Agenda central con la rutina semanal del equipo.

PARA EL PÚBLICO
• Contenidos de los Heros: videos, posts y artículos organizados por tema.
• Programas para seguir a tu ritmo, de principio a fin.
• Recetas con lista de compras y Modo cocina.

TU CUENTA
• Elige tu perfil al crear la cuenta: Hero, Marca, Industria o solo usar la app. Cada cuenta nueva es aprobada por el equipo de Groscove antes del primer acceso.
• Usar la app es gratis: no hay plan ni suscripción. Ultra registra los valores de negocios para control, sin cobrar ni mover dinero.
• Avisos en la app y en el celular, y eliminación de la cuenta cuando quieras, en Perfil › Cuenta y privacidad.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja es novidades
• Al entrar, la app abre en tu Portal o, sin portal, en la pestaña Hero.
• Pestaña Negociación en el negocio: valor, condición de pago y plazo, con historial.
• Aprobación previa de propuestas, materiales y contratos, con avisos en la app.
• Plan de proyectos con prioridades por color, plazos, comentarios y adjuntos.
• Rutina semanal en la agenda de la industria.
• Búsqueda por nombre en la pestaña Hero y números públicos de las redes del Hero.
• Guía de publicidad para Heros e industria.
```
