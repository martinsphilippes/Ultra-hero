import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Navegação por perfil (Fase 8 do roadmap, A10: "testar ... navegação"). O que cada perfil vê no menu e para onde volta
// quando abre um portal que não é dele:
// - Indústria: o ADM e a Presidência veem Aprovações e Acessos; a equipe não vê esses itens nem os de Gestor e ADM
//   (Heros, Patrocínios, Configurações, Funcionários, Histórico) e, se digitar o endereço, volta ao início da Indústria.
// - A barra tem só três abas: Social, Onda e, para quem tem portal, Portal (22/12/2026). Perfil e Comprar ficam no menu do
//   avatar. Todos entram na Social.
// - Quem tem mais de um portal (o ADM da plataforma: Administração, Indústria e Marca) vai da aba Portal à escolha de
//   portais, também na barra de baixo do celular, que segue aparecendo dentro do portal. (Uma conta não junta Indústria,
//   Marca e Hero: um perfil de negócio por e-mail, 0116.)
// - A pessoa de uma organização parceira (Belgos) abre pela aba Portal o Plano de projetos e só vê o que é dela.
// - Quem abre o portal de outro perfil (link encaminhado, endereço digitado) vai ao próprio portal; sem portal, à Social.
// (A entrada de cada perfil depois do login está em numeros-conar-entrada e cadastro-aprovacao.)
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh). A conta do ADM da plataforma e a da parceira nascem aqui
// (API de administração do Auth, como no seed) e saem no fim.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const PRESIDENCY = process.env.E2E_PRESIDENCY_EMAIL ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const AUTH_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const RUN = Date.now().toString(36);
const PLATFORM_ADM = `adm-plataforma-${RUN}@e2e.test`;
const PARTNER = `parceira-${RUN}@e2e.test`;
const created: string[] = [];

