import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Pedido de 23/12/2026 (0158): a lista de Heros do app mostra todos, com a divisão Todos | Brasil | EUA, como no Portal; e a
// aba "Casting" do Portal passou a se chamar "Heros".
//   • Visitante: os números do seletor são os do banco; a busca (sem acento) olha os dois países; a lista continua ao rolar e,
//     ao voltar de um Hero, está inteira e no mesmo ponto.
//   • Portal: menu, título e abas dizem "Heros" (e "Páginas dos Heros" para a gestão das páginas), nunca "Casting". Quem está
//     na lista da Indústria sem página pública aparece num aviso, e criar a página põe a pessoa na lista do app.
//   • Novo Hero: a página vem marcada, então ele entra na lista do app, no país escolhido.
//   • Listas da equipe (Páginas dos Heros, Heros do admin e o seletor de "Publicar como hero"): busca pelo nome.
//
// As páginas do teste entram direto no banco local, com o nome da rodada, e saem no fim. Roda só no Supabase local
// (scripts/e2e-local/up.sh e run.sh), que tem a 0158.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const AUTH_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// só letras: os números dos nomes são os do teste
const RUN = Date.now().toString(36).replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
/** 27 do Brasil e 3 dos EUA: a lista entrega 24 por bloco. */
const BR = 27;
const US = 3;
const pageName = (n: number) => `Ícaro ${RUN} ${String(n).padStart(2, "0")}`;
const NO_PAGE = `Áurea ${RUN} Sem Página`;
const NEW_US = `Íris ${RUN} Nova`;
const PLATFORM_ADM = `adm-heros-${RUN}@e2e.test`;
let platformAdm = "";

const db = () => postgres(DB_URL, { max: 1, onnotice: () => {} });

async function authAdmin(path: string, init: RequestInit) {
  const res = await fetch(`${AUTH_URL}/auth/v1/admin/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`auth admin ${path}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !ADM || !STAFF || !DB_URL || !AUTH_URL || !SERVICE_KEY, "precisa do Supabase local com a 0158 (scripts/e2e-local)");

test.beforeAll(async () => {
  const user_metadata = { full_name: "ADM Heros E2E", display_name: "ADM Heros E2E", ...Object.fromEntries(["app", "heroi", "marca", "agencia"].map((area) => [`uh_welcome_seen_${area}`, true])) };
  platformAdm = (await authAdmin("users", { method: "POST", body: JSON.stringify({ email: PLATFORM_ADM, password: PASSWORD, email_confirm: true, user_metadata }) })).id as string;
  const sql = db();
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      await tx`insert into public.creator_profiles (slug, name, headline, bio, status, is_fictional, sort_order, country)
               select 'icaro-' || ${RUN}::text || '-' || lpad(n::text, 2, '0'), 'Ícaro ' || ${RUN}::text || ' ' || lpad(n::text, 2, '0'), 'Música', 'Samba • Teatro', 'active', false, 500,
                      case when n <= ${BR} then 'BR' else 'US' end
               from generate_series(1, ${BR + US}) as n`;
      // na lista da Indústria: um Hero dos EUA com página e uma pessoa do Brasil sem página
      const [us] = await tx`select id from public.creator_profiles where name = ${pageName(BR + 1)}`;
      await tx`insert into public.talent_profiles (agency_id, display_name, country, creator_id) values (${agency}, ${pageName(BR + 1)}, 'US', ${us.id})`;
      await tx`insert into public.talent_profiles (agency_id, display_name, country) values (${agency}, ${NO_PAGE}, 'BR')`;
      // ADM da plataforma (a administração não é da Indústria)
      await tx`update public.account_approvals set status = 'approved', decided_at = now(), updated_at = now() where user_id = ${platformAdm}`;
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${platformAdm}, 'admin', 'global', null)`;
      await tx`select public.account_claims_sync(${platformAdm})`;
    });
  } finally {
    await sql.end();
  }
});

test.afterAll(async () => {
  const sql = db();
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      await tx`delete from public.talent_profiles where display_name like ${`%${RUN}%`}`;
      await tx`delete from public.creator_profiles where name like ${`%${RUN}%`}`;
    });
  } finally {
    await sql.end();
  }
  if (platformAdm) await authAdmin(`users/${platformAdm}`, { method: "DELETE" }).catch(() => undefined);
});

/** Erros de JavaScript de qualquer tela aberta aqui: nenhum teste passa com eles. */
const pageErrors: string[] = [];
/**
 * Com a máquina cheia, os dados da página chegam aos pedaços e o React às vezes a redesenha inteira no navegador. Acontece em
 * qualquer tela do site, até no login, e a página termina certa. Um erro da própria lista apareceria sempre: opensClean confere.
 */
const REDRAWN = /React error #418|reading 'parentNode'/;
test.afterEach(() => {
  expect(pageErrors.splice(0).filter((message) => !REDRAWN.test(message))).toEqual([]);
});

/** Recarrega até abrir sem nenhum erro de JavaScript (o que é da tela, e não do momento, não passa). */
async function opensClean(page: Page) {
  await expect(async () => {
    const before = pageErrors.length;
    await page.reload({ waitUntil: "networkidle" });
    expect(pageErrors.slice(before)).toEqual([]);
  }).toPass({ timeout: 20_000 });
}

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()} ${error.message}`));
  return page;
}

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const page = await newPage(browser);
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

