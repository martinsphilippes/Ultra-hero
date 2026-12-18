// Leitura de planilha (.xlsx e .csv) para as importações (0152: plano de projetos). O .xlsx é um zip de XML
// (SpreadsheetML): o fflate abre o zip e expressões regulares leem as células. Sem biblioteca de planilha (as conhecidas
// trazem vulnerabilidade ou dependência pesada; ver docs/decisions/importacao-plano.md). Lógica pura: roda no navegador,
// no servidor (a ação confere de novo o arquivo guardado) e nos testes.
//
// Limites contra arquivo malicioso: cada parte do zip abre só até o tamanho que declara (o fflate não cresce o buffer) e
// o filtro recusa parte acima de 32 MB ou soma acima de 64 MB; por aba, no máximo 5.000 linhas com conteúdo, 100 colunas
// e a linha 100.000 da planilha.

import { unzipSync } from "fflate";
import { parseCsvRecords } from "@/lib/platform-calendar/import";

export type Cell = string | number | boolean | null;
export type Sheet = {
  name: string;
  hidden: boolean;
  /** Linhas na numeração da planilha: rows[0] é a linha 1 (linhas vazias ficam como []). */
  rows: Cell[][];
  /** A aba passou dos limites e foi lida só em parte. */
  truncated: boolean;
};
export type Workbook = { kind: "xlsx" | "csv"; sheets: Sheet[] };
export type ReadError = "invalid_file" | "unsupported" | "too_large" | "empty";
export type ReadResult = { ok: true; workbook: Workbook } | { ok: false; error: ReadError };

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const CSV_MIME = "text/csv";
export const SHEET_MAX_ROWS = 5000;
export const SHEET_MAX_COLS = 100;
export const SHEET_MAX_ROW_NUMBER = 100_000;
const ENTRY_MAX_BYTES = 32 * 1024 * 1024;
const TOTAL_MAX_BYTES = 64 * 1024 * 1024;

class TooLarge extends Error {}

/** Planilha pelo conteúdo: zip (PK) é .xlsx; o .xls antigo (OLE) não é aceito; o resto é texto (CSV). */
export function sniffSpreadsheet(bytes: Uint8Array): "xlsx" | "xls" | "csv" {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06)) return "xlsx";
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return "xls";
  return "csv";
}

export function readSpreadsheet(bytes: Uint8Array, fileName = ""): ReadResult {
  if (bytes.length === 0) return { ok: false, error: "empty" };
  const kind = sniffSpreadsheet(bytes);
  if (kind === "xls") return { ok: false, error: "unsupported" };
  if (kind === "csv") {
    const sheet = csvSheet(decodeText(bytes), fileName);
    return hasContent(sheet) ? { ok: true, workbook: { kind: "csv", sheets: [sheet] } } : { ok: false, error: "empty" };
  }
  try {
    return readXlsx(bytes);
  } catch (e) {
    return { ok: false, error: e instanceof TooLarge ? "too_large" : "invalid_file" };
  }
}

// ---------------------------------------------------------------------------------------------------------------- texto (CSV)
/** Bytes → texto: UTF-16 com BOM, UTF-8 (com ou sem BOM) e, se não for UTF-8 válido, Windows-1252 (CSV do Excel antigo). */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return new TextDecoder("utf-16le").decode(swapped);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function csvSheet(text: string, fileName: string): Sheet {
  const records = parseCsvRecords(text, { keepEmpty: true, tabs: true });
  const rows: Cell[][] = [];
  let filled = 0;
  let truncated = false;
  for (const rec of records) {
    if (rows.length >= SHEET_MAX_ROW_NUMBER) {
      truncated = true;
      break;
    }
    const cells = rec.slice(0, SHEET_MAX_COLS).map((v) => (v.trim() === "" ? null : v));
    if (rec.length > SHEET_MAX_COLS) truncated = true;
    const empty = cells.every((c) => c === null);
    if (!empty && filled >= SHEET_MAX_ROWS) {
      truncated = true;
      break;
    }
    rows.push(empty ? [] : cells);
    if (!empty) filled += 1;
  }
  return { name: fileName.replace(/\.[^.]+$/, "").slice(0, 120) || "CSV", hidden: false, rows, truncated };
}

