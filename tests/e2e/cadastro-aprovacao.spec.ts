import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Cadastro → aprovação → primeiro acesso (Fase 8 do roadmap, A10: "testar cadastro, login, aprovações e navegação").
// O caminho inteiro de quem chega pelo site, sem atalho no banco:
// - Marca: cria a conta em /login?perfil=marca, cai na tela de espera (e só nela: o portal e a Indústria mandam de
//   volta), a Presidência aprova na fila, a pessoa atualiza a situação, faz o passo a passo da marca e entra no portal.
//   Saindo e entrando de novo sem destino, cai na Social (22/12/2026) e abre o portal da Marca pela aba Portal.
// - Hero (D1: o site segue aberto para Heros): a Presidência recusa com motivo, a pessoa vê "não foi aprovado", o ADM
//   da Groscove reconsidera em "Decididos" (as duas decisões ficam registradas, cada uma com quem decidiu) e a pessoa
//   continua para o próprio passo a passo e para o portal do Hero.
// A regra "Hero só pelo app" ligada (CREATOR_APP_ONLY=true) fica nos testes unitários do portão (aprovacao-presidencia).
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh), com as contas do seed. As contas criadas aqui saem no fim.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const PRESIDENCY = process.env.E2E_PRESIDENCY_EMAIL ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const AUTH_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// o cadastro recusa números no nome: a marca da rodada vem do relógio, escrita só com letras
const TAG = Date.now().toString(36).replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
const Tag = TAG.charAt(0).toUpperCase() + TAG.slice(1);
const BRAND_PERSON = `Marina ${Tag}`;
const BRAND_EMAIL = `marina-${TAG}@marca-${TAG}.test`; // domínio novo: nenhuma marca da plataforma "é dele"
const BRAND_NAME = `Marca ${Tag}`;
const HERO_PERSON = `Caio ${Tag}`;
const HERO_EMAIL = `caio-${TAG}@e2e.test`;
const HERO_STAGE = `Caio ${Tag} Hero`;
const NOTE = "Sem relação com a Groscove";
// O cadastro limita 10 contas por IP por hora (QUICK_SIGNUP_LIMITS, com teste unitário). Cada rodada manda o próprio
// IP (faixa de documentação) no x-forwarded-for, que o servidor do Next mantém quando já vem na requisição (na
// Vercel, o IP real): rodar a bateria várias vezes seguidas não esbarra no limite.
const VISITOR_IP = `198.51.100.${(Math.floor(Date.now() / 1000) % 250) + 1}`;

// caminhos longos (cadastro, fila, passo a passo e portal num teste só)
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.skip(!PASSWORD || !PRESIDENCY || !ADM || !DB_URL || !AUTH_URL || !SERVICE_KEY, "precisa do Supabase local (scripts/e2e-local)");

test.afterAll(async () => {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  let users: string[] = [];
  try {
    users = (await sql`select id from auth.users where email in (${BRAND_EMAIL}, ${HERO_EMAIL})`).map((u) => u.id as string);
    if (users.length) {
      await sql.begin(async (tx) => {
        await tx`select set_config('app.trusted', 'on', true)`;
        // a marca e a página do Hero criadas no passo a passo saem junto (a conta sai pela API do Auth)
        await tx`delete from public.brands where name = ${BRAND_NAME}`;
        await tx`delete from public.talent_profiles where creator_id in (select id from public.creator_profiles where user_id = any(${users}))`;
        await tx`delete from public.creator_profiles where user_id = any(${users})`;
      });
    }
  } finally {
    await sql.end();
  }
  for (const id of users)
    await fetch(`${AUTH_URL}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` } }).catch(() => undefined);
});

async function visitor(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", extraHTTPHeaders: { "x-forwarded-for": VISITOR_IP } });
}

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

async function signUp(page: Page, perfil: "marca" | "heroi", fullName: string, email: string) {
  await page.goto(`/login?perfil=${perfil}`);
  const form = page.getByTestId("profile-signup");
  await form.locator('input[name="fullName"]').fill(fullName);
  await form.locator('input[name="email"]').fill(email);
  await form.locator('input[name="password"]').fill(PASSWORD);
  await form.getByRole("button", { name: "Criar conta e continuar" }).click();
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/, { timeout: 30_000 });
}

