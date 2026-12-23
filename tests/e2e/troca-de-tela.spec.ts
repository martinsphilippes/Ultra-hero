import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { loginWithPassword } from "./helpers/login";

// Sair de uma tela e chegar na outra (pedido de 23/12/2026):
//   • A Onda abre ao público em 01/01/2027. Até lá, os botões que levavam a ela (não encontrado, voltar de um link, listas
//     vazias) levam à Social; a equipe Groscove, que já entra na Onda, continua indo para ela.
//   • No celular, trocar de tela com a página rolada abre a tela nova no topo. Voltar devolve onde a pessoa estava, e as
//     abas da agenda (que trocam só o miolo) não mexem na rolagem.
//
// Só leitura. Roda no Supabase local (scripts/e2e-local/up.sh e run.sh).

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";

// tela baixa: nas mais altas a tela de carregamento cabe inteira, e o navegador já parava no topo
const IPHONE = devices["iPhone 13"];
const PHONE = { viewport: IPHONE.viewport, userAgent: IPHONE.userAgent, isMobile: true, hasTouch: true, locale: "pt-BR", timezoneId: "America/Sao_Paulo" };

test.skip(!PASSWORD || !ADM || !STAFF || !OUTSIDER, "precisa do Supabase local (scripts/e2e-local)");

/** A Onda está fechada para quem vê esta tela (o selo "Em breve" na aba). */
const ondaClosed = async (page: Page) => (await page.getByTestId("nav-explore-soon").count()) > 0;

/** O botão da tela leva à Social com a Onda fechada e à Onda depois, e a tela de chegada abre. */
async function expectExit(page: Page, labelWhenOpen: string, ondaHref: RegExp) {
  const closed = await ondaClosed(page);
  const button = page.getByRole("main").getByRole("link", { name: closed ? "Ir para a Social" : labelWhenOpen, exact: true });
  await expect(button).toHaveAttribute("href", closed ? "/inicio" : ondaHref);
  await button.click();
  await expect(page).toHaveURL(closed ? /\/inicio$/ : ondaHref);
  await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
}

test.describe("a Onda fechada não recebe quem saiu de uma tela sem conteúdo", () => {
  test("visitante: conteúdo e programa que não existem", async ({ page }) => {
    for (const [path, title] of [["/content/nao-existe-e2e", "Conteúdo não encontrado"], ["/programs/nao-existe-e2e", "Programa não encontrado"]] as const) {
      await page.goto(path);
      await expect(page.getByText(title, { exact: true })).toBeVisible();
      await expectExit(page, "Onda", /\/explore$/);
    }
  });

  test("conta sem nada guardado: as listas vazias levam a uma tela aberta", async ({ page }) => {
    await loginWithPassword(page, OUTSIDER, PASSWORD, "/profile/favorites");
    const empty = [
      ["/profile/favorites", "Nenhum favorito ainda", "Explorar conteúdos", /\/explore$/],
      ["/profile/receitas", "Nenhuma receita salva ainda", "Explorar receitas", /\/explore$/],
      ["/profile/lista-de-compras", "Sua lista de compras está vazia", "Explorar receitas", /\/explore\?tab=receitas$/],
      ["/profile/evolution", "Sua jornada começa agora", "Explorar conteúdos", /\/explore$/],
      ["/explore/lists/00000000-0000-4000-8000-000000000000", "Lista não encontrada.", "Voltar às listas", /\/explore\?tab=listas$/],
    ] as const;
    for (const [path, title, label, onda] of empty) {
      await page.goto(path);
      await expect(page.getByText(title, { exact: true })).toBeVisible();
      await expectExit(page, label, onda);
    }
    // o card Evolução do Hoje, sem nenhum programa em andamento
    await page.goto("/profile/today?secao=evolucao");
    const programs = page.getByTestId("continue-programs");
    await expect(programs.getByText("Nenhum programa em andamento", { exact: true })).toBeVisible();
    await expect(programs.getByRole("link")).toHaveAttribute("href", (await ondaClosed(page)) ? "/inicio" : "/explore?tab=programas");
  });

  test("equipe Groscove, que já entra na Onda: o botão continua levando a ela", async ({ page }) => {
    await loginWithPassword(page, STAFF, PASSWORD, "/content/nao-existe-e2e");
    await expect(page.getByText("Conteúdo não encontrado", { exact: true })).toBeVisible();
    expect(await ondaClosed(page)).toBe(false);
    await expectExit(page, "Onda", /\/explore$/);
  });
});

test.describe("no celular, a tela nova abre no topo", () => {
  test.describe.configure({ mode: "serial" });
  const scrollY = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

  /** O conteúdo da tela chegou: o título está lá (a tela de carregamento não tem título). */
  const arrived = (page: Page, title: string) => expect(page.getByRole("main").getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();

  /** Rola e confere que a página rolou mesmo (senão o teste passaria à toa). */
  async function scrollDown(page: Page, y: number) {
    await expect
      .poll(async () => {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        return scrollY(page);
      })
      .toBe(y);
  }

  /** Com o conteúdo na tela, a rolagem está em `y` e fica lá. */
  async function expectRest(page: Page, y: number) {
    await expect.poll(() => scrollY(page)).toBe(y);
    await page.waitForTimeout(500);
    expect(await scrollY(page)).toBe(y);
  }

  async function phone(browser: Browser) {
    const context = await browser.newContext(PHONE);
    return { context, page: await context.newPage() };
  }

  test("menu do Portal: vai ao topo; o voltar devolve o ponto; as abas da agenda não rolam", async ({ browser }) => {
    test.setTimeout(120_000);
    const { context, page } = await phone(browser);
    await loginWithPassword(page, ADM, PASSWORD, "/agencia");
    const openFromMenu = async (name: string, url: RegExp) => {
      await page.getByRole("button", { name: "Abrir menu" }).click();
      await page.getByRole("dialog").getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(url);
      await arrived(page, name);
    };

    await page.goto("/agencia");
    await page.waitForLoadState("networkidle");
    await scrollDown(page, 500);
    await openFromMenu("Heros", /\/agencia\/casting$/);
    await expectRest(page, 0);
    await page.goBack();
    await expect(page).toHaveURL(/\/agencia$/);
    await expectRest(page, 500);
    await openFromMenu("Marcas", /\/agencia\/marcas$/);
    await expectRest(page, 0);

    // as abas da agenda trocam só o miolo, embaixo delas: a tela fica onde está
    await openFromMenu("Agenda", /\/agencia\/agenda$/);
    await scrollDown(page, 60);
    await page.getByTestId("agenda-tab-rotina").click();
    await expect(page).toHaveURL(/\/agencia\/agenda\/rotina$/);
    await expect(page.getByTestId("routine-week")).toBeVisible();
    await expectRest(page, 60);
    await context.close();
  });

  test("entrar com e-mail e senha abre a Social no topo, e a lista de Heros também", async ({ browser }) => {
    const { context, page } = await phone(browser);
    await loginWithPassword(page, OUTSIDER, PASSWORD, "/inicio");
    await expect(page).toHaveURL(/\/inicio$/);
    await expect(page.getByTestId("hero-finder-all")).toBeVisible();
    await expectRest(page, 0);
    await page.getByTestId("hero-finder-all").click();
    await expect(page).toHaveURL(/\/personalities$/);
    await arrived(page, "Heros");
    await expectRest(page, 0);
    await context.close();
  });
});
