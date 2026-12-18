import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import postgres from "postgres";
import { loginWithPassword } from "./helpers/login";

// Aba Negociação do negócio (Fase 3 do roadmap, 0150; A14 e D5). Um negócio da Indústria Groscove com uma marca e um
// Hero proposto. A Adm registra a proposta da Indústria (valor, condição de pagamento, prazo de entrega e um PDF): na
// Groscove ela passa pela aprovação prévia (D4), então a aba mostra o pedido aguardando. A Presidência aprova na fila
// e a proposta chega à marca. A dona da marca vê valor, condição, prazo e arquivo, comenta com uma imagem e faz uma
// contraproposta (sem aprovação: só a proposta da Indústria passa por ela). A Adm aceita; a visão geral mostra o
// acordo e o plano de pagamento começa da condição acordada. O Hero acompanha o andamento sem valores, condição,
// comentários e arquivos. Avisos no sino para os dois lados.
//
// A marca, o Hero e o negócio entram direto no banco local (os convites e o cadastro estão em outros specs); o resto
// passa pelas telas. Roda só no Supabase local (scripts/e2e-local/up.sh e run.sh), que tem a 0150 e as contas do seed.

const PASSWORD = process.env.E2E_PASSWORD ?? "";
const ADM = process.env.E2E_GROSCOVE_EMAIL ?? "";
const PRESIDENCY = process.env.E2E_PRESIDENCY_EMAIL ?? "";
const BRAND = process.env.E2E_BRAND_EMAIL ?? "";
const HERO = process.env.E2E_HERO_EMAIL ?? "";
const DB_URL = process.env.E2E_DB_URL ?? "";

const RUN = Date.now().toString(36);
const DEAL = `Negócio Negociação E2E ${RUN}`;
const BRAND_NAME = `Marca Negociação E2E ${RUN}`;
const NOTE = `Proposta inicial ${RUN}`;
const COMMENT = `Podemos ajustar o valor? ${RUN}`;
const DECISION = `Pode enviar a proposta ${RUN}`;
const PDF_NAME = `proposta-${RUN}.pdf`;
const PNG_NAME = `referencia-${RUN}.png`;
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const ids = { deal: crypto.randomUUID(), request: crypto.randomUUID(), brand: crypto.randomUUID(), talent: crypto.randomUUID(), dealTalent: crypto.randomUUID() };

test.describe.configure({ mode: "serial" });
test.skip(!PASSWORD || !ADM || !PRESIDENCY || !BRAND || !HERO || !DB_URL, "precisa do Supabase local com a 0150 (scripts/e2e-local)");

