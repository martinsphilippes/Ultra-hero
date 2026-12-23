import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Toda a equipe da Groscove publica (0156, pedido de 22/12/2026): na Onda, como Groscove; na Social, em nome dos Heros.
//   • Colaborador: abre a Social, toca em "Publicar foto ou vídeo", publica como Groscove (sem pilar) e o post sai só na Onda.
//   • Em nome de um Hero: acha pelo nome sem acento, publica, e o post abre a Social (o mais novo primeiro) e a página dele.
//   • Outra aba trocou a página: nada é enviado no nome errado.
//   • Parou no meio: o rascunho aparece na página e continua de onde estava.
//   • Tirar do ar: quem publicou tira o próprio post, com o motivo; não vê o botão no post dos outros.
//   • Configurações: o Adm desliga "Toda a equipe publica" e o Colaborador perde a tela; ligado, volta.
//   • Quem não é da equipe não vê nada disso.
//
// Os Heros do casting (página ligada à ficha) entram direto no banco local; o resto passa pelas telas, com foto enviada de
// verdade ao armazenamento local. Roda só no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0156.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const PHOTO = path.join(__dirname, "..", "fixtures", "avatar-640x480.jpg");

const RUN = Date.now().toString(36);
const HERO = { name: `Ágata Publicação ${RUN}`, slug: `agata-publicacao-${RUN}`, creator: crypto.randomUUID(), talent: crypto.randomUUID() };
const OTHER = { name: `Bento Publicação ${RUN}`, slug: `bento-publicacao-${RUN}`, creator: crypto.randomUUID(), talent: crypto.randomUUID() };
const T_ONDA = `Bastidores Groscove ${RUN}`;
const T_HERO = `Ensaio da Ágata ${RUN}`;
const T_DRAFT = `Voltei e publiquei ${RUN}`;

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !ADM || !STAFF || !OUTSIDER || !DB_URL, "precisa do Supabase local com a 0156 (scripts/e2e-local)");

let housePage = "";

async function db<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  await db((sql) =>
    sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      const [house] = await tx`select id from public.creator_profiles where house_agency_id = ${agency}`;
      housePage = house.id as string;
      await tx`update public.agencies set team_can_publish = true where id = ${agency}`;
      // a Ágata autorizou a imagem; o Bento ainda não (a tela avisa a equipe antes de publicar no nome dele)
      for (const [hero, rights] of [[HERO, "authorized"], [OTHER, "pending"]] as const) {
        await tx`insert into public.creator_profiles (id, slug, name, headline, status, is_fictional, rights_status, rights_holder)
                 values (${hero.creator}, ${hero.slug}, ${hero.name}, 'Música e rotina', 'active', false, ${rights}, ${rights === "authorized" ? hero.name : null})`;
        await tx`insert into public.talent_profiles (id, agency_id, display_name, creator_id, consent_at)
                 values (${hero.talent}, ${agency}, ${hero.name}, ${hero.creator}, ${rights === "authorized" ? new Date() : null})`;
      }
      // primeiro envio do Colaborador: a tela pede a declaração de direitos (Termos do Parceiro)
      await tx`delete from public.partner_terms_acceptances where user_id = (select id from auth.users where email = ${STAFF})`;
    }),
  );
});

// O banco volta ao que era: outros specs contam Heros e posts.
test.afterAll(async () => {
  await db((sql) =>
    sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      await tx`update public.agencies set team_can_publish = true where id = public.groscove_agency_id()`;
      await tx`delete from public.content where creator_id in (${HERO.creator}, ${OTHER.creator}) or (creator_id = ${housePage} and title like ${`%${RUN}`})`;
      await tx`delete from public.talent_profiles where id in (${HERO.talent}, ${OTHER.talent})`;
      await tx`delete from public.creator_profiles where id in (${HERO.creator}, ${OTHER.creator})`;
    }),
  );
});

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

