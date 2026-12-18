import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Acessos (Fase 6 do roadmap: A5, A6, A18; 0153). A Presidência abre "Acessos" pelo menu e vê os Heros: quem já
// entrou (com a data do último acesso e o app), quem tem conta e nunca entrou, quem só tem convite (no prazo ou
// vencido) e quem não tem nada; filtra, baixa a lista (planilha e CSV, com registro na auditoria) e confere que a
// regra "Hero só pelo app" segue desligada (D1). Na aba do e-mail, liga a regra para os Heros (com confirmação): o
// cadastro de Hero pelo site com outro e-mail passa a ser recusado com orientação e o e-mail da Groscove Ultra entra;
// desligada, tudo volta ao que era (D8). O ADM da Groscove também abre a tela; a equipe e quem é de fora, não.
//
// Roda no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0153 e as contas do seed. As contas dos Heros
// nascem pela API de administração do Auth local (como no seed) e saem no fim; a regra volta ao valor de antes.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const PRESIDENCY = process.env.E2E_PRESIDENCY_EMAIL ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const STAFF = process.env.E2E_GROSCOVE_STAFF_EMAIL ?? "";
const OUTSIDER = process.env.E2E_OUTSIDER_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const AUTH_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

const RUN = Date.now().toString(36);
const H = {
  active: `Hero Ativo ${RUN}`,
  never: `Hero Nunca ${RUN}`,
  invited: `Hero Convidado ${RUN}`,
  expired: `Hero Vencido ${RUN}`,
  none: `Hero Sem Acesso ${RUN}`,
};
const ACTIVE_EMAIL = `hero-ativo-${RUN}@e2e.test`;
const NEVER_EMAIL = `hero-nunca-${RUN}@e2e.test`;
const BLOCKED_EMAIL = `fulano-${RUN}@gmail.com`;
const GROSCOVE_EMAIL = `hero-${RUN}@groscoveultra.com`;

const created: string[] = [];
let agencyName = "";
let originalRule: unknown = null;

async function authAdmin(path: string, init: RequestInit) {
  const res = await fetch(`${AUTH_URL}/auth/v1/admin/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}`, "content-type": "application/json" },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`auth admin ${path}: ${res.status} ${JSON.stringify(body)}`);
  return body;
}

async function createAccount(email: string, name: string): Promise<string> {
  const body = await authAdmin("users", { method: "POST", body: JSON.stringify({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name, display_name: name } }) });
  created.push(body.id as string);
  return body.id as string;
}

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !PRESIDENCY || !ADM || !STAFF || !OUTSIDER || !DB_URL || !AUTH_URL || !SERVICE_KEY, "precisa do Supabase local com a 0153 (scripts/e2e-local)");

