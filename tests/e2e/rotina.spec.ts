import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { loginWithPassword } from "./helpers/login";

// Rotina semanal da agenda (Fase 4 do roadmap, 0151). A Groscove já tem o modelo de segunda a sexta, com a sugestão da
// 0155 (todas às 9h; segunda e sexta presenciais no escritório, terça a quinta remotas). A gestora cria uma rotina para
// hoje (horário, formato, local, responsável e participante), registra a ata com dois encaminhamentos, leva um deles ao
// Plano de projetos, muda e volta a data de hoje, cancela a da semana que vem (que aparece riscada na agenda) e, no fim,
// encerra a rotina. A equipe (responsável da rotina) recebe os avisos, inclusive o lembrete do dia e o prazo do
// encaminhamento, e marca o que fez; quem não é da Indústria não entra.
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0151 e as contas do seed de lá. Sem essas
// contas o spec pula: o banco publicado só terá a 0151 depois da publicação autorizada.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const GROSCOVE = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const GATEWAY = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const STAFF_NAME = "Equipe Groscove E2E";
const PRESIDENCY_NAME = "Presidência E2E";
const PROJECT = 4; // um projeto da carga da 0137 que os outros specs não mexem
const RUN = Date.now().toString(36);
const ROUTINE = `Rotina E2E ${RUN}`;
const DECISIONS = `Decidimos o calendário ${RUN}`;
const ACTION_PLAN = `Briefing ${RUN}`;
const ACTION_TEAM = `Contrato ${RUN}`;
const REASON = `Feriado ${RUN}`;

