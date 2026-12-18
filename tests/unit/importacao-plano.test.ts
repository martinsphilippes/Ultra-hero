import { readFileSync } from "node:fs";
import path from "node:path";
import IntlMessageFormat from "intl-messageformat";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Importação do Plano de projetos (0152; Roadmap Belgos + Groscove v2, Fase 5: A12). Títulos das colunas (pt/en/es e o
// modelo para baixar), leitura dos valores (prioridade, número, nota, valor, prazo, pessoas), a prévia na mesma ordem em
// que o banco decide (repetido → já existe → número usado → cria), o lote e as escolhas que vão ao banco, as ações do
// servidor, o aviso do sino e a limpeza de arquivos esquecidos. Os cenários de permissão estão em
// supabase/tests/rls_scenarios.sql (S152); a leitura das planilhas, em planilha.test.ts.

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const scheduled = vi.fn();
vi.mock("@/lib/push/schedule", () => ({ schedulePushDispatch: () => scheduled() }));
const rpc = vi.fn();
const download = vi.fn();
const signed = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, storage: { from: () => ({ download, createSignedUrl: signed }) } }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u" }) }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "pt-BR",
  getTranslations: async (ns: string) => translator("pt-BR", ns),
}));

import { revalidatePath } from "next/cache";
import { cleanupPlanImportOrphans } from "@/app/api/cron/_lib/agency-docs";
import { INBOX_KINDS, INBOX_TOKENS, WORK_PUSH_KINDS, inboxValues } from "@/lib/inbox/kinds";
import { PRIORITIES, PROJECT_STATUSES } from "@/lib/group-projects/format";
import {
  COLUMN_TARGETS,
  IMPORT_FIELDS,
  IMPORT_MAX_BYTES,
  type ImportContext,
  type ImportSettings,
  PLAN_IMPORT_ERRORS,
  autoExcluded,
  buildPreview,
  dataRows,
  detectHeaderRow,
  firstUsefulSheet,
  headerField,
  importMime,
  initialSettings,
  matchByName,
  matchPeople,
  parseAppliedRows,
  parseDueDate,
  parseImportContext,
  parseMoneyCents,
  parseProjectNumber,
  parseScore,
  planImportErrorCode,
  planNameKey,
  priorityFromText,
  priorityValuesToMap,
  settingsRecord,
  sheetHeaders,
  statusFromText,
  storedJsonSize,
  suggestMapping,
  toApplyPayload,
} from "@/lib/group-projects/import";
import { applyPlanImportAction, createGroupProjectAction, planImportFileUrlAction, reservePlanImportAction } from "@/lib/group-projects/import-actions";
import { TEMPLATE_FIELDS, type TemplateLabels, csvSeparatorFor, isTemplateFormat, templateCsv, templateFileName, templateHeader, templateSheets, templateXlsx } from "@/lib/group-projects/import-template";
import { type Cell, type Sheet, readSpreadsheet } from "@/lib/spreadsheet/read";
import { buildCsv, buildXlsx } from "@/lib/spreadsheet/write";

const LOCALES = ["pt-BR", "en", "es"] as const;
type Messages = Record<string, unknown>;
const msgs = (locale: string, ns: string): Messages => JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8"));
const SQL = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0152_importacao_plano.sql"), "utf8");

function lookup(tree: Messages, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Messages)[part] : undefined), tree);
}

/** Tradutor com os textos de verdade: "planImport.errors" → t("duplicate_name"). Chave que não existe quebra o teste. */
function translator(locale: string, ns: string) {
  const [file, ...rest] = ns.split(".");
  const root = msgs(locale, file);
  const base = rest.length > 0 ? lookup(root, rest.join(".")) : root;
  return (key: string, values?: Record<string, string | number>) => {
    const text = lookup(base as Messages, key);
    if (typeof text !== "string") throw new Error(`sem texto: ${ns}.${key}`);
    return String(new IntlMessageFormat(text, locale).format(values));
  };
}

const U = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const ANA = { id: U(1), name: "Ana Souza", email: "ana@groscove.test" };
const BIA = { id: U(2), name: "Bia Lima", email: "bia@groscove.test" };
const CAIO = { id: U(3), name: "Caio Mendes", email: "caio@groscove.test" };
const ANAP = { id: U(4), name: "Ana Paula Costa", email: "anapaula@groscove.test" };
const WILL = { id: U(5), name: "Will Belgos", email: "will@belgos.test" };
const BELGOS = U(6);
const CTX: ImportContext = {
  members: [ANA, BIA, CAIO, ANAP],
  partners: [{ id: BELGOS, name: "Belgos", members: [WILL] }],
  projects: [
    { number: 1, name: "Ação e Reação" },
    { number: 2, name: "Projeto Dois" },
    { number: 5, name: "Cinco" },
  ],
  imports: [],
};
const TODAY = "2026-12-18";
const sheet = (rows: Cell[][], name = "Projetos"): Sheet => ({ name, hidden: false, rows, truncated: false });

const HEAD = ["Nº", "Projeto", "Prioridade", "Responsável", "Apoio", "Organização parceira", "Responsável da parceira", "Prazo", "Valor (R$)", "Situação", "Nota", "Link da pasta"];
const ROWS: Cell[][] = [
  HEAD,
  [10, "Novo A", "Urgente", "Ana Souza", "Bia, Caio", "Belgos", "Will", "31/12/2026", "R$ 1.000,00", "Pausado", "4,5", "drive/a"],
  [null, "acao e reacao!", "Importante"],
  [null, "NOVO a", "Urgente"],
  [2, "Outro", "Estrutural"],
  [null, null, "Urgente", "Ana Souza"],
  [null, "Sem prioridade"],
  [null, "Alta prio", "Alta"],
  [null, "Total"],
  [null, "Sem número", "circunstancial", "Fulano", null, null, null, "amanhã", "abc", "Rodando", "9"],
];
const PLAN = sheet(ROWS);
const start = (s: Sheet = PLAN, ctx: ImportContext = CTX): ImportSettings => initialSettings([s], 0, ctx.partners.map((p) => p.name));

