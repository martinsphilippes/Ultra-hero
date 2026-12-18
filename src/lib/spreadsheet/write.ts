// Planilha para baixar (0152: modelo da importação do plano). Gera um .xlsx mínimo e válido (Excel, LibreOffice e Google
// Planilhas abrem) com texto direto nas células, cabeçalho em negrito e congelado, larguras e listas de opções; e o CSV
// equivalente (com BOM, para o Excel reconhecer os acentos). Lógica pura, sem biblioteca de planilha (só o zip do fflate).

import { strToU8, zipSync } from "fflate";

export type SheetCell = string | number | null;
export type SheetSpec = {
  /** Nome da aba (até 31 caracteres; o Excel não aceita [ ] : * ? / \). */
  name: string;
  rows: SheetCell[][];
  /** Linha 1 em negrito e congelada (cabeçalho). */
  header?: boolean;
  /** Largura de cada coluna, em caracteres. */
  widths?: number[];
  /** Lista de opções por coluna (índice da coluna, a partir de 0), da linha 2 à 1000. */
  lists?: Record<number, string[]>;
  /** Quebra o texto nas células (aba de instruções). */
  wrap?: boolean;
};

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const LIST_LAST_ROW = 1000;

/** Texto seguro no XML: escapa & < > " e troca caracteres de controle pelo escape do Excel (_xHHHH_). */
export function xmlText(value: string): string {
  return value
    .replace(/_x([0-9A-Fa-f]{4})_/g, "_x005F_x$1_")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, (ch) => `_x${ch.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}_`);
}

/** Coluna 0 → "A", 26 → "AA". */
export function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function safeSheetName(name: string, used: Set<string>): string {
  // o Excel não aceita [ ] : * ? / \ nem apóstrofo nas pontas; até 31 caracteres
  const clean = name
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "")
    .trim();
  const base = (clean || "Planilha").slice(0, 31).trim();
  let candidate = base;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

function sheetXml(spec: SheetSpec): string {
  const style = (r: number) => (spec.header && r === 0 ? ' s="1"' : spec.wrap ? ' s="2"' : "");
  const rows = spec.rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          if (value === null || value === "") return "";
          const ref = `${columnName(c)}${r + 1}`;
          if (typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}"${style(r)}><v>${value}</v></c>`;
          const text = String(value);
          const space = text !== text.trim() || /\n/.test(text) ? ' xml:space="preserve"' : "";
          return `<c r="${ref}"${style(r)} t="inlineStr"><is><t${space}>${xmlText(text)}</t></is></c>`;
        })
        .join("");
      return cells ? `<row r="${r + 1}">${cells}</row>` : "";
    })
    .join("");
  const views = spec.header
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const cols = spec.widths?.length
    ? `<cols>${spec.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.min(120, w))}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const lists = Object.entries(spec.lists ?? {}).filter(([, options]) => options.length > 0);
  const validations = lists.length
    ? `<dataValidations count="${lists.length}">${lists
        .map(([col, options]) => {
          const letter = columnName(Number(col));
          // a lista literal do Excel: itens separados por vírgula, entre aspas, até 255 caracteres (sobrando, saem os últimos)
          const items = options.map((o) => o.replace(/[",]/g, " ").trim()).filter(Boolean);
          while (items.length > 1 && items.join(",").length > 255) items.pop();
          const formula = `"${items.join(",").slice(0, 255)}"`;
          return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorStyle="warning" sqref="${letter}2:${letter}${LIST_LAST_ROW}"><formula1>${xmlText(formula)}</formula1></dataValidation>`;
        })
        .join("")}</dataValidations>`
    : "";
  return `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${NS_R}">${views}${cols}<sheetData>${rows}</sheetData>${validations}</worksheet>`;
}

const STYLES =
  `${HEAD}<styleSheet xmlns="${NS}">` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** .xlsx com as abas pedidas (a primeira fica ativa). Data fixa no zip: o mesmo conteúdo gera o mesmo arquivo. */
export function buildXlsx(sheets: SheetSpec[]): Uint8Array {
  const used = new Set<string>();
  const list = sheets.length > 0 ? sheets : [{ name: "Planilha", rows: [] }];
  const names = list.map((s) => safeSheetName(s.name, used));
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
        "</Types>",
    ),
    "_rels/.rels": strToU8(`${HEAD}<Relationships xmlns="${NS_PKG}"><Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(
      `${HEAD}<workbook xmlns="${NS}" xmlns:r="${NS_R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
        names.map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        "</sheets></workbook>",
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `${HEAD}<Relationships xmlns="${NS_PKG}">` +
        list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${list.length + 1}" Type="${NS_R}/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/styles.xml": strToU8(STYLES),
  };
  list.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s));
  });
  return zipSync(files, { level: 6, mtime: new Date(Date.UTC(2026, 0, 1)) });
}

/** Texto que o Excel/Planilhas leriam como fórmula (=, +, -, @, tabulação, retorno) ganha um apóstrofo na frente. */
export function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/**
 * CSV com BOM e CRLF (o que o Excel espera). Separador ";" onde a vírgula é decimal (pt-BR, es) e "," no inglês.
 * safeText: texto escrito por pessoas (nomes) não vira fórmula ao abrir (injeção de fórmula em CSV); números seguem números.
 */
export function buildCsv(rows: SheetCell[][], separator: "," | ";", opts: { safeText?: boolean } = {}): string {
  const cell = (v: SheetCell) => {
    const raw = v === null ? "" : String(v);
    const s = opts.safeText && typeof v === "string" ? neutralizeFormula(raw) : raw;
    return /[",;\t\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(separator)).join("\r\n")}\r\n`;
}