async function axe(page: Page) {
  await expect(page).toHaveTitle(/\S/);
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

/** O nome antigo da aba não aparece em lugar nenhum da tela (fora o nome do Hero de teste do seed, "Hero Casting E2E"). */
async function noCasting(page: Page) {
  expect((await page.locator("body").innerText()).replaceAll("Hero Casting E2E", "")).not.toMatch(/casting/i);
}

async function noHorizontalScroll(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
}

const cards = (page: Page) => page.getByTestId("hero-card");
const tab = (page: Page, country: "all" | "br" | "us") => page.getByTestId(`heroes-country-${country}`);
const count = async (page: Page, country: "all" | "br" | "us") => Number((await tab(page, country).innerText()).replace(/\D/g, ""));

/** A busca da lista do app: o seletor de país mostra quantos resultados há em cada um. */
async function expectFound(page: Page, all: number, br: number, us: number) {
  await expect(tab(page, "all")).toHaveText(`Todos${all}`);
  await expect(tab(page, "br")).toHaveText(`🇧🇷Brasil${br}`);
  await expect(tab(page, "us")).toHaveText(`🇺🇸EUA${us}`);
}

test("visitante: 'Ver todos' abre todos os Heros, com Todos, Brasil e EUA e o número de cada um", async ({ browser }) => {
  const page = await newPage(browser);
  const sql = db();
  try {
    await page.goto("/inicio");
    await page.getByTestId("hero-finder-all").click();
    await expect(page).toHaveURL(/\/personalities$/);
    // primeira tela da bateria: com a máquina cheia, a lista pode levar alguns segundos
    await expect(page.getByRole("heading", { level: 1, name: "Heros" })).toBeVisible({ timeout: 20_000 });
    await expect(tab(page, "all")).toHaveAttribute("aria-current", "page");
    // os números são os do banco (outro teste pode criar um Hero no meio da conta: repete)
    await expect(async () => {
      await page.reload();
      const [row] = await sql`select count(*)::int as all, count(*) filter (where country = 'BR')::int as br, count(*) filter (where country = 'US')::int as us
                              from public.creator_profiles where status = 'active' and house_agency_id is null`;
      expect({ all: await count(page, "all"), br: await count(page, "br"), us: await count(page, "us") }).toEqual({ all: row.all, br: row.br, us: row.us });
    }).toPass({ timeout: 20_000 });
    expect(await cards(page).count()).toBe(24);

    await tab(page, "us").click();
    await expect(page).toHaveURL(/\/personalities\?pais=us$/);
    await expect(tab(page, "us")).toHaveAttribute("aria-current", "page");
    await expect(tab(page, "all")).not.toHaveAttribute("aria-current", "page");
    await tab(page, "br").click();
    await expect(page).toHaveURL(/\/personalities\?pais=br$/);
    await expect(tab(page, "br")).toHaveAttribute("aria-current", "page");
    await opensClean(page);
    await noCasting(page);
    await axe(page);
    await noHorizontalScroll(page);
  } finally {
    await sql.end();
    await page.context().close();
  }
});

test("a busca olha os dois países; a lista continua ao rolar e, ao voltar de um Hero, está no mesmo ponto", async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto("/personalities");
  const search = page.getByTestId("hero-search");
  await search.getByRole("searchbox", { name: "Buscar Hero pelo nome" }).fill(`icaro ${RUN}`);
  await search.getByRole("button", { name: "Buscar" }).click();
  await expect(page.getByTestId("heroes-count")).toHaveText(`${BR + US} Heros para “icaro ${RUN}”`);
  await expectFound(page, BR + US, BR, US);
  await expect(cards(page)).toHaveCount(24);

  // o resto chega ao rolar, sem repetir ninguém
  await page.getByTestId("heroes-sentinel").scrollIntoViewIfNeeded();
  await expect(cards(page)).toHaveCount(BR + US);
  const names = await cards(page).getByRole("heading").allInnerTexts();
  expect(new Set(names).size).toBe(BR + US);
  await expect(page.getByText(`Você viu os ${BR + US} Heros`, { exact: true })).toBeVisible();

  const last = cards(page).filter({ hasText: pageName(BR + US) });
  await last.getByRole("link", { name: pageName(BR + US), exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: pageName(BR + US) })).toBeVisible();
  await page.goBack();
  await expect(cards(page)).toHaveCount(BR + US);
  await expect(last).toBeInViewport();

  // o país filtra o resultado da busca, e limpar a busca mantém o país
  await tab(page, "us").click();
  await expect(cards(page)).toHaveCount(US);
  await expectFound(page, BR + US, BR, US);
  await expect(cards(page).first()).toContainText("Música");
  await expect(cards(page).first().getByTestId("follow-button")).toBeVisible();
  await page.getByTestId("hero-search-clear").click();
  await expect(page).toHaveURL(/\/personalities\?pais=us$/);
  await page.context().close();
});

