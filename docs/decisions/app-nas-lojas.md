# App nas lojas (App Store e Google Play): casca Expo sobre a web

Decisões do responsável (30/10/2026): publicar o Groscove Ultra na App Store e no Google Play **mantendo a
versão web**; arquitetura de casca Expo + WebView; identificador `com.groscove.ultra` (trocado de `com.gchero.com` antes do primeiro envio, 30/10/2026); nome **Groscove Ultra** (antes previsto como GC Hero);
no app das lojas, comércio e assinaturas simuladas ficam **ocultos**. Contas: Apple Developer
**pessoal**, Google Play de **organização** (a do Quantso), Expo do Quantso.

O roteiro de publicação, passo a passo, está em [`docs/lojas.md`](../lojas.md).

## Arquitetura

```
mobile/ (Expo SDK 54, EAS)                 web (Next.js na Vercel, sem mudança de deploy)
┌──────────────────────────────┐           ┌──────────────────────────────────────────┐
│ WebView → https://<site>     │──HTTPS───▶│ middleware: user agent "GCHeroApp/x (os)" │
│  user agent + GCHeroApp/x    │           │   → rotas de comércio/plano: 307 p/ Hero  │
│ ponte postMessage ◀────────▶ │           │ <html data-native-app> → CSS native:hidden│
│  · oauth  → navegador do SO  │           │ /auth/native → gchero://auth/callback     │
│  · apple  → Sign in with Apple│          │ AppleButton → signInWithIdToken           │
│  · share  → folha do sistema │           └──────────────────────────────────────────┘
│ tela própria sem conexão     │
└──────────────────────────────┘
```

- **Por que casca, e não reescrita nativa**: a web é Next.js com SSR, server actions e sessão em
  cookie; não exporta para estático, e reescrever todas as telas em React Native custaria meses. A
  casca reaproveita 100% da web e cada correção da web chega ao app sem nova versão na loja.
- **Por que Expo/EAS, e não Capacitor**: é o pipeline que o Quantso já aprovou no Google; o EAS
  compila iOS na nuvem (não exige Mac), guarda as credenciais e envia às lojas (`eas submit`).
- **O contrato da ponte** mora em `src/lib/native-app/bridge-contract.ts`, sem import, e a casca
  importa o mesmo arquivo (`mobile/metro.config.js`): os dois lados não divergem. Mensagem fora do
  contrato é ignorada dos dois lados (testes em `tests/unit/native-bridge-contract.test.ts`).
- **Navegação**: só o próprio site roda dentro da casca; outro domínio no quadro principal abre no
  navegador do app; iframes (player de vídeo) carregam; esquemas desconhecidos são barrados
  (`mobile/src/navigation.ts`, testes em `mobile/tests/`).

## Login

- **Google**: o Google recusa OAuth dentro de WebView (`disallowed_useragent`). No app, o
  `GoogleButton` pede a URL ao Supabase com volta em `/auth/native` e a entrega à casca, que abre o
  login no navegador do sistema (`ASWebAuthenticationSession` / Custom Tab). O Supabase volta para
  `/auth/native`, que redireciona para `gchero://auth/callback?code=…`; a casca então abre
  `/auth/callback?code=…` **na WebView**, onde está o verificador PKCE gravado no início. Um app
  que interceptasse o esquema `gchero://` teria só o código, que sem o verificador não vira sessão.
  `/auth/native` já é coberto pelas Redirect URLs (`https://<site>/**`).
- **Apple** (só iOS): com login do Google, a Apple exige Sign in with Apple (guideline 4.8). A casca
  faz o login nativo com nonce (a Apple recebe o SHA-256, o Supabase confere o nonce cru) e devolve o
  token de identidade; a web chama `signInWithIdToken({ provider: "apple" })`, que grava os cookies
  da sessão como qualquer login. Exige o provedor Apple ligado no Supabase com o Client ID
  `com.groscove.ultra` (passo em `docs/lojas.md`).
- **Contas demo de um toque** (inclui admin) não aparecem no app, em nenhuma tela, e a ação
  `signInAsDemo` recusa pedido vindo do app: o revisor recebe credenciais.
- **Nome na Apple**: a Apple manda o nome só no primeiro login e fora do token; a casca o repassa e
  a web grava em `full_name` e no `display_name` do perfil.
- **A ponte só aceita mensagens do próprio site** (no Android ela ouve qualquer quadro, inclusive
  iframes de terceiros) e o pedido de OAuth só abre `/auth/v1/authorize`.

## Entrada: igual à web e só com login

Decisão do responsável (05/11/2026), vale para iOS e Android e substitui a antiga abertura direta na aba Hero:

- **Sem sessão, o app abre a apresentação `/sobre`**, como a web, e os botões dela levam ao `/login`. Não há "Pular e
  explorar" no app (nem `/conheca/explorar`); o cookie antigo dessa escolha é ignorado lá.
- **O app só entra com login.** Sem sessão ficam abertos só `/sobre`, as telas de entrada e recuperação, `/legal/*`
  (as lojas exigem acesso a privacidade e exclusão de conta) e o que não é tela (`/auth`, `/api`, `/r`, `/offline`):
  lista em `isOpenToNativeVisitor`. O resto pede o login e volta ao endereço pedido (`next`).
- **Na web nada muda**: as páginas públicas seguem abertas sem conta.
- **Não exige novo binário**: a regra está no middleware. A casca publicada abre em `/personalities`: sem sessão, esse
  endereço leva a `/sobre`; com sessão, a abertura leva à Social (22/12/2026, `social-onda-portal.md`).
- **Risco aceito**: a guideline 5.1.1(v) da Apple pede acesso sem login ao que não depende de conta. Se a Apple
  reprovar por isso, a saída é reabrir a navegação sem conta no app (`isOpenToNativeVisitor` e o middleware).
- **A loja continua fora do app** (tabela abaixo) até existir checkout real.

## Aba Portal

Decisão do responsável (05/11/2026), na web e no app: a barra de baixo ganha a aba Portal, à esquerda do Perfil, para quem
tem portal (`getMyPortalItems`). Com um portal, abre direto nele; com mais de um, inclusive o admin geral, abre a escolha
em `/portais`. A barra continua dentro dos portais no celular. Os atalhos saíram do Perfil e das Configurações. O portal
do profissional segue fora do app (`isBlockedInNativeApp`).

## Gestos e domínio no app

Pedidos do responsável (05/11/2026), só no app (`data-native-app`) e sem novo binário:

- **Domínio**: `getOriginFromRequest` não usa `NEXT_PUBLIC_SITE_URL` para quem vem do app. Em outro domínio a casca abre o
  navegador, e o Sair e a volta do login caíam no site.
- **Abas rolam em `.uh-native-scroller`**: com a rolagem no documento, o iOS gasta o primeiro toque em parar a inércia e
  a aba não recebe nem `touchstart`. Testado no simulador: fora de um contêiner próprio, o toque chega na hora.
- **`NativeGestures`**: puxar para atualizar (a casca não mostra o dela, porque o documento não tem elástico), arrastar
  de lado entre as abas (só na raiz de uma aba; bordas ficam para o voltar do sistema) e posição da rolagem ao voltar.
- **Sem zoom** (`userScalable: false` e `touch-action`) e **barra de baixo mais baixa** (3,25rem + metade da área segura).

## Portais de marca e agência no app

Decisão do responsável (05/11/2026), desfaz a anterior ("portais comerciais só na web"): `/marca` e `/agencia` abrem no
app com a mesma experiência da web, valores inclusive, e os dois perfis aparecem no cadastro.

- **Sem transação**: os financeiros são acordos registrados; o pagamento acontece fora do app, sem checkout nem link de
  cobrança. O que levar a uma transação no app entra em `isBlockedInNativeApp`.
- **Sem "simulado"**: as etiquetas saíram da web e do app. Os avisos de que é só registro e controle continuam.
- **Hero**: os valores no escritório do Hero seguem ocultos no app (regra da 0072); a decisão vale só para os portais.

## O que o app das lojas não mostra (e por quê)

| Superfície | No app | Motivo |
|---|---|---|
| `/shop`, `/cart`, `/checkout`, `/orders`, `/profile/plan`, `/personalities/<slug>/produtos` | 307 para a Social (middleware) | compra e assinatura simuladas: Apple 2.2 (app de demonstração) e 3.1.1 (desbloqueio de conteúdo digital fora da compra no app) |
| Aba Comprar, aba Produtos do Explorar, biblioteca Produtos do herói, cards de produto, produtos relacionados, oferta da lista de compras, linhas Plano e Pedidos do Perfil | ocultos (`native:hidden` / filtro no servidor) | idem; a trava de verdade é a rota |
| CTA "ver planos" do conteúdo bloqueado | oculto; fica o aviso de conteúdo do plano | Apple 3.1.1: nada de caminho de compra fora do IAP |
| Selos "Demonstração" (`DemoBadge`) | ocultos (o aviso de demonstração do topo e dos rodapés saiu também da web em 30/10/2026) | Apple 2.2 |
| Acesso rápido às contas demo (inclui admin), em qualquer tela | oculto, e a ação recusa pedido vindo do app | Apple 2.2; o revisor recebe credenciais |
| Itens de produto em listas e favoritos | célula inteira oculta (`data-kind="product"`) | idem |
| Portal do profissional (`/profissional`) e "Contratar" (perfil do profissional, receita, Alimentação) | rota com 307 (middleware); botão não renderizado e a ação `hireService` recusa pedido vindo do app; a lista `/profissionais` e o perfil continuam (0058) | serviço contratado com pagamento simulado |