// --------------------------------------------------------------------------------------------------------- títulos
describe("títulos das colunas", () => {
  it("o modelo para baixar, nos três idiomas, volta para os mesmos campos", () => {
    for (const locale of LOCALES) {
      const columns = (msgs(locale, "planImport").template as Messages).columns as Record<string, string>;
      for (const field of TEMPLATE_FIELDS) expect([locale, field, headerField(columns[field], ["Belgos"])]).toEqual([locale, field, { field, exact: true }]);
      expect(suggestMapping(TEMPLATE_FIELDS.map((f) => columns[f]))).toEqual([...TEMPLATE_FIELDS]);
    }
  });

  it("os rótulos da tela também são reconhecidos (quem copia a coluna do sistema)", () => {
    for (const locale of LOCALES) {
      const targets = ((msgs(locale, "planImport").columns as Messages).targets ?? {}) as Record<string, string>;
      for (const field of IMPORT_FIELDS.filter((f) => !f.startsWith("plan_"))) expect([locale, field, headerField(targets[field])?.field]).toEqual([locale, field, field]);
    }
  });

  it("variações comuns pela palavra que decide; o mais específico ganha", () => {
    const cases: Array<[string, string | null]> = [
      ["#", "number"],
      ["Nome do responsável", "owner"],
      ["Responsável Belgos", "partner_owner"],
      ["Contato na parceira", "partner"],
      ["Prazo de entrega", "due_on"],
      ["Valor estimado (R$)", "value"],
      ["Observações gerais", "notes"],
      ["Nível de prioridade", "priority"],
      ["Situação atual", "status"],
      ["Equipe de apoio", "support"],
      ["O quê?", "plan_what"],
      ["Quanto custa", "plan_how_much"],
      ["Título do projeto", "name"],
      ["Link da pasta", null],
      ["", null],
    ];
    for (const [header, field] of cases) expect([header, headerField(header, ["Belgos"])?.field ?? null]).toEqual([header, field]);
    expect(headerField("Responsável Belgos", ["Belgos"])).toEqual({ field: "partner_owner", exact: true });
  });

  it("cada campo numa coluna só: o título exato ganha da palavra-chave, depois o primeiro", () => {
    expect(suggestMapping(["Responsável pelo projeto", "Responsável", "Projeto", "Nome do projeto", "Projeto (detalhes)"])).toEqual(["ignore", "owner", "name", "ignore", "ignore"]);
    expect(suggestMapping(["Nome do responsável", "Responsável"])).toEqual(["owner", "ignore"]);
  });

  it("acha o cabeçalho depois do título e de linhas em branco", () => {
    const fixture = new Uint8Array(readFileSync(path.join(process.cwd(), "tests", "fixtures", "planilhas", "openpyxl-plano.xlsx")));
    const read = readSpreadsheet(fixture, "x.xlsx");
    if (!read.ok) throw new Error(read.error);
    expect(firstUsefulSheet(read.workbook.sheets)).toBe(0);
    expect(detectHeaderRow(read.workbook.sheets[0])).toBe(3);
    // sem título conhecido: a primeira linha com duas células
    expect(detectHeaderRow(sheet([["Planilha do Will"], [], ["Coluna 1", "Coluna 2"], ["a", "b"]]))).toBe(3);
    expect(detectHeaderRow(sheet([[], ["só uma"]]))).toBe(2);
  });

  it("aba oculta só entra se for a única com conteúdo", () => {
    expect(firstUsefulSheet([{ ...sheet([["x"]]), hidden: true }, sheet([["y"]])])).toBe(1);
    expect(firstUsefulSheet([sheet([]), { ...sheet([["x"]]), hidden: true }])).toBe(1);
  });
});

