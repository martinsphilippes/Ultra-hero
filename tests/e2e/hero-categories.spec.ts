import { expect, test, type Page } from "@playwright/test";
import { loginAs } from "./helpers/login";

// Lista de Heros (/personalities, aberta pela Social) com as categorias do Hero (0049): os chips ("Todas" + as do admin) só
// existem quando alguma categoria tem Hero, e os selos ficam nos cartões; telas do admin. Só leitura: nada é gravado. Sem
// categoria em uso no banco, os testes que dependem delas se pulam. A divisão por país está em heros-todos.spec.ts.

const heroCards = (page: Page) => page.getByTestId("hero-card");
const heroCard = (page: Page, slug: string) => heroCards(page).filter({ has: page.locator(`a[href="/personalities/${slug}"]`) });

async function openList(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Heros" })).toBeVisible();
  await expect(heroCards(page).first()).toBeVisible();
  const group = page.getByRole("group", { name: "Filtrar por categoria" });
  return { group, chips: group.getByRole("link"), available: (await group.count()) > 0 };
}

test.describe("lista de Heros: categorias", () => {
  test("'Todas' vem primeiro e marcada, sem chips de pilar; sem categoria em uso, nem chips nem selos", async ({ page }) => {
    const { chips, available } = await openList(page, "/personalities");
    await expect(page.getByText("Atletas, artistas e chefs que você acompanha.")).toBeVisible();
    if (!available) {
      await expect(page.getByTestId("hero-category-badge")).toHaveCount(0);
      return;
    }
    await expect(chips.first()).toHaveText("Todas");
    await expect(chips.first()).toHaveAttribute("aria-current", "true");
    await expect(chips.first()).toHaveAttribute("href", "/personalities");
    // os pilares saíram da lista de Heros
    for (const pillar of ["Rotina", "Treino", "Nutrição"]) await expect(chips.filter({ hasText: pillar })).toHaveCount(0);
  });

  test("categoria desconhecida na URL cai em 'Todas'; o chip navega e o voltar restaura", async ({ page }) => {
    const { chips, available } = await openList(page, "/personalities?categoria=nao-existe-123");
    test.skip(!available, "nenhuma categoria em uso no banco");
    await expect(chips.first()).toHaveAttribute("aria-current", "true");
    const total = await heroCards(page).count();
    await chips.first().click();
    await expect(page).toHaveURL(/\/personalities$/);
    await expect(heroCards(page)).toHaveCount(total);
    await page.goBack();
    await expect(page).toHaveURL(/\/personalities\?categoria=nao-existe-123$/);
    await expect(chips.first()).toHaveAttribute("aria-current", "true");
  });

  test("chips do seed na ordem do admin; Esporte filtra, fica na URL e o voltar restaura", async ({ page }) => {
    const { chips, group, available } = await openList(page, "/personalities");
    test.skip(!available, "nenhuma categoria em uso no banco");
    await expect(chips).toHaveText(["Todas", "Esporte", "Música", "Gastronomia", "Arte e Entretenimento"]);

    await group.getByRole("link", { name: "Esporte", exact: true }).click();
    await expect(page).toHaveURL(/\/personalities\?categoria=esporte$/);
    await expect(group.getByRole("link", { name: "Esporte", exact: true })).toHaveAttribute("aria-current", "true");
    await expect(page.getByTestId("heroes-count")).toHaveText("4 Heros");
    const cards = heroCards(page);
    await expect(cards).toHaveCount(4);
    for (let i = 0; i < 4; i++) await expect(cards.nth(i).getByTestId("hero-category-badge").first()).toHaveText("Esporte");

    await page.goBack();
    await expect(page).toHaveURL(/\/personalities$/);
    await expect(chips.first()).toHaveAttribute("aria-current", "true");
  });

  test("Anitta mostra 2 selos (Música, Arte e Entretenimento) e aparece nas duas", async ({ page }) => {
    const { available } = await openList(page, "/personalities?q=anitta");
    test.skip(!available, "nenhuma categoria em uso no banco");
    await expect(heroCard(page, "anitta").getByTestId("hero-category-badge")).toHaveText(["Música", "Arte e Entretenimento"]);
    for (const slug of ["musica", "arte-e-entretenimento"]) {
      await openList(page, `/personalities?categoria=${slug}`);
      await expect(heroCard(page, "anitta")).toBeVisible();
      await expect(page.getByTestId("heroes-count")).toHaveText("1 Hero");
    }
    await openList(page, "/personalities?categoria=gastronomia");
    await expect(heroCards(page)).toHaveCount(1);
    await expect(heroCard(page, "erick-jacquin").getByTestId("hero-category-badge")).toHaveText(["Gastronomia"]);
  });
});

test.describe("admin: categorias dos Heros (só leitura)", () => {
  test("a tela abre pelo menu do portal; com a 0049 lista as 4 do seed com a contagem", async ({ page }, testInfo) => {
    await loginAs(page, "admin");
    if (testInfo.project.name === "desktop") {
      await page.getByRole("link", { name: "Categorias dos Heros" }).first().click();
      await expect(page).toHaveURL(/\/admin\/hero-categories$/);
    } else {
      await page.goto("/admin/hero-categories");
    }
    await expect(page.getByRole("heading", { level: 1, name: "Categorias dos Heros" })).toBeVisible();
    const rows = page.getByTestId("hero-category-row");
    const notice = page.getByTestId("hero-categories-unavailable");
    await expect(rows.first().or(notice)).toBeVisible();
    test.skip((await rows.count()) === 0, "banco sem a 0049: a tela mostra o aviso");
    await expect(page.getByRole("button", { name: "Nova categoria" })).toBeVisible();
    await expect(rows.filter({ hasText: "esporte" }).first().getByTestId("hero-category-count")).toHaveText("Heros: 4");
    await expect(rows.filter({ hasText: "gastronomia" }).first().getByTestId("hero-category-count")).toHaveText("Heros: 1");
    // o diálogo de edição abre com o rótulo e o slug (sem salvar)
    await page.getByRole("button", { name: "Editar · Esporte" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Nome (pt-BR)")).toHaveValue("Esporte");
    await expect(dialog.getByLabel("Slug (endereço)")).toHaveValue("esporte");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toBeHidden();
  });

  test("a tela do Hero mostra o campo Categorias (até 2, em ordem)", async ({ page }) => {
    await loginAs(page, "admin");
    await page.goto("/admin/herois?q=anitta");
    await page.locator('main a[href^="/admin/herois/"]').filter({ hasText: "Anitta" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Anitta" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Categorias" })).toBeVisible();
    const field = page.getByTestId("hero-categories-field");
    const notice = page.getByTestId("hero-categories-unavailable");
    await expect(field.or(notice)).toBeVisible();
    test.skip((await field.count()) === 0, "banco sem a 0049: a seção mostra o aviso");
    const first = page.getByTestId("hero-category-first");
    const second = page.getByTestId("hero-category-second");
    await expect(first.locator("option:checked")).toHaveText("Música");
    await expect(second.locator("option:checked")).toHaveText("Arte e Entretenimento");
    // a segunda lista não oferece a primeira escolhida; sem mudança, salvar fica desligado
    await expect(second.locator("option", { hasText: "Música" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Salvar categorias" })).toBeDisabled();
  });
});
