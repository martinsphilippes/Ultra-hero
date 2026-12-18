import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { loginWithPassword } from "./helpers/login";

// Importação do Plano de projetos (Fase 5 do roadmap, A12; 0152). A gestora da Groscove baixa o modelo, envia uma planilha
// com linhas novas, repetidas, já existentes, com número usado, sem nome e de total; diz a qual nível corresponde a
// prioridade "Alta", confere a prévia e importa: entram só as novas, cada uma com as 30 microetapas, e nada se repete
// (mandar o mesmo arquivo de novo não cria nada). O histórico guarda o original para baixar. A equipe, que ficou como
// responsável, recebe um aviso só com a contagem e não importa (só baixa o modelo); quem não é da Indústria não entra.
// Por fim, "Novo projeto" cria um projeto pela tela e recusa nome repetido.
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0152 e as contas do seed de lá. Sem essas contas
// o spec pula: o banco publicado só terá a 0152 depois da publicação autorizada.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const GROSCOVE = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";

const STAFF_NAME = "Equipe Groscove E2E";
const RUN = Date.now().toString(36);
const FILE = `plano-will-${RUN}.csv`;
const NEW_A = `Importado A ${RUN}`;
const NEW_B = `Importado B ${RUN}`;
const MANUAL = `Projeto pela tela ${RUN}`;

/** A planilha do Will, como o Excel em português salva (CSV com ";" e BOM). Linha 1 = cabeçalho. */
function planilha(): Buffer {
  const rows = [
    ["Nº", "Projeto", "Prioridade", "Responsável", "Prazo", "Valor (R$)", "Observações"],
    ["", NEW_A, "Urgente", STAFF, "31/12/2027", "R$ 1.500,00", "Primeira linha"], // 2: novo
    ["", NEW_B, "Alta", STAFF, "", "", ""], // 3: "Alta" → a gestora diz que é Importante
    ["", `${NEW_A.toLowerCase()}!`, "Urgente", "", "", "", ""], // 4: repetido da linha 2
    ["", "4WAY – Escola de Ingles", "Estrutural", "", "", "", ""], // 5: já existe (Nº 1 da carga da 0137)
    ["", "", "Urgente", STAFF, "", "", ""], // 6: sem nome
    ["", "Total", "", "", "", "", ""], // 7: linha de total, fora desde o começo
    ["2", `Número usado ${RUN}`, "Urgente", "", "", "", ""], // 8: o Nº 2 já é de outro projeto
  ];
  return Buffer.from(`\uFEFF${rows.map((r) => r.join(";")).join("\r\n")}\r\n`, "utf8");
}

