import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Plano de projetos com a Belgos (Fase 1 do roadmap, 0147). A Groscove cadastra a pessoa da Belgos, divide a
// microetapa entre as duas organizações (um responsável de cada lado), põe prazo e valor, anexa e comenta (com uma
// parte só da equipe). A Belgos vê só o projeto em que tem responsável, sem o que é interno, abre o anexo pela URL
// assinada e atualiza a parte dela; a Groscove vê a atualização. A equipe (sem ser Gestor) não edita a ficha.
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0147 e as contas do seed de lá. Sem essas
// contas o spec pula: o banco publicado só terá a 0147 depois da publicação autorizada.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const GROSCOVE = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const BELGOS = process.env.E2E_BELGOS_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";

const PROJECT = 3; // "App Groscove Ultra Hero" (carga da 0137)
const PROJECT_NAME = "App Groscove Ultra Hero";
const GROSCOVE_NAME = "Gestora Groscove E2E";
const BELGOS_PERSON = "Paula Belgos";
const RUN = Date.now().toString(36);
const SHARED_COMMENT = `Groscove para Belgos ${RUN}`;
const INTERNAL_COMMENT = `Só a equipe ${RUN}`;
const BELGOS_COMMENT = `Belgos responde ${RUN}`;
const BELGOS_NOTE = `Anotação da Belgos ${RUN}`;
const SHARED_PDF = `contrato-${RUN}.pdf`;
const INTERNAL_PDF = `interno-${RUN}.pdf`;
const BELGOS_PNG = `foto-${RUN}.png`;
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Data (AAAA-MM-DD) em São Paulo, deslocada em dias: o "hoje" do plano. */
function dateKey(offset: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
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
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await loginWithPassword(page, email, PASSWORD, next);
  // o login redireciona por ação do servidor e a primeira tela ainda carrega os atalhos (prefetch): um clique nesse
  // meio-tempo às vezes ficava sem resposta (a transição do React suspensa sem retomar; ver use-commit-nudge)
  await page.waitForLoadState("networkidle");
  return page;
}

/** Abre a microetapa (o <details> com anotação, editor e conversa) e devolve o item. */
async function openStep(page: Page, stage: number, position: number): Promise<Locator> {
  const step = page.getByTestId(`step-${stage}-${position}`);
  await expect(step).toBeVisible();
  const details = step.getByTestId("step-details");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  return step;
}

/** Gestor+: edita a microetapa no painel lateral. */
async function editStep(page: Page, stage: number, position: number, v: { owner?: string; partnerOwner?: string; due: string; value?: string }) {
  const step = await openStep(page, stage, position);
  await step.getByTestId("step-edit").click();
  const form = page.locator("dialog[open]").getByTestId("step-editor");
  await expect(form).toBeVisible();
  if (v.owner) await form.getByLabel("Responsável Groscove").selectOption({ label: v.owner });
  await form.getByLabel("Organização parceira").selectOption({ label: "Belgos" });
  await form.getByLabel("Responsável Belgos").selectOption({ label: v.partnerOwner ?? "A organização toda" });
  await form.getByLabel("Prazo").fill(v.due);
  if (v.value) await form.getByLabel("Valor").fill(v.value);
  await form.getByRole("button", { name: "Salvar microetapa" }).click();
  await expect(form).toBeHidden({ timeout: 20_000 });
  return step;
}

/** Anexa um arquivo na conversa da microetapa (ou do projeto) e espera a confirmação. */
async function attach(thread: Locator, file: { name: string; mimeType: string; buffer: Buffer }, opts: { internal?: boolean; contract?: boolean } = {}) {
  const form = thread.getByTestId("plan-file-form");
  await form.getByTestId("plan-file-input").setInputFiles(file);
  if (opts.contract) await form.getByLabel("É um contrato").check();
  if (opts.internal) await form.getByLabel("Só a equipe Groscove vê").check();
  await form.getByRole("button", { name: "Anexar" }).click();
  // espera o próprio arquivo na lista (o aviso do anexo anterior podia ainda estar na tela)
  await expect(thread.getByTestId("plan-file").filter({ hasText: file.name })).toBeVisible({ timeout: 30_000 });
  await expect(thread.getByText("Arquivo anexado.", { exact: true })).toBeVisible();
}