/** Escolhe a foto e espera o envio terminar (a tela já deve estar no Novo post, hidratada). */
async function pickPhoto(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.getByTestId("post-gallery-input").setInputFiles(PHOTO);
}

async function writeAndPublish(page: Page, title: string) {
  await expect(page.getByTestId("upload-status")).toHaveText(/Foto enviada/, { timeout: 30_000 });
  await page.getByLabel(/Título/).fill(title);
  await page.getByTestId("content-level-500").click();
  await page.getByTestId("content-level-accept").check();
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Publicado!" })).toBeVisible({ timeout: 30_000 });
}

/** Acha o Hero em "Publicar" (busca por nome) e abre o Novo post dele. */
async function publishAsHero(page: Page, hero: { name: string; creator: string }, search: string) {
  // logo depois de "Foto enviada" o Novo post desfaz a guarda do "voltar" (history.back), e isso cancela um goto imediato
  await expect(() => page.goto("/agencia/publicar")).toPass({ timeout: 15_000 });
  await page.getByLabel("Buscar Hero pelo nome").fill(search);
  await page.getByLabel("Buscar Hero pelo nome").press("Enter");
  await expect(page).toHaveURL(/\/agencia\/publicar\?q=/);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: `Publicar em nome de ${hero.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/agencia/publicar/${hero.creator}$`), { timeout: 30_000 });
}

test("Colaborador publica como Groscove: sai na Onda, não na Social", async ({ browser }) => {
  const page = await as(browser, STAFF, "/inicio");
  // o atalho na Social leva à escolha da página
  await page.getByTestId("publish-bar").click();
  await expect(page).toHaveURL(/\/agencia\/publicar$/);
  await expect(page.getByRole("heading", { level: 1, name: "Publicar" })).toBeVisible();
  await expect(page.locator('a[href="/agencia/publicar"]').first()).toBeAttached();
  // foto, capa e texto da página são de Gestor+
  await expect(page.getByRole("button", { name: "Editar a página" })).toHaveCount(0);
  await axe(page);

  await page.waitForLoadState("networkidle");
  await page.getByTestId("publish-as-house").click();
  await expect(page).toHaveURL(new RegExp(`/agencia/publicar/${housePage}$`), { timeout: 30_000 });
  await expect(page.getByText("Este post sai na Onda, como Groscove.")).toBeVisible();
  await pickPhoto(page);
  // primeiro envio desta pessoa: declara os direitos e o envio segue sozinho
  const rights = page.getByRole("dialog");
  await rights.locator("#upload-rights").check();
  await rights.getByRole("button").last().click();
  await expect(page.getByTestId("upload-status")).toHaveText(/Foto enviada/, { timeout: 30_000 });
  // a página da casa não é um Hero: não escolhe pilar
  await expect(page.getByText("Pilar", { exact: true })).toHaveCount(0);
  await axe(page);
  await writeAndPublish(page, T_ONDA);
  await expect(page.getByText("Já está na Onda.")).toBeVisible();
  await expect(page.getByTestId("post-other-page")).toHaveAttribute("href", "/agencia/publicar");

  await page.goto("/explore");
  await expect(page.getByTestId("explore-grid").getByRole("link", { name: new RegExp(T_ONDA) })).toBeVisible();
  await expect(page.getByTestId("publish-onda")).toHaveAttribute("href", "/agencia/publicar");
  await page.goto("/inicio?feed=todos");
  await expect(page.getByTestId("feed-sentinel").or(page.getByText("Nenhum post por aqui ainda"))).toBeAttached();
  await expect(page.getByRole("heading", { name: T_ONDA })).toHaveCount(0);
  await page.context().close();
});

