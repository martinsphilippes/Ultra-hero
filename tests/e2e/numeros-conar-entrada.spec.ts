import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Fase 7 do roadmap (0154): números públicos das redes (A15, D12), seguir e busca na lista de Heros (A7), entrada depois do
// login (a Social, desde 22/12/2026) e o guia de publicidade do CONAR (A16, D11).
//   • Casting: a Adm da Groscove cadastra o Spotify do Hero com ouvintes mensais; sem a origem do número a tela pede, com
//     ela salva e mostra "Origem: …" (só a equipe vê a origem).
//   • Página do Hero: "Nas redes" com YouTube (lido pela API oficial) e Spotify (informado pela equipe), na ordem da D12,
//     cada um com a data e a origem; o visitante segue, o dono da página não (vê só a contagem).
//   • Lista de Heros: busca pelo nome sem acento, da Social ou da própria lista; sem resultado, a tela diz e oferece limpar.
//   • Entrada: todos entram na Social, com ou sem portal. A lista de Heros sozinha no ?next= (onde o app das lojas abre) não
//     conta como destino pedido; outro destino pedido é respeitado.
//   • CONAR: a equipe abre "Publicidade (CONAR)" no menu da Indústria; o Hero, pelo Como trabalhamos; Configurações tem
//     a linha para os dois; a marca e quem não tem portal não veem.
//
// O Hero (página pública ligada à ficha do casting), a marca e a conta do YouTube lida pela API entram direto no banco
// local; o resto passa pelas telas. Roda só no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0154.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const HERO = process.env.E2E_HERO_EMAIL ?? "";
const BRAND = process.env.E2E_BRAND_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";

const RUN = Date.now().toString(36);
const HERO_NAME = `Hero Números Ação ${RUN}`;
const HERO_SLUG = `hero-numeros-${RUN}`;
const ORIGIN = "Spotify for Artists";
const ids = { creator: crypto.randomUUID(), talent: crypto.randomUUID(), brand: crypto.randomUUID() };

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !ADM || !STAFF || !HERO || !BRAND || !OUTSIDER || !DB_URL, "precisa do Supabase local com a 0154 (scripts/e2e-local)");

test.beforeAll(async () => {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      // trava no começo: os specs que mexem na ficha do Hero (negociacao, numeros-conar-entrada) não rodam esta parte
      // juntos (sem ela, num banco novo cada um criaria uma ficha e o portal do Hero só enxerga uma)
      await tx`select pg_advisory_xact_lock(hashtext('e2e:hero-talent'))`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      const users = await tx`select id, email from auth.users where email in (${HERO}, ${BRAND}, ${ADM})`;
      const idOf = (email: string) => users.find((u) => u.email === email)?.id as string;
      // a página pública do Hero, dele (creator_profiles.user_id): rodar de novo no mesmo banco renomeia a mesma página
      const [own] = await tx`select id from public.creator_profiles where user_id = ${idOf(HERO)}`;
      if (own) {
        ids.creator = own.id as string;
        await tx`update public.creator_profiles set slug = ${HERO_SLUG}, name = ${HERO_NAME}, status = 'active' where id = ${ids.creator}`;
      } else {
        await tx`insert into public.creator_profiles (id, user_id, slug, name, headline, status, is_fictional, sort_order)
                 values (${ids.creator}, ${idOf(HERO)}, ${HERO_SLUG}, ${HERO_NAME}, 'Música e rotina', 'active', false, 1)`;
      }
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${idOf(HERO)}, 'creator', 'creator', ${ids.creator})
               on conflict (user_id, role, scope_id) do update set revoked_at = null`;
      // a ficha do casting da Groscove ligada à página do Hero (Hero ligado: o login é o do dono da página, nunca os dois
      // na ficha). Uma ficha por pessoa, como o portal do Hero lê (my_talent_id pega uma só): a de outro spec (login
      // próprio, negociacao.spec.ts) vira ligada e mantém o id
      const [existing] = await tx`select t.id from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id
                                  where t.agency_id = ${agency} and (t.user_id = ${idOf(HERO)} or c.user_id = ${idOf(HERO)})
                                  order by t.created_at limit 1`;
      if (existing) {
        ids.talent = existing.id as string;
        // como talent_page_create (0112): o login passa da ficha para a página da MESMA pessoa, então o gatilho
        // talent_login_changed não revoga o consentimento nem apaga os dados (sem isso, os números não aparecem)
        await tx`select set_config('app.talent_same_person', 'on', true)`;
        await tx`update public.talent_profiles set user_id = null, creator_id = ${ids.creator}, archived_at = null, consent_revoked_at = null, catalog_visible = true where id = ${ids.talent}`;
        await tx`select set_config('app.talent_same_person', 'off', true)`;
      } else {
        await tx`insert into public.talent_profiles (id, agency_id, display_name, creator_id, catalog_visible, consent_at)
                 values (${ids.talent}, ${agency}, ${HERO_NAME}, ${ids.creator}, true, now() - interval '30 days')`;
      }
      // o YouTube lido pela API oficial ontem (como o cron grava)
      await tx`delete from public.talent_social_accounts where talent_id = ${ids.talent}`;
      await tx`insert into public.talent_social_accounts (agency_id, talent_id, network, handle, url, followers, as_of, declared_by, declared_side, metric_source, collected_at)
               values (${agency}, ${ids.talent}, 'youtube', '@heronumeros', 'https://www.youtube.com/@heronumeros', 15300, current_date - 1, ${idOf(ADM)}, 'agency', 'api', now() - interval '1 day')`;
      // a marca, atendida pela Groscove, com a dona (D11: a marca não vê o guia do CONAR)
      await tx`insert into public.brands (id, slug, name, site_url) values (${ids.brand}, ${`marca-conar-${RUN}`}, ${`Marca CONAR ${RUN}`}, 'https://marca.e2e.test')`;
      await tx`insert into public.agency_brands (agency_id, brand_id) values (${agency}, ${ids.brand})`;
      await tx`insert into public.brand_members (brand_id, user_id, role, display_name) values (${ids.brand}, ${idOf(BRAND)}, 'owner', 'Dona Marca E2E')
               on conflict do nothing`;
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${idOf(BRAND)}, 'brand', 'brand', ${ids.brand})
               on conflict (user_id, role, scope_id) do update set revoked_at = null`;
      for (const email of [HERO, BRAND]) await tx`select public.account_claims_sync(${idOf(email)})`;
    });
  } finally {
    await sql.end();
  }
});

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  return context.newPage();
}

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const page = await newPage(browser);
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