function hasContent(sheet: Sheet): boolean {
  return sheet.rows.some((r) => r.some((c) => c !== null && c !== ""));
}

// -------------------------------------------------------------------------------------------------------------------- XML
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Entidades do XML e o escape do Excel para caracteres de controle (_x000D_; "_x005F_" é o próprio sublinhado). */
export function decodeXml(s: string): string {
  if (!s.includes("&") && !s.includes("_x")) return s;
  return s
    .replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
      if (e[0] !== "#") return ENTITIES[e] ?? m;
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

const ATTR = new Map<string, RegExp>();
/** Atributo de uma tag (aceita prefixo de namespace, ex.: r:id). */
function attr(attrs: string, name: string): string | null {
  let re = ATTR.get(name);
  if (!re) {
    re = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
    ATTR.set(name, re);
  }
  const m = re.exec(attrs);
  return m ? decodeXml(m[1] ?? m[2] ?? "") : null;
}

const tag = (name: string) => `<(?:[\\w.-]+:)?${name}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${name}>)`;
const RE_SI = new RegExp(tag("si"), "g");
const RE_T = new RegExp(tag("t"), "g");
const RE_RPH = new RegExp(tag("rPh"), "g");
const RE_ROW = new RegExp(tag("row"), "g");
const RE_C = new RegExp(tag("c"), "g");
const RE_V = new RegExp(tag("v"));
const RE_IS = new RegExp(tag("is"));
const RE_SHEETDATA = new RegExp(tag("sheetData"));
const RE_CELLXFS = new RegExp(tag("cellXfs"));
const RE_XF = /<(?:[\w.-]+:)?xf\b([^>]*?)\/?>/g;
const RE_NUMFMT = /<(?:[\w.-]+:)?numFmt\b([^>]*?)\/?>/g;
const RE_SHEET = /<(?:[\w.-]+:)?sheet\b([^>]*?)\/?>/g;
const RE_REL = /<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?>/g;

/** Texto de <si> ou <is>: junta os <t> (também os de cada trecho formatado) e ignora a fonética (<rPh>). */
function richText(xml: string): string {
  let out = "";
  for (const m of xml.replace(RE_RPH, "").matchAll(RE_T)) out += decodeXml(m[2] ?? "");
  return out;
}

/** "B12" → coluna 1 (A = 0); null se não for referência de célula. */
export function columnIndex(ref: string): number | null {
  const m = /^\$?([A-Za-z]{1,3})\$?\d*$/.exec(ref.trim());
  if (!m) return null;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Formato numérico de data (os embutidos do Excel e os personalizados com dia ou ano; hora sozinha não é data). */
export function isDateFormat(id: number, code?: string | null): boolean {
  if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 31) || id === 36 || (id >= 50 && id <= 58)) return true;
  if (!code) return false;
  const bare = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "").replace(/_./g, "");
  return /[dy]/i.test(bare) || (/m/i.test(bare) && !/[hs0#?]/i.test(bare));
}

/** Número de série do Excel → "AAAA-MM-DD" (ou "AAAA-MM-DDTHH:MM" com hora). Sistema 1900 com o 29/02/1900 que não
 *  existiu (herança do Lotus) ou 1904 (Mac antigo). Fora do intervalo do Excel → null. */
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const days = Math.floor(serial);
  const seconds = Math.round((serial - days) * 86_400);
  const base = date1904 ? Date.UTC(1904, 0, 1) : days < 61 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const d = new Date(base + days * 86_400_000 + seconds * 1000);
  const iso = d.toISOString();
  return seconds === 0 || seconds === 86_400 ? iso.slice(0, 10) : iso.slice(0, 16);
}