test.beforeAll(async () => {
  const active = await createAccount(ACTIVE_EMAIL, H.active);
  const never = await createAccount(NEVER_EMAIL, H.never);
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      const [{ name }] = await tx`select name from public.agencies where id = ${agency}`;
      agencyName = name as string;
      const [setting] = await tx`select value from public.app_settings where key = 'email_rule'`;
      originalRule = setting?.value ?? null;
      // contas aprovadas (como o seed): uma já entrou há 2 dias e tem o app no iPhone; a outra nunca entrou
      for (const id of [active, never]) {
        await tx`update public.account_approvals set status = 'approved', decided_at = now(), updated_at = now() where user_id = ${id}`;
        await tx`select public.account_claims_sync(${id})`;
      }
      await tx`update auth.users set last_sign_in_at = now() - interval '2 days' where id = ${active}`;
      await tx`insert into public.push_tokens (token, user_id, platform, last_seen_at) values (${`ExponentPushToken[e2e-${RUN}]`}, ${active}, 'ios', now() - interval '1 day')`;
      const page = async (key: keyof typeof H, status: string, user: string | null) => {
        const [row] = await tx`insert into public.creator_profiles (slug, name, status, user_id, is_fictional)
                               values (${`hero-${key}-${RUN}`}, ${H[key]}, ${status}, ${user}, false) returning id`;
        return row.id as string;
      };
      const activePage = await page("active", "active", active);
      await page("never", "active", never);
      const invitedPage = await page("invited", "active", null);
      const expiredPage = await page("expired", "active", null);
      await page("none", "pending", null);
      // casting da Groscove: o Hero ativo e o convidado aparecem com a Indústria
      for (const [creator, display] of [
        [activePage, H.active],
        [invitedPage, H.invited],
      ])
        await tx`insert into public.talent_profiles (agency_id, display_name, creator_id, catalog_visible, consent_at) values (${agency}, ${display}, ${creator}, true, now())`;
      // os convites estão pausados (invites.enabled, 0103), como em produção: abre só dentro desta transação e devolve
      // o valor de antes, então nada muda para os outros testes
      const [flag] = await tx`select value from public.app_settings where key = 'invites.enabled'`;
      await tx`update public.app_settings set value = 'true'::jsonb where key = 'invites.enabled'`;
      await tx`insert into public.invitations (email, role, creator_profile_id, token_hash, expires_at)
               values (${`convidado-${RUN}@e2e.test`}, 'creator', ${invitedPage}, ${`e2e-convite-${RUN}`}, now() + interval '5 days'),
                      (${`vencido-${RUN}@e2e.test`}, 'creator', ${expiredPage}, ${`e2e-vencido-${RUN}`}, now() - interval '1 day')`;
      if (flag) await tx`update public.app_settings set value = ${tx.json(flag.value as never)} where key = 'invites.enabled'`;
    });
  } finally {
    await sql.end();
  }
});

test.afterAll(async () => {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    // a regra volta ao valor de antes, mesmo se um teste parou no meio
    if (originalRule) await sql`update public.app_settings set value = ${sql.json(originalRule as never)} where key = 'email_rule'`;
    const signups = await sql`select id from auth.users where email in (${GROSCOVE_EMAIL}, ${BLOCKED_EMAIL})`;
    created.push(...signups.map((u) => u.id as string));
    await sql`delete from public.talent_profiles where creator_id in (select id from public.creator_profiles where slug like ${`hero-%-${RUN}`})`;
    await sql`delete from public.creator_profiles where slug like ${`hero-%-${RUN}`}`;
  } finally {
    await sql.end();
  }
  for (const id of created) await authAdmin(`users/${id}`, { method: "DELETE" }).catch(() => undefined);
});

async function as(browser: Browser, email: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", acceptDownloads: true });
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

/** A linha da tabela de um Hero (a tabela vira cartões no celular; aqui é a de computador). */
function heroRow(page: Page, name: string): Locator {
  return page.locator("tr").filter({ has: page.getByTestId("hero-access-row").filter({ hasText: name }) });
}

async function search(page: Page, filters: { q?: string; state?: string; access?: string; app?: string; agency?: string }) {
  const form = page.getByTestId("hero-access-filters");
  await form.getByTestId("hero-access-q").fill(filters.q ?? "");
  await form.getByTestId("hero-access-filter-state").selectOption(filters.state ?? "");
  await form.getByTestId("hero-access-filter-access").selectOption(filters.access ?? "");
  await form.getByTestId("hero-access-filter-app").selectOption(filters.app ?? "");
  if (await form.getByTestId("hero-access-filter-agency").count()) await form.getByTestId("hero-access-filter-agency").selectOption(filters.agency ?? "");
  await form.getByTestId("hero-access-apply").click();
  await page.waitForLoadState("networkidle");
}

async function auditCount(action: string): Promise<number> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    const [{ n }] = await sql`select count(*)::int as n from public.admin_audit a join auth.users u on u.id = a.actor_id
                              where a.action = ${action} and u.email = ${PRESIDENCY} and a.created_at > now() - interval '10 minutes'`;
    return n as number;
  } finally {
    await sql.end();
  }
}