| Todo selo `variant="demo"` (inclui "Personagem fictício", o do portal e o do relógio) | oculto pelo próprio `Badge` | decisão do responsável (30/10/2026, opção "esconder tudo") |
| Textos que falam em demonstração, simulado ou fictício | trocados por versão do app em `messages-native/<locale>.json`, sobreposta às mesmas chaves quando o pedido vem do app | idem |
| Relógio simulado (Hoje da conta demo e "Ver um exemplo") | oculto; `?exemplo=1` travado no middleware | dado de saúde inventado sem o aviso de demonstração confundiria |
| Contagem de produtos no perfil do herói | oculta | sem comércio no app |
| Certificado (PDF) | aviso sem "ambiente de demonstração" (segue simbólico e sem validade); autor sem "(demo)" | idem |

O que garante que nada escape: `tests/unit/native-messages.test.ts` reprova texto da base que fale
em demonstração sem versão do app, a menos que a chave esteja numa superfície que o app não mostra
(lista `NOT_IN_APP` do teste); e reprova sobreposição que mude placeholder ou volte a dizer
"demonstração". **Os Termos de Uso e a Política de Privacidade não são sobrepostos**: valem para a
web e o app e só mudam com revisão jurídica — eles ainda descrevem a versão de demonstração.

Push: [`push-notifications.md`](push-notifications.md). Ficam fora, e são decisão do responsável
antes de abrir ao público: compra real pelo app (IAP/Play Billing, ex.: RevenueCat); HealthKit /
Health Connect (o "relógio real" hoje é só por API das marcas).

## Riscos conhecidos de revisão

- **Apple 4.2 (funcionalidade mínima)**: casca de site é o motivo mais comum de recusa. Mitigação
  atual: login nativo (Apple, Google pelo sistema), compartilhar do sistema, tela própria sem
  conexão, gestos e voltar do sistema, e push nativo (posts de heróis favoritos, conquistas).
- **Apple 5.2.1 (pessoas reais)**: nomes e fotos de Neymar, Medina, Fonseca, Anitta, Ronaldinho e
  Jacquin exigem prova de direito de uso; os contratos vão em anexo na nota ao revisor.
- **Nome**: "Groscove Ultra" na loja e na web (decisão do responsável, 30/10/2026). O identificador
  `com.groscove.ultra` e o esquema interno `gchero://` não aparecem para a pessoa.
- **Conta Apple pessoal**: a ficha mostra o nome da pessoa como vendedor; dá para transferir o app
  para uma conta de organização depois (Apple permite transferência).
- **Conta nova espera aprovação** (desde 0141/0146): o revisor não consegue usar uma conta criada na
  hora. Ele recebe uma conta de revisão aprovada antes (`docs/lojas.md` §8, Fase 8 do roadmap v2).
- **Aba em "Em breve"** (a Onda, com a contagem ativa até 01/01/2027; a Social abriu em 22/12/2026): conteúdo
  provisório é motivo de recusa na Apple (2.1). A decisão fica registrada em `docs/lojas.md` §8.

## Lições do Quantso aplicadas

Fonte: `attilasm/quantso`, `docs/operations/publicacao-nas-lojas.md`.

- Identificador fixado antes do primeiro envio (é irreversível) — numa constante só, em `app.config.ts`.
- `appVersionSource: remote` + `autoIncrement`, `requireCommit: true`, `runtimeVersion: fingerprint`,
  um canal de update por perfil (`eas.json`).
- **R8 ligado** (`enableMinifyInReleaseBuilds`): a Play reclamou de ofuscação em ~1% na versão 7 do Quantso.
- **Sem trava de orientação**: a Play pediu para remover; o Android 16 a ignora em telas grandes.
- **Permissões mínimas, conferidas no manifest final** (`npm run check:permissions` em `mobile/`, que
  lê `expo config --type introspect`): plugin injeta permissão sem avisar.
- Ícone da Apple sem alfa; adaptive icon com a marca na zona segura; feature graphic sem alfa.
- Exclusão de conta com URL pública que **responde** e é alcançável do rodapé (`/legal/account-deletion`).
- Conta para o revisor (fora do Brasil, sem SMS) e nota ao revisor em inglês. As contas demo saíram em
  01/11/2026; hoje é a conta de revisão pré-aprovada (`docs/lojas.md` §8).
- `EXPO_PUBLIC_WEB_URL` por ambiente no EAS, como `plaintext` (não `secret`).
