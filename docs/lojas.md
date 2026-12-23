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

A frase sobre nome e imagem dos Heros só pode ir se for verdade: as autorizações precisam existir e seguir anexas.

A **Social** abriu em 23/12/2026. A **Onda** segue com a contagem de "Em breve" até 01/01/2027 e abre desfocada para quem
não é da equipe; a Apple costuma recusar abas sem conteúdo (2.1, app completo). Recomendação: enviar a versão nova
depois que a Onda abrir com posts, ou abri-la antes; se não der, acrescentar à nota uma frase com a data de abertura.

## 9. Atualizações depois da publicação

- **Mudança na web** (quase tudo): deploy normal na Vercel; o app pega na hora, sem loja.
- **Mudança na casca** (`mobile/`): `eas update --channel production` só alcança builds com o mesmo
  fingerprint; mudou dependência nativa ou `app.config.ts` → novo build e envio às lojas.
- **Rotas novas de comércio** na web precisam entrar em `isBlockedInNativeApp`
  (`src/lib/native-app/surface.ts`) e o botão novo em `native:hidden`, senão aparecem no app.

## 10. Ficha das lojas: textos da atualização (opção 3, "As três abas")

> **Só enviar a partir de 01/01/2027.** O texto cita a Onda, que abre ao público nessa data. As capturas publicadas hoje
> mostram as abas antigas e os posts de teste: troque as imagens junto (10.3).

O responsável recebeu três opções em 22/12/2026 (para o público, para negócios, as três abas) e ficou com a recomendada, a
3, em 23/12/2026. Em português, o **subtítulo**, a **descrição breve** e a **descrição** são o texto escolhido, palavra por
palavra. O texto promocional, as palavras-chave, as novidades e as versões em inglês e espanhol foram escritos a partir
dele: a Groscove confere antes de enviar.

A ficha é igual nas duas lojas (mesmo nome, mesma descrição, mesmas novidades; só os campos próprios de cada uma mudam).
Quando as abas do app mudarem, revise esta ficha. `tests/unit/store-listing.test.ts` lê os blocos `loja` abaixo e confere
limites, nomes das abas, termos e palavras proibidas.

### 10.1 O que muda em relação à ficha publicada

- **Posicionamento**: o app inteiro, aba por aba (Social, Onda e Portal), no lugar de "treino, alimentação e rotina de
  heróis do esporte".
- **Termos**: "Hero"/"Heros" (en "hero"/"heroes" no meio da frase, como no site), nunca "heróis" nem "agência".
- **Fora da ficha**: o que ainda está "Em breve" (Hoje, Colecionáveis) e o que não existe no app (Comprar). Sem preço,
  "grátis" ou "free" no nome, no subtítulo, na descrição breve e nas palavras-chave; sem nome de plataforma (Android,
  iPhone, Apple, Google) nos textos que valem para as duas lojas.
- **Quando entra**: na App Store, nome, subtítulo, descrição, palavras-chave, categoria e capturas só mudam com
  uma versão nova em revisão; o texto promocional muda a qualquer hora. No Google Play, a ficha muda sem build
  (Presença na loja › Página principal da loja) e passa pela revisão do Play; as notas vão com a versão. O build publicado
  não precisa mudar para o app abrir na Social: o site reconhece a abertura antiga e leva para lá.

### 10.2 Categoria e classificação (a confirmar pela Groscove)

| Loja | Proposta | Por quê |
|---|---|---|
| App Store | principal **Lifestyle** (Estilo de vida), como hoje; secundária **Business** (Negócios), no lugar de Saúde e fitness | o app abre na Social, que é do público; o Portal, de quem trabalha com a Groscove, vem em segundo |
| Google Play | **Lifestyle**, como hoje | o Play aceita uma categoria só |

O app segue para maiores de 18 anos e sem alegação médica (§6). Com a Social aberta, confira nos questionários das duas
lojas as respostas sobre conteúdo publicado por usuários, comentários, denúncia e bloqueio.

### 10.3 Capturas de tela

Mesma ordem nas duas lojas e nas três línguas, com o app na língua da ficha (o site segue a língua do aparelho).
iPhone 6,9" (1320×2868) e 6,5" (1284×2778) (§7); Android em retrato 9:16, de 1080×1920 para cima, até 8. Só Heros
com autorização de uso de nome e imagem (5.2.1), só posts reais e nenhum dado pessoal de terceiros (e-mail, celular).

| # | Tela | Conta |
|---|---|---|
| 1 | Social: a busca, a fileira de Heros e um post real | revisão |
| 2 | Página do Hero: capa, apresentação e posts | revisão |
| 3 | Um post com foto ou vídeo real (nunca o player sem vídeo) | revisão |
| 4 | Todos os Heros, com a busca por nome e as categorias | revisão |
| 5 | Onda, com posts da Groscove | revisão, depois de 01/01/2027 |
| 6 | Portal do Hero: o início com o que precisa dele hoje | só se a Groscove abrir o Portal do Hero à revisão (§8) |

