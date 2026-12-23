import { beforeEach, describe, expect, it, vi } from "vitest";

// Fase 6 (A5, A6, A18 — 0153): a lista dos Heros para a Presidência e os ADMs e a regra do e-mail da Groscove Ultra por
// perfil. Quem decide é o banco (cenários S153); aqui: leitura, filtros, exportação, validação dos domínios, o que o
// site manda ao banco e como ele se comporta antes da migração.

const state = vi.hoisted(() => ({
  approver: true,
  hasAdmin: true,
  rpcCalls: [] as [string, Record<string, unknown> | undefined][],
  rpcResult: { data: null as unknown, error: null as null | { code?: string; message: string } },
  adminRpcResult: { data: null as unknown, error: null as null | { code?: string; message: string } },
  revalidated: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: (path: string) => {
    state.revalidated.push(path);
  },
}));
vi.mock("@/lib/access/presidency", () => ({ canApproveAccess: async () => state.approver }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args?: Record<string, unknown>) => {
      state.rpcCalls.push([name, args]);
      return state.rpcResult;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  hasAdminClient: () => state.hasAdmin,
  createAdminClient: () => ({
    rpc: async (name: string, args?: Record<string, unknown>) => {
      state.rpcCalls.push([`admin:${name}`, args]);
      return state.adminRpcResult;
    },
  }),
}));

import {
  emailRuleChanges,
  emailRuleExportRows,
  emailRuleHintDomains,
  emailRuleSaveError,
  isValidDomain,
  normalizeDomain,
  parseDomainList,
  parseEmailRule,
  parseEmailRuleReport,
  type EmailRule,
} from "@/lib/access/email-rule";
import {
  exportFileName,
  filterHeroAccess,
  hasHeroAccessFilters,
  heroAccessAgencies,
  heroAccessExportRows,
  heroAccessQuery,
  heroAccessSummary,
  paginate,
  parseHeroAccessFilters,
  parseHeroAccessList,
  type HeroAccessExportLabels,
  type HeroAccessFilters,
} from "@/lib/access/heroes";
import { agencyErrorCode } from "@/lib/agency/error-codes";
import { agencyNavKeys } from "@/lib/agency/roles";
import { selfOnboardingError } from "@/lib/auth/profile-signup";
import { PORTAL_LINKS } from "@/components/layout/portal-nav";
import { buildCsv, neutralizeFormula } from "@/lib/spreadsheet/write";

const { saveEmailRuleAction } = await import("@/app/agencia/acessos/actions");
const { loadHeroAccessList } = await import("@/lib/access/heroes-server");
const { emailRuleVerdict, loadEmailRuleReport, readEmailRule } = await import("@/lib/access/email-rule-server");

beforeEach(() => {
  state.approver = true;
  state.hasAdmin = true;
  state.rpcCalls = [];
  state.rpcResult = { data: null, error: null };
  state.adminRpcResult = { data: null, error: null };
  state.revalidated = [];
});