async function axe(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

async function noHorizontalScroll(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
}

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", acceptDownloads: true });
  const page = await context.newPage();
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

function row(page: Page, n: number) {
  return page.locator(`[data-testid="plan-import-row"][data-row="${n}"]`);
}

test.describe("importação do Plano de projetos (0152)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!PASSWORD || !GROSCOVE || !STAFF || !OUTSIDER, "contas do Supabase local ausentes (scripts/e2e-local/up.sh)");

  test("gestora: modelo, prévia com duplicidades, correspondência da prioridade, importação e histórico", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o fluxo grava no banco: roda uma vez (desktop), com a checagem de 390 px dentro dele");
    test.setTimeout(300_000);
    const page = await as(browser, GROSCOVE, "/agencia/plano-de-projetos");

    // a porta fica no Plano de projetos (Gestor+)
    await page.getByTestId("plan-import-link").click();
    await expect(page).toHaveURL(/\/agencia\/plano-de-projetos\/importar$/);
    await expect(page.getByTestId("plan-import-page")).toBeVisible();
    await expect(page.getByTestId("plan-import-history")).toBeVisible();
    await axe(page);

    // modelo para baixar: .xlsx (zip) e .csv no separador do português
    const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByTestId("plan-template-xlsx").click()]);
    expect(xlsx.suggestedFilename()).toBe("modelo-plano-de-projetos.xlsx");
    expect(readFileSync(await xlsx.path()).subarray(0, 2).toString("latin1")).toBe("PK");
    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("plan-template-csv").click()]);
    expect(csv.suggestedFilename()).toBe("modelo-plano-de-projetos.csv");
    expect(readFileSync(await csv.path(), "utf8")).toMatch(/^\uFEFFNº;Projeto;Prioridade;Categoria;Nota;Situação;Objetivo;Responsável \(Groscove\);/);

    // a planilha: colunas reconhecidas pelos títulos
    await page.getByTestId("plan-import-file").setInputFiles({ name: FILE, mimeType: "text/csv", buffer: planilha() });
    await expect(page.getByTestId("plan-import-columns")).toBeVisible();
    const targets = page.getByTestId("plan-import-column");
    await expect(targets).toHaveCount(7);
    await expect(targets.nth(0)).toHaveAttribute("data-target", "number");
    await expect(targets.nth(1)).toHaveAttribute("data-target", "name");
    await expect(targets.nth(3)).toHaveAttribute("data-target", "owner");
    await expect(targets.nth(6)).toHaveAttribute("data-target", "notes");

    // prévia: o que entra, o que fica de fora e por quê
    await expect(row(page, 2)).toHaveAttribute("data-outcome", "create");
    await expect(row(page, 2)).toContainText(`Responsável: ${STAFF_NAME}`);
    await expect(row(page, 2)).toContainText("Prazo: 31/12/2027");
    await expect(row(page, 3)).toHaveAttribute("data-outcome", "error");
    await expect(row(page, 3)).toContainText("Prioridade não reconhecida: Alta");
    await expect(row(page, 4)).toHaveAttribute("data-outcome", "repeated");
    await expect(row(page, 4)).toContainText("Repetido (linha 2)");
    await expect(row(page, 5)).toHaveAttribute("data-outcome", "exists");
    await expect(row(page, 5)).toContainText("Já existe · Nº 1");
    await expect(row(page, 6)).toHaveAttribute("data-outcome", "error");
    await expect(row(page, 6)).toContainText("Sem nome do projeto");
    await expect(row(page, 7)).toHaveAttribute("data-outcome", "excluded");
    await expect(row(page, 8)).toHaveAttribute("data-outcome", "number_taken");
    await expect(row(page, 8)).toContainText("Nº 2 já é de");

    // "Alta" não é um dos 4 níveis: importar fica travado até a gestora dizer o que é
    await expect(page.getByTestId("plan-import-undecided")).toBeVisible();
    await expect(page.getByTestId("plan-import-confirm")).toBeDisabled();
    await page.locator('[data-testid="plan-import-priority-map"][data-key="alta"] select').selectOption("important");
    await expect(row(page, 3)).toHaveAttribute("data-outcome", "create");
    await expect(page.getByTestId("plan-import-summary")).toHaveText("2 projetos novos · 5 linhas ficam de fora");
    await expect(page.getByTestId("plan-import-confirm")).toBeEnabled();
    await expect(page.getByTestId("plan-import-confirm")).toHaveText("Importar 2 projetos");
    await axe(page);
    await noHorizontalScroll(page);

    // filtros
    await page.getByTestId("plan-import-filter-skip").click();
    await expect(page.getByTestId("plan-import-row")).toHaveCount(5);
    await page.getByTestId("plan-import-filter-create").click();
    await expect(page.getByTestId("plan-import-row")).toHaveCount(2);
    await page.getByTestId("plan-import-filter-all").click();
    await expect(page.getByTestId("plan-import-row")).toHaveCount(7);

    // importar: o banco cria só as novas e conta as que ficaram de fora
    await page.getByTestId("plan-import-confirm").click();
    const result = page.getByTestId("plan-import-result");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("plan-import-result-summary")).toHaveText("2 projetos criados · 3 ficaram de fora");
    await expect(result.locator('[data-testid="plan-import-result-row"][data-outcome="created"]')).toHaveCount(2);
    await expect(result.locator('[data-testid="plan-import-result-row"][data-row="5"]')).toHaveAttribute("data-outcome", "exists");
    await axe(page);

    // o histórico guarda o original e os projetos criados
    const item = page.getByTestId("plan-import-history-item").filter({ hasText: FILE });
    await expect(item).toBeVisible();
    await expect(item.getByTestId("plan-import-history-counts")).toContainText("7 linhas · 2 criados · 5 de fora");
    const [original] = await Promise.all([page.waitForEvent("download"), item.getByTestId("plan-import-download").click()]);
    expect(original.suggestedFilename()).toBe(FILE);
    expect(readFileSync(await original.path(), "utf8")).toContain(NEW_A);

    // o projeto novo: ficha com o que veio da planilha e as 30 microetapas do modelo padrão
    await result.locator('[data-testid="plan-import-result-row"][data-row="2"] a').click();
    await expect(page).toHaveURL(/\/agencia\/plano-de-projetos\/\d+$/);
    const project = page.getByTestId("group-project");
    await expect(project).toContainText(NEW_A);
    await expect(project).toContainText("0 de 30 · 0%");
    await expect(project.getByTestId("project-due")).toContainText("31/12/2027");
    await expect(project.getByTestId("project-value")).toContainText("R$ 1.500,00");
    await expect(project).toContainText(STAFF_NAME);

    // mandar o mesmo arquivo de novo não cria nada: aviso de arquivo repetido e tudo "já existe"
    await page.goto("/agencia/plano-de-projetos/importar");
    // Fase 8 (A10): o arquivo só entra com a tela pronta (hidratada); antes, com a bateria rodando de novo e o servidor
    // ocupado, ele às vezes entrava antes e a prévia não aparecia
    await page.waitForLoadState("networkidle");
    await page.getByTestId("plan-import-file").setInputFiles({ name: FILE, mimeType: "text/csv", buffer: planilha() });
    await expect(page.getByTestId("plan-import-same-file")).toContainText("2 projetos criados");
    await page.locator('[data-testid="plan-import-priority-map"][data-key="alta"] select').selectOption("important");
    await expect(row(page, 2)).toHaveAttribute("data-outcome", "exists");
    await expect(row(page, 3)).toHaveAttribute("data-outcome", "exists");
    await expect(page.getByTestId("plan-import-confirm")).toBeDisabled();
    await expect(page.getByText("Nada novo para importar.")).toBeVisible();
    await page.context().close();
  });

  test("planilha do Excel (.xlsx): título antes do cabeçalho, datas e aba oculta, lidos no navegador", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior");
    test.setTimeout(120_000);
    const page = await as(browser, GROSCOVE, "/agencia/plano-de-projetos/importar");
    await page.getByTestId("plan-import-file").setInputFiles("tests/fixtures/planilhas/openpyxl-plano.xlsx");
    await expect(page.getByTestId("plan-import-header-row")).toHaveValue("3");
    await expect(page.getByTestId("plan-import-sheet").locator("option")).toHaveText(["Plano 2027", "Rascunho (oculta)"]);
    // o Nº 1 veio de uma célula numérica e já é do projeto do banco de teste
    await expect(row(page, 4)).toHaveAttribute("data-outcome", "number_taken");
    await expect(row(page, 4)).toContainText("Nº 1 já é de “4WAY - Escola de Inglês”");
    // sem a coluna Nº, a linha ganha o próximo número livre
    await page.locator('[data-testid="plan-import-column"][data-column="0"] [data-testid="plan-import-target"]').selectOption("ignore");
    await expect(row(page, 4)).toHaveAttribute("data-outcome", "create");
    await expect(row(page, 4)).toContainText("Prazo: 31/03/2027");
    await expect(row(page, 4)).toContainText("Valor: R$ 15.000,50");
    await expect(row(page, 5)).toContainText("Prioridade não reconhecida: Alta");
    await expect(row(page, 7)).toHaveAttribute("data-outcome", "excluded");
    // sem a coluna do nome, nada entra e a tela diz o que falta
    const column = (n: number) => page.locator(`[data-testid="plan-import-column"][data-column="${n}"]`);
    await column(1).getByTestId("plan-import-target").selectOption("ignore");
    await expect(page.getByTestId("plan-import-missing-name")).toBeVisible();
    await expect(page.getByTestId("plan-import-confirm")).toBeDisabled();
    await column(1).getByTestId("plan-import-target").selectOption("name");
    await expect(page.getByTestId("plan-import-missing-name")).toHaveCount(0);
    // trocar a linha do cabeçalho refaz as colunas; voltar à linha 3 refaz a sugestão
    await page.getByTestId("plan-import-header-row").selectOption("1");
    await expect(column(1)).toHaveAttribute("data-target", "ignore");
    await expect(page.getByTestId("plan-import-summary")).toContainText("Nenhum projeto novo");
    await page.getByTestId("plan-import-header-row").selectOption("3");
    await expect(column(0)).toHaveAttribute("data-target", "number");
    await expect(column(1)).toHaveAttribute("data-target", "name");
    await expect(column(5)).toHaveAttribute("data-target", "due_on");
    await page.context().close();
  });

  test("equipe: um aviso só com a contagem; não importa, mas baixa o modelo", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior (mesmos dados)");
    test.setTimeout(120_000);
    const page = await as(browser, STAFF, "/agencia/notificacoes?aba=avisos");
    const notice = page.getByTestId("inbox-item").filter({ hasText: `Planilha ${FILE}.` });
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("Você entrou em 2 projetos importados");

    await page.goto("/agencia/plano-de-projetos");
    await expect(page.getByTestId("group-projects")).toBeVisible();
    await expect(page.getByTestId("plan-import-link")).toHaveCount(0);
    await expect(page.getByTestId("plan-new-project")).toHaveCount(0);
    await page.goto("/agencia/plano-de-projetos/importar");
    await expect(page.getByTestId("plan-import-template")).toBeVisible();
    await expect(page.getByText("Só o Gestor e o Adm da Groscove importam projetos.")).toBeVisible();
    await expect(page.getByTestId("plan-import-wizard")).toHaveCount(0);
    const res = await page.request.get("/agencia/plano-de-projetos/importar/modelo?formato=csv");
    expect(res.status()).toBe(200);
    await axe(page);
    await page.context().close();
  });

  test("quem não é da Indústria não abre a importação nem o modelo", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior");
    const page = await as(browser, OUTSIDER, "/agencia/plano-de-projetos/importar");
    await expect(page).not.toHaveURL(/\/agencia\/plano-de-projetos\/importar/);
    await expect(page.getByTestId("plan-import-page")).toHaveCount(0);
    expect((await page.request.get("/agencia/plano-de-projetos/importar/modelo")).status()).toBe(404);
    await page.context().close();
  });

  test("gestora: novo projeto pela tela; nome repetido é recusado", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "grava no banco: roda uma vez");
    test.setTimeout(120_000);
    const page = await as(browser, GROSCOVE, "/agencia/plano-de-projetos");
    await page.getByTestId("plan-new-project").click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog.getByTestId("plan-new-form")).toBeVisible();
    await dialog.getByTestId("plan-new-submit").click();
    await expect(dialog.getByTestId("plan-new-error")).toHaveText("Preencha o nome (2 a 120 caracteres) e a prioridade.");
    await dialog.getByTestId("plan-new-name").fill(MANUAL);
    await dialog.getByTestId("plan-new-priority").selectOption("important");
    await dialog.getByTestId("plan-new-category").fill("Tecnologia");
    await dialog.getByTestId("plan-new-owner").selectOption({ label: STAFF_NAME });
    await axe(page);
    await dialog.getByTestId("plan-new-submit").click();
    await expect(page).toHaveURL(/\/agencia\/plano-de-projetos\/\d+$/, { timeout: 30_000 });
    const project = page.getByTestId("group-project");
    await expect(project).toContainText(MANUAL);
    await expect(project).toContainText("0 de 30 · 0%");
    await expect(project).toContainText("Importante");

    // o mesmo nome (sem acento nem maiúscula) não entra de novo
    await page.goto("/agencia/plano-de-projetos");
    await page.getByTestId("plan-new-project").click();
    await dialog.getByTestId("plan-new-name").fill(MANUAL.toUpperCase());
    await dialog.getByTestId("plan-new-priority").selectOption("urgent");
    await dialog.getByTestId("plan-new-submit").click();
    await expect(dialog.getByTestId("plan-new-error")).toHaveText("Já existe um projeto com esse nome no plano.");
    await noHorizontalScroll(page);
    await page.context().close();
  });
});