test("Colaborador publica em nome de um Hero: abre a Social e a página dele", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/publicar");
  // a busca ignora acento e exige todas as palavras
  await page.getByLabel("Buscar Hero pelo nome").fill(`publicacao ${RUN}`);
  await page.getByLabel("Buscar Hero pelo nome").press("Enter");
  await expect(page.getByTestId("publish-count")).toHaveText("2 Heros");
  // sem autorização de imagem, a equipe vê o aviso antes de publicar
  const list = page.getByTestId("publish-heroes").getByRole("listitem");
  await expect(list.filter({ hasText: OTHER.name }).locator(`a[href="/agencia/casting/${OTHER.talent}#talent-consent"]`)).toHaveCount(1);
  await expect(list.filter({ hasText: HERO.name }).locator('a[href*="talent-consent"]')).toHaveCount(0);
  await axe(page);

  await publishAsHero(page, HERO, `agata ${RUN}`);
  await expect(page.getByText(`Este post sai em nome de ${HERO.name}, na Social e na página pública.`)).toBeVisible();
  await pickPhoto(page);
  await expect(page.getByText("Pilar", { exact: true })).toBeVisible();
  await writeAndPublish(page, T_HERO);
  await expect(page.getByText(`Já está na Social e na página de ${HERO.name}.`)).toBeVisible();

  // na Social, o mais novo primeiro; na Onda, não
  await page.goto("/inicio?feed=todos");
  await expect(page.getByTestId("feed-post").first().getByRole("heading")).toHaveText(T_HERO);
  await expect(page.getByTestId("feed-post").first().getByTestId("feed-post-hero")).toHaveAttribute("href", `/personalities/${HERO.slug}`);
  await page.goto("/explore");
  await expect(page.getByTestId("explore-grid").getByRole("link", { name: new RegExp(T_HERO) })).toHaveCount(0);
  await page.goto(`/personalities/${HERO.slug}`);
  await expect(page.locator(`main a[href^="/content/"]`).first()).toBeVisible();

  // quem publicou fica gravado
  const [row] = await db((sql) => sql`select u.email from public.content c join auth.users u on u.id = c.created_by where c.title = ${T_HERO}`);
  expect(row.email).toBe(STAFF);
  await page.context().close();
});

test("a página escolhida mudou em outra aba: nada sai no nome errado", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/publicar");
  await publishAsHero(page, HERO, `agata ${RUN}`);
  await page.waitForLoadState("networkidle");
  const second = await page.context().newPage();
  await publishAsHero(second, OTHER, `bento ${RUN}`);
  // a primeira aba ainda mostra a Ágata, mas a escolha agora é o Bento
  await pickPhoto(page);
  await expect(page.getByTestId("upload-status")).toContainText("A página escolhida mudou em outra aba", { timeout: 30_000 });
  const [{ n }] = await db((sql) => sql`select count(*)::int as n from public.content where creator_id = ${OTHER.creator}`);
  expect(n).toBe(0);
  await page.context().close();
});

test("parou no meio: o rascunho continua de onde estava", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/publicar");
  await publishAsHero(page, HERO, `agata ${RUN}`);
  await pickPhoto(page);
  await expect(page.getByTestId("upload-status")).toHaveText(/Foto enviada/, { timeout: 30_000 });
  // sai sem escrever nada e volta: a foto está lá, sem título
  await publishAsHero(page, HERO, `agata ${RUN}`);
  const drafts = page.getByTestId("publish-drafts");
  await expect(drafts.getByRole("listitem")).toHaveCount(1);
  await expect(drafts).toContainText("Foto sem título");
  await axe(page);
  await drafts.getByRole("link", { name: "Continuar “Foto sem título”" }).click();
  await expect(page.getByTestId("post-photo-preview")).toBeVisible();
  await expect(page.getByLabel(/Título/)).toHaveValue("");
  await page.waitForLoadState("networkidle");
  await writeAndPublish(page, T_DRAFT);
  // a confirmação fica na tela depois que a página se atualiza sozinha (o rascunho deixou de existir)
  await page.waitForTimeout(1500);
  await expect(page.getByRole("heading", { name: "Publicado!" })).toBeVisible();
  await page.goto(`/agencia/publicar/${HERO.creator}`);
  await expect(page.getByTestId("publish-drafts")).toHaveCount(0);
  await page.context().close();
});