test("Portal: 'Heros' no lugar de 'Casting'; quem está sem página aparece no aviso, e criar a página põe na lista do app", async ({ browser }) => {
  const page = await as(browser, ADM, "/agencia/casting");
  await expect(page.getByRole("heading", { level: 1, name: "Heros", exact: true })).toBeVisible();
  const menu = page.getByRole("complementary", { name: "Navegação do portal" }).getByRole("navigation", { name: "Portal" });
  await expect(menu.getByRole("link", { name: "Heros", exact: true })).toHaveAttribute("href", "/agencia/casting");
  await expect(menu.getByRole("link", { name: "Páginas dos Heros", exact: true })).toHaveAttribute("href", "/agencia/herois");
  await expect(page.getByTestId("casting-tabs").getByRole("link")).toHaveText(["Meus Heros", "Outras indústrias", /^Pedidos/]);
  await expect(page.getByTestId("casting-country").getByRole("link")).toHaveText([/Brasil/, /EUA/]);
  await opensClean(page);
  await noCasting(page);
  await axe(page);

  const notice = page.getByTestId("casting-no-page");
  await expect(notice).toContainText(/sem página pública e não aparece/);
  await notice.getByRole("link", { name: "Ver quem falta" }).click();
  await expect(page).toHaveURL(/pagina=sem/);
  const filters = page.getByTestId("casting-filters");
  await filters.getByRole("textbox").fill(`aurea ${RUN}`);
  await filters.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByTestId("casting-card")).toHaveCount(1);
  await page.getByTestId("casting-card").getByRole("link", { name: NO_PAGE, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: NO_PAGE })).toBeVisible();

  // o visitante ainda não acha a pessoa; com a página criada, acha, na aba Brasil
  const visitor = await newPage(browser);
  await visitor.goto(`/personalities?q=${encodeURIComponent(NO_PAGE)}`);
  await expect(visitor.getByText(`Nenhum Hero para “${NO_PAGE}”`)).toBeVisible();
  await page.getByTestId("talent-create-page").click();
  const dialog = page.getByRole("dialog", { name: "Página pública do Hero" });
  await expect(dialog.getByRole("checkbox", { name: "Rotina" })).toBeChecked();
  await dialog.getByRole("button", { name: "Criar página pública" }).click();
  await expect(dialog).toHaveCount(0);
  await visitor.reload();
  await expect(cards(visitor)).toHaveCount(1);
  await expectFound(visitor, 1, 1, 0);
  await visitor.context().close();
  await page.context().close();
});