async function comment(thread: Locator, body: string, internal = false) {
  const form = thread.getByTestId("plan-comment-form");
  await form.getByLabel("Comentário").fill(body);
  if (internal) await form.getByLabel("Só a equipe Groscove vê").check();
  await form.getByRole("button", { name: "Comentar" }).click();
  await expect(thread.getByTestId("plan-comment").filter({ hasText: body })).toBeVisible({ timeout: 30_000 });
}

test.describe("plano de projetos com a Belgos (0147)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!PASSWORD || !GROSCOVE || !STAFF || !BELGOS || !OUTSIDER, "contas do Supabase local ausentes (scripts/e2e-local/up.sh)");

  // A Belgos anda a microetapa 1.1 (a fazer → em andamento). Fase 8 (A10): a bateria começa sempre dela "a fazer", também
  // quando roda de novo no mesmo banco (antes, a segunda rodada a levava a "concluída" e o teste falhava). Sem aviso a
  // ninguém (app.group_project_quiet), como numa carga.
  test.beforeAll(async () => {
    if (!DB_URL) return;
    const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
    try {
      await sql.begin(async (tx) => {
        await tx`select set_config('app.trusted', 'on', true)`;
        await tx`select set_config('app.group_project_quiet', 'on', true)`;
        await tx`update public.group_project_steps s set status = 'todo' from public.group_projects p
                 where p.id = s.project_id and p.number = ${PROJECT} and s.stage = 1 and s.position = 1 and s.status <> 'todo'`;
      });
    } finally {
      await sql.end();
    }
  });

  test("Groscove: cadastra a pessoa da Belgos, divide a microetapa, põe prazo e valor, anexa e comenta", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o fluxo grava no banco: roda uma vez (desktop), com a checagem de 390 px dentro dele");
    test.setTimeout(240_000);
    const page = await as(browser, GROSCOVE, "/agencia/plano-de-projetos");
    await expect(page.getByTestId("group-projects")).toBeVisible();

    // organizações parceiras: a pessoa da Belgos entra pelo e-mail da conta, com o nome que aparece no plano
    await page.getByTestId("plan-partners-link").click();
    await expect(page.getByTestId("plan-partners")).toBeVisible();
    const card = page.getByTestId("partner-card").filter({ hasText: "Belgos" });
    await expect(card).toBeVisible();
    await page.waitForLoadState("networkidle");
    if ((await card.getByTestId("partner-member").filter({ hasText: BELGOS }).count()) === 0) {
      const add = card.getByTestId("partner-member-add");
      await add.getByLabel("E-mail da conta").fill(BELGOS);
      await add.getByLabel("Nome que aparece no plano (opcional)").fill(BELGOS_PERSON);
      await add.getByRole("button", { name: "Adicionar pessoa" }).click();
    }
    await expect(card.getByTestId("partner-member").filter({ hasText: BELGOS })).toContainText(BELGOS_PERSON, { timeout: 20_000 });
    // quem não tem conta não entra (o Adm vê o motivo)
    const add = card.getByTestId("partner-member-add");
    await add.getByLabel("E-mail da conta").fill(`ninguem-${RUN}@example.test`);
    await add.getByRole("button", { name: "Adicionar pessoa" }).click();
    await expect(page.getByTestId("plan-partners").getByRole("alert")).toHaveText("Não há conta com esse e-mail. Peça para a pessoa se cadastrar primeiro.");
    await axe(page);

    // microetapa 1.1 dividida: Groscove (a gestora) e Belgos (a Paula), vence em 2 dias, R$ 1.500,00
    await page.goto(`/agencia/plano-de-projetos/${PROJECT}`);
    await expect(page.getByTestId("group-project")).toHaveAttribute("data-side", "groscove");
    await page.waitForLoadState("networkidle");
    const s11 = await editStep(page, 1, 1, { owner: GROSCOVE_NAME, partnerOwner: BELGOS_PERSON, due: dateKey(2), value: "1500" });
    await expect(s11).toHaveAttribute("data-due", "soon", { timeout: 20_000 });
    await expect(s11.getByTestId("step-owners")).toHaveText(`Groscove: ${GROSCOVE_NAME} · Belgos · ${BELGOS_PERSON}`);
    await expect(s11).toContainText(/R\$\s?1\.500,00/);
    await expect(s11.getByTestId("step-due")).toHaveClass(/text-warning/);

    // microetapa 1.2: só a organização Belgos, prazo vencido ontem (cor de atraso)
    const s12 = await editStep(page, 1, 2, { due: dateKey(-1) });
    await expect(s12).toHaveAttribute("data-due", "overdue", { timeout: 20_000 });
    await expect(s12.getByTestId("step-due")).toHaveClass(/text-danger/);
    await expect(page.getByTestId("plan-attention")).toContainText("1.2");

    // conversa da 1.1: contrato que a Belgos vê, arquivo e comentário só da equipe
    await page.reload();
    const thread = (await openStep(page, 1, 1)).getByTestId("step-thread-1-1");
    await attach(thread, { name: SHARED_PDF, mimeType: "application/pdf", buffer: PDF }, { contract: true });
    await attach(thread, { name: INTERNAL_PDF, mimeType: "application/pdf", buffer: PDF }, { internal: true });
    await comment(thread, SHARED_COMMENT);
    await comment(thread, INTERNAL_COMMENT, true);
    await expect(thread.getByTestId("plan-comment").filter({ hasText: INTERNAL_COMMENT })).toHaveAttribute("data-internal", "true");
    await expect(thread.getByTestId("plan-file").filter({ hasText: SHARED_PDF })).toContainText("Contrato");
    await noHorizontalScroll(page);

    // lista: o projeto aparece com atraso, e o filtro "Com atraso" fica só com quem tem atraso
    await page.goto("/agencia/plano-de-projetos");
    const row = page.getByTestId("group-project-row").filter({ hasText: PROJECT_NAME });
    await expect(row).toHaveAttribute("data-overdue", "1"); // uma microetapa atrasada (a 1.2)
    await expect(row).toContainText("Belgos");
    await page.getByTestId("plan-late").click();
    await expect(page).toHaveURL(/ver=late/);
    await expect(page.getByTestId("group-project-row")).toHaveCount(1);
    await page.context().close();
  });

  test("Belgos: vê só o projeto dela, sem o que é interno, abre o anexo e atualiza a parte dela", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior (mesmos dados)");
    test.setTimeout(240_000);
    const page = await as(browser, BELGOS, "/projetos/plano");
    await expect(page.getByTestId("partner-plan")).toBeVisible();
    await expect(page.getByTestId("group-project-row")).toHaveCount(1);
    await expect(page.getByTestId("group-project-row")).toContainText(PROJECT_NAME);
    await axe(page);
    await noHorizontalScroll(page);

    // avisos: entrou na Belgos e ganhou a microetapa
    await page.goto("/projetos/avisos?aba=avisos");
    await expect(page.getByTestId("inbox-item").filter({ hasText: "Acesso ao Plano de projetos da Groscove" })).toBeVisible();
    await expect(page.getByTestId("inbox-item").filter({ hasText: "Uma microetapa ficou com você" }).first()).toBeVisible();
    // 0148: o comentário e o anexo que a Groscove abriu para a Belgos chegam no sino (um aviso, ou um só com a contagem)
    await expect(
      page.getByTestId("inbox-item").filter({ hasText: /Comentário novo|Arquivo novo|novidades em/ }).filter({ hasText: PROJECT_NAME }).first(),
    ).toBeVisible();
    // aba Portal: com um portal só (o da organização parceira), abre direto no plano
    await page.goto("/portais");
    await expect(page).toHaveURL(/\/projetos\/plano$/);
    // o redirecionamento termina antes de abrir a próxima tela (com a máquina cheia, uma navegação cortava a outra)
    await expect(page.getByTestId("partner-plan")).toBeVisible();
    await page.waitForLoadState("networkidle");

    await page.goto(`/projetos/plano/${PROJECT}`);
    await expect(page.getByTestId("group-project")).toHaveAttribute("data-side", "partner");
    await expect(page.getByTestId("partner-hint")).toBeVisible();
    await expect(page.getByTestId("project-edit")).toHaveCount(0);
    await expect(page.getByTestId("step-edit")).toHaveCount(0);
    await page.waitForLoadState("networkidle");

    const s11 = await openStep(page, 1, 1);
    await expect(s11).toHaveAttribute("data-due", "soon");
    await expect(s11.getByTestId("step-owners")).toContainText(`Belgos · ${BELGOS_PERSON}`);
    const thread = s11.getByTestId("step-thread-1-1");
    await expect(thread.getByTestId("plan-file").filter({ hasText: SHARED_PDF })).toBeVisible();
    await expect(thread.getByTestId("plan-file").filter({ hasText: INTERNAL_PDF })).toHaveCount(0);
    await expect(thread.getByTestId("plan-comment").filter({ hasText: SHARED_COMMENT })).toBeVisible();
    await expect(page.getByText(INTERNAL_COMMENT)).toHaveCount(0);
    await expect(page.getByText(GROSCOVE, { exact: false })).toHaveCount(0); // e-mail da equipe não aparece para a parceira

    // o anexo abre pela URL assinada de 60 s (o navegador abriria numa aba nova)
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.open = (url?: string | URL) => {
        w.__opened.push(String(url));
        return null;
      };
    });
    await thread.getByTestId("plan-file").filter({ hasText: SHARED_PDF }).getByRole("button", { name: SHARED_PDF }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(1);
    const signed = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened[0]);
    expect(signed).toContain("/storage/v1/object/sign/agency-docs/");
    const res = await page.request.get(signed);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");

    // a parte da Belgos: anda a microetapa, anota, anexa e comenta
    await s11.getByRole("button", { name: /Mudar a situação de/ }).click();
    await expect(s11).toHaveAttribute("data-status", "doing", { timeout: 20_000 });
    await s11.getByLabel("Anotar").fill(BELGOS_NOTE);
    await s11.getByRole("button", { name: "Salvar anotação" }).click();
    await expect(s11.getByTestId("step-details").locator("summary")).toContainText(BELGOS_NOTE, { timeout: 20_000 });
    await attach(thread, { name: BELGOS_PNG, mimeType: "image/png", buffer: PNG });
    await expect(thread.getByTestId("plan-file-form").getByLabel("Só a equipe Groscove vê")).toHaveCount(0);
    await comment(thread, BELGOS_COMMENT);

    // a 1.2 é da organização toda: a Paula também marca; a 2.1 não é da Belgos: sem o botão
    await expect((await openStep(page, 1, 2)).getByRole("button", { name: /Mudar a situação de/ })).toBeVisible();
    await expect(page.getByTestId("step-2-1").getByRole("button", { name: /Mudar a situação de/ })).toHaveCount(0);

    // outros projetos e a área da Groscove ficam fechados
    // /projetos fica dentro de loading.tsx (streaming): notFound() chega com status 200 e a tela de não encontrado
    await page.goto("/projetos/plano/1");
    await expect(page.getByText("Página não encontrada")).toBeVisible();
    await page.goto("/agencia/plano-de-projetos");
    await expect(page).not.toHaveURL(/plano-de-projetos/);
    await page.context().close();
  });

  test("Groscove vê a atualização da Belgos; a equipe sem ser Gestor só acompanha; quem é de fora não entra", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue os testes anteriores (mesmos dados)");
    test.setTimeout(180_000);
    const page = await as(browser, GROSCOVE, `/agencia/plano-de-projetos/${PROJECT}`);
    const s11 = await openStep(page, 1, 1);
    await expect(s11).toHaveAttribute("data-status", "doing");
    const thread = s11.getByTestId("step-thread-1-1");
    await expect(thread.getByTestId("plan-comment").filter({ hasText: BELGOS_COMMENT })).toContainText("Belgos");
    await expect(thread.getByTestId("plan-file").filter({ hasText: BELGOS_PNG })).toContainText("Imagem");
    await page.context().close();

    const staff = await as(browser, STAFF, `/agencia/plano-de-projetos/${PROJECT}`);
    await expect(staff.getByTestId("group-project")).toHaveAttribute("data-side", "groscove");
    await expect(staff.getByTestId("project-edit")).toHaveCount(0);
    await expect(staff.getByTestId("step-edit")).toHaveCount(0);
    const staffThread = (await openStep(staff, 1, 1)).getByTestId("step-thread-1-1");
    await expect(staffThread.getByTestId("plan-comment").filter({ hasText: INTERNAL_COMMENT })).toBeVisible();
    await staff.context().close();

    const outsider = await as(browser, OUTSIDER, "/projetos");
    await outsider.goto("/projetos/plano");
    await expect(outsider.getByText("Página não encontrada")).toBeVisible();
    await outsider.context().close();
  });
});