// --------------------------------------------------------------------------------------------------------- valores
describe("valores das células", () => {
  it("prioridade: os 4 níveis nos três idiomas e as cores D6; 'azul' e 'Alta' a pessoa decide", () => {
    expect(["URGENTE", "Vermelho", "red", "roja"].map(priorityFromText)).toEqual(["urgent", "urgent", "urgent", "urgent"]);
    expect(["importante ", "Amarelo", "yellow"].map(priorityFromText)).toEqual(["important", "important", "important"]);
    expect(["Estrutural", "Estructural", "structural"].map(priorityFromText)).toEqual(["structural", "structural", "structural"]);
    expect(["Circunstancial", "circumstantial"].map(priorityFromText)).toEqual(["circumstantial", "circumstantial"]);
    expect(["azul", "Alta", "P1", ""].map(priorityFromText)).toEqual([null, null, null, null]);
  });

  it("situação", () => {
    expect(["Em andamento", "on hold", "Concluído", "Canceled", "En curso"].map(statusFromText)).toEqual(["active", "paused", "done", "cancelled", "active"]);
    expect(statusFromText("Rodando")).toBeNull();
  });

  it("número da ordem oficial (1 a 999)", () => {
    expect(["12", "012", "Nº 12", "nº12", "#12", "N.12", 12].map(parseProjectNumber)).toEqual([12, 12, 12, 12, 12, 12, 12]);
    expect([0, 1000, 1.5, "abc", "12a", "-3"].map(parseProjectNumber)).toEqual([null, null, null, null, null, null]);
    expect(["", null, undefined, "  "].map(parseProjectNumber)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("nota de 0 a 5", () => {
    expect(["4,17", "4.17", 4.166, 0, "5"].map(parseScore)).toEqual([4.17, 4.17, 4.17, 0, 5]);
    expect(["6", "-1", "quatro", 5.01].map(parseScore)).toEqual([null, null, null, null]);
    expect(parseScore("")).toBeUndefined();
  });

  it("valor em centavos, com moeda, milhar, decimal e 'mil'/'mi'", () => {
    const cases: Array<[Cell, number | null | undefined]> = [
      ["R$ 1.234,56", 123_456],
      ["1,234.56", 123_456],
      ["1.500", 150_000],
      ["1,5", 150],
      ["50 mil", 5_000_000],
      ["2k", 200_000],
      ["1,5 mi", 150_000_000],
      ["R$ 2.500,00", 250_000],
      ["1.000.000,00", 100_000_000],
      ["USD 10", 1_000],
      [15000.5, 1_500_050],
      [0, 0],
      ["-", undefined],
      ["", undefined],
      ["abc", null],
      ["-10", null],
      ["1.2.3", null],
      ["1,23,4", null],
      [true, null],
      [2e9, null],
    ];
    for (const [cell, cents] of cases) expect([cell, parseMoneyCents(cell)]).toEqual([cell, cents]);
  });

  it("prazo: data da planilha, número de série, dd/mm/aaaa, dd/mm (ano de hoje), mês/dia com aviso", () => {
    expect(parseDueDate("31/12/2026", TODAY)).toEqual({ value: "2026-12-31", us: false, noYear: false });
    expect(parseDueDate("2027-03-31", TODAY)).toEqual({ value: "2027-03-31", us: false, noYear: false });
    expect(parseDueDate(46_387, TODAY)).toEqual({ value: "2026-12-31", us: false, noYear: false });
    expect(parseDueDate("31/12", TODAY)).toEqual({ value: "2026-12-31", us: false, noYear: true });
    expect(parseDueDate("12/31/2026", TODAY)).toEqual({ value: "2026-12-31", us: true, noYear: false });
    expect(parseDueDate("05/04/2027", TODAY)).toEqual({ value: "2027-04-05", us: false, noYear: false });
    expect(["32/13/2026", "amanhã", "31/02/2027", 12].map((c) => parseDueDate(c, TODAY))).toEqual([null, null, null, null]);
    expect(parseDueDate("", TODAY)).toBeUndefined();
    expect(parseDueDate(true, TODAY)).toBeNull();
  });

  it("chave do nome igual à do banco (group_project_name_key): sem acento, minúscula, pontuação vira espaço", () => {
    expect(planNameKey("  E-commerce China × Brasil — via  Paraguai! ")).toBe("e commerce china brasil via paraguai");
    expect(planNameKey("Ação Já")).toBe(planNameKey("acao   ja."));
    expect(planNameKey("Straße Œuvre Łódź Ærø")).toBe("strasse oeuvre lodz aero");
    expect(planNameKey("Nº 12 ½")).toBe("n 12 1 2");
    expect(planNameKey("—")).toBe("");
    // a migração usa a mesma regra (unaccent + só a-z e 0-9)
    expect(SQL).toContain("btrim(regexp_replace(lower(coalesce(public.f_unaccent(p), '')), '[^a-z0-9]+', ' ', 'g'))");
  });
});

// --------------------------------------------------------------------------------------------------------- pessoas
describe("pessoas e organizações", () => {
  const people = CTX.members;
  it("por e-mail, nome inteiro, começo do e-mail e, por último, parte do nome (pede conferência)", () => {
    expect(matchByName("Ana Souza", people)).toEqual({ item: ANA, partial: false, ambiguous: false });
    expect(matchByName("ANA@groscove.test", people).item).toEqual(ANA);
    expect(matchByName("Ana Souza <ana@groscove.test>", people).item).toEqual(ANA);
    expect(matchByName("bia", people)).toEqual({ item: BIA, partial: false, ambiguous: false });
    expect(matchByName("Souza", people)).toEqual({ item: ANA, partial: true, ambiguous: false });
    // "Ana" serve para Ana Souza (ana@) e Ana Paula: fica sem dono, com aviso
    expect(matchByName("Ana", people)).toEqual({ item: null, partial: false, ambiguous: true });
    expect(matchByName("anapaula", people)).toEqual({ item: ANAP, partial: false, ambiguous: false });
    expect(matchByName("Ana Paula", people)).toEqual({ item: ANAP, partial: true, ambiguous: false });
    expect(matchByName("Zé", people).item).toBeNull();
    expect(matchByName("", people).item).toBeNull();
  });

  it("várias pessoas numa célula", () => {
    expect(matchPeople("Ana Souza, Bia e Caio", people)).toEqual({ found: [ANA, BIA, CAIO], partial: false, unmatched: [] });
    expect(matchPeople("Ana Souza; Fulano", people)).toEqual({ found: [ANA], partial: false, unmatched: ["Fulano"] });
    expect(matchPeople("Bia / bia@groscove.test", people).found).toEqual([BIA]);
    expect(matchPeople("Souza & Mendes", people)).toEqual({ found: [ANA, CAIO], partial: true, unmatched: [] });
  });

  it("contexto do banco", () => {
    const ctx = parseImportContext({
      members: [{ id: ANA.id, name: "Ana Souza", email: "ANA@groscove.test" }, { id: "", name: "x" }, { id: U(9), email: "so@email.test" }],
      partners: [{ id: BELGOS, name: "Belgos", members: [{ id: WILL.id, name: "Will Belgos", email: "will@belgos.test" }] }, { name: "sem id" }],
      projects: [{ number: 1, name: "Um" }, { number: "x", name: "y" }],
      imports: [{ id: "i", name: "plano.xlsx", sha256: "abc", applied_at: "2026-12-18T10:00:00Z", created_count: 3 }],
    });
    expect(ctx).toEqual({
      members: [
        { id: ANA.id, name: "Ana Souza", email: "ana@groscove.test" },
        { id: U(9), name: "so@email.test", email: "so@email.test" },
      ],
      partners: [{ id: BELGOS, name: "Belgos", members: [WILL] }],
      projects: [{ number: 1, name: "Um" }],
      imports: [{ id: "i", name: "plano.xlsx", sha256: "abc", appliedAt: "2026-12-18T10:00:00Z", createdCount: 3 }],
    });
    expect(parseImportContext(null)).toBeNull();
    expect(parseImportContext({ members: [] })).toBeNull();
  });
});

// --------------------------------------------------------------------------------------------------------- prévia
describe("prévia (a mesma ordem do banco)", () => {
  it("configuração inicial: cabeçalho, colunas sugeridas e a linha de total já fora", () => {
    const s = start();
    expect(s.headerRow).toBe(1);
    expect(s.mapping).toEqual(["number", "name", "priority", "owner", "support", "partner", "partner_owner", "due_on", "value", "status", "score", "ignore"]);
    expect(s.excluded).toEqual([9]);
    expect(s.defaultPriority).toBeNull();
    expect(sheetHeaders(PLAN, 1)).toEqual(HEAD);
    expect(dataRows(PLAN, 1).map((r) => r.row)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("novo, já existe, repetido, número usado, com problema e tirado", () => {
    const p = buildPreview(PLAN, start(), CTX, TODAY);
    expect(p.rows.map((r) => [r.row, r.outcome, r.number])).toEqual([
      [2, "create", 10],
      [3, "exists", 1],
      [4, "repeated", null],
      [5, "number_taken", 2],
      [6, "error", null],
      [7, "error", null],
      [8, "error", null],
      [9, "excluded", null],
      [10, "create", 11],
    ]);
    expect(p.rows[2].repeatedOf).toBe(2);
    expect(p.rows[1].existing).toBe("Ação e Reação");
    expect(p.rows[3].existing).toBe("Projeto Dois");
    expect(p.rows[4].errors).toEqual([{ code: "name_missing" }]);
    expect(p.rows[5].errors).toEqual([{ code: "priority_missing" }]);
    expect(p.rows[6].errors).toEqual([{ code: "priority_unknown", value: "Alta" }]);
    expect(p.counts).toEqual({ create: 2, exists: 1, repeated: 1, number_taken: 1, error: 3, excluded: 1 });
    expect(p.rowsTotal).toBe(9);
    expect(p.unknownPriorities).toEqual([{ key: "alta", label: "Alta", count: 1 }]);
    expect(p.needsDefaultPriority).toBe(1);
    expect(p.columns[1]).toEqual({ index: 1, header: "Projeto", samples: ["Novo A", "acao e reacao!", "NOVO a"] });
  });

  it("a linha completa vira os campos do projeto (pessoas da equipe, parceira e o responsável dela)", () => {
    const p = buildPreview(PLAN, start(), CTX, TODAY);
    expect(p.rows[0].data).toEqual({
      name: "Novo A",
      priority: "urgent",
      number: 10,
      owner_id: ANA.id,
      support_ids: [BIA.id, CAIO.id],
      partner_id: BELGOS,
      partner_owner_id: WILL.id,
      due_on: "2026-12-31",
      value_cents: 100_000,
      status: "paused",
      score: 4.5,
    });
    expect(p.rows[0]).toMatchObject({ ownerName: "Ana Souza", supportNames: ["Bia Lima", "Caio Mendes"], partnerName: "Belgos", partnerOwnerName: "Will Belgos", warnings: [] });
  });

  it("o que não dá para usar não derruba a linha: vira aviso e vai para as Observações", () => {
    const p = buildPreview(PLAN, start(), CTX, TODAY);
    const row = p.rows[8];
    expect(row.warnings.map((w) => w.code)).toEqual(["score_invalid", "status_unknown", "due_invalid", "value_invalid", "owner_unmatched"]);
    expect(row.data).toEqual({
      name: "Sem número",
      priority: "circumstantial",
      notes: "Nota: 9\nSituação: Rodando\nPrazo: amanhã\nValor (R$): abc\nResponsável: Fulano",
    });
  });

  it("prioridade padrão e a correspondência dos valores próprios ('Alta' → importante)", () => {
    const s = { ...start(), defaultPriority: "structural" as const, priorityMap: { alta: "important" as const } };
    const p = buildPreview(PLAN, s, CTX, TODAY);
    expect(p.rows.filter((r) => r.outcome === "create").map((r) => [r.row, r.number, r.data?.priority])).toEqual([
      [2, 10, "urgent"],
      [7, 11, "structural"],
      [8, 12, "important"],
      [10, 13, "circumstantial"],
    ]);
    expect(p.unknownPriorities).toEqual([]);
    expect(p.needsDefaultPriority).toBe(0);
    // "usar a padrão" sem padrão escolhida continua pedindo a padrão
    const q = buildPreview(PLAN, { ...start(), priorityMap: { alta: "default" } }, CTX, TODAY);
    expect(q.rows[6].errors).toEqual([{ code: "priority_missing", value: "Alta" }]);
    expect(q.needsDefaultPriority).toBe(2);
    // a lista de valores próprios continua com o que já foi ligado (para trocar) e não conta linha tirada
    expect(priorityValuesToMap(PLAN, 1, s.mapping, s.excluded)).toEqual([{ key: "alta", label: "Alta", count: 1 }]);
    expect(priorityValuesToMap(PLAN, 1, s.mapping, [8])).toEqual([]);
  });

  it("tirar a primeira de duas linhas iguais faz a segunda entrar", () => {
    const s = { ...start(), excluded: [9, 2] };
    const p = buildPreview(PLAN, s, CTX, TODAY);
    expect(p.rows.find((r) => r.row === 2)?.outcome).toBe("excluded");
    expect(p.rows.find((r) => r.row === 4)).toMatchObject({ outcome: "create", number: 6 });
  });

  it("colunas juntadas às Observações e o corte em 2.000 caracteres", () => {
    const s = start();
    s.mapping[11] = "append";
    const p = buildPreview(PLAN, s, CTX, TODAY);
    expect(p.rows[0].data?.notes).toBe("Link da pasta: drive/a");
    const long = sheet([
      ["Projeto", "Prioridade", "Observações"],
      ["Longo", "Urgente", "x".repeat(2100)],
    ]);
    const q = buildPreview(long, initialSettings([long], 0, []), CTX, TODAY);
    expect(q.rows[0].data?.notes).toHaveLength(2000);
    expect(q.rows[0].data?.notes?.endsWith("…")).toBe(true);
    expect(q.rows[0].warnings).toEqual([{ code: "notes_truncated" }]);
  });

  it("organização reconhecida pelo responsável dela; responsável que não é da organização da linha", () => {
    const s = sheet([
      ["Projeto", "Prioridade", "Responsável da parceira", "Organização parceira"],
      ["Projeto A", "Urgente", "Will", ""],
      ["Projeto B", "Urgente", "Ana Souza", "Belgos"],
    ]);
    const p = buildPreview(s, initialSettings([s], 0, ["Belgos"]), CTX, TODAY);
    expect(p.rows[0].data).toMatchObject({ partner_id: BELGOS, partner_owner_id: WILL.id });
    expect(p.rows[0].warnings).toEqual([{ code: "partner_inferred", value: "Belgos" }]);
    expect(p.rows[1].data).toMatchObject({ partner_id: BELGOS });
    expect(p.rows[1].data?.partner_owner_id).toBeUndefined();
    expect(p.rows[1].warnings.map((w) => w.code)).toEqual(["partner_owner_unmatched"]);
  });

  it("sem coluna de nome, mais de 999 linhas e plano cheio", () => {
    const noName = buildPreview(PLAN, { ...start(), mapping: start().mapping.map((m) => (m === "name" ? "ignore" : m)) }, CTX, TODAY);
    expect(noName.missingName).toBe(true);
    expect(noName.rows).toEqual([]);
    const big = sheet([["Projeto", "Prioridade"], ...Array.from({ length: 1000 }, (_, i) => [`P${i}`, "Urgente"])]);
    expect(buildPreview(big, initialSettings([big], 0, []), CTX, TODAY).tooMany).toBe(true);
    const full: ImportContext = { ...CTX, projects: Array.from({ length: 999 }, (_, i) => ({ number: i + 1, name: `P${i + 1}` })) };
    const one = sheet([["Projeto", "Prioridade"], ["Novo", "Urgente"]]);
    expect(buildPreview(one, initialSettings([one], 0, []), full, TODAY).rows[0]).toMatchObject({ outcome: "error", errors: [{ code: "plan_full" }] });
    // com o 999 usado, o próximo é o primeiro buraco
    const gap: ImportContext = { ...CTX, projects: full.projects.filter((p) => p.number !== 500) };
    expect(buildPreview(one, initialSettings([one], 0, []), gap, TODAY).rows[0]).toMatchObject({ outcome: "create", number: 500 });
  });

  it("nome curto, longo e número inválido derrubam a linha", () => {
    const s = sheet([
      ["Nº", "Projeto", "Prioridade"],
      [null, "A", "Urgente"],
      [null, "x".repeat(121), "Urgente"],
      ["mil", "Válido", "Urgente"],
    ]);
    const p = buildPreview(s, initialSettings([s], 0, []), CTX, TODAY);
    expect(p.rows.map((r) => r.errors.map((e) => e.code))).toEqual([["name_invalid"], ["name_long"], ["number_invalid"]]);
  });

  it("o lote leva as linhas sem erro (as que já existem vão para o banco conferir e o histórico registrar)", () => {
    const p = buildPreview(PLAN, start(), CTX, TODAY);
    expect(toApplyPayload(p).map((r) => r.row)).toEqual([2, 3, 4, 5, 10]);
    expect(toApplyPayload(p)[0].data.name).toBe("Novo A");
  });

  it("linhas de total ficam de fora desde o começo", () => {
    expect(autoExcluded(PLAN, 1, start().mapping)).toEqual([9]);
    expect(autoExcluded(PLAN, 1, start().mapping.map((m) => (m === "name" ? "ignore" : m)))).toEqual([]);
  });

  it("as escolhas guardadas cabem no limite do banco (20 mil bytes, contados como o jsonb)", () => {
    const head = Array.from({ length: 100 }, (_, i) => `Coluna com título bem comprido e acentuação número ${i} ${"ã".repeat(40)}`);
    const rows: Cell[][] = [head, ...Array.from({ length: 999 }, (_, i) => head.map((_, c) => (c === 0 ? null : `v${i}`)))];
    const s = sheet(rows);
    const settings: ImportSettings = {
      sheet: 0,
      headerRow: 1,
      mapping: head.map((_, i) => (i === 0 ? "name" : "append")),
      defaultPriority: null,
      priorityMap: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`${"ç".repeat(100)}${i}`, "important"])),
      excluded: Array.from({ length: 999 }, (_, i) => i + 2),
    };
    const p = buildPreview(s, { ...settings, excluded: [] }, CTX, TODAY);
    const record = settingsRecord(settings, sheetHeaders(s, 1), p);
    expect(storedJsonSize(record)).toBeLessThanOrEqual(19_000);
    expect(record.header_row).toBe(1);
    // o que é pequeno vai inteiro
    const small = settingsRecord(start(), HEAD, buildPreview(PLAN, start(), CTX, TODAY));
    expect(small).toMatchObject({ header_row: 1, default_priority: null, excluded: [9], left_out: [{ row: 6, codes: ["name_missing"] }, { row: 7, codes: ["priority_missing"] }, { row: 8, codes: ["priority_unknown"] }] });
    expect((small.mapping as unknown[]).length).toBe(11);
  });
});

// --------------------------------------------------------------------------------------------------------- arquivo e resultado
describe("arquivo e resultado", () => {
  it("tipo aceito pela extensão ou pelo tipo do navegador", () => {
    expect(importMime("plano.XLSX", "")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(importMime("plano.csv", "application/vnd.ms-excel")).toBe("text/csv");
    expect(importMime("sem-extensao", "text/csv")).toBe("text/csv");
    expect(importMime("plano.xls", "application/vnd.ms-excel")).toBeNull();
    expect(importMime("plano.ods", "")).toBeNull();
  });

  it("resultado por linha que o banco devolve", () => {
    expect(
      parseAppliedRows([
        { row: 2, outcome: "created", number: 10 },
        { row: 3, outcome: "exists", number: 1 },
        { row: 4, outcome: "repeated" },
        { row: 6, outcome: "invalid", code: "invalid_input" },
        { row: "x", outcome: "created" },
        { row: 7, outcome: "outra" },
      ]),
    ).toEqual([
      { row: 2, outcome: "created", number: 10, code: null },
      { row: 3, outcome: "exists", number: 1, code: null },
      { row: 4, outcome: "repeated", number: null, code: null },
      { row: 6, outcome: "invalid", number: null, code: "invalid_input" },
    ]);
    expect(parseAppliedRows(null)).toEqual([]);
  });

  it("erros próprios (o resto cai nos da Indústria); todos existem na migração e têm texto nos três idiomas", () => {
    expect(planImportErrorCode({ message: "duplicate_name" })).toBe("duplicate_name");
    expect(planImportErrorCode(new Error("x: number_taken"))).toBe("number_taken");
    expect(planImportErrorCode("forbidden")).toBeNull();
    for (const code of PLAN_IMPORT_ERRORS) {
      expect(SQL).toContain(`'${code}'`);
      for (const locale of LOCALES) expect(typeof lookup(msgs(locale, "planImport"), `errors.${code}`)).toBe("string");
    }
    expect(SQL).toContain("5242880");
  });

  it("textos: as mesmas chaves nos três idiomas, todos os alvos de coluna, avisos e resultados", () => {
    const keys = (m: unknown, prefix = ""): string[] =>
      m && typeof m === "object" ? Object.entries(m as Messages).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k)) : [prefix];
    const pt = keys(msgs("pt-BR", "planImport")).sort();
    for (const locale of ["en", "es"]) expect(keys(msgs(locale, "planImport")).sort()).toEqual(pt);
    for (const locale of LOCALES) {
      const t = translator(locale, "planImport");
      for (const target of COLUMN_TARGETS) expect(t(`columns.targets.${target}`)).not.toBe("");
      for (const outcome of ["create", "exists", "repeated", "number_taken", "error", "excluded"]) expect(t(`preview.outcome.${outcome}`, { number: 3, row: 2, name: "X" })).not.toBe("");
      for (const outcome of ["created", "exists", "repeated", "number_taken", "invalid"]) expect(t(`result.outcome.${outcome}`, { number: 3 })).not.toBe("");
      expect(t("preview.summary", { create: 1, skip: 2 })).toMatch(/1/);
      expect(t("file.sameFile", { date: "18/12/2026", count: 0 })).not.toContain("{");
    }
    expect(translator("pt-BR", "planImport")("preview.summary", { create: 2, skip: 1 })).toBe("2 projetos novos · 1 linha fica de fora");
    expect(translator("pt-BR", "planImport")("issues.owner_unmatched", { value: "Fulano" })).toBe("Responsável fora da equipe: Fulano (vai para as Observações)");
  });
});

// --------------------------------------------------------------------------------------------------------- modelo
describe("modelo para baixar", () => {
  const labels = (locale: string): TemplateLabels => {
    const t = translator(locale, "planImport.template");
    const tg = translator(locale, "groupProjects");
    return {
      sheetName: t("sheetName"),
      instructionsSheet: t("instructionsSheet"),
      columns: Object.fromEntries(TEMPLATE_FIELDS.map((f) => [f, t(`columns.${f}`)])) as TemplateLabels["columns"],
      priorities: Object.fromEntries(PRIORITIES.map((p) => [p, tg(`priorities.${p}.label`)])) as TemplateLabels["priorities"],
      statuses: Object.fromEntries(PROJECT_STATUSES.map((s) => [s, tg(`statuses.${s}`)])) as TemplateLabels["statuses"],
      instructions: Array.from({ length: 11 }, (_, i) => t(`instructions.l${i + 1}`)),
    };
  };

  it("o .xlsx abre com o cabeçalho, as listas de prioridade e situação e a aba de instruções", () => {
    for (const locale of LOCALES) {
      const l = labels(locale);
      const read = readSpreadsheet(templateXlsx(l), "modelo.xlsx");
      if (!read.ok) throw new Error(read.error);
      expect(read.workbook.sheets.map((s) => s.name)).toEqual([l.sheetName, l.instructionsSheet]);
      expect(read.workbook.sheets[0].rows).toEqual([templateHeader(l)]);
      expect(read.workbook.sheets[1].rows.map((r) => r[0])).toEqual(l.instructions);
      // o que se preenche no modelo volta como projeto: valores da lista de opções são reconhecidos
      const [data] = templateSheets(l);
      expect(Object.values(data.lists ?? {})[0].map(priorityFromText)).toEqual([...PRIORITIES]);
      expect(Object.values(data.lists ?? {})[1].map(statusFromText)).toEqual([...PROJECT_STATUSES]);
    }
  });

  it("modelo preenchido nos três idiomas vira projeto sem ajustar nada", () => {
    for (const locale of LOCALES) {
      const l = labels(locale);
      const filled = buildXlsx([{ name: l.sheetName, rows: [templateHeader(l), [7, "Projeto do modelo", l.priorities.important, "Mídia", "4,5", l.statuses.paused, "Objetivo", "Ana Souza", "Bia, Caio", "Belgos", "Will", "31/12/2026", "15.000,00", "Obs"]] }]);
      const read = readSpreadsheet(filled, "x.xlsx");
      if (!read.ok) throw new Error(read.error);
      const s = initialSettings(read.workbook.sheets, 0, ["Belgos"]);
      const p = buildPreview(read.workbook.sheets[0], s, CTX, TODAY);
      expect([locale, p.rows[0].outcome, p.rows[0].warnings]).toEqual([locale, "create", []]);
      expect(p.rows[0].data).toEqual({
        name: "Projeto do modelo",
        priority: "important",
        number: 7,
        category: "Mídia",
        score: 4.5,
        status: "paused",
        objective: "Objetivo",
        owner_id: ANA.id,
        support_ids: [BIA.id, CAIO.id],
        partner_id: BELGOS,
        partner_owner_id: WILL.id,
        due_on: "2026-12-31",
        value_cents: 1_500_000,
        notes: "Obs",
      });
    }
  });

  it("CSV no separador do idioma, nome do arquivo e formato pedido", () => {
    expect(csvSeparatorFor("pt-BR")).toBe(";");
    expect(csvSeparatorFor("es")).toBe(";");
    expect(csvSeparatorFor("en")).toBe(",");
    const l = labels("pt-BR");
    const csv = templateCsv(l, ";");
    expect(csv).toBe(buildCsv([templateHeader(l)], ";"));
    expect(csv.startsWith("\uFEFFNº;Projeto;Prioridade;")).toBe(true);
    expect(templateFileName("modelo-plano-de-projetos", "xlsx")).toBe("modelo-plano-de-projetos.xlsx");
    expect(templateFileName("Plantilla Plan de Proyectos ñ", "csv")).toBe("plantilla-plan-de-proyectos-n.csv");
    expect(templateFileName("—", "csv")).toBe("template.csv");
    expect(isTemplateFormat("xlsx")).toBe(true);
    expect(isTemplateFormat("xls")).toBe(false);
  });
});

// --------------------------------------------------------------------------------------------------------- ações do servidor
describe("ações do servidor", () => {
  const xlsx = buildXlsx([{ name: "Projetos", rows: ROWS.map((r) => r.map((c) => (c === null ? null : (c as string | number)))) }]);
  const IMPORT = U(7);
  const PATH = `${U(8)}/plan-imports/${IMPORT}.xlsx`;
  const context = {
    members: CTX.members,
    partners: [{ id: BELGOS, name: "Belgos", members: [WILL] }],
    projects: CTX.projects,
    imports: [],
  };
  const settings = { ...start(), defaultPriority: "structural" as const, priorityMap: { alta: "important" as const } };

  beforeEach(() => {
    rpc.mockReset();
    download.mockReset();
    signed.mockReset();
    scheduled.mockReset();
    vi.mocked(revalidatePath).mockReset();
  });

  it("reserva: tamanho e tipo conferidos antes do banco", async () => {
    expect(await reservePlanImportAction({ name: "a.xlsx", type: "", size: IMPORT_MAX_BYTES + 1 })).toEqual({ ok: false, error: "A planilha passa de 5 MB." });
    expect(await reservePlanImportAction({ name: "a.xls", type: "application/vnd.ms-excel", size: 10 })).toEqual({ ok: false, error: "Envie uma planilha .xlsx ou .csv." });
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: { id: IMPORT, path: PATH }, error: null });
    expect(await reservePlanImportAction({ name: "Plano Will.csv", type: "application/vnd.ms-excel", size: 10 })).toEqual({ ok: true, id: IMPORT, path: PATH, mime: "text/csv" });
    expect(rpc).toHaveBeenCalledWith("group_project_import_reserve", { p_meta: { mime_type: "text/csv", size_bytes: 10, name: "Plano Will.csv" } });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "rate_limited" } });
    expect(await reservePlanImportAction({ name: "a.csv", type: "", size: 10 })).toEqual({ ok: false, error: "Muitas tentativas em pouco tempo. Espere alguns minutos e tente de novo." });
  });

  it("aplicar: relê o arquivo guardado, refaz a prévia com as escolhas e manda o lote", async () => {
    download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(xlsx)]), error: null });
    rpc.mockResolvedValueOnce({ data: context, error: null });
    rpc.mockResolvedValueOnce({
      data: { id: IMPORT, created: 4, skipped: 3, result: [{ row: 2, outcome: "created", number: 10 }, { row: 3, outcome: "exists", number: 1 }] },
      error: null,
    });
    const r = await applyPlanImportAction({ importId: IMPORT, path: PATH, settings });
    expect(r).toEqual({
      ok: true,
      id: IMPORT,
      created: 4,
      skipped: 3,
      rows: [
        { row: 2, outcome: "created", number: 10, code: null },
        { row: 3, outcome: "exists", number: 1, code: null },
      ],
    });
    expect(rpc).toHaveBeenNthCalledWith(1, "group_project_import_context");
    const [name, args] = rpc.mock.calls[1] as [string, { p_import: string; p_data: Record<string, unknown> }];
    expect(name).toBe("group_project_import_apply");
    expect(args.p_import).toBe(IMPORT);
    expect(args.p_data.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(args.p_data.sheet).toBe("Projetos");
    expect(args.p_data.rows_total).toBe(9);
    expect((args.p_data.projects as Array<{ row: number }>).map((p) => p.row)).toEqual([2, 3, 4, 5, 7, 8, 10]);
    expect(args.p_data.settings).toMatchObject({ header_row: 1, default_priority: "structural", excluded: [9] });
    expect(vi.mocked(revalidatePath).mock.calls.map((c) => c[0])).toEqual(["/agencia/plano-de-projetos", "/projetos/plano", "/agencia/plano-de-projetos/importar"]);
    expect(scheduled).toHaveBeenCalledTimes(1);
  });

  it("aplicar: caminho de outra reserva, arquivo que não chegou e nada para importar", async () => {
    expect(await applyPlanImportAction({ importId: IMPORT, path: `${U(8)}/plan-imports/${U(9)}.xlsx`, settings })).toEqual({ ok: false, error: expect.any(String) });
    expect(await applyPlanImportAction({ importId: IMPORT, path: `${U(8)}/outra-pasta/${IMPORT}.xlsx`, settings })).toEqual({ ok: false, error: expect.any(String) });
    expect(download).not.toHaveBeenCalled();
    download.mockResolvedValueOnce({ data: null, error: { message: "not found" } });
    expect(await applyPlanImportAction({ importId: IMPORT, path: PATH, settings })).toEqual({ ok: false, error: "A planilha não chegou ao servidor. Envie de novo." });
    download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(xlsx)]), error: null });
    rpc.mockResolvedValueOnce({ data: context, error: null });
    const none = await applyPlanImportAction({ importId: IMPORT, path: PATH, settings: { ...settings, excluded: [2, 3, 4, 5, 6, 7, 8, 9, 10] } });
    expect(none).toEqual({ ok: false, error: "Nenhuma linha para importar: confira as colunas e as linhas marcadas." });
    download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(xlsx)]), error: null });
    rpc.mockResolvedValueOnce({ data: context, error: null });
    const noName = await applyPlanImportAction({ importId: IMPORT, path: PATH, settings: { ...settings, mapping: settings.mapping.map((m) => (m === "name" ? "ignore" : m)) } });
    expect(noName).toEqual({ ok: false, error: "Escolha a coluna com o nome do projeto." });
    download.mockResolvedValueOnce({ data: new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])]), error: null });
    expect(await applyPlanImportAction({ importId: IMPORT, path: PATH, settings })).toEqual({
      ok: false,
      error: "Formato não aceito (.xls antigo ou .ods). No Excel ou no Google Planilhas, salve como .xlsx ou .csv.",
    });
    download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(xlsx)]), error: null });
    rpc.mockResolvedValueOnce({ data: context, error: null });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "import_expired" } });
    expect(await applyPlanImportAction({ importId: IMPORT, path: PATH, settings })).toEqual({ ok: false, error: "A importação passou de 1 hora sem confirmar. Envie a planilha de novo." });
    expect(scheduled).not.toHaveBeenCalled();
  });

  it("baixar o original: URL assinada de 60 s com o nome do arquivo", async () => {
    rpc.mockResolvedValueOnce({ data: { path: PATH, name: "Plano Will.xlsx", mime: "x" }, error: null });
    signed.mockResolvedValueOnce({ data: { signedUrl: "https://storage/x" }, error: null });
    expect(await planImportFileUrlAction({ importId: IMPORT })).toEqual({ ok: true, url: "https://storage/x" });
    expect(rpc).toHaveBeenCalledWith("group_project_import_open", { p_import: IMPORT });
    expect(signed).toHaveBeenCalledWith(PATH, 60, { download: "Plano Will.xlsx" });
    expect((await planImportFileUrlAction({ importId: "x" })).ok).toBe(false);
  });

  it("projeto novo pela tela: só nome e prioridade obrigatórios; o resto vai se vier", async () => {
    expect((await createGroupProjectAction({ name: "A", priority: "urgent", number: null, category: "", owner_id: "", due_on: "" })).ok).toBe(false);
    expect((await createGroupProjectAction({ name: "Novo", priority: "urgent", number: 1000, category: "", owner_id: "", due_on: "" })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({ data: { id: U(9), number: 26 }, error: null });
    expect(await createGroupProjectAction({ name: " Novo projeto ", priority: "important", number: null, category: "", owner_id: "", due_on: "" })).toEqual({ ok: true, id: U(9), number: 26 });
    expect(rpc).toHaveBeenLastCalledWith("group_project_create", { p_data: { name: "Novo projeto", priority: "important" } });
    rpc.mockResolvedValueOnce({ data: { id: U(9), number: 7 }, error: null });
    await createGroupProjectAction({ name: "Com tudo", priority: "urgent", number: 7, category: "Mídia", owner_id: ANA.id, due_on: "2027-01-31" });
    expect(rpc).toHaveBeenLastCalledWith("group_project_create", { p_data: { name: "Com tudo", priority: "urgent", number: 7, category: "Mídia", owner_id: ANA.id, due_on: "2027-01-31" } });
    expect(vi.mocked(revalidatePath).mock.calls.map((c) => c[0])).toContain("/agencia/plano-de-projetos/7");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "duplicate_name" } });
    expect(await createGroupProjectAction({ name: "Ação e Reação", priority: "urgent", number: null, category: "", owner_id: "", due_on: "" })).toEqual({ ok: false, error: "Já existe um projeto com esse nome no plano." });
  });
});