async function accountExists(email: string): Promise<boolean> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`select 1 from auth.users where lower(email) = lower(${email})`;
    return rows.length > 0;
  } finally {
    await sql.end();
  }
}

test("Presidência: lista dos Heros com situação, último acesso e app; filtros e exportação com auditoria", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "lê e baixa do banco: roda uma vez (desktop), com a checagem de 390 px dentro dele");
  test.setTimeout(180_000);
  const page = await as(browser, PRESIDENCY, "/agencia");

  // a porta fica no menu, logo depois de Aprovações
  await page.locator('a[href="/agencia/acessos"]:visible').first().click();
  await expect(page).toHaveURL(/\/agencia\/acessos$/);
  await expect(page.getByTestId("access-tab-heroes")).toHaveAttribute("aria-current", "page");
  // A6/D1: "Hero só pelo app" segue desligada e a tela diz isso
  await expect(page.getByTestId("access-app-only")).toHaveAttribute("data-on", "false");
  await expect(page.getByTestId("access-app-only")).toContainText("está desligada");
  expect(Number(await page.getByTestId("hero-access-summary-total").textContent())).toBeGreaterThanOrEqual(5);

  // os cinco Heros desta rodada, cada um na sua situação
  await search(page, { q: RUN });
  await expect(page).toHaveURL(new RegExp(`[?&]q=${RUN}`));
  await expect(page.getByTestId("hero-access-count")).toContainText(/^5 Heros de \d+$/);
  const active = heroRow(page, H.active);
  await expect(active.getByTestId("hero-access-state")).toHaveText("Já entrou");
  await expect(active.getByTestId("hero-access-last")).toHaveText(/^\d{2}\/\d{2}\/\d{4}/);
  await expect(active.getByTestId("hero-access-app")).toContainText("iPhone");
  await expect(active).toContainText(agencyName);
  await expect(active).toContainText("h•••@e2e.test");
  await expect(active.getByRole("link", { name: `Abrir a página de ${H.active}` })).toHaveAttribute("href", `/personalities/hero-active-${RUN}`);
  const never = heroRow(page, H.never);
  await expect(never.getByTestId("hero-access-state")).toHaveText("Nunca entrou");
  await expect(never.getByTestId("hero-access-last")).toHaveText("Nunca entrou");
  await expect(never.getByTestId("hero-access-app")).toHaveText("Não usa");
  await expect(heroRow(page, H.invited).getByTestId("hero-access-state")).toHaveText("Convite enviado");
  await expect(heroRow(page, H.invited)).toContainText(/Convite vale até \d{2}\/\d{2}\/\d{4}/);
  await expect(heroRow(page, H.expired).getByTestId("hero-access-state")).toHaveText("Convite vencido");
  await expect(heroRow(page, H.expired)).toContainText(/Convite venceu em \d{2}\/\d{2}\/\d{4}/);
  await expect(heroRow(page, H.none).getByTestId("hero-access-state")).toHaveText("Sem acesso");
  await expect(heroRow(page, H.none)).toContainText("Página em análise");
  await axe(page);
  await noHorizontalScroll(page);

  // filtros: situação, app, último acesso e Indústria (sempre com a busca desta rodada)
  await search(page, { q: RUN, app: "sim" });
  await expect(page.getByTestId("hero-access-row")).toHaveCount(1);
  await expect(page.getByTestId("hero-access-row")).toContainText(H.active);
  await search(page, { q: RUN, access: "nunca" });
  await expect(page.getByTestId("hero-access-row")).toHaveCount(4);
  await search(page, { q: RUN, agency: agencyName });
  await expect(page.getByTestId("hero-access-row")).toHaveCount(2);
  await search(page, { q: RUN, state: "convidado" });
  await expect(page.getByTestId("hero-access-count")).toContainText(/^1 Hero de \d+$/);
  await expect(page.getByTestId("hero-access-row")).toContainText(H.invited);

  // baixar o que está filtrado: CSV no separador do português e planilha; cada download fica na auditoria
  const before = await auditCount("access.heroes_export");
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("hero-access-export-csv").click()]);
  expect(csv.suggestedFilename()).toMatch(/^lista-de-heros-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = readFileSync(await csv.path(), "utf8");
  expect(text).toMatch(/^\uFEFFHero;Página;Situação da página;Indústrias;Tem conta;Situação da ativação;/);
  expect(text).toContain(H.invited);
  expect(text).toContain("Convite enviado");
  expect(text).not.toContain(H.expired);
  const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByTestId("hero-access-export-xlsx").click()]);
  expect(xlsx.suggestedFilename()).toMatch(/^lista-de-heros-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(readFileSync(await xlsx.path()).subarray(0, 2).toString("latin1")).toBe("PK");
  expect(await auditCount("access.heroes_export")).toBe(before + 2);

  // limpar volta à lista inteira
  await page.getByTestId("hero-access-clear").click();
  await expect(page).toHaveURL(/\/agencia\/acessos$/);
  await expect(page.getByTestId("hero-access-count")).toContainText(/^\d+ Heros?$/);
  await page.context().close();
});