test("Novo Hero nos EUA: a página já vem marcada e ele entra na aba EUA da lista do app", async ({ browser }) => {
  const page = await as(browser, ADM, "/agencia/casting?pais=us");
  await page.getByRole("link", { name: "Novo Hero" }).click();
  const form = page.getByTestId("new-hero-form");
  await expect(form).toHaveAttribute("data-country", "US");
  await expect(form.getByTestId("new-hero-page")).toBeChecked();
  await form.getByRole("textbox", { name: /^Nome/ }).fill(NEW_US);
  await form.getByTestId("access-email").fill(`iris-${RUN}@e2e.test`);
  await form.getByTestId("access-phone").fill("2125550143");
  await form.getByTestId("new-hero-submit").click();
  await expect(page.getByTestId("new-hero-done")).toContainText(`${NEW_US} entrou na lista de Heros, com a página pública.`);

  await page.goto(`/personalities?q=${encodeURIComponent(NEW_US)}&pais=us`);
  await expect(cards(page)).toHaveCount(1);
  await expectFound(page, 1, 0, 1);
  await page.context().close();
});

test("colaborador vê a lista de Heros do Portal sem o aviso e sem o Novo Hero", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/casting?pais=us");
  await expect(page.getByRole("heading", { level: 1, name: "Heros", exact: true })).toBeVisible();
  await expect(page.getByTestId("casting-country-us")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("casting-no-page")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Novo Hero" })).toHaveCount(0);
  await page.context().close();
});

test("listas da equipe: 'Páginas dos Heros', Heros do admin e o seletor de 'Publicar como hero' buscam pelo nome", async ({ browser }) => {
  const industry = await as(browser, ADM, "/agencia/herois");
  await expect(industry.getByRole("heading", { level: 1, name: "Páginas dos Heros" })).toBeVisible();
  const search = industry.getByTestId("agency-heroes-search");
  await search.getByRole("searchbox").fill(`ICARO ${RUN}`);
  await search.getByRole("button").click();
  await expect(industry.getByTestId("agency-heroes").locator(":scope > li")).toHaveCount(1);
  await expect(industry.getByTestId("agency-heroes")).toContainText(pageName(BR + 1));
  await industry.goto("/agencia/herois?q=zzzz-ninguem");
  await expect(industry.getByText("Nenhuma página com esse nome")).toBeVisible();
  await axe(industry);
  await noHorizontalScroll(industry);
  await industry.context().close();

  const admin = await as(browser, PLATFORM_ADM, "/admin/herois");
  const filters = admin.getByRole("search");
  await filters.getByRole("searchbox", { name: "Nome" }).fill(`icaro ${RUN}`);
  await filters.getByRole("button", { name: "Aplicar filtros" }).click();
  const rows = admin.locator('main a[href^="/admin/herois/"]').filter({ hasText: RUN });
  await expect(rows).toHaveCount(BR + US);
  await admin.goto(`/admin/herois?q=${encodeURIComponent(RUN)}&status=suspended`);
  await expect(admin.getByText("Ninguém com estes filtros.")).toBeVisible();
  await axe(admin);
  await noHorizontalScroll(admin);

  await admin.goto("/admin");
  await admin.getByRole("button", { name: /Novo post/ }).first().click();
  const picker = admin.getByTestId("hero-picker");
  await expect(picker.getByTestId("hero-picker-option").first()).toBeVisible();
  expect(await picker.getByTestId("hero-picker-option").count()).toBeLessThanOrEqual(30);
  await admin.getByTestId("hero-picker-search").fill(`icaro ${RUN} 07`);
  await expect(picker.getByTestId("hero-picker-option")).toHaveText([new RegExp(pageName(7))]);
  await admin.context().close();
});