/** Data (AAAA-MM-DD) em São Paulo, deslocada em dias: o "hoje" da Indústria. */
function dateKey(offset: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** 1 (segunda) … 7 (domingo). */
function isoWeekday(key: string): number {
  const w = new Date(`${key}T12:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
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
  await page.waitForLoadState("networkidle");
  return page;
}

async function toast(page: Page, text: string) {
  await expect(page.getByText(text, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

/** O cron da Indústria roda o agenda_routine_scan às 07:50; aqui só esse passo, pelo service role do banco local. */
async function routineScan() {
  const res = await fetch(`${GATEWAY.replace(/\/$/, "")}/rest/v1/rpc/agenda_routine_scan`, {
    method: "POST",
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
    body: "{}",
  });
  expect(res.status).toBe(200);
}

function card(page: Page): Locator {
  return page.getByTestId("routine-card").filter({ hasText: ROUTINE });
}

/** Encaminhamento n (0, 1…) da ata. */
function actionRow(page: Page, n: number): Locator {
  return page.getByTestId("routine-action-row").nth(n);
}

test.describe("rotina semanal da agenda (0151)", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!PASSWORD || !GROSCOVE || !STAFF || !OUTSIDER || !GATEWAY || !SERVICE_KEY, "contas do Supabase local ausentes (scripts/e2e-local/up.sh)");

  test("Groscove: modelo seg–sex, nova rotina, ata, plano, mudar e cancelar datas", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "o fluxo grava no banco: roda uma vez (desktop), com a checagem de 390 px dentro dele");
    test.setTimeout(300_000);
    const today = dateKey(0);
    const nextWeek = dateKey(7);
    const page = await as(browser, GROSCOVE, "/agencia/agenda");

    // a rotina é uma aba da agenda
    await page.getByTestId("agenda-tab-rotina").click();
    await expect(page).toHaveURL(/\/agencia\/agenda\/rotina$/);
    await expect(page.getByTestId("routine-week")).toBeVisible();

    // A semana que vem tem o modelo inteiro com a sugestão da 0155 (decisão de 18/12/2026): todas às 9h, formatos
    // confirmados, o lembrete da sexta na véspera e a pauta da segunda sem a Belgos. No banco local a migração roda antes do
    // seed, sem a equipe: o responsável fica a definir (as pessoas estão na S155).
    await page.getByTestId("routine-week-next").click();
    await expect(page.getByTestId("routine-week-label")).toHaveAttribute("data-week", /^\d{4}-\d{2}-\d{2}$/);
    const monday = page.locator('[data-testid="routine-day"][data-weekday="1"]').getByTestId("routine-card").filter({ hasText: "Planejamento geral" });
    await expect(monday.getByTestId("routine-card-time")).toHaveText("09:00–10:30");
    await expect(monday.getByTestId("routine-card-mode")).toHaveText("Presencial");
    await expect(monday).toContainText("Escritório da Groscove");
    await expect(monday).toContainText("Responsável a definir");
    await expect(monday).toContainText("Lembrete: no dia, de manhã");
    await expect(monday).toContainText("organizar as tarefas e distribuí-las aos responsáveis");
    await expect(monday).not.toContainText("Belgos");
    const wednesday = page.locator('[data-testid="routine-day"][data-weekday="3"]').getByTestId("routine-card").filter({ hasText: "Financeiro e contratos" });
    await expect(wednesday.getByTestId("routine-card-time")).toHaveText("09:00–10:00");
    await expect(wednesday.getByTestId("routine-card-mode")).toHaveText("Remota");
    await expect(wednesday).toContainText("On-line");
    const friday = page.locator('[data-testid="routine-day"][data-weekday="5"]').getByTestId("routine-card").filter({ hasText: "Força-tarefa de materiais para marcas" });
    await expect(friday.getByTestId("routine-card-time")).toHaveText("09:00–12:00");
    await expect(friday.getByTestId("routine-card-mode")).toHaveText("Presencial");
    await expect(friday).toContainText("Lembrete: na véspera, de manhã");
    await expect(page.getByTestId("routine-day").filter({ has: page.getByText("Execução individual") })).toHaveCount(2);
    // o modelo inteiro já está na agenda: nada de botão para aplicá-lo de novo
    await expect(page.getByTestId("routine-template")).toHaveCount(0);
    await axe(page);

    // nova rotina para hoje: 08:00, 1 h, remota (confirmada), sala, a equipe como responsável e a Presidência junto
    await page.goto("/agencia/agenda/rotina");
    await page.waitForLoadState("networkidle");
    await page.getByTestId("routine-new").click();
    const editor = page.locator("dialog[open]").getByTestId("routine-form");
    await expect(editor).toBeVisible();
    await editor.getByTestId("routine-title").fill(ROUTINE);
    await editor.getByTestId("routine-weekday").selectOption(String(isoWeekday(today)));
    await editor.getByTestId("routine-time").selectOption("08:00");
    await editor.getByTestId("routine-duration").selectOption("60");
    await editor.getByTestId("routine-mode").selectOption("remote");
    await editor.getByTestId("routine-mode-confirmed").check();
    await editor.getByTestId("routine-location").fill("Sala E2E");
    await editor.getByTestId("routine-owner").selectOption({ label: STAFF_NAME });
    await editor.getByLabel(PRESIDENCY_NAME, { exact: true }).check();
    await editor.getByTestId("routine-focus").fill("Fechar o calendário da semana.");
    await axe(page);
    await page.locator("dialog[open]").getByTestId("routine-save").click();
    await toast(page, "Rotina criada. Quem participa foi avisado.");
    await expect(editor).toBeHidden();

    const mine = card(page);
    await expect(mine).toHaveAttribute("data-state", "today", { timeout: 20_000 });
    await expect(mine.getByTestId("routine-card-time")).toHaveText("08:00–09:00");
    await expect(mine.getByTestId("routine-card-mode")).toHaveText("Remota");
    await expect(mine).toContainText(`Responsável: ${STAFF_NAME}`);
    await expect(mine).toContainText("1 participante");

    // a data de hoje: cabeçalho, quem participa e a ata (abre no dia)
    await mine.getByTestId("routine-open").click();
    await expect(page).toHaveURL(/\/agencia\/agenda\/rotina\/[0-9a-f-]{36}$/);
    const occurrenceUrl = page.url();
    const occurrence = page.getByTestId("routine-occurrence");
    await expect(occurrence).toContainText("08:00–09:00 · Remota · Sala E2E");
    await expect(page.getByTestId("routine-occurrence-people")).toContainText(STAFF_NAME);
    await expect(page.getByTestId("routine-occurrence-people")).toContainText(PRESIDENCY_NAME);

    // ata: decisões e dois encaminhamentos da equipe, com prazo hoje
    await page.getByTestId("routine-decisions").fill(DECISIONS);
    for (const [i, title] of [ACTION_PLAN, ACTION_TEAM].entries()) {
      await page.getByTestId("routine-action-add").click();
      const row = actionRow(page, i);
      await row.getByTestId("routine-action-title").fill(title);
      await row.getByTestId("routine-action-owner").selectOption({ label: STAFF_NAME });
      await row.getByTestId("routine-action-due").click();
      await page.getByTestId("date-picker-today").click();
      await expect(row.getByTestId("routine-action-due")).toHaveAttribute("data-value", today);
    }
    // ainda não salvou: não dá para levar ao plano
    await expect(page.getByTestId("routine-action-to-plan")).toHaveCount(0);
    await page.getByTestId("routine-minutes-save").click();
    await toast(page, "Ata salva.");
    await expect(page.getByTestId("routine-minutes-updated")).toBeVisible();
    await expect(page.getByTestId("routine-minutes-save")).toBeDisabled();
    await axe(page);
    await noHorizontalScroll(page);

    // leva o primeiro encaminhamento à microetapa 1.1 do projeto 4
    await actionRow(page, 0).getByTestId("routine-action-to-plan").click();
    const plan = page.locator("dialog[open]");
    await expect(plan.getByTestId("routine-plan-form")).toBeVisible();
    await plan.getByTestId("routine-plan-project").selectOption(String(PROJECT));
    await expect(plan.getByTestId("routine-plan-step")).toBeEnabled({ timeout: 20_000 });
    await plan.getByTestId("routine-plan-step").selectOption({ index: 1 });
    await plan.getByTestId("routine-plan-note").fill(`Nota ${RUN}`);
    await axe(page);
    await plan.getByTestId("routine-plan-confirm").click();
    await toast(page, "Encaminhamento levado ao plano.");
    await expect(actionRow(page, 0)).toHaveAttribute("data-linked", "true", { timeout: 20_000 });
    await expect(actionRow(page, 0).getByTestId("routine-action-plan")).toContainText(`projeto ${PROJECT}`);
    // no plano o encaminhamento não sai da ata: responsável, prazo e situação seguem a microetapa
    await expect(actionRow(page, 0).getByTestId("routine-action-remove")).toBeDisabled();
    await expect(actionRow(page, 1)).not.toHaveAttribute("data-linked", "true");

    // o comentário da microetapa registra a origem
    await page.goto(`/agencia/plano-de-projetos/${PROJECT}`);
    const step = page.getByTestId("step-1-1");
    await expect(step).toBeVisible();
    const details = step.getByTestId("step-details");
    if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
    await expect(step.getByTestId("plan-comment").filter({ hasText: ACTION_PLAN })).toContainText(`Encaminhamento da reunião “${ROUTINE}”`);
    await expect(step.getByTestId("plan-comment").filter({ hasText: ACTION_PLAN })).toContainText(`Nota ${RUN}`);

    // mudar só a data de hoje (10:00) e voltar ao padrão da rotina
    await page.goto(occurrenceUrl);
    await page.waitForLoadState("networkidle");
    await page.getByTestId("occurrence-change").click();
    const change = page.locator("dialog[open]").getByTestId("occurrence-form");
    await expect(change).toBeVisible();
    await change.getByTestId("occurrence-time").selectOption("10:00");
    await page.locator("dialog[open]").getByTestId("occurrence-save").click();
    await toast(page, "Data mudada. Quem participa foi avisado.");
    await expect(page.getByTestId("routine-occurrence-custom")).toBeVisible();
    await expect(occurrence).toContainText("10:00–11:00 · Remota · Sala E2E");
    await page.getByTestId("occurrence-reset").click();
    await toast(page, "A data voltou ao padrão da rotina.");
    await expect(page.getByTestId("routine-occurrence-custom")).toHaveCount(0);
    await expect(occurrence).toContainText("08:00–09:00 · Remota · Sala E2E");

    // a da semana que vem: a ata ainda não abre; cancelada com motivo
    await page.getByTestId("routine-occurrence-next").click();
    await expect(page.getByTestId("routine-minutes-future")).toBeVisible();
    await page.getByTestId("occurrence-cancel").click();
    await page.locator("dialog[open]").getByTestId("occurrence-reason").fill(REASON);
    await page.locator("dialog[open]").getByTestId("occurrence-cancel-confirm").click();
    await toast(page, "Reunião cancelada. Quem participa foi avisado.");
    await expect(page.getByTestId("routine-occurrence")).toHaveAttribute("data-status", "cancelled");
    await expect(page.getByTestId("routine-occurrence-cancelled")).toContainText(`Motivo: ${REASON}`);
    await expect(page.getByTestId("occurrence-uncancel")).toBeVisible();
    const cancelledUrl = page.url();

    // na agenda principal: a data aparece riscada, como cancelada, e abre a reunião da rotina
    await page.goto(`/agencia/agenda?mes=${nextWeek.slice(0, 7)}&dia=${nextWeek}`);
    const event = page.getByTestId("event-item").filter({ hasText: ROUTINE });
    await expect(event).toHaveAttribute("data-routine", "true");
    await expect(event).toHaveAttribute("data-status", "cancelled");
    await expect(event).toContainText("Cancelada");
    await expect(event).toContainText("08:00–09:00");
    await event.getByTestId("event-open-routine").click();
    await expect(page).toHaveURL(cancelledUrl);

    // a semana que vem mostra a data cancelada no cartão
    await page.goto(`/agencia/agenda/rotina?semana=${nextWeek}`);
    await expect(card(page)).toHaveAttribute("data-state", "cancelled");
    await page.context().close();
  });

  test("equipe: avisos (inclusive o lembrete do dia), trabalho da semana e só a data dela para mudar", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior (mesmos dados)");
    test.setTimeout(180_000);
    // o cron da manhã: lembrete de hoje e o encaminhamento que vence hoje (o que foi ao plano segue a microetapa)
    await routineScan();
    const page = await as(browser, STAFF, "/agencia/notificacoes?aba=avisos");
    const items = page.getByTestId("inbox-item");
    await expect(items.filter({ hasText: `Você está na rotina “${ROUTINE}”` })).toBeVisible();
    await expect(items.filter({ hasText: `Hoje: ${ROUTINE}` })).toContainText("Às 08:00 · remota · Sala E2E");
    await expect(items.filter({ hasText: "Encaminhamento vence hoje" }).filter({ hasText: ACTION_TEAM })).toBeVisible();
    await expect(items.filter({ hasText: "Encaminhamento da reunião ficou com você" }).first()).toBeVisible();
    await expect(items.filter({ hasText: ROUTINE }).filter({ hasText: /Reunião cancelada|mudanças em/ }).first()).toBeVisible();

    // a semana: a equipe não cria nem muda a rotina; vê o trabalho e marca o que fez
    await page.goto("/agencia/agenda/rotina");
    await expect(page.getByTestId("routine-week")).toBeVisible();
    await expect(page.getByTestId("routine-new")).toHaveCount(0);
    await expect(card(page).getByTestId("routine-edit")).toHaveCount(0);
    const work = page.getByTestId("routine-work");
    await expect(work.getByTestId("routine-work-item").filter({ hasText: ACTION_PLAN }).getByTestId("routine-work-plan")).toContainText(`projeto ${PROJECT}`);
    const mine = work.getByTestId("routine-work-item").filter({ hasText: ACTION_TEAM });
    await expect(mine).toHaveAttribute("data-status", "pending");
    await mine.getByTestId("routine-action-toggle").check();
    await toast(page, "Encaminhamento feito.");
    await page.reload();
    await expect(page.getByTestId("routine-work").getByTestId("routine-work-item").filter({ hasText: ACTION_TEAM })).toHaveAttribute("data-status", "done");
    await axe(page);
    await noHorizontalScroll(page);

    // responsável da rotina muda a data (não a rotina): os controles da data aparecem para ela
    await card(page).getByTestId("routine-open").click();
    await expect(page.getByTestId("occurrence-controls")).toBeVisible();
    await expect(page.getByTestId("routine-decisions")).toHaveValue(DECISIONS);
    await page.context().close();
  });

  test("quem não é da Indústria não abre a rotina", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior");
    const page = await as(browser, OUTSIDER, "/agencia/agenda/rotina");
    await expect(page).not.toHaveURL(/\/agencia\/agenda\/rotina/);
    await expect(page.getByTestId("routine-week")).toHaveCount(0);
    await page.context().close();
  });

  test("Groscove: encerra a rotina (o histórico fica, as próximas datas saem)", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "segue o teste anterior");
    test.setTimeout(120_000);
    const page = await as(browser, GROSCOVE, "/agencia/agenda/rotina");
    await card(page).getByTestId("routine-archive").click();
    await page.locator("dialog[open]").getByTestId("routine-archive-confirm").click();
    await toast(page, "Rotina encerrada.");
    await expect(card(page)).toHaveCount(0);
    // a ata de hoje continua no trabalho da semana
    await expect(page.getByTestId("routine-work").getByTestId("routine-work-item").filter({ hasText: ACTION_TEAM })).toBeVisible();
    // a data cancelada da semana que vem saiu da agenda
    const nextWeek = dateKey(7);
    await page.goto(`/agencia/agenda?mes=${nextWeek.slice(0, 7)}&dia=${nextWeek}`);
    await expect(page.getByTestId("event-item").filter({ hasText: ROUTINE })).toHaveCount(0);
    await page.context().close();
  });
});