test("Presidência: regra do e-mail para os Heros — ligada recusa outro e-mail no cadastro; desligada volta ao normal", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "muda a regra no banco: roda uma vez (desktop)");
  test.setTimeout(240_000);
  const page = await as(browser, PRESIDENCY, "/agencia/acessos?aba=email");
  await expect(page.getByTestId("access-tab-email")).toHaveAttribute("aria-current", "page");

  // D8: equipe e Indústria ligadas (a Indústria fixa), marcas e Heros desligadas
  const hero = page.getByTestId("email-rule-hero");
  await expect(page.getByTestId("email-rule-team")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("email-rule-brand")).toHaveAttribute("aria-checked", "false");
  await expect(hero).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("email-rule-agency")).toContainText("Sempre ligada");
  await expect(page.getByTestId("email-rule-domains")).toHaveValue(/groscoveultra\.com/);
  await expect(page.getByTestId("email-report-rule-hero")).toHaveAttribute("data-on", "false");
  expect(Number(await page.getByTestId("email-report-total-hero").textContent())).toBeGreaterThanOrEqual(2);
  await axe(page);
  await noHorizontalScroll(page);

  // o relatório também baixa (e fica na auditoria)
  const before = await auditCount("access.email_rule_export");
  if (await page.getByTestId("email-report-export-csv").count()) {
    const [report] = await Promise.all([page.waitForEvent("download"), page.getByTestId("email-report-export-csv").click()]);
    expect(report.suggestedFilename()).toMatch(/^contas-com-outro-email-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(readFileSync(await report.path(), "utf8")).toMatch(/^\uFEFFPerfil;Nome;E-mail \(mascarado\);Domínio;/);
    expect(await auditCount("access.email_rule_export")).toBe(before + 1);
  }

  // ligar a regra dos Heros pede confirmação
  await hero.click();
  await expect(hero).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("email-rule-save").click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("Ligar a regra?");
  await expect(dialog).toContainText("Hero: cadastros novos com outro e-mail passam a ser recusados");
  // o diálogo entra com uma animação de opacidade (0,35 s): o axe mede o contraste depois dela
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await axe(page);
  await dialog.getByTestId("email-rule-confirm").click();
  await expect(page.getByText("Regra salva.").first()).toBeVisible();
  await expect(page.getByTestId("email-rule-updated")).toContainText("Alterada por Presidência E2E em");
  await expect(page.getByTestId("email-report-rule-hero")).toHaveAttribute("data-on", "true");

  try {
    // cadastro de Hero pelo site (D1: o site segue aberto para Heros): a orientação aparece e outro e-mail é recusado
    const visitor = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
    const signup = await visitor.newPage();
    await signup.goto("/login?perfil=heroi");
    const form = signup.getByTestId("profile-signup");
    await expect(form).toContainText("Use o seu e-mail da Groscove Ultra (@groscovegroup.com ou @groscoveultra.com).");
    await form.locator('input[name="fullName"]').fill("Fulano de Souza"); // o nome aceita só letras
    await form.locator('input[name="email"]').fill(BLOCKED_EMAIL);
    await form.locator('input[name="password"]').fill(PASSWORD);
    await form.getByRole("button", { name: "Criar conta e continuar" }).click();
    await expect(form.getByText("Para se cadastrar neste perfil, use o e-mail da Groscove Ultra que a Groscove liberou para você.")).toBeVisible();
    await expect(signup).toHaveURL(/\/login\?perfil=heroi/);
    expect(await accountExists(BLOCKED_EMAIL)).toBe(false);
    await axe(signup);

    // a marca segue com qualquer e-mail (regra das marcas desligada): sem a orientação
    await signup.goto("/login?perfil=marca");
    await expect(signup.getByTestId("profile-signup")).not.toContainText("Use o seu e-mail da Groscove Ultra");

    // com o e-mail da Groscove Ultra, a conta nasce (e espera a aprovação, como toda conta nova)
    await signup.goto("/login?perfil=heroi");
    const form2 = signup.getByTestId("profile-signup");
    await form2.locator('input[name="fullName"]').fill("Ana Groscove");
    await form2.locator('input[name="email"]').fill(GROSCOVE_EMAIL);
    await form2.locator('input[name="password"]').fill(PASSWORD);
    await form2.getByRole("button", { name: "Criar conta e continuar" }).click();
    await expect(signup).not.toHaveURL(/\/login/, { timeout: 30_000 });
    expect(await accountExists(GROSCOVE_EMAIL)).toBe(true);
    await visitor.close();
  } finally {
    // desligar não pede confirmação; o cadastro volta ao que era
    await page.goto("/agencia/acessos?aba=email");
    await page.getByTestId("email-rule-hero").click();
    await expect(page.getByTestId("email-rule-hero")).toHaveAttribute("aria-checked", "false");
    await page.getByTestId("email-rule-save").click();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(page.getByText("Regra salva.").first()).toBeVisible();
    await expect(page.getByTestId("email-report-rule-hero")).toHaveAttribute("data-on", "false");
  }

  const visitor = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const signup = await visitor.newPage();
  await signup.goto("/login?perfil=heroi");
  await expect(signup.getByTestId("profile-signup")).toBeVisible();
  await expect(signup.getByTestId("profile-signup")).not.toContainText("Use o seu e-mail da Groscove Ultra");
  await visitor.close();
  await page.context().close();
});