test.beforeAll(async () => {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      // trava no começo: os specs que mexem na ficha do Hero (negociacao, numeros-conar-entrada) não rodam esta parte
      // juntos (sem ela, num banco novo cada um criaria uma ficha e o portal do Hero só enxerga uma)
      await tx`select pg_advisory_xact_lock(hashtext('e2e:hero-talent'))`;
      const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
      const users = await tx`select id, email from auth.users where email in (${ADM}, ${BRAND}, ${HERO})`;
      const idOf = (email: string) => users.find((u) => u.email === email)?.id as string;
      // a marca, atendida pela Groscove, com a dona
      await tx`insert into public.brands (id, slug, name, site_url) values (${ids.brand}, ${`marca-negociacao-${RUN}`}, ${BRAND_NAME}, 'https://marca.e2e.test')`;
      await tx`insert into public.agency_brands (agency_id, brand_id) values (${agency}, ${ids.brand})`;
      await tx`insert into public.brand_members (brand_id, user_id, role, display_name) values (${ids.brand}, ${idOf(BRAND)}, 'owner', 'Dona Marca E2E')`;
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${idOf(BRAND)}, 'brand', 'brand', ${ids.brand})
               on conflict (user_id, role, scope_id) do update set revoked_at = null`;
      // o Hero do casting (login próprio na ficha, como o convite de talento da 0087). Uma ficha por pessoa, como o portal
      // do Hero lê (my_talent_id pega uma só): reaproveita a que já for dele, pelo login na ficha ou pela página ligada
      // (o spec da Fase 7 liga a ficha à página do Hero)
      const [existing] = await tx`select t.id from public.talent_profiles t left join public.creator_profiles c on c.id = t.creator_id
                                  where t.agency_id = ${agency} and (t.user_id = ${idOf(HERO)} or c.user_id = ${idOf(HERO)})
                                  order by t.created_at limit 1`;
      if (existing) ids.talent = existing.id as string;
      else
        await tx`insert into public.talent_profiles (id, agency_id, display_name, user_id, catalog_visible, consent_at)
                 values (${ids.talent}, ${agency}, 'Hero Casting E2E', ${idOf(HERO)}, true, now() - interval '30 days')`;
      await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id) values (${idOf(HERO)}, 'creator', 'talent', ${ids.talent})
               on conflict (user_id, role, scope_id) do update set revoked_at = null`;
      // o pedido da campanha, o negócio (visível para a marca) e o Hero proposto
      await tx`insert into public.campaign_requests (id, agency_id, brand_id, origin, title, status, submitted_at, deliverables)
               values (${ids.request}, ${agency}, ${ids.brand}, 'agency', ${`Campanha ${RUN}`}, 'converted', now() - interval '3 days', '[]'::jsonb)`;
      await tx`insert into public.deals (id, agency_id, brand_id, request_id, title, stage, brand_visible, owner_id)
               values (${ids.deal}, ${agency}, ${ids.brand}, ${ids.request}, ${DEAL}, 'shortlist', true, ${idOf(ADM)})`;
      await tx`insert into public.deal_talents (id, agency_id, deal_id, talent_id, status, consulted_at)
               values (${ids.dealTalent}, ${agency}, ${ids.deal}, ${ids.talent}, 'proposed', now() - interval '2 days')`;
      for (const email of [BRAND, HERO]) await tx`select public.account_claims_sync(${idOf(email)})`;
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

test("Indústria: proposta completa com arquivo vai para a aprovação da Presidência", async ({ browser }) => {
  const page = await as(browser, ADM, `/agencia/negocios/${ids.deal}/negociacao`);
  await expect(page.getByTestId("deal-negotiation-page")).toBeVisible();
  const negotiation = page.getByTestId("negotiation");
  await expect(negotiation).toHaveAttribute("data-status", "empty");
  await expect(page.getByTestId("negotiation-status")).toContainText("Nenhuma proposta registrada ainda");
  await axe(page);

  await page.getByTestId("negotiation-propose").click();
  const form = page.getByTestId("negotiation-proposal-form");
  await expect(form).toBeVisible();
  // na Groscove a proposta da Indústria passa pela Presidência antes de chegar à marca (D4)
  await expect(form.getByTestId("negotiation-needs-approval")).toBeVisible();
  await form.getByTestId("negotiation-amount").fill("15000");
  await expect(form.getByTestId("negotiation-payment")).toBeVisible();
  // o prazo de entrega é obrigatório (D5): sem ele a tela avisa e nada sai
  await page.getByTestId("negotiation-proposal-run").click();
  await expect(form.getByRole("alert")).toContainText("prazo de entrega");
  await form.getByTestId("negotiation-deliver-by").click();
  await page.getByTestId("date-picker-today").click();
  await expect(form.getByTestId("negotiation-deliver-by")).toHaveAttribute("data-value", /^\d{4}-\d{2}-\d{2}$/);
  await form.getByTestId("negotiation-note").fill(NOTE);
  await form.getByTestId("negotiation-file-input").setInputFiles({ name: PDF_NAME, mimeType: "application/pdf", buffer: PDF });
  await expect(form.getByTestId("negotiation-picked-files")).toContainText(PDF_NAME);
  const run = page.getByTestId("negotiation-proposal-run");
  await expect(run).toHaveText("Pedir aprovação");
  await run.click();

  const pending = page.getByTestId("negotiation-pending-approval");
  await expect(pending).toBeVisible({ timeout: 30_000 });
  await expect(pending).toContainText("Sua proposta foi para a aprovação da Presidência");
  // nada chegou à marca ainda
  await expect(negotiation).toHaveAttribute("data-status", "empty");
  await expect(page.getByTestId("negotiation-entry")).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.context().close();
});

test("Presidência: vê a proposta completa na fila, aprova e ela chega à marca", async ({ browser }) => {
  const page = await as(browser, PRESIDENCY, "/agencia/aprovacoes?aba=envios");
  const item = page.getByTestId("prior-approval-card").filter({ hasText: BRAND_NAME });
  await expect(item).toBeVisible();
  const summary = item.getByTestId("prior-approval-summary");
  await expect(summary).toContainText(/15\.000,00/);
  await expect(summary).toContainText("Condição de pagamento");
  await expect(summary).toContainText(PDF_NAME);
  await item.getByTestId("prior-approval-comment").fill(DECISION);
  await item.getByTestId("prior-approval-approve").click();
  await expect(page.getByText("Aprovado: o envio já foi para a marca.").first()).toBeVisible({ timeout: 30_000 });

  await page.goto(`/agencia/negocios/${ids.deal}/negociacao`);
  await expect(page.getByTestId("negotiation")).toHaveAttribute("data-status", "open");
  const entry = page.getByTestId("negotiation-entry");
  await expect(entry).toHaveCount(1);
  await expect(entry).toHaveAttribute("data-kind", "proposal");
  await expect(entry).toHaveAttribute("data-side", "agency");
  // autor (quem pediu), observação e arquivo
  await expect(entry).toContainText("Gestora Groscove E2E");
  await expect(entry).toContainText(NOTE);
  await expect(entry).toContainText(PDF_NAME);
  await page.context().close();
});

test("Marca: vê valor, condição, prazo e arquivo; comenta com imagem e faz contraproposta", async ({ browser }) => {
  const page = await as(browser, BRAND, `/marca/campanhas/${ids.request}`);
  const negotiation = page.getByTestId("negotiation");
  await expect(negotiation).toBeVisible();
  await expect(negotiation).toHaveAttribute("data-status", "open");
  await expect(page.getByTestId("negotiation-status")).toContainText("A indústria fez uma proposta");
  await expect(page.getByTestId("negotiation-live")).toHaveAttribute("data-side", "agency");
  const terms = page.getByTestId("negotiation-live-terms");
  await expect(terms).toContainText(/15\.000,00/);
  await expect(terms).toContainText("PIX");
  await expect(terms).toContainText("Prazo de entrega");
  await expect(page.getByTestId("negotiation-history")).toContainText(PDF_NAME);
  await axe(page);

  // comentário com arquivo (a equipe da marca também comentaria; decidir é da dona)
  const box = page.getByTestId("negotiation-comment-box");
  await box.getByTestId("negotiation-comment").fill(COMMENT);
  await box.getByTestId("negotiation-file-input").setInputFiles({ name: PNG_NAME, mimeType: "image/png", buffer: PNG });
  await box.getByTestId("negotiation-comment-send").click();
  await expect(page.getByText("Comentário publicado.").first()).toBeVisible({ timeout: 30_000 });
  const comment = page.getByTestId("negotiation-entry").filter({ hasText: COMMENT });
  await expect(comment).toHaveAttribute("data-kind", "comment");
  await expect(comment).toHaveAttribute("data-side", "brand");
  await expect(comment).toContainText(PNG_NAME);

  // contraproposta: começa da proposta em aberto (condição e prazo já preenchidos), muda o valor
  await page.getByTestId("negotiation-propose").click();
  const form = page.getByTestId("negotiation-proposal-form");
  await expect(form).toBeVisible();
  await expect(form.getByTestId("negotiation-needs-approval")).toHaveCount(0);
  await expect(form.getByTestId("negotiation-deliver-by")).toHaveAttribute("data-value", /^\d{4}-\d{2}-\d{2}$/);
  await form.getByTestId("negotiation-amount").fill("12000");
  const run = page.getByTestId("negotiation-proposal-run");
  await expect(run).toHaveText("Registrar proposta");
  await run.click();
  await expect(page.getByText("Contraproposta registrada. A outra parte foi avisada.").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("negotiation-status")).toContainText("Sua proposta está com a indústria");
  await expect(page.getByTestId("negotiation-live")).toHaveAttribute("data-side", "brand");
  await noHorizontalScroll(page);
  await page.context().close();
});

test("Indústria: aceita a contraproposta; visão geral mostra o acordo e o plano começa da condição acordada", async ({ browser }) => {
  const page = await as(browser, ADM, `/agencia/negocios/${ids.deal}/negociacao`);
  await expect(page.getByTestId("negotiation-status")).toContainText("A marca fez uma proposta");
  await expect(page.getByTestId("negotiation-live-terms")).toContainText(/12\.000,00/);
  // o comentário da marca está no histórico, em ordem
  await expect(page.getByTestId("negotiation-entry").filter({ hasText: COMMENT })).toBeVisible();
  await page.getByTestId("negotiation-accept").click();
  await page.getByTestId("negotiation-accept-run").click();
  await expect(page.getByText("Acordo registrado.").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("negotiation")).toHaveAttribute("data-status", "agreed");
  await expect(page.getByTestId("negotiation-agreed-terms")).toContainText(/12\.000,00/);
  await expect(page.getByTestId("negotiation-entry")).toHaveCount(4);

  await page.goto(`/agencia/negocios/${ids.deal}`);
  await expect(page.getByTestId("negotiation-card")).toHaveAttribute("data-status", "agreed");
  await expect(page.getByTestId("plan-from-negotiation")).toBeVisible();

  // a contraproposta da marca chegou no sino
  await page.goto("/agencia/notificacoes?aba=avisos");
  await expect(page.getByTestId("inbox-item").filter({ hasText: DEAL }).first()).toBeVisible();
  await page.context().close();
});

test("Hero: acompanha o andamento sem valores, condição, comentários e arquivos", async ({ browser }) => {
  const page = await as(browser, HERO, `/heroi/oportunidades/${ids.dealTalent}`);
  const negotiation = page.getByTestId("negotiation");
  await expect(negotiation).toBeVisible();
  await expect(negotiation).toHaveAttribute("data-status", "agreed");
  await expect(negotiation).toContainText("Valores, condições, comentários e arquivos ficam entre a indústria e a marca");
  // proposta, contraproposta e aceite; o comentário da marca não aparece nem como linha vazia
  await expect(negotiation.getByTestId("negotiation-entry")).toHaveCount(3);
  await expect(negotiation.locator('[data-testid="negotiation-entry"][data-kind="comment"]')).toHaveCount(0);
  for (const hidden of ["15.000", "12.000", PDF_NAME, PNG_NAME, NOTE, COMMENT, "PIX"]) await expect(negotiation).not.toContainText(hidden);
  await expect(negotiation).toContainText("Valor combinado entre a indústria e a marca");
  // só consulta
  await expect(page.getByTestId("negotiation-propose")).toHaveCount(0);
  await expect(page.getByTestId("negotiation-comment-box")).toHaveCount(0);
  await axe(page);
  await page.context().close();
});

test("Marca: vê o acordo e recebe o aviso no sino", async ({ browser }) => {
  const page = await as(browser, BRAND, `/marca/campanhas/${ids.request}#negociacao`);
  await expect(page.getByTestId("negotiation")).toHaveAttribute("data-status", "agreed");
  await expect(page.getByTestId("negotiation-agreed")).toContainText("Aceito pela indústria");
  await page.goto("/marca/notificacoes?aba=avisos");
  await expect(page.getByTestId("inbox-item").filter({ hasText: DEAL }).first()).toBeVisible();
  await page.context().close();
});