Não entram: Hoje e Colecionáveis ("Em breve"), Comprar, os portais de Marca e Indústria (dados reais de negócio) e a tela de
"aguardando aprovação". O ícone 512 e a feature graphic 1024×500 (só a logomarca, sem frase) continuam valendo
(`npm run assets` em `mobile/`).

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
Heros, novidades e negócios
```

Descrição breve (Google Play), até 80:

```loja pt-BR descricao-breve
Acompanhe seus Heros, veja as novidades e feche campanhas num só lugar.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja pt-BR promocional
Na Social, o que os seus Heros publicam. Na Onda, as novidades da Groscove. No Portal, propostas, agenda e campanhas num só lugar.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja pt-BR palavras-chave
influenciadores,artistas,atletas,famosos,campanhas,publicidade,marcas,patrocínio,casting,agenda
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja pt-BR descricao
Heros, novidades e negócios no mesmo app.

Social: fotos e vídeos de artistas, atletas e personalidades; siga quem você admira e encontre qualquer Hero pelo nome.

Onda: o que a Groscove publica, de novidades a bastidores de campanhas.

Portal: para quem trabalha com a gente. O Hero recebe propostas e acompanha agenda e entregas; a marca pede campanhas, escolhe Heros e aprova os conteúdos.

Crie sua conta com o seu e-mail; a nossa equipe aprova cada cadastro. Denuncie ou bloqueie o que você não quer ver e exclua sua conta quando quiser, pelo próprio app.

Grátis. Para maiores de 18 anos.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja pt-BR novidades
• Três abas: Social, Onda e Portal. O app abre na Social.
• Social: fotos e vídeos dos Heros, com a busca por nome no topo.
• Onda: o que a Groscove publica.
• Cadastro com o seu e-mail. Se a Groscove já criou o seu perfil, ligamos a sua conta a ele.
• Portal: negociação, aprovação prévia, plano de projetos e rotina da semana.
```

### 10.6 Inglês (en)

Nome (App Store) e título (Google Play), até 30 caracteres:

```loja en nome
Groscove Ultra
```

Subtítulo (App Store), até 30:

```loja en subtitulo
Heroes, news and business
```

Descrição breve (Google Play), até 80:

```loja en descricao-breve
Follow your heroes, see what's new and close campaigns in one place.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja en promocional
In Social, what your heroes post. In Onda, news from Groscove. In the Portal, proposals, schedule and campaigns in one place.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja en palavras-chave
influencers,creators,artists,athletes,celebrities,campaigns,brands,sponsorship,casting,schedule
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja en descricao
Heroes, news and business in the same app.

Social: photos and videos from artists, athletes and public figures; follow the people you admire and find any hero by name.

Onda: what Groscove publishes, from news to what happens behind the scenes of campaigns.

Portal: for those who work with us. Heroes receive proposals and keep track of their schedule and deliverables; brands request campaigns, choose heroes and approve the content.

Create your account with your own email; our team approves every sign-up. Report or block what you don't want to see, and delete your account whenever you want, right in the app.

Free. For people aged 18 and over.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja en novidades
• Three tabs: Social, Onda and Portal. The app opens on Social.
• Social: photos and videos from the heroes, with name search at the top.
• Onda: what Groscove publishes.
• Sign up with your own email. If Groscove already created your profile, we link your account to it.
• Portal: negotiation, prior approval, project plan and the weekly routine.
```

### 10.7 Espanhol (es)

Nome (App Store) e título (Google Play), até 30 caracteres:

```loja es nome
Groscove Ultra
```

Subtítulo (App Store), até 30:

```loja es subtitulo
Heros, novedades y negocios
```

Descrição breve (Google Play), até 80:

```loja es descricao-breve
Sigue a tus Heros, mira las novedades y cierra campañas en un solo lugar.
```

Texto promocional (App Store, muda sem revisão), até 170:

```loja es promocional
En Social, lo que publican tus Heros. En Onda, las novedades de Groscove. En el Portal, propuestas, agenda y campañas en un solo lugar.
```

Palavras-chave (App Store), até 100 bytes, separadas por vírgula, sem espaço:

```loja es palavras-chave
influencers,creadores,artistas,atletas,famosos,campañas,publicidad,marcas,patrocinio,casting,agenda
```

Descrição (App Store) e descrição completa (Google Play), até 4000:

```loja es descricao
Heros, novedades y negocios en la misma app.

Social: fotos y videos de artistas, atletas y personalidades; sigue a quien admiras y encuentra a cualquier Hero por su nombre.

Onda: lo que publica Groscove, desde novedades hasta el detrás de cámaras de las campañas.

Portal: para quienes trabajan con nosotros. El Hero recibe propuestas y da seguimiento a su agenda y sus entregas; la marca pide campañas, elige Heros y aprueba los contenidos.

Crea tu cuenta con tu propio correo; nuestro equipo aprueba cada registro. Denuncia o bloquea lo que no quieras ver y elimina tu cuenta cuando quieras, desde la misma app.

Gratis. Para mayores de 18 años.
```

Novidades desta versão (App Store) e notas da versão (Google Play), até 500:

```loja es novidades
• Tres pestañas: Social, Onda y Portal. La app abre en Social.
• Social: fotos y videos de los Heros, con la búsqueda por nombre arriba.
• Onda: lo que publica Groscove.
• Registro con tu propio correo. Si Groscove ya creó tu perfil, vinculamos tu cuenta a él.
• Portal: negociación, aprobación previa, plan de proyectos y rutina de la semana.
```
