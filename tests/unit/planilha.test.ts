import { readFileSync } from "node:fs";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseCsvRecords } from "@/lib/platform-calendar/import";
import {
  SHEET_MAX_COLS,
  SHEET_MAX_ROWS,
  cellText,
  columnIndex,
  decodeText,
  decodeXml,
  excelSerialToIso,
  isDateFormat,
  readSpreadsheet,
  sniffSpreadsheet,
} from "@/lib/spreadsheet/read";
import { buildCsv, buildXlsx, columnName, safeSheetName, xmlText } from "@/lib/spreadsheet/write";

// Leitura e escrita de planilhas (0152: importação do Plano de projetos). O leitor é nosso (zip do fflate + XML), então
// os testes passam por arquivos de verdade: gerados pelo openpyxl e salvos pelo LibreOffice (tests/fixtures/planilhas,
// refeitos com gerar.py), CSV do Excel em várias codificações e os limites contra arquivo grande demais.

const fixture = (name: string) => new Uint8Array(readFileSync(path.join(process.cwd(), "tests", "fixtures", "planilhas", name)));
const bytes = (text: string) => new TextEncoder().encode(text);
function read(data: Uint8Array, name = "planilha.xlsx") {
  const r = readSpreadsheet(data, name);
  if (!r.ok) throw new Error(`não leu: ${r.error}`);
  return r.workbook;
}

const PLANO_ROWS = [
  ["Plano de projetos Groscove"],
  [],
  ["Nº", "Projeto", "Prioridade", "Nota", "Responsável", "Prazo", "Valor (R$)", "Situação"],
  [1, "Ação & Reação <Fase 1>", "Urgente", 4.17, "Ana Souza", "2027-03-31", 15000.5, "Em andamento"],
  [2, "Linha com\nquebra", "Alta", 3, "bia@groscove.test", "2027-12-01", "R$ 2.500,00", "Pausado"],
  [null, "Sem número", "estrutural"],
];

describe("planilhas de verdade (.xlsx)", () => {
  it("openpyxl: título antes do cabeçalho, datas, números, quebra de linha e aba oculta", () => {
    const wb = read(fixture("openpyxl-plano.xlsx"));
    expect(wb.kind).toBe("xlsx");
    expect(wb.sheets.map((s) => [s.name, s.hidden])).toEqual([
      ["Plano 2027", false],
      ["Rascunho", true],
    ]);
    const rows = wb.sheets[0].rows;
    expect(rows.slice(0, 6)).toEqual(PLANO_ROWS);
    // fórmula sem valor guardado (o openpyxl não calcula): a célula fica vazia, não vira "=SUM(...)"
    expect(rows[6]).toEqual([null, "Total"]);
    expect(wb.sheets[0].truncated).toBe(false);
  });

  it("LibreOffice: textos compartilhados e a fórmula com o valor já calculado", () => {
    const wb = read(fixture("libreoffice-plano.xlsx"));
    expect(wb.sheets[0].rows.slice(0, 6)).toEqual(PLANO_ROWS);
    expect(wb.sheets[0].rows[6]).toEqual([null, "Total", null, null, null, null, 15000.5]);
    expect(wb.sheets[1]).toMatchObject({ name: "Rascunho", hidden: true });
  });

  it("datas no sistema de 1904 (Excel antigo do Mac) saem no mesmo dia", () => {
    const wb = read(fixture("plano-1904.xlsx"));
    expect(wb.sheets[0].rows[3][5]).toBe("2027-03-31");
    expect(wb.sheets[0].rows[4][5]).toBe("2027-12-01");
  });

  it("o que nós geramos volta igual: texto com &<>\", espaços, quebra, _x0041_ literal e caractere de controle", () => {
    const tricky = ["  espaço nas pontas  ", 'aspas "duplas" & <tags>', "linha 1\nlinha 2", "_x0041_ literal", "bip\u0007", "😀 emoji"];
    const data = buildXlsx([
      { name: "Projetos", rows: [["Projeto", "Valor"], ...tricky.map((t, i) => [t, i + 0.5])], header: true, widths: [30, 10], lists: { 1: ["a", "b"] } },
      { name: "Outra", rows: [["x"]] },
    ]);
    const wb = read(data);
    expect(wb.sheets.map((s) => s.name)).toEqual(["Projetos", "Outra"]);
    expect(wb.sheets[0].rows.slice(1).map((r) => r[0])).toEqual(tricky);
    expect(wb.sheets[0].rows.slice(1).map((r) => r[1])).toEqual(tricky.map((_, i) => i + 0.5));
  });

  it("o mesmo conteúdo gera o mesmo arquivo (data fixa no zip)", () => {
    const spec = [{ name: "A", rows: [["1"]] }];
    expect(Buffer.from(buildXlsx(spec)).equals(Buffer.from(buildXlsx(spec)))).toBe(true);
  });

  it("recusa o que não é .xlsx: .xls antigo, .ods, zip qualquer, vazio", () => {
    const xls = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    expect(sniffSpreadsheet(xls)).toBe("xls");
    expect(readSpreadsheet(xls, "a.xls")).toEqual({ ok: false, error: "unsupported" });
    const ods = zipSync({ mimetype: strToU8("application/vnd.oasis.opendocument.spreadsheet"), "content.xml": strToU8("<x/>") });
    expect(readSpreadsheet(ods, "a.ods")).toEqual({ ok: false, error: "unsupported" });
    expect(readSpreadsheet(zipSync({ "a.txt": strToU8("oi") }), "a.zip")).toEqual({ ok: false, error: "invalid_file" });
    expect(readSpreadsheet(new Uint8Array(), "a.xlsx")).toEqual({ ok: false, error: "empty" });
    expect(readSpreadsheet(buildXlsx([{ name: "A", rows: [] }]), "a.xlsx")).toEqual({ ok: false, error: "empty" });
    // zip cortado no meio
    const cut = buildXlsx([{ name: "A", rows: [["x"]] }]).slice(0, 200);
    expect(readSpreadsheet(cut, "a.xlsx").ok).toBe(false);
  });

  it("arquivo que abre grande demais (bomba de zip) para antes de ocupar a memória", () => {
    const huge = new Uint8Array(33 * 1024 * 1024).fill(0x20);
    const bomb = zipSync({
      "_rels/.rels": strToU8('<Relationships><Relationship Id="r1" Type="x/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="A" r:id="rId1"/></sheets></workbook>'),
      "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
      "xl/worksheets/sheet1.xml": huge,
    });
    expect(bomb.length).toBeLessThan(200_000);
    expect(readSpreadsheet(bomb, "a.xlsx")).toEqual({ ok: false, error: "too_large" });
  });

  it("aba grande demais é lida até o limite e marcada", () => {
    const many = Array.from({ length: SHEET_MAX_ROWS + 10 }, (_, i) => [`p${i}`]);
    const wide = [Array.from({ length: SHEET_MAX_COLS + 5 }, (_, i) => `c${i}`)];
    const wb = read(buildXlsx([{ name: "Muitas", rows: many }, { name: "Largas", rows: wide }]));
    expect(wb.sheets[0].truncated).toBe(true);
    expect(wb.sheets[0].rows.length).toBe(SHEET_MAX_ROWS);
    expect(wb.sheets[1].truncated).toBe(true);
    expect(wb.sheets[1].rows[0].length).toBe(SHEET_MAX_COLS);
  });

  it("linhas vazias no meio continuam no lugar (a linha 5 da planilha é rows[4])", () => {
    const wb = read(buildXlsx([{ name: "A", rows: [["cab"], [], [], [null, "x"]] }]));
    expect(wb.sheets[0].rows).toEqual([["cab"], [], [], [null, "x"]]);
  });
});