test("o ADM da Groscove também abre Acessos; a equipe e quem é de fora, não", async ({ browser }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "segue o teste anterior");
  test.setTimeout(120_000);
  const adm = await as(browser, ADM, "/agencia/acessos?aba=email");
  await expect(adm).toHaveURL(/\/agencia\/acessos\?aba=email$/);
  await expect(adm.getByTestId("email-rule-form")).toBeVisible();
  await expect(adm.getByTestId("email-rule-updated")).toContainText("Alterada por Presidência E2E em");
  await adm.context().close();

  const staff = await as(browser, STAFF, "/agencia/acessos");
  await expect(staff).not.toHaveURL(/\/agencia\/acessos/);
  await expect(staff.getByTestId("access-center")).toHaveCount(0);
  await expect(staff.locator('a[href="/agencia/acessos"]')).toHaveCount(0);
  expect((await staff.request.get("/agencia/acessos/heros/exportar?formato=csv")).status()).toBe(404);
  expect((await staff.request.get("/agencia/acessos/email/exportar?formato=csv")).status()).toBe(404);
  await staff.context().close();

  const outsider = await as(browser, OUTSIDER, "/agencia/acessos");
  await expect(outsider).not.toHaveURL(/\/agencia\/acessos/);
  expect((await outsider.request.get("/agencia/acessos/heros/exportar")).status()).toBe(404);
  await outsider.context().close();
});