test("tirar do ar: quem publicou tira o próprio post, com o motivo", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/publicar");
  const recent = page.getByTestId("publish-recent").getByRole("listitem");
  await expect(recent.filter({ hasText: T_ONDA })).toContainText("Onda · Groscove · por Equipe Groscove E2E");
  const post = recent.filter({ hasText: T_DRAFT });
  await expect(post).toContainText(`Social · ${HERO.name} · por Equipe Groscove E2E`);
  await page.waitForLoadState("networkidle");
  await post.getByTestId("takedown-open").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Publicado por engano");
  await dialog.getByTestId("takedown-confirm").click();
  // a lista se atualiza na mesma tela
  await expect(recent.filter({ hasText: T_DRAFT })).toHaveCount(0, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/agencia\/publicar$/);
  const [row] = await db((sql) => sql`select status, archived_by from public.content where title = ${T_DRAFT}`);
  expect(row).toMatchObject({ status: "archived", archived_by: "creator" });

  // no post de outra pessoa, só a administração da Groscove tira (aqui, o do Colaborador visto por ele mesmo tem o botão)
  await page.goto("/inicio?feed=todos");
  await page.getByRole("heading", { name: T_HERO }).getByRole("link").click();
  await expect(page.getByTestId("takedown-open")).toBeVisible();
  await page.context().close();

  const visitor = await as(browser, OUTSIDER, "/inicio?feed=todos");
  await visitor.getByRole("heading", { name: T_HERO }).getByRole("link").click();
  await expect(visitor.getByRole("heading", { level: 1, name: T_HERO })).toBeVisible();
  await expect(visitor.getByTestId("takedown-open")).toHaveCount(0);
  await visitor.context().close();
});

test("Configurações: o Adm desliga e o Colaborador deixa de publicar; ligado, volta", async ({ browser }) => {
  const adm = await as(browser, ADM, "/agencia/configuracoes");
  const section = adm.getByTestId("agency-publishing");
  const toggle = section.getByRole("switch", { name: "Toda a equipe publica" });
  await expect(toggle).toBeChecked();
  await axe(adm);
  await toggle.click();
  await expect(adm.getByText("Agora só Gestores e Adm publicam.")).toBeVisible({ timeout: 30_000 });
  await expect(toggle).not.toBeChecked();

  const staff = await as(browser, STAFF, "/inicio");
  await expect(staff.getByTestId("publish-bar")).toHaveCount(0);
  await staff.goto("/agencia/publicar");
  await expect(staff).toHaveURL(/\/agencia$/);
  await expect(staff.locator('a[href="/agencia/publicar"]')).toHaveCount(0);

  // o Adm segue publicando e edita a página da casa
  await adm.goto("/agencia/publicar");
  await adm.waitForLoadState("networkidle");
  await adm.getByRole("button", { name: "Editar a página" }).click();
  await expect(adm).toHaveURL(new RegExp(`/agencia/herois/${housePage}$`), { timeout: 30_000 });
  await expect(adm.getByText("A página Groscove, que publica na Onda.", { exact: false })).toBeVisible();
  await axe(adm);

  await adm.goto("/agencia/configuracoes");
  await adm.waitForLoadState("networkidle");
  await toggle.click();
  await expect(adm.getByText("Agora toda a equipe publica.")).toBeVisible({ timeout: 30_000 });
  await staff.goto("/inicio");
  await expect(staff.getByTestId("publish-bar")).toHaveAttribute("href", "/agencia/publicar");
  await staff.context().close();
  await adm.context().close();
});

test("quem não é da equipe não vê Publicar, nem abre a tela", async ({ browser }) => {
  const page = await as(browser, OUTSIDER, "/inicio");
  await expect(page.getByTestId("publish-bar")).toHaveCount(0);
  await page.goto("/agencia/publicar");
  await expect(page).not.toHaveURL(/\/agencia\/publicar/);
  await page.context().close();
});