describe("CSV", () => {
  it("UTF-8 com BOM, ponto e vírgula, aspas e quebra dentro da célula; linhas em branco ficam no lugar", () => {
    const wb = read(bytes('\uFEFFNº;Projeto;Valor\r\n1;"Ação; com ""aspas""";"1.234,56"\r\n\r\n2;"duas\nlinhas";\r\n'), "plano.csv");
    expect(wb.kind).toBe("csv");
    expect(wb.sheets[0].name).toBe("plano");
    expect(wb.sheets[0].rows).toEqual([["Nº", "Projeto", "Valor"], ["1", 'Ação; com "aspas"', "1.234,56"], [], ["2", "duas\nlinhas", null]]);
  });

  it("CSV antigo do Excel (Windows-1252) e UTF-16 com tabulação", () => {
    const cp1252 = new Uint8Array([0x41, 0xe7, 0xe3, 0x6f, 0x3b, 0x4e, 0xba, 0x0d, 0x0a, 0x78, 0x3b, 0x31]);
    expect(read(cp1252, "a.csv").sheets[0].rows).toEqual([["Ação", "Nº"], ["x", "1"]]);
    const text = "Projeto\tPrioridade\r\nAção\tUrgente\r\n";
    const le = new Uint8Array(2 + text.length * 2);
    le.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) le[2 + i * 2] = text.charCodeAt(i);
    expect(read(le, "a.csv").sheets[0].rows).toEqual([["Projeto", "Prioridade"], ["Ação", "Urgente"]]);
    const be = new Uint8Array(le.length);
    be.set([0xfe, 0xff]);
    for (let i = 0; i < text.length; i++) be[3 + i * 2] = text.charCodeAt(i);
    expect(decodeText(be)).toBe(text);
  });

  it("CSV vazio ou só com separadores", () => {
    expect(readSpreadsheet(bytes(";;;\r\n;;\r\n"), "a.csv")).toEqual({ ok: false, error: "empty" });
  });

  it("parseCsvRecords: as opções novas não mudam o que o calendário já usa", () => {
    const text = "a,b\n\n\"x\ny\",2\n";
    expect(parseCsvRecords(text)).toEqual([
      ["a", "b"],
      ["x\ny", "2"],
    ]);
    expect(parseCsvRecords(text, { keepEmpty: true })).toEqual([["a", "b"], [""], ["x\ny", "2"]]);
    expect(parseCsvRecords("a\tb\tc;d\n1\t2\t3;4", { tabs: true })).toEqual([
      ["a", "b", "c;d"],
      ["1", "2", "3;4"],
    ]);
    // sem tabs (o calendário), a tabulação é texto
    expect(parseCsvRecords("a\tb\tc;d\n1\t2\t3;4")).toEqual([
      ["a\tb\tc", "d"],
      ["1\t2\t3", "4"],
    ]);
  });
});