async function authAdmin(path: string, init: RequestInit) {
  const res = await fetch(`${AUTH_URL}/auth/v1/admin/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`auth admin ${path}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

// boas-vindas de cada área já vistas, como nas contas do seed (o cartão abre no primeiro acesso e cobriria os cliques)
const WELCOME_SEEN = Object.fromEntries(["app", "heroi", "marca", "agencia"].map((area) => [`uh_welcome_seen_${area}`, true]));

async function createAccount(email: string, name: string): Promise<string> {
  const user_metadata = { full_name: name, display_name: name, ...WELCOME_SEEN };
  const body = await authAdmin("users", { method: "POST", body: JSON.stringify({ email, password: PASSWORD, email_confirm: true, user_metadata }) });
  created.push(body.id as string);
  return body.id as string;
}

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !PRESIDENCY || !ADM || !STAFF || !OUTSIDER || !DB_URL || !AUTH_URL || !SERVICE_KEY, "precisa do Supabase local (scripts/e2e-local)");

test.beforeAll(async () => {
  const platformAdm = await createAccount(PLATFORM_ADM, "ADM Plataforma E2E");
  const partner = await createAccount(PARTNER, "Parceira Nova E2E");
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      for (const id of [platformAdm, partner]) await tx`update public.account_approvals set status = 'approved', decided_at = now(), updated_at = now() where user_id = ${id}`;
      // ADM da plataforma: o papel admin global abre Administração e a supervisão da Indústria e da Marca
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${platformAdm}, 'admin', 'global', null)`;
      // a pessoa da organização parceira (0147): entra pela organização, sem papel na Indústria
      const [belgos] = await tx`select id from public.group_project_partners where agency_id = ${agency} and lower(name) = 'belgos'`;
      await tx`insert into public.group_project_partner_members (partner_id, user_id, display_name) values (${belgos.id}, ${partner}, 'Parceira Nova E2E')`;
      for (const id of [platformAdm, partner]) await tx`select public.account_claims_sync(${id})`;
    });
  } finally {
    await sql.end();
  }
});

test.afterAll(async () => {
  for (const id of created) await authAdmin(`users/${id}`, { method: "DELETE" }).catch(() => undefined);
});

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

/** Login sem destino pedido: termina onde a entrada mandar (a Social). */
async function loginPlain(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await page.goto("/login?mode=password");
  const box = page.getByTestId("have-password");
  await box.getByLabel("E-mail").fill(email);
  await box.locator('input[name="password"]').fill(PASSWORD);
  await box.getByRole("button", { name: "Entrar com senha" }).click();
  await expect(page).not.toHaveURL(/\/(login|entrada)(\?|$)/, { timeout: 30_000 });
  return page;
}

/** Abre um endereço logo depois de um desvio: a troca de tela anterior ainda pode estar terminando e cancela o primeiro goto. */
async function go(page: Page, path: string) {
  await expect(() => page.goto(path)).toPass({ timeout: 15_000 });
}

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

/** O menu lateral do portal (computador). */
function portalMenu(page: Page): Locator {
  return page.getByRole("complementary", { name: "Navegação do portal" }).getByRole("navigation", { name: "Portal" });
}

async function expectMenu(page: Page, shown: string[], hidden: string[]) {
  const menu = portalMenu(page);
  for (const name of shown) await expect(menu.getByRole("link", { name, exact: true })).toBeVisible();
  for (const name of hidden) await expect(menu.getByRole("link", { name, exact: true })).toHaveCount(0);
}

/** Barra de baixo do celular (some a partir do tablet). */
function bottomNav(page: Page): Locator {
  return page.getByRole("navigation", { name: "Navegação principal" });
}

/** As abas da barra, na ordem ("Onda" leva o selo "Em breve" até a data de abertura). */
async function expectTabs(page: Page, portal: boolean) {
  await expect(bottomNav(page).getByRole("link")).toHaveText(["Social", /Onda$/, ...(portal ? ["Portal"] : [])]);
}

const APPROVER_ONLY = ["Aprovações", "Acessos"];
const MANAGER_UP = ["Páginas dos Heros", "Patrocínios", "Configurações"];
const ADMIN_ONLY = ["Funcionários", "Histórico"];

test("Indústria: ADM e Presidência veem Aprovações e Acessos; a equipe não, e o endereço a devolve ao início", async ({ browser }) => {
  const adm = await as(browser, ADM, "/agencia");
  // "Heros" (antes "Casting") é a lista de todos os Heros; os perfis públicos ficam em "Páginas dos Heros"
  await expectMenu(adm, ["Início", "Heros", ...APPROVER_ONLY, ...MANAGER_UP, ...ADMIN_ONLY, "Plano de projetos", "Publicidade (CONAR)"], ["Casting"]);
  await portalMenu(adm).getByRole("link", { name: "Heros", exact: true }).click();
  await expect(adm).toHaveURL(/\/agencia\/casting$/);
  await expect(adm.getByRole("heading", { level: 1, name: "Heros" })).toBeVisible();
  await adm.context().close();

  const jon = await as(browser, PRESIDENCY, "/agencia");
  await expectMenu(jon, ["Início", ...APPROVER_ONLY, "Plano de projetos"], []);
  await jon.context().close();

  const staff = await as(browser, STAFF, "/agencia");
  await expectMenu(staff, ["Início", "Publicar", "Heros", "Pipeline", "Tarefas", "Agenda", "Plano de projetos", "Publicidade (CONAR)", "Meu cadastro"], [...APPROVER_ONLY, ...MANAGER_UP, ...ADMIN_ONLY]);
  await axe(staff);
  for (const path of ["/agencia/aprovacoes", "/agencia/acessos", "/agencia/equipe", "/agencia/casting/novo"]) {
    await go(staff, path);
    await expect(staff, path).toHaveURL(/\/agencia$/);
  }
  await staff.context().close();
});

test("mais de um portal (ADM da plataforma): entra na Social, e a aba Portal leva à escolha; no celular, a barra de baixo também", async ({ browser }) => {
  const page = await loginPlain(browser, PLATFORM_ADM);
  await expect(page).toHaveURL(/\/inicio$/);
  await page.getByRole("navigation", { name: "Navegação principal" }).filter({ visible: true }).getByRole("link", { name: "Portal", exact: true }).click();
  await expect(page).toHaveURL(/\/portais$/);
  await expect(page.getByRole("heading", { level: 1, name: "Seus portais" })).toBeVisible();
  const portals = page.getByTestId("profile-portals");
  for (const key of ["admin", "agency", "brand"]) await expect(portals.getByTestId(`profile-portal-${key}`)).toBeVisible();
  await expect(portals.getByRole("link")).toHaveCount(3);
  await axe(page);

  // no celular: a barra de baixo tem só Social, Onda e Portal, com o Portal marcado na escolha
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const bar = bottomNav(page);
  await expectTabs(page, true);
  await expect(bar.getByTestId("nav-portal")).toHaveAttribute("href", "/portais");
  await expect(bar.getByTestId("nav-portal")).toHaveAttribute("aria-current", "page");
  await portals.getByTestId("profile-portal-admin").click();
  await expect(page).toHaveURL(/\/admin$/);
  // dentro do portal a barra continua, com a aba Portal marcada; ela volta à escolha
  await expect(bar.getByTestId("nav-portal")).toHaveAttribute("aria-current", "page");
  await bar.getByTestId("nav-portal").click();
  await expect(page).toHaveURL(/\/portais$/);
  await portals.getByTestId("profile-portal-agency").click();
  await expect(page).toHaveURL(/\/agencia$/);
  // na Social, a aba Portal aparece sem estar marcada; a lista de Heros, aberta por ela, mantém a Social marcada
  await bar.getByRole("link", { name: "Social", exact: true }).click();
  await expect(page).toHaveURL(/\/inicio$/);
  await expect(bar.getByTestId("nav-portal")).not.toHaveAttribute("aria-current", "page");
  await page.getByTestId("hero-finder-all").click();
  await expect(page).toHaveURL(/\/personalities$/);
  await expect(bar.getByRole("link", { name: "Social", exact: true })).toHaveAttribute("aria-current", "page");
  await page.context().close();
});

test("organização parceira: a aba Portal abre o Plano de projetos, e ela só vê o que é dela", async ({ browser }) => {
  const page = await loginPlain(browser, PARTNER);
  await expect(page).toHaveURL(/\/inicio$/);
  await page.getByRole("navigation", { name: "Navegação principal" }).filter({ visible: true }).getByRole("link", { name: "Portal", exact: true }).click();
  await expect(page).toHaveURL(/\/projetos\/plano$/);
  await expectMenu(page, ["Plano de projetos", "Meus projetos", "Avisos e mensagens"], ["Início", "Pipeline", "Heros"]);
  for (const path of ["/agencia", "/agencia/plano-de-projetos", "/marca"]) {
    await go(page, path);
    await expect(page, path).toHaveURL(/\/projetos\/plano$/);
  }
  await page.context().close();
});

test("sem portal: sem a aba Portal, Perfil e Comprar no avatar, e os portais pelo endereço devolvem à Social", async ({ browser }) => {
  const page = await loginPlain(browser, OUTSIDER);
  await expect(page).toHaveURL(/\/inicio$/);
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = bottomNav(page);
  await expectTabs(page, false);
  await expect(bar.getByRole("link", { name: "Social", exact: true })).toHaveAttribute("aria-current", "page");
  // Perfil e Comprar saíram da barra: continuam a um toque, no menu do avatar
  await page.getByTestId("header-account-button").click();
  await expect(page.getByTestId("header-profile-link")).toHaveAttribute("href", "/profile");
  await expect(page.getByTestId("header-shop-link")).toBeVisible();
  await axe(page);
  await page.getByTestId("header-profile-link").click();
  await expect(page).toHaveURL(/\/profile$/);
  for (const path of ["/agencia", "/marca", "/heroi"]) {
    await go(page, path);
    await expect(page, path).toHaveURL(/\/inicio$/);
  }
  await page.context().close();
});
