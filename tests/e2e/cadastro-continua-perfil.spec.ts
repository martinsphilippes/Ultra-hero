import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// O cadastro continua o perfil que a Groscove já criou (0157, pedido de 22/12/2026): a pessoa entra com o próprio e-mail e,
// se o perfil dela já existe, a conta é ligada a ele, sem nascer uma segunda página.
//   • Aprovar e ligar: a pessoa diz o nome artístico, quem aprova vê o perfil sugerido, confirma e ela entra nele.
//   • "Sou eu": ninguém percebeu na aprovação; ao criar o Hero com o nome que já existe, a tela pergunta, a pessoa pede o
//     perfil e quem aprova liga, em Aprovações › Perfis.
//   • Desfazer: ligou a conta errada; ela sai do perfil na hora.
//   • É outra pessoa: aprovar sem ligar pede confirmação; ela cria a própria página, aparece em "repetidas" e sai de lá com
//     "Não é a mesma pessoa".
//   • Perfil que já tem conta: a tela orienta quem aprova e não deixa ligar.
//
// Os perfis (ficha e página sem conta) entram direto no banco local; o resto passa pelas telas. Roda só no Supabase local
// (scripts/e2e-local/up.sh e run.sh), que tem a 0157.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";
const AUTH_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// o cadastro recusa números no nome: a marca da rodada vem do relógio, escrita só com letras
const TAG = Date.now().toString(36).replace(/\d/g, (d) => "abcdefghij"[Number(d)]);
const Tag = TAG.charAt(0).toUpperCase() + TAG.slice(1);
const VISITOR_IP = `203.0.113.${(Math.floor(Date.now() / 1000) % 250) + 1}`;
const email = (who: string) => `${who}-${TAG}@gmail.test`;

/** Perfis que a Groscove já criou, sem conta. */
const FAMOUS = { name: `Ágata Fit ${Tag}`, slug: `agata-fit-${TAG}`, page: crypto.randomUUID(), talent: crypto.randomUUID() };
const RUNNER = { name: `Bia Corre ${Tag}`, slug: null, page: null, talent: crypto.randomUUID() };
const SINGER = { name: `Cris Canta ${Tag}`, slug: `cris-canta-${TAG}`, page: crypto.randomUUID(), talent: crypto.randomUUID() };
const PEOPLE = { agata: email("agata"), bia: email("bia"), cris: email("cris"), segundo: email("segundo") };

test.describe.configure({ mode: "serial", timeout: 180_000 });
test.skip(!PASSWORD || !ADM || !DB_URL || !AUTH_URL || !SERVICE_KEY, "precisa do Supabase local com a 0157 (scripts/e2e-local)");

async function db<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    return await run(sql);
  } finally {
    await sql.end();
  }
}

test.beforeAll(async () => {
  await db((sql) =>
    sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      for (const p of [FAMOUS, RUNNER, SINGER]) {
        if (p.page)
          await tx`insert into public.creator_profiles (id, slug, name, headline, status, is_fictional, rights_status)
                   values (${p.page}, ${p.slug}, ${p.name}, 'Rotina e bastidores', 'active', false, 'pending')`;
        await tx`insert into public.talent_profiles (id, agency_id, display_name, creator_id, contact_email, category_label, city, state)
                 values (${p.talent}, ${agency}, ${p.name}, ${p.page}, ${`contato-${p.talent.slice(0, 6)}@casting.test`}, 'Fitness', 'São Paulo', 'SP')`;
      }
    }),
  );
});