/** Login sem destino pedido (o que a pessoa faz ao abrir "Entrar"): termina onde a entrada mandar (a Social). */
async function loginPlain(browser: Browser, email: string, next?: string): Promise<Page> {
  const page = await newPage(browser);
  await page.goto(next ? `/login?mode=password&next=${encodeURIComponent(next)}` : "/login?mode=password");
  const box = page.getByTestId("have-password");
  await box.getByLabel("E-mail").fill(email);
  await box.locator('input[name="password"]').fill(PASSWORD);
  await box.getByRole("button", { name: "Entrar com senha" }).click();
  await expect(page).not.toHaveURL(/\/(login|entrada)(\?|$)/, { timeout: 30_000 });
  return page;
}

async function axe(page: Page) {
  // na troca de tela pelo menu, o título chega logo depois do conteúdo
  await expect(page).toHaveTitle(/\S/);
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

async function noHorizontalScroll(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
}

test("Casting: Spotify com ouvintes mensais; a Indústria informa a origem do número", async ({ browser }) => {
  const page = await as(browser, ADM, `/agencia/casting/${ids.talent}/redes`);
  const editor = page.getByTestId("social-editor");
  await expect(editor).toBeVisible();
  // sem as chaves das APIs neste ambiente, a tela diz que os números são digitados com data e origem
  await expect(editor.getByTestId("social-auto-read")).toContainText("com a data e a origem");
  await expect(editor.getByTestId("social-item")).toHaveCount(1);

  await editor.getByTestId("social-add").click();
  const dialog = page.getByRole("dialog", { name: "Nova rede" });
  await dialog.getByRole("combobox", { name: "Rede" }).selectOption("spotify");
  await dialog.getByRole("textbox", { name: "Perfil", exact: true }).fill("heronumeros");
  await dialog.getByRole("textbox", { name: "Link do perfil" }).fill("https://open.spotify.com/artist/heronumeros");
  await dialog.getByRole("textbox", { name: "Seguidores" }).fill("1200");
  await dialog.getByRole("textbox", { name: "Ouvintes mensais" }).fill("85000");
  await dialog.getByRole("button", { name: "Salvar rede" }).click();
  // D12: número sem origem não sai da tela da Indústria
  await expect(dialog.getByRole("alert")).toContainText("Informe de onde veio o número");
  await dialog.getByTestId("social-origin-input").fill(ORIGIN);
  await dialog.getByRole("button", { name: "Salvar rede" }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  const spotify = editor.getByTestId("social-item").filter({ hasText: "Spotify" });
  await expect(spotify).toBeVisible();
  await expect(spotify).toContainText("Ouvintes mensais");
  await expect(spotify).toContainText("85 mil");
  await expect(spotify).toContainText("declarado por indústria");
  await expect(spotify.getByTestId("social-origin")).toHaveText(`Origem: ${ORIGIN}`);
  // o YouTube lido pela API mostra "Inscritos"
  await expect(editor.getByTestId("social-item").filter({ hasText: "YouTube" })).toContainText("Inscritos");
  await axe(page);
  await page.context().close();
});

test("página do Hero: números das redes com data e origem; o visitante segue", async ({ browser }) => {
  const page = await as(browser, OUTSIDER, `/personalities/${HERO_SLUG}`);
  const section = page.getByTestId("hero-public-numbers");
  await expect(section).toBeVisible();
  await expect(section.getByRole("heading", { name: "Nas redes" })).toBeVisible();
  const items = section.getByTestId("hero-public-number");
  // ordem da D12: YouTube, Instagram, TikTok, Spotify (só as que têm número)
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toHaveAttribute("data-network", "youtube");
  await expect(items.nth(1)).toHaveAttribute("data-network", "spotify");
  await expect(items.nth(0)).toContainText("15,3 mil");
  await expect(items.nth(0)).toContainText("inscritos");
  await expect(items.nth(0)).toContainText("API oficial");
  await expect(items.nth(1)).toContainText("85 mil");
  await expect(items.nth(1)).toContainText("ouvintes mensais");
  await expect(items.nth(1)).toContainText("informado pela equipe");
  // o número inteiro vai no rótulo acessível; a origem digitada é só da equipe
  await expect(items.nth(0).getByRole("link")).toHaveAttribute("aria-label", /15\.300 inscritos/);
  await expect(items.nth(0).getByRole("link")).toHaveAttribute("rel", "noopener noreferrer nofollow");
  await expect(section).not.toContainText(ORIGIN);
  // quem visita segue
  await expect(page.getByTestId("follow-button")).toHaveCount(1);
  await axe(page);
  await noHorizontalScroll(page);
  await page.context().close();
});

test("dono da página: sem Seguir, só a contagem, na página e na lista de Heros", async ({ browser }) => {
  const page = await as(browser, HERO, `/personalities/${HERO_SLUG}`);
  await expect(page.getByTestId("hero-public-numbers")).toBeVisible();
  await expect(page.getByTestId("follow-button")).toHaveCount(0);
  await expect(page.getByTestId("hero-followers")).toBeVisible();
  await page.goto(`/personalities?q=${encodeURIComponent(RUN)}`);
  const card = page.getByTestId("hero-card").filter({ hasText: HERO_NAME });
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId("follow-button")).toHaveCount(0);
  await page.context().close();
});

test("achar o Hero pela Social: busca pelo nome sem acento; sem resultado, oferece limpar", async ({ browser }) => {
  const page = await newPage(browser);
  // a Social tem a busca no topo; ela abre a lista já filtrada
  await page.goto("/inicio");
  const finder = page.getByTestId("hero-finder-search");
  await finder.getByRole("searchbox", { name: "Buscar Hero pelo nome" }).fill(`acao numeros ${RUN}`);
  await finder.getByRole("searchbox", { name: "Buscar Hero pelo nome" }).press("Enter");
  await expect(page).toHaveURL(/\/personalities\?q=acao\+numeros\+/);
  await expect(page.getByRole("link", { name: new RegExp(HERO_NAME) }).first()).toBeVisible();

  await page.goto("/inicio");
  await page.getByTestId("hero-finder-all").click();
  await expect(page).toHaveURL(/\/personalities$/);
  const search = page.getByTestId("hero-search");
  await search.getByRole("searchbox", { name: "Buscar Hero pelo nome" }).fill(`numeros acao ${RUN.toUpperCase()}`);
  await search.getByRole("button", { name: "Buscar" }).click();
  await expect(page).toHaveURL(/\/personalities\?q=numeros\+acao\+/);
  await expect(page.getByTestId("heroes-count")).toHaveText(`1 Hero para “numeros acao ${RUN.toUpperCase()}”`);
  await expect(page.getByRole("link", { name: new RegExp(HERO_NAME) }).first()).toBeVisible();
  await page.getByTestId("hero-search-clear").click();
  await expect(page).toHaveURL(/\/personalities$/);

  await page.goto("/personalities?q=zzzz-ninguem");
  await expect(page.getByText("Nenhum Hero para “zzzz-ninguem”")).toBeVisible();
  await expect(page.getByRole("link", { name: "Limpar busca" }).last()).toHaveAttribute("href", "/personalities");
  await axe(page);
  await noHorizontalScroll(page);
  await page.context().close();
});

test("entrada depois do login: a Social, para quem tem e para quem não tem portal", async ({ browser }) => {
  const industry = await loginPlain(browser, ADM);
  await expect(industry).toHaveURL(/\/inicio$/);
  await expect(industry.getByTestId("hero-finder")).toBeVisible();
  // com sessão, o endereço raiz também leva à Social
  await industry.goto("/");
  await expect(industry).toHaveURL(/\/inicio$/);
  await industry.context().close();

  for (const who of [HERO, OUTSIDER]) {
    const page = await loginPlain(browser, who);
    await expect(page).toHaveURL(/\/inicio$/);
    await page.context().close();
  }

  // a lista de Heros sozinha no ?next= não conta como destino pedido; outro destino é respeitado
  const tab = await loginPlain(browser, ADM, "/personalities");
  await expect(tab).toHaveURL(/\/inicio$/);
  await tab.context().close();
  const asked = await loginPlain(browser, ADM, `/personalities?q=${RUN}`);
  await expect(asked).toHaveURL(new RegExp(`/personalities\\?q=${RUN}$`));
  await asked.context().close();
});

test("CONAR: a equipe da Indústria abre o guia pelo menu", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia");
  await page.getByRole("link", { name: "Publicidade (CONAR)" }).first().click();
  await expect(page).toHaveURL(/\/agencia\/publicidade$/);
  const guide = page.getByTestId("ad-rules");
  await expect(guide.getByRole("heading", { level: 1, name: "Publicidade e CONAR" })).toBeVisible();
  await expect(guide.getByTestId("ad-rules-notice")).toContainText("não substitui orientação jurídica");
  await expect(guide.getByTestId("ad-rules-antes-de-publicar")).toContainText("visível sem abrir “ver mais”");
  for (const id of ["quando", "situacoes", "como-identificar", "nao-basta", "casos-especiais", "responsabilidade"]) {
    await expect(guide.getByTestId(`ad-rules-${id}`)).toBeVisible();
  }
  const official = guide.getByTestId("ad-rules-official");
  await expect(official).toHaveAttribute("href", "https://www.conar.org.br/");
  await expect(official).toHaveAttribute("target", "_blank");
  await axe(page);
  await noHorizontalScroll(page);
  // Configurações › Como funciona leva ao guia do portal da Indústria
  await page.goto("/configuracoes");
  await expect(page.getByTestId("settings-ad-rules")).toHaveAttribute("href", "/agencia/publicidade");
  await page.context().close();
});