/** CNPJ válido (dígitos verificadores calculados) e diferente a cada rodada. */
function cnpj(): string {
  const base = `${String(Date.now()).slice(-8)}0001`;
  const digit = (digits: string) => {
    const weights = digits.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest = digits.split("").reduce((sum, d, i) => sum + Number(d) * weights[i]!, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = digit(base);
  return `${base}${first}${digit(`${base}${first}`)}`;
}

function formatted(value: string): string {
  return value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

test("Marca: cadastro, espera, a Presidência aprova, primeiro acesso e o portal da Marca", async ({ browser }) => {
  const context = await visitor(browser);
  const page = await context.newPage();
  await signUp(page, "marca", BRAND_PERSON, BRAND_EMAIL);

  // a tela de espera mostra quem a pessoa é e o perfil pedido
  const pending = page.getByTestId("pending-approval");
  await expect(pending).toHaveAttribute("data-status", "pending");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Seu cadastro está aguardando aprovação da Presidência");
  await expect(pending).toContainText(BRAND_PERSON);
  await expect(pending).toContainText(BRAND_EMAIL);
  await expect(pending).toContainText("Marca");
  await expect(page.getByTestId("pending-delete-account")).toBeVisible();
  await axe(page);
  await noHorizontalScroll(page);

  // enquanto espera, o portal e a Indústria mandam de volta para a tela de espera
  for (const path of ["/marca", "/agencia", "/primeiro-acesso"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
  }
  // "Atualizar situação" sem decisão: continua esperando
  await page.getByTestId("pending-refresh").click();
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);
  await expect(page.getByTestId("pending-approval")).toHaveAttribute("data-status", "pending");

  // a Presidência aprova na fila de cadastros
  const jon = await as(browser, PRESIDENCY, "/agencia/aprovacoes");
  await expect(jon.getByTestId("approvals-tab-pending")).toHaveAttribute("aria-current", "page");
  const item = jon.getByTestId("approvals-item").filter({ hasText: BRAND_EMAIL });
  await expect(item).toContainText(BRAND_PERSON);
  await expect(item).toContainText("Marca");
  await axe(jon);
  await item.getByTestId("decision-approve").click();
  // decidido, o pedido sai de "Aguardando" (a fila se redesenha) e passa para "Decididos", com quem decidiu
  await expect(item).toHaveCount(0);
  await jon.goto("/agencia/aprovacoes?aba=decididos");
  const decided = jon.getByTestId("approvals-item").filter({ hasText: BRAND_EMAIL });
  await expect(decided).toContainText("Aprovado");
  await expect(decided.getByTestId("approvals-decided")).toContainText("por Presidência E2E");
  await jon.context().close();

  // a pessoa atualiza a situação e cai no passo a passo da marca (não está em nenhuma marca da lista: cadastra nova)
  await page.getByTestId("pending-refresh").click();
  await expect(page).toHaveURL(/\/primeiro-acesso$/, { timeout: 30_000 });
  await page.getByTestId("brand-claim-skip").click();
  const wizard = page.getByTestId("onboarding-brand");
  await expect(wizard).toContainText("Passo 1 de 2");
  const number = cnpj();
  await wizard.getByTestId("onboarding-name").fill(BRAND_NAME);
  await wizard.getByPlaceholder("00.000.000/0000-00").fill(number);
  await wizard.getByTestId("onboarding-site").fill(`marca-${TAG}.test`);
  await axe(page);
  await noHorizontalScroll(page);
  await wizard.getByTestId("onboarding-next").click();
  await expect(wizard).toContainText("Passo 2 de 2");
  await expect(wizard).toContainText(BRAND_NAME);
  await expect(wizard).toContainText(formatted(number));
  await wizard.getByTestId("onboarding-create").click();
  const done = page.getByTestId("onboarding-done");
  await expect(done).toBeVisible({ timeout: 30_000 });
  await done.getByRole("link").click();
  await expect(page).toHaveURL(/\/marca$/);
  await expect(page.getByRole("heading", { level: 1, name: BRAND_NAME })).toBeVisible();
  // primeiro acesso ao portal: as boas-vindas da Marca abrem uma vez; fechar marca como visto
  const welcome = page.getByRole("dialog", { name: "Boas-vindas ao Portal da Marca" });
  await expect(welcome).toBeVisible();
  await welcome.getByRole("button", { name: "Fechar janela" }).click();
  await expect(welcome).toBeHidden();
  await page.waitForLoadState("networkidle");
  await context.close();

  // entrando de novo sem destino pedido, a dona da marca cai na Social; a aba Portal abre o portal da Marca, sem as
  // boas-vindas de novo
  const again = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const back = await again.newPage();
  await back.goto("/login?mode=password");
  const box = back.getByTestId("have-password");
  await box.getByLabel("E-mail").fill(BRAND_EMAIL);
  await box.locator('input[name="password"]').fill(PASSWORD);
  await box.getByRole("button", { name: "Entrar com senha" }).click();
  await expect(back).toHaveURL(/\/inicio$/, { timeout: 30_000 });
  // a primeira vez na Social mostra o que há nas abas
  const tour = back.getByRole("dialog", { name: "Boas-vindas ao Groscove Ultra" });
  await expect(tour).toContainText("Social");
  await tour.getByRole("button", { name: "Pular" }).click();
  await expect(tour).toBeHidden();
  await back.getByRole("navigation", { name: "Navegação principal" }).filter({ visible: true }).getByRole("link", { name: "Portal", exact: true }).click();
  await expect(back).toHaveURL(/\/marca$/);
  await expect(back.getByRole("heading", { level: 1, name: BRAND_NAME })).toBeVisible();
  await expect(back.getByRole("dialog", { name: "Boas-vindas ao Portal da Marca" })).toBeHidden();
  await again.close();
});

test("Hero: a Presidência recusa com motivo, o ADM reconsidera e a pessoa segue para o próprio portal", async ({ browser }) => {
  const context = await visitor(browser);
  const page = await context.newPage();
  await signUp(page, "heroi", HERO_PERSON, HERO_EMAIL);
  await expect(page.getByTestId("pending-approval")).toHaveAttribute("data-status", "pending");
  await expect(page.getByTestId("pending-approval")).toContainText("Hero");

  // a Presidência recusa, com o motivo
  const jon = await as(browser, PRESIDENCY, "/agencia/aprovacoes");
  const item = jon.getByTestId("approvals-item").filter({ hasText: HERO_EMAIL });
  await item.getByTestId("decision-reject").click();
  await item.getByTestId("decision-note").fill(NOTE);
  await item.getByTestId("decision-reject-confirm").click();
  await expect(item).toHaveCount(0);
  await jon.context().close();

  // a pessoa vê que não foi aprovada; o portal continua fechado
  await page.reload();
  await expect(page.getByTestId("pending-approval")).toHaveAttribute("data-status", "rejected");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Seu cadastro não foi aprovado");
  await expect(page.getByTestId("pending-refresh")).toHaveCount(0);
  await axe(page);
  await page.goto("/heroi");
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/);

  // o ADM da Groscove abre "Decididos", vê quem recusou e o motivo, e aprova mesmo assim
  const adm = await as(browser, ADM, "/agencia/aprovacoes?aba=decididos");
  const decided = adm.getByTestId("approvals-item").filter({ hasText: HERO_EMAIL });
  await expect(decided).toContainText("Recusado");
  await expect(decided).toContainText(`“${NOTE}”`);
  await expect(decided.getByTestId("approvals-decided")).toContainText("por Presidência E2E");
  await decided.getByRole("button", { name: "Aprovar mesmo assim" }).click();
  // a linha se redesenha aprovada, sem o botão, e com a nova decisão (de quem reconsiderou)
  await expect(decided.getByTestId("approvals-decided")).toContainText("por Gestora Groscove E2E");
  await expect(decided).toContainText("Aprovado");
  await expect(decided.getByRole("button", { name: "Aprovar mesmo assim" })).toHaveCount(0);
  await adm.context().close();

  // as duas decisões ficam registradas, cada uma com quem decidiu (e o motivo da recusa)
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    const events = await sql`select e.action, e.note, coalesce(nullif(p.full_name, ''), p.display_name) as actor from public.account_approval_events e
                             join auth.users u on u.id = e.user_id left join public.profiles p on p.id = e.actor_id
                             where u.email = ${HERO_EMAIL} and e.action in ('approved', 'rejected') order by e.created_at`;
    expect(events.map((e) => [e.action, e.note, e.actor])).toEqual([
      ["rejected", NOTE, "Presidência E2E"],
      ["approved", null, "Gestora Groscove E2E"],
    ]);
  } finally {
    await sql.end();
  }

  // a pessoa continua: passo a passo do Hero (sem homônimo no casting, vai direto ao formulário) e o portal do Hero
  await page.goto("/aguardando-aprovacao");
  await expect(page.getByTestId("pending-approval")).toHaveAttribute("data-status", "approved");
  await page.getByTestId("pending-continue").click();
  await expect(page).toHaveURL(/\/primeiro-acesso$/, { timeout: 30_000 });
  const wizard = page.getByTestId("onboarding-hero");
  await wizard.getByTestId("onboarding-name").fill(HERO_STAGE);
  await wizard.getByTestId("onboarding-next").click();
  await expect(wizard).toContainText(HERO_STAGE);
  await wizard.getByTestId("onboarding-create").click();
  const done = page.getByTestId("onboarding-done");
  await expect(done).toBeVisible({ timeout: 30_000 });
  await done.getByRole("link").click();
  await expect(page).toHaveURL(/\/heroi$/);
  await expect(page.getByTestId("pending-approval")).toHaveCount(0);
  await context.close();
});
