import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Aprovação prévia pela Presidência (Fase 2 do roadmap, 0148). Dois pedidos da Indústria Groscove esperam: um no prazo
// (pedido pela Adm) e um vencido (pedido pela equipe). A Presidência vê o cartão no painel, abre a fila, não consegue
// decidir sem comentário e pede ajuste; o pedido vai para "Decididos" com o comentário e o histórico. A Adm, como ADM,
// só decide o vencido: aprova, mas o item mudou depois do pedido, então nada vai para a marca e a tela explica. Quem
// pediu recebe o aviso no sino; a equipe não abre a fila.
//
// Os pedidos entram direto no banco local (o envio de verdade, a trava e a execução como quem pediu estão nos cenários
// S148 do banco): roda só no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0148 e as contas do seed.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const PRESIDENCY = process.env.E2E_PRESIDENCY_EMAIL ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";

const RUN = Date.now().toString(36);
const T_CHANGES = `Cotas E2E ajuste ${RUN}`;
const T_LATE = `Cotas E2E vencido ${RUN}`;
const C_CHANGES = `Ajuste o valor da cota ${RUN}`;
const C_APPROVE = `Pode enviar ${RUN}`;

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !PRESIDENCY || !ADM || !STAFF || !DB_URL, "precisa do Supabase local com a 0148 (scripts/e2e-local)");

test.beforeAll(async () => {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      const users = await tx`select id, email from auth.users where email in (${ADM}, ${STAFF})`;
      const idOf = (email: string) => users.find((u) => u.email === email)?.id as string;
      const add = async (title: string, requester: string, label: string, escalateAt: Date) => {
        const subject = crypto.randomUUID();
        // impressão digital que não confere: aprovado, o banco vê que o item mudou e não envia (changed_after_request)
        const [row] = await tx`
          insert into public.prior_approvals (agency_id, category, action, subject_id, scope_type, scope_id, title, summary, args, fingerprint,
                                              requester_id, requester_label, requester_side, escalate_at)
          values (${agency}, 'offers', 'sponsorship_publish', ${subject}, 'sponsorship', ${subject}, ${title},
                  ${tx.json({ opportunity: title, hero: "Hero E2E", targets: ["Marca E2E"] })}, ${tx.json({ opportunity: subject })}, 'e2e-stale',
                  ${requester}, ${label}, 'agency', ${escalateAt})
          returning id`;
        await tx`insert into public.prior_approval_events (approval_id, event, actor_id, actor_label, comment)
                 values (${row.id}, 'requested', ${requester}, ${label}, '')`;
      };
      await add(T_CHANGES, idOf(ADM), "Gestora Groscove E2E", new Date(Date.now() + 24 * 3600 * 1000));
      await add(T_LATE, idOf(STAFF), "Equipe Groscove E2E", new Date(Date.now() - 3600 * 1000));
    });
  } finally {
    await sql.end();
  }
});

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await loginWithPassword(page, email, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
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

const card = (page: Page, title: string): Locator => page.getByTestId("prior-approval-card").filter({ hasText: title });

test("Presidência: cartão no painel, fila, comentário obrigatório e pedido de ajuste com histórico", async ({ browser }) => {
  const page = await as(browser, PRESIDENCY, "/agencia");
  const banner = page.getByTestId("prior-approval-banner");
  await expect(banner).toBeVisible();
  await banner.click();
  await expect(page).toHaveURL(/\/agencia\/aprovacoes\?aba=envios/);
  await expect(page.getByTestId("prior-approvals-role")).toHaveAttribute("data-role", "presidency");

  const item = card(page, T_CHANGES);
  await expect(item).toBeVisible();
  await expect(item.getByTestId("prior-approval-status")).toHaveText("Aguardando decisão");
  await expect(card(page, T_LATE).getByTestId("prior-approval-overdue")).toBeVisible();
  // o que vai para a marca aparece aberto para quem decide
  await expect(item.getByTestId("prior-approval-summary")).toContainText("Marca E2E");
  await axe(page);
  await noHorizontalScroll(page);

  // sem comentário o navegador não deixa enviar
  await item.getByTestId("prior-approval-changes").click();
  expect(await item.getByTestId("prior-approval-comment").evaluate((el) => (el as HTMLTextAreaElement).validity.valueMissing)).toBe(true);
  await expect(item.getByTestId("prior-approval-decide")).toBeVisible();

  await item.getByTestId("prior-approval-comment").fill(C_CHANGES);
  await item.getByTestId("prior-approval-changes").click();
  await expect(page.getByText("Ajuste pedido. Quem pediu foi avisado.").first()).toBeVisible();

  await page.goto("/agencia/aprovacoes?aba=envios&ver=decididos");
  const decided = card(page, T_CHANGES);
  await expect(decided.getByTestId("prior-approval-status")).toHaveText("Ajuste pedido");
  await expect(decided.getByTestId("prior-approval-decision")).toContainText(C_CHANGES);
  await expect(decided.getByTestId("prior-approval-decision")).toContainText("Presidência");
  await decided.getByTestId("prior-approval-history").locator("summary").click();
  await expect(decided.locator('[data-event="requested"]')).toBeVisible();
  await expect(decided.locator('[data-event="changes_requested"]')).toContainText(C_CHANGES);
  // decidido não tem mais formulário
  await expect(decided.getByTestId("prior-approval-decide")).toHaveCount(0);

  // a regra fica com a Presidência
  await page.getByTestId("prior-approval-rules-panel").locator("summary").click();
  await expect(page.getByTestId("prior-approval-rules")).toBeVisible();
  await page.context().close();
});

test("ADM: só depois do prazo; aprovado com o item mudado não vai para a marca e a tela explica", async ({ browser }) => {
  const page = await as(browser, ADM, "/agencia/aprovacoes?aba=envios");
  await expect(page.getByTestId("prior-approvals-role")).toHaveAttribute("data-role", "admin");
  // o pedido dela mesma (já decidido) não aparece para decidir; o vencido, sim
  await expect(card(page, T_CHANGES)).toHaveCount(0);
  const item = card(page, T_LATE);
  await expect(item.getByTestId("prior-approval-overdue")).toBeVisible();
  await item.getByTestId("prior-approval-comment").fill(C_APPROVE);
  await item.getByTestId("prior-approval-approve").click();
  await expect(page.getByText("Aprovado, mas nada foi enviado.").first()).toBeVisible();

  await page.goto("/agencia/aprovacoes?aba=envios&ver=decididos");
  const decided = card(page, T_LATE);
  await expect(decided.getByTestId("prior-approval-status")).toHaveText("Aprovado, mas não enviado");
  await expect(decided.getByTestId("prior-approval-failure")).toContainText("O item mudou depois do pedido");
  await expect(decided.getByTestId("prior-approval-decision")).toContainText("ADM");
  // a regra é só da Presidência
  await expect(page.getByTestId("prior-approval-rules-panel")).toHaveCount(0);

  // quem pediu o ajuste (ela) recebeu o aviso no sino
  await page.goto("/agencia/notificacoes?aba=avisos");
  await expect(page.getByTestId("inbox-item").filter({ hasText: T_CHANGES })).toBeVisible();
  await page.context().close();
});

test("equipe: recebe a decisão no sino e não abre a fila", async ({ browser }) => {
  const page = await as(browser, STAFF, "/agencia/notificacoes?aba=avisos");
  await expect(page.getByTestId("inbox-item").filter({ hasText: T_LATE })).toBeVisible();
  await page.goto("/agencia/aprovacoes?aba=envios");
  await expect(page).not.toHaveURL(/aprovacoes/);
  await page.context().close();
});