test("CONAR: o Hero lê no Como trabalhamos e em Configurações", async ({ browser }) => {
  const page = await as(browser, HERO, "/heroi/como-trabalhamos");
  const card = page.locator("#publicidade");
  await expect(card.getByRole("heading", { name: "Publicidade e CONAR" })).toBeVisible();
  await card.getByTestId("how-we-work-ad-rules").click();
  await expect(page).toHaveURL(/\/heroi\/como-trabalhamos\/publicidade$/);
  await expect(page.getByTestId("ad-rules").getByRole("heading", { level: 1, name: "Publicidade e CONAR" })).toBeVisible();
  // "Voltar" leva ao Como trabalhamos (o rótulo vira só "Voltar" quando há página anterior no app)
  await expect(page.getByTestId("ad-rules").getByTestId("back-link")).toHaveAttribute("href", "/heroi/como-trabalhamos");
  await axe(page);
  await page.goto("/configuracoes");
  await expect(page.getByTestId("settings-ad-rules")).toHaveAttribute("href", "/heroi/como-trabalhamos/publicidade");
  // Social: o lembrete do CONAR está no feed
  await page.goto("/inicio");
  await expect(page.getByTestId("social-ad-rules")).toHaveCount(1);
  await page.context().close();
});

test("CONAR: a marca e quem não tem portal não veem o guia", async ({ browser }) => {
  const brand = await as(browser, BRAND, "/configuracoes");
  await expect(brand.getByTestId("settings-page")).toBeVisible();
  await expect(brand.getByTestId("settings-ad-rules")).toHaveCount(0);
  await brand.goto("/agencia/publicidade");
  await expect(brand).toHaveURL(/\/marca$/);
  await brand.goto("/inicio");
  await expect(brand.getByTestId("social-ad-rules")).toHaveCount(0);
  await brand.context().close();

  const outsider = await as(browser, OUTSIDER, "/configuracoes");
  await expect(outsider.getByTestId("settings-ad-rules")).toHaveCount(0);
  await outsider.goto("/heroi/como-trabalhamos/publicidade");
  await expect(outsider).toHaveURL(/\/inicio$/);
  await outsider.context().close();
});