const NOW = new Date("2026-12-18T15:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

// O que o banco devolve (hero_access_list): uma linha por página de Hero e uma por conta de Hero sem página.
const RAW = [
  {
    key: "c:1",
    name: "Ana Júlia",
    slug: "ana-julia",
    page_status: "active",
    agencies: ["Groscove", "Belgos"],
    has_account: true,
    state: "active",
    email: "a•••@gmail.com",
    domain: "gmail.com",
    account_created_at: ago(100),
    last_sign_in_at: ago(2),
    app_platforms: ["ios", "web"],
    app_seen_at: ago(1),
    invite_expires_at: null,
  },
  {
    key: "c:2",
    name: "Bruno",
    slug: "bruno",
    page_status: "active",
    agencies: ["Groscove"],
    has_account: true,
    state: "never_signed_in",
    email: "b•••@groscoveultra.com",
    domain: "groscoveultra.com",
    account_created_at: ago(10),
    last_sign_in_at: null,
    app_platforms: [],
    app_seen_at: null,
    invite_expires_at: null,
  },
  { key: "c:3", name: null, slug: "carla-souza", page_status: "pending", agencies: [], has_account: false, state: "invited", email: null, domain: null, invite_expires_at: ago(-5) },
  { key: "c:4", name: "Diego", slug: "diego", page_status: "suspended", agencies: ["Indústria Sul"], has_account: true, state: "active", email: "d•••@x.com", last_sign_in_at: ago(45), app_platforms: ["android"], app_seen_at: ago(40) },
  { key: "u:5", name: "Órfão", slug: null, page_status: "weird", agencies: null, has_account: true, state: "awaiting_approval", email: "o•••@y.com", last_sign_in_at: null },
  { key: "u:6", name: "Estado estranho", state: "bogus" },
  { name: "Sem chave", state: "active" },
  "x",
  null,
];

const ROWS = parseHeroAccessList(RAW);
const NO_FILTERS: HeroAccessFilters = { q: "", state: null, access: null, app: null, agency: null, page: 1 };
const names = (f: Partial<HeroAccessFilters>) => filterHeroAccess(ROWS, { ...NO_FILTERS, ...f }, NOW).map((r) => r.name);

describe("lista dos Heros: leitura do banco (A5)", () => {
  it("lê as linhas válidas e deixa de fora as estranhas sem derrubar a tela", () => {
    expect(ROWS.map((r) => r.key)).toEqual(["c:1", "c:2", "c:3", "c:4", "u:5"]);
    expect(parseHeroAccessList("x")).toEqual([]);
    expect(parseHeroAccessList(null)).toEqual([]);
  });

  it("normaliza os campos: só iPhone/Android, nome pelo endereço, página desconhecida vira nula", () => {
    const [ana, , carla, , orfao] = ROWS;
    expect(ana.appPlatforms).toEqual(["ios"]);
    expect(ana.agencies).toEqual(["Groscove", "Belgos"]);
    expect(ana.hasAccount).toBe(true);
    expect(carla.name).toBe("carla-souza");
    expect(carla.hasAccount).toBe(false);
    expect(carla.inviteExpiresAt).toBe(ago(-5));
    expect(orfao.pageStatus).toBeNull();
    expect(orfao.slug).toBeNull();
    expect(orfao.agencies).toEqual([]);
  });
});

describe("lista dos Heros: filtros pela URL", () => {
  it("lê os filtros em português e ignora valores desconhecidos", () => {
    expect(parseHeroAccessFilters({ q: "  ana ", situacao: "nunca-entrou", acesso: "7d", app: "sim", industria: "Groscove", pagina: "2" })).toEqual({
      q: "ana",
      state: "never_signed_in",
      access: "7d",
      app: "sim",
      agency: "Groscove",
      page: 2,
    });
    expect(parseHeroAccessFilters({ situacao: "xx", acesso: "1y", app: "talvez", pagina: "-3" })).toEqual(NO_FILTERS);
    expect(parseHeroAccessFilters({ q: ["primeiro", "segundo"] }).q).toBe("primeiro");
    expect(parseHeroAccessFilters({ q: "a".repeat(300) }).q).toHaveLength(120);
    expect(parseHeroAccessFilters({ situacao: "convite-vencido" }).state).toBe("invite_expired");
  });

  it("volta para a URL sem os vazios (página 1 não aparece) e a ida e volta não perde nada", () => {
    const f = parseHeroAccessFilters({ q: "ana", situacao: "entrou", acesso: "mais-30d", app: "nao", industria: "Indústria Sul", pagina: "3" });
    const qs = heroAccessQuery(f, { page: 1 });
    expect(qs.toString()).toBe("q=ana&situacao=entrou&acesso=mais-30d&app=nao&industria=Ind%C3%BAstria+Sul");
    expect(parseHeroAccessFilters(Object.fromEntries(qs.entries()))).toEqual({ ...f, page: 1 });
    expect(heroAccessQuery(f).get("pagina")).toBe("3");
    expect(heroAccessQuery(NO_FILTERS).toString()).toBe("");
  });

  it("sabe se há filtro (a página não conta)", () => {
    expect(hasHeroAccessFilters({ ...NO_FILTERS, page: 4 })).toBe(false);
    expect(hasHeroAccessFilters({ ...NO_FILTERS, app: "sim" })).toBe(true);
    expect(hasHeroAccessFilters({ ...NO_FILTERS, q: "x" })).toBe(true);
  });

  it("filtra por situação, último acesso, app e Indústria", () => {
    expect(names({ state: "never_signed_in" })).toEqual(["Bruno"]);
    expect(names({ access: "7d" })).toEqual(["Ana Júlia"]);
    expect(names({ access: "30d" })).toEqual(["Ana Júlia"]);
    expect(names({ access: "mais-30d" })).toEqual(["Diego"]);
    expect(names({ access: "nunca" })).toEqual(["Bruno", "carla-souza", "Órfão"]);
    expect(names({ app: "sim" })).toEqual(["Ana Júlia", "Diego"]);
    expect(names({ app: "nao" })).toEqual(["Bruno", "carla-souza", "Órfão"]);
    expect(names({ agency: "Belgos" })).toEqual(["Ana Júlia"]);
    expect(names({ agency: "Groscove", app: "nao" })).toEqual(["Bruno"]);
  });

  it("os limites de data entram na janela (7 dias exatos contam como últimos 7 dias)", () => {
    const rows = parseHeroAccessList([
      { key: "a", name: "Sete", state: "active", has_account: true, last_sign_in_at: ago(7) },
      { key: "b", name: "Trinta e um", state: "active", has_account: true, last_sign_in_at: ago(31) },
    ]);
    expect(filterHeroAccess(rows, { ...NO_FILTERS, access: "7d" }, NOW).map((r) => r.name)).toEqual(["Sete"]);
    expect(filterHeroAccess(rows, { ...NO_FILTERS, access: "mais-30d" }, NOW).map((r) => r.name)).toEqual(["Trinta e um"]);
  });

  it("a busca ignora acento e maiúscula, olha nome, endereço e Indústria, e exige todas as palavras", () => {
    expect(names({ q: "ana julia" })).toEqual(["Ana Júlia"]);
    expect(names({ q: "JÚLIA" })).toEqual(["Ana Júlia"]);
    expect(names({ q: "sul" })).toEqual(["Diego"]);
    expect(names({ q: "carla souza" })).toEqual(["carla-souza"]);
    expect(names({ q: "orfao" })).toEqual(["Órfão"]);
    expect(names({ q: "ana bruno" })).toEqual([]);
    expect(names({ q: "groscove" })).toEqual(["Ana Júlia", "Bruno"]);
  });
});

describe("lista dos Heros: resumo, Indústrias e páginas", () => {
  it("resume quem já entrou, quem tem conta e nunca entrou, quem não tem conta e quem usa o app", () => {
    expect(heroAccessSummary(ROWS)).toEqual({ total: 5, signedIn: 2, neverSignedIn: 2, noAccount: 1, app: 2, awaitingApproval: 1 });
    expect(heroAccessSummary([])).toEqual({ total: 0, signedIn: 0, neverSignedIn: 0, noAccount: 0, app: 0, awaitingApproval: 0 });
  });

  it("lista as Indústrias sem repetir, em ordem alfabética", () => {
    expect(heroAccessAgencies(ROWS)).toEqual(["Belgos", "Groscove", "Indústria Sul"]);
  });

  it("pagina de 50 em 50 e corrige a página fora do intervalo", () => {
    const items = Array.from({ length: 120 }, (_, i) => i);
    expect(paginate(items, 3)).toEqual({ items: items.slice(100), page: 3, pages: 3 });
    expect(paginate(items, 9).page).toBe(3);
    expect(paginate(items, 0).page).toBe(1);
    expect(paginate([], 2)).toEqual({ items: [], page: 1, pages: 1 });
  });
});

describe("lista dos Heros: exportação", () => {
  const labels: HeroAccessExportLabels = {
    columns: {
      name: "Hero",
      page: "Página",
      pageStatus: "Situação da página",
      agencies: "Indústrias",
      account: "Tem conta",
      state: "Situação da ativação",
      email: "E-mail",
      domain: "Domínio",
      accountCreatedAt: "Conta criada em",
      lastSignInAt: "Último acesso",
      app: "App",
      appSeenAt: "Último sinal do app",
      inviteExpiresAt: "Convite vale até",
    },
    states: {
      active: "Já entrou",
      never_signed_in: "Nunca entrou",
      awaiting_approval: "Aguardando aprovação",
      rejected: "Cadastro recusado",
      suspended: "Conta suspensa",
      invited: "Convite enviado",
      invite_expired: "Convite vencido",
      no_access: "Sem acesso",
    },
    pageStatuses: { active: "Página no ar", pending: "Página em análise", suspended: "Página suspensa" },
    yes: "Sim",
    no: "Não",
    platforms: { ios: "iPhone", android: "Android" },
  };
  const fmt = (iso: string) => `D(${iso.slice(0, 10)})`;
  const sheet = heroAccessExportRows(ROWS, labels, fmt, (slug) => `https://site.test/personalities/${slug}`);

  it("cabeçalho na ordem das colunas e uma linha por Hero, como na tela", () => {
    expect(sheet[0]).toEqual(Object.values(labels.columns));
    expect(sheet).toHaveLength(ROWS.length + 1);
    expect(sheet[1]).toEqual([
      "Ana Júlia",
      "https://site.test/personalities/ana-julia",
      "Página no ar",
      "Groscove, Belgos",
      "Sim",
      "Já entrou",
      "a•••@gmail.com",
      "gmail.com",
      fmt(ago(100)),
      fmt(ago(2)),
      "iPhone",
      fmt(ago(1)),
      null,
    ]);
  });

  it("sem conta: 'Não', sem app e com a validade do convite; sem página: sem endereço", () => {
    const carla = sheet[3];
    expect(carla[2]).toBe("Página em análise");
    expect(carla[4]).toBe("Não");
    expect(carla[5]).toBe("Convite enviado");
    expect(carla[10]).toBe("Não");
    expect(carla[12]).toBe(fmt(ago(-5)));
    const orfao = sheet[5];
    expect(orfao[1]).toBeNull();
    expect(orfao[2]).toBeNull();
    expect(orfao[3]).toBeNull();
  });

  it("o nome do arquivo leva a data de Brasília e não tem acento nem espaço", () => {
    expect(exportFileName("lista-de-heros", "xlsx", new Date("2026-12-18T15:00:00Z"))).toBe("lista-de-heros-2026-12-18.xlsx");
    expect(exportFileName("Lista de Heróis", "csv", new Date("2026-12-18T02:00:00Z"))).toBe("lista-de-herois-2026-12-17.csv");
    expect(exportFileName("!!!", "csv", new Date("2026-12-18T15:00:00Z"))).toBe("export-2026-12-18.csv");
  });
});

describe("planilha: CSV sem injeção de fórmula", () => {
  it("texto que começa com = + - @ ou tabulação vira texto", () => {
    expect(neutralizeFormula("=HYPERLINK(\"x\")")).toBe("'=HYPERLINK(\"x\")");
    expect(neutralizeFormula("+55 11")).toBe("'+55 11");
    expect(neutralizeFormula("-x")).toBe("'-x");
    expect(neutralizeFormula("@x")).toBe("'@x");
    expect(neutralizeFormula("Ana")).toBe("Ana");
    expect(neutralizeFormula("")).toBe("");
  });

  it("só com safeText: números seguem números e o padrão não muda", () => {
    expect(buildCsv([["=1+1", 5, null]], ";")).toBe("\uFEFF=1+1;5;\r\n");
    expect(buildCsv([["=1+1", -5, null]], ";", { safeText: true })).toBe("\uFEFF'=1+1;-5;\r\n");
    expect(buildCsv([["@a,b"]], ",", { safeText: true })).toBe('\uFEFF"\'@a,b"\r\n');
  });
});

describe("regra de e-mail: leitura (A18/D8)", () => {
  it("valor ausente ou estranho cai no padrão da D8 e a Indústria fica sempre ligada", () => {
    expect(parseEmailRule(null)).toBeNull();
    expect(parseEmailRule([])).toBeNull();
    expect(parseEmailRule({})).toEqual({ profiles: { team: true, agency: true, brand: false, hero: false }, domains: [], updatedAt: null, updatedBy: null });
    expect(
      parseEmailRule({
        profiles: { team: false, agency: false, brand: true, hero: "yes" },
        domains: ["GroscoveUltra.com", "@groscovegroup.com", "bad domain", 3, "groscoveultra.com"],
        updated_at: "2026-12-18T10:00:00Z",
        updated_by: "Jon",
      }),
    ).toEqual({ profiles: { team: false, agency: true, brand: true, hero: false }, domains: ["groscovegroup.com", "groscoveultra.com"], updatedAt: "2026-12-18T10:00:00Z", updatedBy: "Jon" });
  });

  it("relatório: contagens por perfil (números ou texto) e as contas fora do padrão", () => {
    const report = parseEmailRuleReport({
      rule: { profiles: { hero: true }, domains: ["groscoveultra.com"] },
      profiles: { team: { total: 2, outside: 1 }, agency: { total: "5", outside: "0" }, brand: {}, hero: { total: 7, outside: 3 } },
      outside: [
        { profile: "hero", name: "Ana", email: "a•••@gmail.com", domain: "gmail.com", created_at: "2026-01-01T00:00:00Z", last_sign_in_at: null, approval: "approved" },
        { profile: "alien", name: "X" },
        { profile: "brand", name: "", approval: "weird" },
      ],
    });
    expect(report?.counts).toEqual({
      team: { total: 2, outside: 1, on: true },
      agency: { total: 5, outside: 0, on: true },
      brand: { total: 0, outside: 0, on: false },
      hero: { total: 7, outside: 3, on: true },
    });
    expect(report?.outside).toEqual([
      { profile: "hero", name: "Ana", email: "a•••@gmail.com", domain: "gmail.com", createdAt: "2026-01-01T00:00:00Z", lastSignInAt: null, approval: "approved" },
      { profile: "brand", name: "—", email: null, domain: null, createdAt: null, lastSignInAt: null, approval: null },
    ]);
    expect(parseEmailRuleReport({ rule: null })).toBeNull();
    expect(parseEmailRuleReport("x")).toBeNull();
  });
});

describe("regra de e-mail: domínios digitados", () => {
  it("normaliza o domínio a partir do e-mail, do @ ou do endereço do site", () => {
    expect(normalizeDomain("  @GroscoveUltra.com. ")).toBe("groscoveultra.com");
    expect(normalizeDomain("jon@groscoveultra.com")).toBe("groscoveultra.com");
    expect(normalizeDomain("https://www.groscoveultra.com/contato?x=1")).toBe("www.groscoveultra.com");
    expect(normalizeDomain("a@b@c.com")).toBe("c.com");
  });

  it("aceita só domínio de verdade (o mesmo padrão do banco)", () => {
    expect(isValidDomain("groscoveultra.com")).toBe(true);
    expect(isValidDomain("sub.groscoveultra.com.br")).toBe(true);
    expect(isValidDomain("localhost")).toBe(false);
    expect(isValidDomain("-bad.com")).toBe(false);
    expect(isValidDomain("under_score.com")).toBe(false);
    expect(isValidDomain("")).toBe(false);
    expect(isValidDomain(`${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.com`)).toBe(true); // 247 caracteres
    expect(isValidDomain(`${`${"a".repeat(60)}.`.repeat(5)}com`)).toBe(false); // passa de 253
  });

  it("lê a lista (linha, vírgula, ponto e vírgula ou espaço), sem repetidos, e aponta os inválidos e o excesso", () => {
    expect(parseDomainList("groscoveultra.com\n@GroscoveGroup.com, groscoveultra.com; bad_domain")).toEqual({ domains: ["groscoveultra.com", "groscovegroup.com"], invalid: ["bad_domain"], tooMany: false });
    expect(parseDomainList("   ")).toEqual({ domains: [], invalid: [], tooMany: false });
    expect(parseDomainList(Array.from({ length: 11 }, (_, i) => `d${i}.com`).join("\n")).tooMany).toBe(true);
    expect(parseDomainList(Array.from({ length: 10 }, (_, i) => `d${i}.com`).join("\n")).tooMany).toBe(false);
  });
});

describe("regra de e-mail: mudanças, orientação e erros", () => {
  const before: EmailRule = { profiles: { team: true, agency: true, brand: false, hero: false }, domains: ["a.com", "b.com"], updatedAt: null, updatedBy: null };

  it("sabe o que liga e desliga (ligar pede confirmação) e o que muda nos domínios", () => {
    expect(emailRuleChanges(before, { profiles: { team: true, brand: true, hero: false }, domains: ["b.com"] })).toEqual({
      turnedOn: ["brand"],
      turnedOff: [],
      domainsChanged: true,
      removedDomains: ["a.com"],
    });
    expect(emailRuleChanges(before, { profiles: { team: false, brand: false, hero: false }, domains: ["b.com", "a.com"] })).toEqual({
      turnedOn: [],
      turnedOff: ["team"],
      domainsChanged: false,
      removedDomains: [],
    });
  });

  it("a tela de cadastro só orienta com a regra do perfil ligada e com domínios", () => {
    expect(emailRuleHintDomains(null, "hero")).toBeNull();
    expect(emailRuleHintDomains(before, "hero")).toBeNull();
    expect(emailRuleHintDomains({ ...before, profiles: { ...before.profiles, hero: true }, domains: [] }, "hero")).toBeNull();
    expect(emailRuleHintDomains({ ...before, profiles: { ...before.profiles, hero: true } }, "hero")).toEqual(["a.com", "b.com"]);
    expect(emailRuleHintDomains({ ...before, profiles: { ...before.profiles, hero: true } }, "brand")).toBeNull();
  });

  it("traduz os erros do banco", () => {
    expect(emailRuleSaveError("domains_required")).toBe("domains_required");
    expect(emailRuleSaveError('new row violates: forbidden')).toBe("forbidden");
    expect(emailRuleSaveError("agency_rule_fixed")).toBe("agency_rule_fixed");
    expect(emailRuleSaveError("boom")).toBe("unknown");
    expect(emailRuleSaveError(null)).toBe("unknown");
  });

  it("exporta as contas fora do padrão com o perfil e o cadastro por extenso", () => {
    const rows = emailRuleExportRows(
      [
        { profile: "hero", name: "Ana", email: "a•••@gmail.com", domain: "gmail.com", createdAt: "2026-01-01T00:00:00Z", lastSignInAt: null, approval: "approved" },
        { profile: "brand", name: "Loja", email: null, domain: null, createdAt: null, lastSignInAt: "2026-02-01T00:00:00Z", approval: null },
      ],
      {
        columns: { profile: "Perfil", name: "Nome", email: "E-mail", domain: "Domínio", createdAt: "Criada", lastSignInAt: "Último acesso", approval: "Cadastro" },
        profiles: { team: "Equipe", agency: "Indústria", brand: "Marca", hero: "Hero" },
        approvals: { pending: "Aguardando", approved: "Aprovado", rejected: "Recusado" },
      },
      (iso) => iso.slice(0, 10),
    );
    expect(rows).toEqual([
      ["Perfil", "Nome", "E-mail", "Domínio", "Criada", "Último acesso", "Cadastro"],
      ["Hero", "Ana", "a•••@gmail.com", "gmail.com", "2026-01-01", null, "Aprovado"],
      ["Marca", "Loja", null, null, null, "2026-02-01", null],
    ]);
  });
});

describe("mensagens de erro dos cadastros e convites", () => {
  it("o erro novo não cai no da Indústria (o mais específico vem antes)", () => {
    expect(agencyErrorCode(new Error('P0001: email_domain_not_allowed'))).toBe("email_domain_not_allowed");
    expect(agencyErrorCode({ message: "domain_not_allowed" })).toBe("domain_not_allowed");
    expect(selfOnboardingError("email_domain_not_allowed")).toBe("email_domain_not_allowed");
  });
});

describe("menu da Indústria", () => {
  it("Acessos aparece logo depois de Aprovações, só para quem aprova cadastros", () => {
    expect(agencyNavKeys(null, true, { approver: true }).slice(0, 5)).toEqual(["dashboard", "casting", "heroes", "approvals", "access"]);
    expect(agencyNavKeys("admin", false, { approver: false })).not.toContain("access");
    expect(agencyNavKeys("staff")).not.toContain("access");
    expect(PORTAL_LINKS.agency.find((l) => l.key === "access")?.href).toBe("/agencia/acessos");
  });
});

describe("salvar a regra (ação do servidor)", () => {
  function form(values: Record<string, string>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(values)) f.set(k, v);
    return f;
  }
  const idle = { status: "idle" } as const;

  it("quem não aprova cadastros não chega ao banco", async () => {
    state.approver = false;
    expect(await saveEmailRuleAction(idle, form({ domains: "groscoveultra.com", hero: "true" }))).toEqual({ status: "error", error: "forbidden" });
    expect(state.rpcCalls).toEqual([]);
  });

  it("domínio inválido ou demais: avisa sem chamar o banco", async () => {
    expect(await saveEmailRuleAction(idle, form({ domains: "groscoveultra.com\nnao é domínio" }))).toEqual({ status: "error", error: "invalid_domain", invalid: ["nao", "é", "domínio"] });
    expect(await saveEmailRuleAction(idle, form({ domains: Array.from({ length: 11 }, (_, i) => `d${i}.com`).join("\n") }))).toEqual({ status: "error", error: "too_many_domains" });
    expect(state.rpcCalls).toEqual([]);
  });

  it("manda os três interruptores e os domínios normalizados; a Indústria não vai (é fixa)", async () => {
    state.rpcResult = { data: { profiles: { team: true, agency: true, brand: false, hero: true }, domains: ["groscoveultra.com"], updated_at: "2026-12-18T12:00:00Z", updated_by: "Jon" }, error: null };
    const result = await saveEmailRuleAction(idle, form({ domains: "@GroscoveUltra.com", team: "true", brand: "false", hero: "true", agency: "false" }));
    expect(state.rpcCalls).toEqual([["email_rule_save", { p_profiles: { team: true, brand: false, hero: true }, p_domains: ["groscoveultra.com"] }]]);
    expect(result.status).toBe("saved");
    if (result.status === "saved") expect(result.rule).toMatchObject({ profiles: { hero: true, agency: true }, updatedBy: "Jon" });
    expect(state.revalidated).toEqual(["/agencia/acessos"]);
  });

  it("traduz o erro do banco e trata o banco sem a 0153 como 'ainda não disponível'", async () => {
    state.rpcResult = { data: null, error: { code: "P0001", message: "domains_required" } };
    expect(await saveEmailRuleAction(idle, form({ domains: "", hero: "true" }))).toEqual({ status: "error", error: "domains_required" });
    state.rpcResult = { data: null, error: { code: "42883", message: "function public.email_rule_save does not exist" } };
    expect(await saveEmailRuleAction(idle, form({ domains: "groscoveultra.com" }))).toEqual({ status: "error", error: "unavailable" });
    state.rpcResult = { data: "x", error: null };
    expect(await saveEmailRuleAction(idle, form({ domains: "groscoveultra.com" }))).toEqual({ status: "error", error: "unknown" });
    expect(state.revalidated).toEqual([]);
  });
});