// --------------------------------------------------------------------------------------------------------- aviso e limpeza
describe("aviso no sino e limpeza", () => {
  it("um aviso por pessoa, com a contagem e a planilha, nos três idiomas e com push de trabalho", () => {
    expect(INBOX_KINDS).toContain("group_project_imported");
    expect(WORK_PUSH_KINDS).toContain("group_project_imported");
    expect(INBOX_TOKENS).toContain("file");
    for (const locale of LOCALES) {
      const t = translator(locale, "inbox.kinds.group_project_imported");
      expect(t("title", inboxValues({ count: "1" }))).not.toMatch(/\d/);
      expect(t("title", inboxValues({ count: "3" }))).toMatch(/3/);
      expect(t("body", inboxValues({ file: "Plano Will.xlsx" }))).toContain("Plano Will.xlsx");
    }
    expect(translator("pt-BR", "inbox.kinds.group_project_imported")("title", inboxValues({ count: "3" }))).toBe("Você entrou em 3 projetos importados");
    expect(SQL).toContain("'group_project_imported'");
  });

  it("arquivos de importação esquecidos (reserva sem confirmar por mais de 24 h) saem do Storage", async () => {
    const remove = vi.fn().mockResolvedValue({ error: null });
    const adminRpc = vi.fn(async (name: string) => (name === "group_project_import_orphans" ? { data: ["a/plan-imports/1.xlsx", "a/plan-imports/2.csv"], error: null } : { data: 2, error: null }));
    const admin = { rpc: adminRpc, storage: { from: () => ({ remove }) } } as never;
    expect(await cleanupPlanImportOrphans(admin)).toEqual({ plan_import_orphans_deleted: 2, plan_import_orphans_failed: 0 });
    expect(remove).toHaveBeenCalledWith(["a/plan-imports/1.xlsx", "a/plan-imports/2.csv"]);
    expect(adminRpc).toHaveBeenCalledWith("group_project_import_orphans_purge", { p_paths: ["a/plan-imports/1.xlsx", "a/plan-imports/2.csv"] });
    const before = { rpc: async () => ({ data: null, error: { code: "PGRST202", message: "missing" } }), storage: { from: () => ({ remove }) } } as never;
    expect(await cleanupPlanImportOrphans(before)).toEqual({ plan_import_orphans_skipped: "not_migrated" });
    const failing = { rpc: async () => ({ data: ["x"], error: null }), storage: { from: () => ({ remove: async () => ({ error: { message: "x" } }) }) } } as never;
    expect(await cleanupPlanImportOrphans(failing)).toEqual({ plan_import_orphans_deleted: 0, plan_import_orphans_failed: 1 });
  });
});