function dateStyles(xml: string | null): boolean[] {
  if (!xml) return [];
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(RE_NUMFMT)) {
    const id = Number(attr(m[1], "numFmtId"));
    const code = attr(m[1], "formatCode");
    if (Number.isInteger(id) && code !== null) custom.set(id, code);
  }
  const xfs = RE_CELLXFS.exec(xml)?.[2] ?? "";
  const out: boolean[] = [];
  for (const m of xfs.matchAll(RE_XF)) {
    const id = Number(attr(m[1], "numFmtId") ?? "0");
    out.push(Number.isInteger(id) && isDateFormat(id, custom.get(id)));
  }
  return out;
}

const textCell = (s: string): Cell => (s.trim() === "" ? null : s);

function cellValue(attrs: string, inner: string, strings: string[], dates: boolean[], date1904: boolean): Cell {
  const t = attr(attrs, "t") ?? "n";
  if (t === "inlineStr") {
    const is = RE_IS.exec(inner)?.[2];
    return textCell(is ? richText(is) : "");
  }
  const v = RE_V.exec(inner)?.[2];
  if (v === undefined) return null;
  const raw = decodeXml(v);
  if (t === "s") {
    const i = Number(raw);
    return Number.isInteger(i) && i >= 0 && i < strings.length ? textCell(strings[i]) : null;
  }
  if (t === "str" || t === "d") return textCell(raw);
  if (t === "b") return raw === "1" || raw.toLowerCase() === "true";
  if (t === "e") return null;
  if (raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return textCell(raw);
  const s = Number(attr(attrs, "s") ?? "0");
  return dates[s] === true ? (excelSerialToIso(n, date1904) ?? n) : n;
}

function parseSheetXml(xml: string, strings: string[], dates: boolean[], date1904: boolean): { rows: Cell[][]; truncated: boolean } {
  const data = RE_SHEETDATA.exec(xml)?.[2] ?? "";
  const rows: Cell[][] = [];
  let next = 1;
  let filled = 0;
  let truncated = false;
  for (const m of data.matchAll(RE_ROW)) {
    const declared = Number(attr(m[1], "r"));
    const r = Number.isInteger(declared) && declared >= next ? declared : next;
    next = r + 1;
    if (r > SHEET_MAX_ROW_NUMBER) {
      truncated = true;
      break;
    }
    const cells: Cell[] = [];
    let col = 0;
    let any = false;
    for (const c of (m[2] ?? "").matchAll(RE_C)) {
      const ref = attr(c[1], "r");
      const at = ref !== null ? (columnIndex(ref) ?? col) : col;
      col = at + 1;
      if (at >= SHEET_MAX_COLS) {
        truncated = true;
        continue;
      }
      const value = cellValue(c[1], c[2] ?? "", strings, dates, date1904);
      if (value === null) continue;
      cells[at] = value;
      any = true;
    }
    if (!any) continue;
    if (filled >= SHEET_MAX_ROWS) {
      truncated = true;
      break;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = null;
    rows[r - 1] = cells;
    filled += 1;
  }
  for (let i = 0; i < rows.length; i++) if (rows[i] === undefined) rows[i] = [];
  return { rows, truncated };
}

// ------------------------------------------------------------------------------------------------------------------- .xlsx
/** Abre só as partes pedidas; o orçamento (bytes descomprimidos) vale para todas as passadas do mesmo arquivo. */
function unzip(bytes: Uint8Array, wanted: (name: string) => boolean, budget: { used: number }): Record<string, Uint8Array> {
  return unzipSync(bytes, {
    filter(file) {
      if (!wanted(file.name)) return false;
      if (file.originalSize > ENTRY_MAX_BYTES) throw new TooLarge();
      budget.used += file.originalSize;
      if (budget.used > TOTAL_MAX_BYTES) throw new TooLarge();
      return true;
    },
  });
}

const utf8 = (b: Uint8Array | undefined): string | null => (b ? new TextDecoder("utf-8").decode(b) : null);

/** Caminho de uma parte a partir do alvo da relação (relativo à pasta de quem aponta, ou absoluto com "/"). */
function resolveTarget(baseDir: string, target: string): string {
  const parts = (target.startsWith("/") ? target.slice(1) : `${baseDir}/${target}`).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

function relationships(xml: string | null, baseDir: string): Map<string, { target: string; type: string }> {
  const out = new Map<string, { target: string; type: string }>();
  for (const m of (xml ?? "").matchAll(RE_REL)) {
    const id = attr(m[1], "Id");
    const target = attr(m[1], "Target");
    if (id && target && attr(m[1], "TargetMode") !== "External") out.set(id, { target: resolveTarget(baseDir, target), type: attr(m[1], "Type") ?? "" });
  }
  return out;
}

function readXlsx(bytes: Uint8Array): ReadResult {
  const budget = { used: 0 };
  // 1ª passada: onde está o livro (o padrão é xl/workbook.xml); o .ods também é zip, mas com "mimetype" e sem relações
  const root = unzip(bytes, (n) => n === "_rels/.rels" || n === "mimetype", budget);
  if (!root["_rels/.rels"]) return { ok: false, error: root.mimetype ? "unsupported" : "invalid_file" };
  const rootRels = relationships(utf8(root["_rels/.rels"]), "");
  const officeDoc = [...rootRels.values()].find((r) => r.type.endsWith("/officeDocument"))?.target ?? "xl/workbook.xml";
  const dir = officeDoc.includes("/") ? officeDoc.slice(0, officeDoc.lastIndexOf("/")) : "";
  const relsPath = `${dir ? `${dir}/` : ""}_rels/${officeDoc.slice(officeDoc.lastIndexOf("/") + 1)}.rels`;
  // 2ª passada: o livro (abas, sistema de datas) e as relações dele
  const head = unzip(bytes, (n) => n === officeDoc || n === relsPath, budget);
  const workbookXml = utf8(head[officeDoc]);
  if (!workbookXml) return { ok: false, error: "invalid_file" };
  const rels = relationships(utf8(head[relsPath]), dir);

  const sheetsMeta: Array<{ name: string; hidden: boolean; path: string }> = [];
  for (const m of workbookXml.matchAll(RE_SHEET)) {
    const name = attr(m[1], "name") ?? "";
    const rel = rels.get(attr(m[1], "id") ?? "");
    if (rel) sheetsMeta.push({ name: name.slice(0, 120), hidden: (attr(m[1], "state") ?? "visible") !== "visible", path: rel.target });
  }
  if (sheetsMeta.length === 0) return { ok: false, error: "invalid_file" };
  const sharedPath = [...rels.values()].find((r) => r.type.endsWith("/sharedStrings"))?.target ?? `${dir}/sharedStrings.xml`;
  const stylesPath = [...rels.values()].find((r) => r.type.endsWith("/styles"))?.target ?? `${dir}/styles.xml`;
  const wanted = new Set([sharedPath, stylesPath, ...sheetsMeta.map((s) => s.path)]);

  // 3ª passada: as abas, os textos compartilhados e os estilos (para reconhecer as datas)
  const parts = unzip(bytes, (n) => wanted.has(n), budget);
  const strings: string[] = [];
  for (const m of (utf8(parts[sharedPath]) ?? "").matchAll(RE_SI)) strings.push(richText(m[2] ?? ""));
  const dates = dateStyles(utf8(parts[stylesPath]));
  const date1904 = /<(?:[\w.-]+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/.test(workbookXml);

  const sheets: Sheet[] = sheetsMeta.map((meta) => {
    const xml = utf8(parts[meta.path]);
    const { rows, truncated } = xml ? parseSheetXml(xml, strings, dates, date1904) : { rows: [], truncated: false };
    return { name: meta.name, hidden: meta.hidden, rows, truncated };
  });
  if (!sheets.some(hasContent)) return { ok: false, error: "empty" };
  return { ok: true, workbook: { kind: "xlsx", sheets } };
}

/** Texto da célula para mostrar e comparar (número sem notação estranha; verdadeiro/falso como 1/0 não: "TRUE"/"FALSE"). */
export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return Number.isInteger(cell) ? String(cell) : String(Math.round(cell * 1e10) / 1e10);
  if (typeof cell === "boolean") return cell ? "TRUE" : "FALSE";
  return cell;
}