describe("leitura no servidor", () => {
  it("lista dos Heros: sem permissão, indisponível ou as linhas; exportar avisa o banco (auditoria)", async () => {
    state.rpcResult = { data: RAW, error: null };
    const ok = await loadHeroAccessList({ export: true });
    expect(ok.state === "ok" && ok.rows.length).toBe(5);
    expect(state.rpcCalls.at(-1)).toEqual(["hero_access_list", { p_export: true }]);
    state.rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await loadHeroAccessList()).toEqual({ state: "forbidden" });
    expect(state.rpcCalls.at(-1)).toEqual(["hero_access_list", { p_export: false }]);
    state.rpcResult = { data: null, error: { code: "42883", message: "function does not exist" } };
    expect(await loadHeroAccessList()).toEqual({ state: "unavailable" });
    state.rpcResult = { data: null, error: { code: "57014", message: "timeout" } };
    expect(await loadHeroAccessList()).toEqual({ state: "unavailable" });
  });

  it("relatório: resposta sem a forma esperada vira 'indisponível'", async () => {
    state.rpcResult = { data: { rule: {}, profiles: {}, outside: [] }, error: null };
    const ok = await loadEmailRuleReport();
    expect(ok.state).toBe("ok");
    state.rpcResult = { data: "x", error: null };
    expect(await loadEmailRuleReport()).toEqual({ state: "unavailable" });
    state.rpcResult = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await loadEmailRuleReport({ export: true })).toEqual({ state: "forbidden" });
    expect(state.rpcCalls.at(-1)).toEqual(["email_rule_report", { p_export: true }]);
  });

  it("cadastro pelo site: sem a 0153 segue; erro passageiro não cria a conta; recusado é recusado", async () => {
    state.adminRpcResult = { data: true, error: null };
    expect(await emailRuleVerdict("a@gmail.com", "hero")).toBe("allowed");
    expect(state.rpcCalls.at(-1)).toEqual(["admin:email_rule_allows", { p_email: "a@gmail.com", p_profile: "hero" }]);
    state.adminRpcResult = { data: false, error: null };
    expect(await emailRuleVerdict("a@gmail.com", "brand")).toBe("blocked");
    state.adminRpcResult = { data: null, error: { code: "42883", message: "function does not exist" } };
    expect(await emailRuleVerdict("a@gmail.com", "hero")).toBe("allowed");
    state.adminRpcResult = { data: null, error: { code: "57014", message: "timeout" } };
    expect(await emailRuleVerdict("a@gmail.com", "hero")).toBe("error");
    state.hasAdmin = false;
    expect(await emailRuleVerdict("a@gmail.com", "hero")).toBe("error");
  });

  it("orientação na tela de cadastro: nula sem a 0153 ou sem a chave do servidor", async () => {
    state.adminRpcResult = { data: { profiles: { hero: true }, domains: ["groscoveultra.com"] }, error: null };
    expect((await readEmailRule())?.profiles.hero).toBe(true);
    state.adminRpcResult = { data: null, error: { code: "42883", message: "x" } };
    expect(await readEmailRule()).toBeNull();
    state.hasAdmin = false;
    expect(await readEmailRule()).toBeNull();
  });
});