describe("peças do leitor", () => {
  it("valor da célula como texto", () => {
    expect(cellText(0.1 + 0.2)).toBe("0.3");
    expect(cellText(15000.5)).toBe("15000.5");
    expect(cellText(12)).toBe("12");
    expect(cellText(true)).toBe("TRUE");
    expect(cellText(null)).toBe("");
    expect(cellText(undefined)).toBe("");
  });

  it("número de série do Excel → data (1900 com o 29/02 do Lotus, e 1904)", () => {
    expect(excelSerialToIso(1)).toBe("1900-01-01");
    expect(excelSerialToIso(59)).toBe("1900-02-28");
    expect(excelSerialToIso(61)).toBe("1900-03-01");
    expect(excelSerialToIso(46_387)).toBe("2026-12-31");
    expect(excelSerialToIso(46_387.5)).toBe("2026-12-31T12:00");
    expect(excelSerialToIso(0, true)).toBeNull();
    expect(excelSerialToIso(1, true)).toBe("1904-01-02");
    expect(excelSerialToIso(44_925, true)).toBe(excelSerialToIso(44_925 + 1462));
    expect(excelSerialToIso(Number.NaN)).toBeNull();
    expect(excelSerialToIso(3_000_000)).toBeNull();
  });

  it("formato de data: embutidos e personalizados (hora sozinha e número não são data)", () => {
    expect(isDateFormat(14)).toBe(true);
    expect(isDateFormat(22)).toBe(true);
    expect(isDateFormat(0)).toBe(false);
    expect(isDateFormat(2)).toBe(false);
    expect(isDateFormat(164, "dd/mm/yyyy")).toBe(true);
    expect(isDateFormat(165, "mmm-yy")).toBe(true);
    expect(isDateFormat(166, "[$-416]d \\de mmmm \\de yyyy")).toBe(true);
    expect(isDateFormat(167, "hh:mm")).toBe(false);
    expect(isDateFormat(168, "#,##0.00")).toBe(false);
    expect(isDateFormat(169, '"R$ "#,##0.00;[Red]"-R$ "#,##0.00')).toBe(false);
    expect(isDateFormat(170, '0.00" dias"')).toBe(false);
  });

  it("referência de célula e escapes do XML", () => {
    expect(columnIndex("A1")).toBe(0);
    expect(columnIndex("$AB$12")).toBe(27);
    expect(columnIndex("XFD1")).toBe(16_383);
    expect(columnIndex("1A")).toBeNull();
    expect(decodeXml("a &amp; b &lt;c&gt; &#233; &#x1F600; _x000D_ _x005F_x0041_")).toBe("a & b <c> é 😀 \r _x0041_");
  });
});

describe("escrita", () => {
  it("nome de coluna, nome de aba válido e único", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    const used = new Set<string>();
    expect(safeSheetName("Plano: 2027/[rascunho]?", used)).toBe("Plano 2027 rascunho");
    expect(safeSheetName("Plano 2027 rascunho", used)).not.toBe("Plano 2027 rascunho");
    expect(safeSheetName("x".repeat(40), used).length).toBeLessThanOrEqual(31);
    expect(safeSheetName("   ", new Set())).toBe("Planilha");
    expect(safeSheetName("'Plano'", new Set())).toBe("Plano");
  });

  it("texto seguro no XML", () => {
    expect(xmlText('a&b<c>"d"')).toBe("a&amp;b&lt;c&gt;&quot;d&quot;");
    expect(xmlText("_x0041_")).toBe("_x005F_x0041_");
    expect(xmlText("\u0001")).toBe("_x0001_");
    expect(decodeXml(xmlText('_x0041_ & "\u0002"'))).toBe('_x0041_ & "\u0002"');
  });

  it("CSV com BOM, CRLF, aspas só onde precisa e o separador pedido", () => {
    expect(buildCsv([["Nº", "Projeto"], [1, 'Ação; "a"'], [null, " x "]], ";")).toBe('\uFEFFNº;Projeto\r\n1;"Ação; ""a"""\r\n;" x "\r\n');
    expect(buildCsv([["a,b", "c"]], ",")).toBe('\uFEFF"a,b",c\r\n');
    // volta igual pelo leitor
    const back = read(bytes(buildCsv([["Projeto", "Valor"], ["Ação, \"já\"", "1.234,56"]], ";")), "x.csv");
    expect(back.sheets[0].rows).toEqual([["Projeto", "Valor"], ['Ação, "já"', "1.234,56"]]);
  });
});