test.afterAll(async () => {
  const users = await db((sql) =>
    sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      const ids = (await tx`select id from auth.users where email = any(${Object.values(PEOPLE)})`).map((u) => u.id as string);
      await tx`delete from public.profile_claims where user_id = any(${ids})`;
      await tx`update public.creator_profiles set user_id = null where id in (${FAMOUS.page}, ${SINGER.page})`;
      await tx`delete from public.talent_profiles where id in (${FAMOUS.talent}, ${RUNNER.talent}, ${SINGER.talent})`;
      await tx`delete from public.creator_profiles where id in (${FAMOUS.page}, ${SINGER.page}) or user_id = any(${ids})`;
      return ids;
    }),
  );
  for (const id of users)
    await fetch(`${AUTH_URL}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: SERVICE_KEY, authorization: `Bearer ${SERVICE_KEY}` } }).catch(() => undefined);
});

async function visitor(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo", extraHTTPHeaders: { "x-forwarded-for": VISITOR_IP } });
  return { context, page: await context.newPage() };
}

async function as(browser: Browser, who: string, next: string): Promise<Page> {
  const context = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  const page = await context.newPage();
  await loginWithPassword(page, who, PASSWORD, next);
  await page.waitForLoadState("networkidle");
  return page;
}

/** Cadastro de Hero com o próprio e-mail; termina na tela de espera. */
async function signUp(page: Page, fullName: string, address: string, stageName?: string) {
  await page.goto("/login?perfil=heroi");
  const form = page.getByTestId("profile-signup");
  await form.locator('input[name="fullName"]').fill(fullName);
  if (stageName) await form.getByTestId("signup-stage-name").fill(stageName);
  await form.locator('input[name="email"]').fill(address);
  await form.locator('input[name="password"]').fill(PASSWORD);
  await form.getByRole("button", { name: "Criar conta e continuar" }).click();
  await expect(page).toHaveURL(/\/aguardando-aprovacao$/, { timeout: 30_000 });
}

async function check(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(result.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
}

const queueItem = (page: Page, address: string) => page.getByTestId("approvals-item").filter({ hasText: address });

/** De quem é cada perfil e quantas páginas a pessoa tem: é o que prova que não duplicou. */
async function ownership(address: string) {
  return db(async (sql) => {
    const [row] = await sql`
      select (select count(*)::int from public.creator_profiles c where c.user_id = u.id) as pages,
             (select c.slug from public.creator_profiles c where c.user_id = u.id limit 1) as slug,
             (select t.display_name from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id
               where t.archived_at is null and (t.user_id = u.id or c.user_id = u.id) limit 1) as talent
      from auth.users u where u.email = ${address}`;
    return row;
  });
}

test("Aprovar e ligar: a pessoa entra no perfil que a Groscove já tinha criado", async ({ browser }) => {
  const { context, page } = await visitor(browser);
  // o nome civil não tem nada a ver com o artístico: sem ele, ninguém acharia o perfil
  await signUp(page, `Maria Souza ${Tag}`, PEOPLE.agata, `agata fit ${Tag}`);
  // a tela de espera guarda o nome artístico e deixa corrigir
  await expect(page.getByTestId("pending-stage-name-input")).toHaveValue(`agata fit ${Tag}`);
  await check(page);

  const adm = await as(browser, ADM, "/agencia/aprovacoes");
  const item = queueItem(adm, PEOPLE.agata);
  await expect(item).toContainText(`Como é conhecida: agata fit ${Tag}`);
  await expect(item).toContainText("E-mail não comprovado");
  const option = item.getByTestId("profile-suggestions").getByTestId("profile-option");
  await expect(option).toHaveCount(1);
  await expect(option).toContainText(FAMOUS.name);
  await expect(option.getByTestId("profile-match")).toHaveText("Mesmo nome");
  // o e-mail do casting aparece mascarado
  await expect(option).toContainText("@casting.test");
  await expect(option).not.toContainText(`contato-${FAMOUS.talent.slice(0, 6)}@casting.test`);
  await check(adm);

  await option.getByTestId("profile-link").click();
  await expect(option.getByTestId("profile-confirm")).toContainText(`Ligar ${PEOPLE.agata} ao perfil ${FAMOUS.name}?`);
  await expect(option.getByTestId("profile-confirm")).toContainText("Nome igual não prova quem é a pessoa");
  await check(adm);
  await option.getByTestId("profile-link-confirm").click();
  await expect(adm.getByText(`${PEOPLE.agata} agora entra no perfil ${FAMOUS.name}`)).toBeVisible();
  await expect(item).toHaveCount(0);
  await adm.goto("/agencia/aprovacoes?aba=decididos");
  await expect(queueItem(adm, PEOPLE.agata).getByTestId("profile-linked")).toContainText(`Ligada ao perfil ${FAMOUS.name}`);
  await adm.context().close();

  // a pessoa atualiza a situação e já entra no portal, com o perfil que existia: nada de criar outro
  await page.getByTestId("pending-refresh").click();
  await expect(page).toHaveURL(/\/heroi$/, { timeout: 30_000 });
  await expect(page.locator("main").first()).toContainText(FAMOUS.name);
  expect(await ownership(PEOPLE.agata)).toMatchObject({ pages: 1, slug: FAMOUS.slug, talent: FAMOUS.name });
  await context.close();
});

test("Sou eu: ao criar o Hero com um nome que já existe, a pessoa pede o próprio perfil", async ({ browser }) => {
  const { context, page } = await visitor(browser);
  await signUp(page, `Joana Prado ${Tag}`, PEOPLE.bia);
  // sem nome artístico, ninguém é sugerido: a aprovação segue com um toque
  const adm = await as(browser, ADM, "/agencia/aprovacoes");
  const item = queueItem(adm, PEOPLE.bia);
  await expect(item.getByTestId("profile-suggestions")).toHaveCount(0);
  await item.getByTestId("decision-approve").click();
  await expect(item).toHaveCount(0);

  await page.getByTestId("pending-refresh").click();
  await expect(page).toHaveURL(/\/primeiro-acesso$/, { timeout: 30_000 });
  const wizard = page.getByTestId("onboarding-hero");
  await wizard.getByTestId("onboarding-name").fill(RUNNER.name.toUpperCase());
  await wizard.getByTestId("onboarding-next").click();
  await wizard.getByTestId("onboarding-create").click();
  // em vez de criar o segundo, a tela pergunta
  const exists = page.getByTestId("hero-exists-profile");
  await expect(exists).toContainText("Já existe um perfil com esse nome");
  await expect(exists.getByTestId("hero-claim-candidate")).toContainText(RUNNER.name);
  await check(page);
  await exists.getByTestId("hero-claim-me").click();
  await expect(page.getByTestId("hero-claim-pending")).toContainText(RUNNER.name);
  // enquanto espera, a pessoa segue para o app
  await page.getByTestId("onboarding-meanwhile").click();
  await expect(page).toHaveURL(/\/inicio$/);

  // o painel avisa, e quem aprova liga na aba Perfis
  await adm.goto("/agencia");
  await adm.getByTestId("profile-claims-banner").click();
  await expect(adm).toHaveURL(/\/agencia\/aprovacoes\?aba=perfis$/);
  const claim = adm.getByTestId("profiles-claim").filter({ hasText: PEOPLE.bia });
  await expect(claim).toContainText(`Diz que é ${RUNNER.name}.`);
  await check(adm);
  await claim.getByTestId("profile-link").click();
  await claim.getByTestId("profile-link-confirm").click();
  await expect(claim).toHaveCount(0);

  await page.goto("/heroi");
  await expect(page.locator("main").first()).toContainText(RUNNER.name);
  expect(await ownership(PEOPLE.bia)).toMatchObject({ pages: 0, talent: RUNNER.name });

  // desfazer: a conta sai do perfil na hora, e a pessoa volta para o passo "É você?"
  await adm.goto("/agencia/aprovacoes?aba=decididos");
  const decided = queueItem(adm, PEOPLE.bia);
  await decided.getByTestId("profile-undo").click();
  await decided.getByTestId("profile-undo-confirm").click();
  await expect(decided).toContainText("Escreva o motivo");
  await decided.getByTestId("profile-undo-reason").fill("A conta não é da Bia");
  await check(adm);
  await decided.getByTestId("profile-undo-confirm").click();
  await expect(decided.getByTestId("profile-linked")).toHaveCount(0);
  expect(await ownership(PEOPLE.bia)).toMatchObject({ pages: 0, talent: null });
  await adm.context().close();
  await page.goto("/primeiro-acesso");
  await expect(page.getByTestId("onboarding-hero")).toBeVisible();
  await context.close();
});

test("É outra pessoa: aprovar sem ligar pede confirmação, e a página nova aparece para conferir", async ({ browser }) => {
  const { context, page } = await visitor(browser);
  await signUp(page, `Cristina Lima ${Tag}`, PEOPLE.cris);
  // corrige o nome artístico na tela de espera
  await page.getByTestId("pending-stage-name-input").fill(SINGER.name);
  await page.getByTestId("pending-stage-name-save").click();
  await expect(page.getByTestId("pending-stage-name-saved")).toBeVisible();
  await expect(page.getByTestId("pending-stage-name-input")).toHaveValue(SINGER.name);

  const adm = await as(browser, ADM, "/agencia/aprovacoes");
  const item = queueItem(adm, PEOPLE.cris);
  await expect(item.getByTestId("profile-option")).toContainText(SINGER.name);
  await item.getByRole("button", { name: "Aprovar sem ligar" }).click();
  await expect(item).toContainText("ela vai ficar com dois perfis");
  await item.getByTestId("decision-approve-confirm").click();
  await expect(item).toHaveCount(0);

  // a pessoa vê "É você?", diz que não é, e confirma de novo ao usar o mesmo nome
  await page.getByTestId("pending-refresh").click();
  await expect(page.getByTestId("hero-claim-candidate")).toContainText(SINGER.name, { timeout: 30_000 });
  await page.getByTestId("hero-claim-skip").click();
  const wizard = page.getByTestId("onboarding-hero");
  await expect(wizard.getByTestId("onboarding-name")).toHaveValue(SINGER.name);
  await wizard.getByTestId("onboarding-next").click();
  await wizard.getByTestId("onboarding-create").click();
  await page.getByTestId("hero-create-anyway").click();
  await expect(page.getByTestId("onboarding-done")).toBeVisible({ timeout: 30_000 });
  await context.close();

  // a Groscove confere a página repetida
  await adm.goto("/agencia/aprovacoes?aba=perfis");
  const duplicate = adm.getByTestId("profiles-duplicate").filter({ hasText: PEOPLE.cris });
  await expect(duplicate).toContainText(`Criou a página ${SINGER.name}`);
  await duplicate.getByTestId("profile-link").first().click();
  await expect(duplicate.getByTestId("profile-confirm")).toContainText("sai do ar");
  await check(adm);
  await duplicate.getByRole("button", { name: "Cancelar" }).click();
  await duplicate.getByTestId("profile-dismiss").first().click();
  await expect(duplicate).toHaveCount(0);
  await adm.context().close();
  expect(await ownership(PEOPLE.cris)).toMatchObject({ pages: 1, talent: null });
});

test("Perfil que já tem conta: orienta quem aprova e não deixa ligar", async ({ browser }) => {
  // a Ágata já entrou no perfil dela (primeiro teste) e agora se cadastra de novo, com outro e-mail
  const { context, page } = await visitor(browser);
  await signUp(page, `Maria Souza ${Tag}`, PEOPLE.segundo, FAMOUS.name);
  await context.close();
  const adm = await as(browser, ADM, "/agencia/aprovacoes");
  const item = queueItem(adm, PEOPLE.segundo);
  const option = item.getByTestId("profile-option").filter({ has: adm.getByTestId("profile-taken") }).first();
  await expect(option).toContainText("Este perfil já tem conta");
  await expect(option).not.toContainText(PEOPLE.agata);
  await expect(option.getByTestId("profile-link")).toHaveCount(0);
  // a busca acha pelo nome sem acento e em qualquer ordem: o perfil da Groscove e a página que a Cris criou no teste anterior,
  // que já tem conta
  await item.getByTestId("profile-search").locator("summary").click();
  await item.getByTestId("profile-search-input").fill("canta cris");
  await item.getByTestId("profile-search-submit").click();
  const found = item.getByTestId("profile-search").getByTestId("profile-option").filter({ hasText: SINGER.name });
  await expect(found).toHaveCount(2);
  await expect(found.filter({ has: adm.getByTestId("profile-link") })).toHaveAttribute("data-profile", SINGER.talent);
  await item.getByTestId("decision-reject").click();
  await item.getByTestId("decision-reject-confirm").click();
  await expect(item).toHaveCount(0);
  await adm.context().close();
});
