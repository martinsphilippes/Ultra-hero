// Importação do Plano de projetos (0152): planilha (.xlsx/.csv) → colunas → prévia → lote da RPC
// group_project_import_apply. Lógica pura, a mesma na tela (prévia) e na ação do servidor, que relê o arquivo guardado e
// monta o lote de novo (o navegador manda só as escolhas). O banco decide no fim: a prévia mostra o que ele vai fazer,
// salvo mudança no meio do caminho (outro gestor criou um projeto), e o resultado mostra o que de fato aconteceu.
//
// Regras (docs/decisions/importacao-plano.md):
//   • uma linha = um projeto, com as 30 microetapas do modelo padrão. Nada se repete: nome igual a projeto que já existe
//     (sem diferença de acento, maiúscula ou pontuação: a mesma chave do banco, group_project_name_key), nome repetido na
//     planilha e número já usado ficam de fora, cada um com o motivo;
//   • nome e prioridade são obrigatórios. Prioridade vazia usa a padrão escolhida na tela; valor que a tela não reconhece
//     (ex.: "Alta") a pessoa diz a qual dos 4 níveis corresponde;
//   • o que não dá para reconhecer (responsável fora da equipe, data ou valor ilegível, situação desconhecida) não derruba
//     a linha: o projeto entra sem o campo e o texto original vai para as Observações, com aviso na prévia;
//   • colunas sem campo próprio podem ir para as Observações ("Título: valor").

import { normalizeDate } from "@/lib/platform-calendar/import";
import { type Cell, type Sheet, cellText, excelSerialToIso } from "@/lib/spreadsheet/read";
import { PLAN_FIELDS, type PlanField, type Priority, type ProjectStatus } from "./format";

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 999;
/** Até que linha a tela procura o cabeçalho (título e linhas em branco antes dele são comuns). */
export const IMPORT_HEADER_SCAN = 20;
export const IMPORT_ACCEPT = ".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
const NAME_MAX = 120;
const CATEGORY_MAX = 80;
const LONG_TEXT_MAX = 1000;
const NOTES_MAX = 2000;
const SUPPORT_MAX = 10;

export const IMPORT_FIELDS = [
  "number",
  "name",
  "priority",
  "category",
  "score",
  "status",
  "objective",
  "owner",
  "support",
  "partner",
  "partner_owner",
  "due_on",
  "value",
  "notes",
  "plan_what",
  "plan_why",
  "plan_where",
  "plan_when",
  "plan_who",
  "plan_how",
  "plan_how_much",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** O que fazer com cada coluna: um campo do projeto, juntar às Observações ou não importar. */
export const COLUMN_TARGETS = [...IMPORT_FIELDS, "append", "ignore"] as const;
export type ColumnTarget = (typeof COLUMN_TARGETS)[number];
export function isColumnTarget(v: unknown): v is ColumnTarget {
  return typeof v === "string" && (COLUMN_TARGETS as readonly string[]).includes(v);
}
const PLAN_OF: Partial<Record<ImportField, PlanField>> = Object.fromEntries(PLAN_FIELDS.map((f) => [`plan_${f}`, f]));

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Erros próprios da importação e do projeto novo (o resto cai nos erros da Indústria). Busca por trecho da mensagem. */
export const PLAN_IMPORT_ERRORS = ["duplicate_name", "number_taken", "plan_full", "import_expired", "file_missing", "rate_limited", "invalid_file_type", "file_too_large"] as const;
export type PlanImportError = (typeof PLAN_IMPORT_ERRORS)[number];
export function planImportErrorCode(error: unknown): PlanImportError | null {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ((error as { message?: string } | null)?.message ?? "");
  return PLAN_IMPORT_ERRORS.find((c) => message.includes(c)) ?? null;
}

/** Tipo aceito pela extensão ou pelo que o navegador informou (o Windows manda CSV como "application/vnd.ms-excel"). */
export function importMime(fileName: string, browserType: string): "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" | "text/csv" | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "xlsx" || browserType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (ext === "csv" || browserType === "text/csv") return "text/csv";
  return null;
}

/** Resultado que o banco devolve por linha (group_project_import_apply). */
export type AppliedOutcome = "created" | "exists" | "repeated" | "number_taken" | "invalid";
export type AppliedRow = { row: number; outcome: AppliedOutcome; number: number | null; code: string | null };
export function parseAppliedRows(v: unknown): AppliedRow[] {
  return arr(v)
    .map(rec)
    .filter((r) => Number.isInteger(Number(r.row)) && ["created", "exists", "repeated", "number_taken", "invalid"].includes(String(r.outcome)))
    .map((r) => ({ row: Number(r.row), outcome: r.outcome as AppliedOutcome, number: Number.isInteger(Number(r.number)) && r.number !== null && r.number !== undefined ? Number(r.number) : null, code: typeof r.code === "string" ? r.code : null }));
}

// ------------------------------------------------------------------------------------------------------------------- texto
// letras que a decomposição Unicode não separa do acento, como o unaccent do banco as troca (Latin-1 e Latin Estendido-A)
const FOLD: Record<string, string> = {
  "©": "(C)", "®": "(R)", "¼": " 1/4", "½": " 1/2", "¾": " 3/4", Æ: "AE", Ð: "D", Ø: "O", Þ: "TH", ß: "ss", æ: "ae", ð: "d",
  ø: "o", þ: "th", Đ: "D", đ: "d", Ħ: "H", ħ: "h", ı: "i", Ĳ: "IJ", ĳ: "ij", ĸ: "q", Ŀ: "L", ŀ: "l", Ł: "L", ł: "l", ŉ: "'n",
  Ŋ: "N", ŋ: "n", Œ: "OE", œ: "oe", Ŧ: "T", ŧ: "t", ſ: "s", ẞ: "SS", "№": "No",
};
const FOLD_RE = new RegExp(`[${Object.keys(FOLD).join("")}]`, "g");

/** Tira os acentos como o unaccent do banco (public.f_unaccent). */
export function foldAccents(value: string): string {
  return value
    .replace(FOLD_RE, (ch) => FOLD[ch] ?? ch)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** A chave do nome, igual à do banco (group_project_name_key): sem acento, minúscula, o resto vira um espaço só. */
export function planNameKey(value: string): string {
  return foldAccents(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Uma linha só (nome, categoria): espaços e quebras viram um espaço. */
function oneLine(cell: Cell | undefined): string {
  return cellText(cell).replace(/\s+/g, " ").trim();
}

/** Texto longo (objetivo, observações, 5W2H): mantém as quebras de linha, limpa o resto. */
function longText(cell: Cell | undefined): string {
  return cellText(cell)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cut(text: string, max: number): { text: string; cut: boolean } {
  return text.length <= max ? { text, cut: false } : { text: `${text.slice(0, max - 1).trimEnd()}…`, cut: true };
}

// --------------------------------------------------------------------------------------------------------------- cabeçalhos
// cabeçalhos reconhecidos (pt, en, es), já na chave normalizada; inclui os do modelo para baixar nos três idiomas
const HEADER_SYNONYMS: Record<ImportField, string[]> = {
  number: ["n", "no", "nr", "nro", "num", "numero", "number", "ordem", "order", "orden", "id", "n do projeto", "no do projeto", "numero do projeto", "project number", "project no", "numero de proyecto", "numero del proyecto", "n de proyecto"],
  name: ["projeto", "projetos", "nome", "nome do projeto", "project", "projects", "project name", "name", "proyecto", "proyectos", "nombre", "nombre del proyecto", "titulo", "title", "iniciativa", "initiative"],
  priority: ["prioridade", "priority", "prioridad", "nivel de prioridade", "priority level", "nivel de prioridad"],
  category: ["categoria", "category", "area", "tipo", "type", "frente", "segmento", "segment"],
  score: ["nota", "score", "pontuacao", "puntuacion", "puntaje", "rating", "nota final"],
  status: ["situacao", "status", "estado", "andamento", "situacion", "situacao do projeto", "project status", "estado del proyecto"],
  objective: ["objetivo", "objetivos", "objective", "objectives", "goal", "goals", "objetivo do projeto", "project objective", "objetivo del proyecto"],
  owner: ["responsavel", "responsaveis", "responsavel groscove", "responsavel da groscove", "responsavel na groscove", "nome do responsavel", "owner", "project owner", "owner groscove", "groscove owner", "responsible", "lead", "responsable", "responsable groscove", "responsable de groscove", "dono", "lider"],
  support: ["apoio", "support", "apoyo", "equipe de apoio", "support team", "equipo de apoyo", "colaboradores"],
  partner: ["organizacao parceira", "parceira", "parceiro", "parceiros", "empresa parceira", "partner", "partners", "partner organization", "partner organisation", "organizacion socia", "socio", "socia", "empresa socia"],
  partner_owner: ["responsavel da parceira", "responsavel parceira", "responsavel do parceiro", "responsavel da organizacao parceira", "partner owner", "partner lead", "partner organization owner", "responsable del socio", "responsable socio", "responsable de la organizacion socia", "responsable de la socia"],
  due_on: ["prazo", "prazo final", "data limite", "vencimento", "data de entrega", "deadline", "due date", "due", "plazo", "fecha limite", "fecha de entrega"],
  value: ["valor", "valor r", "valor rs", "valor brl", "valor reais", "valor em reais", "value brl", "value r", "value in brl", "valor total", "valor do projeto", "value", "project value", "amount", "budget", "orcamento", "monto", "presupuesto", "valor del proyecto", "importe"],
  notes: ["observacoes", "observacao", "obs", "notas", "notes", "note", "comentarios", "comentario", "comments", "anotacoes", "observaciones", "observacion"],
  plan_what: ["o que", "what", "que", "o que sera feito", "what will be done", "que se hara"],
  plan_why: ["por que", "porque", "why"],
  plan_where: ["onde", "where", "donde"],
  plan_when: ["quando", "when", "cuando"],
  plan_who: ["quem", "who", "quien"],
  plan_how: ["como", "how"],
  plan_how_much: ["quanto", "quanto custa", "how much", "cuanto", "cuanto cuesta"],
};
const SYNONYM_FIELD = new Map<string, ImportField>();
for (const field of IMPORT_FIELDS) for (const s of HEADER_SYNONYMS[field]) if (!SYNONYM_FIELD.has(s)) SYNONYM_FIELD.set(s, field);

// palavras que decidem a coluna quando o cabeçalho não é um dos conhecidos ("Nome do responsável", "Prazo de entrega");
// a ordem importa: o mais específico primeiro, o nome do projeto por último
const OWNER_WORD = /\b(responsavel|responsaveis|responsable|responsables|owner|lider|dono)\b/;
const PARTNER_WORD = /\b(parceir\w*|partner\w*|socio\w*|socia\w*)\b/;
const KEYWORDS: Array<[ImportField, RegExp]> = [
  ["support", /\b(apoio|support|apoyo)\b/],
  ["owner", OWNER_WORD],
  ["partner", PARTNER_WORD],
  ["due_on", /\b(prazo|prazos|deadline|vencimento|plazo|due)\b/],
  ["value", /\b(valor|valores|value|orcamento|budget|presupuesto|monto|amount|importe)\b/],
  ["priority", /\b(prioridade|priority|prioridad)\b/],
  ["status", /\b(situacao|status|estado|andamento|situacion)\b/],
  ["score", /\b(nota|score|pontuacao|puntuacion|puntaje)\b/],
  ["category", /\b(categoria|category|categorias|area)\b/],
  ["objective", /\b(objetivo|objetivos|objective|objectives)\b/],
  ["notes", /\b(observac\w*|obs|notas|notes|comentario\w*|comments|anotac\w*)\b/],
  ["number", /\b(numero|number|num|nro)\b/],
  ["name", /\b(projeto|projetos|project|projects|proyecto|proyectos|nome|name|nombre|titulo|title)\b/],
];

/** Campo pelo cabeçalho: exato (lista acima e "Responsável <parceira>") ou pela palavra que decide; null se nenhum. */
export function headerField(header: string, partnerNames: readonly string[] = []): { field: ImportField; exact: boolean } | null {
  const raw = header.trim();
  if (raw === "#") return { field: "number", exact: true };
  const key = planNameKey(raw);
  if (!key) return null;
  const exact = SYNONYM_FIELD.get(key);
  if (exact) return { field: exact, exact: true };
  const partnerKeys = partnerNames.map(planNameKey).filter(Boolean);
  const mentionsPartner = PARTNER_WORD.test(key) || partnerKeys.some((p) => ` ${key} `.includes(` ${p} `));
  if (OWNER_WORD.test(key) && mentionsPartner) return { field: "partner_owner", exact: partnerKeys.some((p) => key === `responsavel ${p}` || key === `responsable ${p}` || key === `owner ${p}` || key === `${p} owner`) };
  for (const [field, re] of KEYWORDS) if (re.test(key)) return { field, exact: false };
  return null;
}

/** Sugestão de colunas: cada campo numa coluna só (o cabeçalho exato ganha da palavra-chave; depois, o primeiro). */
export function suggestMapping(headers: readonly string[], partnerNames: readonly string[] = []): ColumnTarget[] {
  const found = headers.map((h) => headerField(h, partnerNames));
  const out: ColumnTarget[] = headers.map(() => "ignore");
  const used = new Set<ImportField>();
  for (const pass of [true, false]) {
    found.forEach((f, i) => {
      if (!f || f.exact !== pass || used.has(f.field) || out[i] !== "ignore") return;
      out[i] = f.field;
      used.add(f.field);
    });
  }
  return out;
}

/** Linha do cabeçalho (1 = primeira): a de mais cabeçalhos conhecidos entre as primeiras 20; sem nenhum, a primeira
 *  linha com duas ou mais células preenchidas. */
export function detectHeaderRow(sheet: Sheet, partnerNames: readonly string[] = []): number {
  const limit = Math.min(sheet.rows.length, IMPORT_HEADER_SCAN);
  let best = -1;
  let bestScore = 0;
  let firstFilled = -1;
  for (let i = 0; i < limit; i++) {
    const texts = (sheet.rows[i] ?? []).map((c) => oneLine(c)).filter(Boolean);
    if (texts.length === 0) continue;
    if (firstFilled < 0 && texts.length >= 2) firstFilled = i;
    const known = new Set(texts.map((t) => headerField(t, partnerNames)?.field).filter(Boolean)).size;
    const score = known * 10 + texts.length;
    if (known > 0 && score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  if (best >= 0) return best + 1;
  if (firstFilled >= 0) return firstFilled + 1;
  const firstAny = sheet.rows.findIndex((r) => r.some((c) => oneLine(c) !== ""));
  return firstAny >= 0 ? firstAny + 1 : 1;
}

/** Aba para começar: a primeira visível com conteúdo. */
export function firstUsefulSheet(sheets: readonly Sheet[]): number {
  const filled = (s: Sheet) => s.rows.some((r) => r.some((c) => oneLine(c) !== ""));
  const i = sheets.findIndex((s) => !s.hidden && filled(s));
  return i >= 0 ? i : Math.max(0, sheets.findIndex(filled));
}

// -------------------------------------------------------------------------------------------------------------- valores
const PRIORITY_WORDS: Record<string, Priority> = {};
for (const [p, words] of Object.entries({
  urgent: ["urgente", "urgentes", "urgent", "vermelho", "vermelha", "red", "rojo", "roja"],
  important: ["importante", "importantes", "important", "amarelo", "amarela", "yellow", "amarillo", "amarilla"],
  structural: ["estrutural", "estruturais", "structural", "estructural", "estructurales"],
  circumstantial: ["circunstancial", "circunstanciais", "circumstantial", "circunstanciales"],
}) as Array<[Priority, string[]]>)
  for (const w of words) PRIORITY_WORDS[w] = p;

/** Prioridade pelo texto (os 4 níveis em pt, en e es, e as cores D6: vermelho e amarelo); "azul" é ambíguo. */
export function priorityFromText(text: string): Priority | null {
  return PRIORITY_WORDS[planNameKey(text)] ?? null;
}

const STATUS_WORDS: Record<string, ProjectStatus> = {};
for (const [s, words] of Object.entries({
  active: ["em andamento", "andamento", "ativo", "ativa", "em execucao", "aberto", "active", "in progress", "ongoing", "open", "en curso", "activo", "activa", "en progreso"],
  paused: ["pausado", "pausada", "em pausa", "parado", "parada", "suspenso", "suspensa", "paused", "on hold", "suspended", "en pausa", "pausa"],
  done: ["concluido", "concluida", "feito", "feita", "finalizado", "finalizada", "entregue", "done", "completed", "complete", "finished", "completado", "completada", "terminado", "terminada"],
  cancelled: ["cancelado", "cancelada", "cancelled", "canceled", "cancelados"],
}) as Array<[ProjectStatus, string[]]>)
  for (const w of words) STATUS_WORDS[w] = s;

export function statusFromText(text: string): ProjectStatus | null {
  return STATUS_WORDS[planNameKey(text)] ?? null;
}

/** Nº da ordem oficial: 1 a 999 ("12", "012", "Nº 12", "#12"). Vazio → undefined; inválido → null. */
export function parseProjectNumber(cell: Cell | undefined): number | null | undefined {
  if (cell === null || cell === undefined || oneLine(cell) === "") return undefined;
  if (typeof cell === "number") return Number.isInteger(cell) && cell >= 1 && cell <= 999 ? cell : null;
  const m = /^(?:n[º°o.]?\s*|#\s*)?0*(\d{1,3})$/i.exec(oneLine(cell));
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
}

/** Nota de 0 a 5 (vírgula ou ponto, até 2 casas). Vazio → undefined; inválido → null. */
export function parseScore(cell: Cell | undefined): number | null | undefined {
  if (cell === null || cell === undefined || oneLine(cell) === "") return undefined;
  let n = NaN;
  if (typeof cell === "number") n = cell;
  else if (typeof cell === "string") {
    const s = cell.trim().replace(",", ".");
    if (/^\d+(\.\d+)?$/.test(s)) n = Number(s);
  }
  return Number.isFinite(n) && n >= 0 && n <= 5 ? Math.round(n * 100) / 100 : null;
}

const MONEY_MULT: Array<[RegExp, number]> = [
  [/(milhoes|milhao|millones|millon|millions|million|mi|mm)$/, 1_000_000],
  [/(mil|k)$/, 1_000],
];

/** Valor em centavos: "R$ 1.234,56", "1,234.56", "1.500" (milhar), "1,5" (decimal), "50 mil", "2k", "1,5 mi". O separador
 *  seguido de 1 ou 2 dígitos é o decimal; de 3, o de milhar. Vazio → undefined; inválido ou negativo → null. */
export function parseMoneyCents(cell: Cell | undefined): number | null | undefined {
  if (cell === null || cell === undefined || oneLine(cell) === "") return undefined;
  if (typeof cell === "boolean") return null;
  const valid = (v: number) => {
    const cents = Math.round(v * 100);
    return Number.isSafeInteger(cents) && cents >= 0 && cents <= 100_000_000_000 ? cents : null;
  };
  if (typeof cell === "number") return Number.isFinite(cell) ? valid(cell) : null;
  let s = foldAccents(cell).toLowerCase().replace(/[\s\u00a0]/g, "");
  if (s === "-") return undefined;
  s = s.replace(/^(r\$|us\$|u\$s|\$|€|£|brl|usd|eur)/, "").replace(/(r\$|brl|reais|real|usd|eur|euros|dolares|dollars)$/, "");
  let mult = 1;
  for (const [re, m] of MONEY_MULT) {
    if (re.test(s)) {
      s = s.replace(re, "");
      mult = m;
      break;
    }
  }
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const dot = s.lastIndexOf(".");
  const comma = s.lastIndexOf(",");
  let int = s;
  let frac = "";
  if (dot >= 0 && comma >= 0) {
    const dec = dot > comma ? "." : ",";
    const thousands = dec === "." ? "," : ".";
    const parts = s.split(dec);
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1])) return null;
    const groups = parts[0].split(thousands);
    if (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some((g) => !/^\d{3}$/.test(g))) return null;
    int = groups.join("");
    frac = parts[1];
  } else if (dot >= 0 || comma >= 0) {
    const parts = s.split(dot >= 0 ? "." : ",");
    if (parts.length === 2 && /^\d{1,2}$/.test(parts[1])) {
      int = parts[0];
      frac = parts[1];
    } else if (/^\d{1,3}$/.test(parts[0]) && parts.slice(1).every((g) => /^\d{3}$/.test(g))) int = parts.join("");
    else return null;
  }
  return valid((Number(int) + (frac ? Number(`0.${frac}`) : 0)) * mult);
}

/** Prazo em AAAA-MM-DD: data da planilha, número de série do Excel, "31/12/2026", "2026-12-31", "31/12" (ano de hoje, com
 *  aviso) e, se o dia/mês não fechar, o jeito americano (12/31/2026, com aviso). Vazio → undefined; inválido → null. */
export function parseDueDate(cell: Cell | undefined, today: string): { value: string; us: boolean; noYear: boolean } | null | undefined {
  if (cell === null || cell === undefined || oneLine(cell) === "") return undefined;
  if (typeof cell === "boolean") return null;
  if (typeof cell === "number") {
    const iso = cell >= 36_526 && cell <= 73_415 ? excelSerialToIso(cell) : null;
    return iso ? { value: iso.slice(0, 10), us: false, noYear: false } : null;
  }
  const s = oneLine(cell);
  const year = Number(today.slice(0, 4)) || null;
  const br = normalizeDate(s, year);
  if (br) return { value: br, us: false, noYear: /^\d{1,2}[-/.]\d{1,2}$/.test(s) };
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m && Number(m[1]) <= 12 && Number(m[2]) > 12) {
    const us = normalizeDate(`${m[2]}/${m[1]}/${m[3]}`);
    if (us) return { value: us, us: true, noYear: false };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------- pessoas
export type ImportPerson = { id: string; name: string; email: string };
export type ImportPartner = { id: string; name: string; members: ImportPerson[] };
export type ImportContext = {
  members: ImportPerson[];
  partners: ImportPartner[];
  projects: Array<{ number: number; name: string }>;
  imports: Array<{ id: string; name: string; sha256: string; appliedAt: string; createdCount: number }>;
};


function parsePerson(v: unknown): ImportPerson | null {
  const p = rec(v);
  return typeof p.id === "string" && p.id ? { id: p.id, name: str(p.name) || str(p.email), email: str(p.email).toLowerCase() } : null;
}

/** JSON de group_project_import_context → contexto da prévia (null se não veio o que se espera). */
export function parseImportContext(v: unknown): ImportContext | null {
  const d = rec(v);
  if (!Array.isArray(d.members) || !Array.isArray(d.projects)) return null;
  return {
    members: arr(d.members)
      .map(parsePerson)
      .filter((p): p is ImportPerson => p !== null),
    partners: arr(d.partners)
      .map(rec)
      .filter((p) => typeof p.id === "string" && typeof p.name === "string")
      .map((p) => ({
        id: String(p.id),
        name: String(p.name),
        members: arr(p.members)
          .map(parsePerson)
          .filter((m): m is ImportPerson => m !== null),
      })),
    projects: arr(d.projects)
      .map(rec)
      .filter((p) => Number.isInteger(Number(p.number)) && typeof p.name === "string")
      .map((p) => ({ number: Number(p.number), name: String(p.name) })),
    imports: arr(d.imports)
      .map(rec)
      .filter((i) => typeof i.id === "string" && typeof i.sha256 === "string")
      .map((i) => ({ id: String(i.id), name: str(i.name), sha256: String(i.sha256), appliedAt: str(i.applied_at), createdCount: Number(i.created_count) || 0 })),
  };
}

export type Match<T> = { item: T | null; partial: boolean; ambiguous: boolean };
const NO_MATCH = { item: null, partial: false, ambiguous: false };

/** Acha a pessoa (ou a organização) pelo e-mail, pelo nome inteiro (ou o começo do e-mail) e, por fim, por parte do nome
 *  ("Jon" ou "Jon Silva" para "Jon Pereira Silva"), só quando uma pessoa só serve; esse último pede conferência. */
export function matchByName<T extends { name: string; email?: string }>(text: string, items: readonly T[]): Match<T> {
  const raw = text.trim();
  if (!raw) return NO_MATCH;
  const emails = raw.match(/[^\s<>()[\],;:"']+@[^\s<>()[\],;:"']+/g) ?? [];
  for (const e of emails) {
    const found = items.find((i) => i.email && i.email === e.toLowerCase());
    if (found) return { item: found, partial: false, ambiguous: false };
  }
  const key = planNameKey(emails.reduce((acc, e) => acc.replace(e, " "), raw));
  if (!key) return NO_MATCH;
  const byName = items.filter((i) => planNameKey(i.name) === key);
  if (byName.length === 1) return { item: byName[0], partial: false, ambiguous: false };
  if (byName.length > 1) return { item: null, partial: false, ambiguous: true };
  // começo do e-mail ("bia") ou parte do nome ("Souza"): só quando uma pessoa só serve ("Ana" com Ana Souza e Ana Paula
  // fica sem dono, mesmo que o e-mail de uma seja ana@)
  const tokens = key.split(" ");
  const byLocal = items.filter((i) => (i.email ? planNameKey(i.email.split("@")[0]) === key : false));
  const byPart = items.filter((i) => {
    const words = new Set(planNameKey(i.name).split(" "));
    return tokens.every((t) => words.has(t));
  });
  const pool = [...new Set([...byLocal, ...byPart])];
  if (pool.length === 1) return { item: pool[0], partial: !byLocal.includes(pool[0]), ambiguous: false };
  return { item: null, partial: false, ambiguous: pool.length > 1 };
}

/** Lista de pessoas numa célula ("Ana, Bia; Caio e Duda"): separa por vírgula, ponto e vírgula, barra ou quebra de
 *  linha e, se a parte não for uma pessoa, também por "e", "and", "y" e "&". */
export function matchPeople(text: string, people: readonly ImportPerson[]): { found: ImportPerson[]; partial: boolean; unmatched: string[] } {
  const found: ImportPerson[] = [];
  const unmatched: string[] = [];
  let partial = false;
  const whole = matchByName(text, people);
  const parts = whole.item && !whole.partial ? [] : text.split(/[,;/|\n]+/).map((s) => s.trim()).filter(Boolean);
  if (whole.item && !whole.partial) found.push(whole.item);
  for (const part of parts) {
    const m = matchByName(part, people);
    if (m.item) {
      found.push(m.item);
      partial ||= m.partial;
      continue;
    }
    const sub = part.split(/\s+(?:e|and|y)\s+|\s*&\s*/i).map((s) => s.trim()).filter(Boolean);
    if (sub.length < 2) {
      unmatched.push(part);
      continue;
    }
    for (const s of sub) {
      const n = matchByName(s, people);
      if (n.item) {
        found.push(n.item);
        partial ||= n.partial;
      } else unmatched.push(s);
    }
  }
  const unique = found.filter((p, i) => found.findIndex((q) => q.id === p.id) === i);
  return { found: unique, partial, unmatched };
}

// ---------------------------------------------------------------------------------------------------------------- prévia
export type ImportSettings = {
  /** Aba (posição na planilha). */
  sheet: number;
  /** Linha do cabeçalho (1 = primeira). */
  headerRow: number;
  /** O que fazer com cada coluna (posição da coluna). */
  mapping: ColumnTarget[];
  /** Prioridade quando a célula vem vazia (ou o valor foi ligado a "usar a padrão"). */
  defaultPriority: Priority | null;
  /** Valor da planilha (chave normalizada) → nível, para o que a tela não reconhece sozinha ("Alta" → importante). */
  priorityMap: Record<string, Priority | "default">;
  /** Linhas que a pessoa tirou da importação. */
  excluded: number[];
};

export type IssueCode =
  // erros: a linha fica de fora
  | "name_missing"
  | "name_invalid"
  | "name_long"
  | "number_invalid"
  | "priority_missing"
  | "priority_unknown"
  | "plan_full"
  // avisos: o projeto entra (o que não deu para usar vai para as Observações)
  | "owner_unmatched"
  | "owner_partial"
  | "support_unmatched"
  | "support_partial"
  | "support_limit"
  | "partner_unmatched"
  | "partner_partial"
  | "partner_inferred"
  | "partner_owner_unmatched"
  | "partner_owner_partial"
  | "due_invalid"
  | "due_us"
  | "due_no_year"
  | "value_invalid"
  | "score_invalid"
  | "status_unknown"
  | "truncated"
  | "notes_truncated"
  | "total_row";
export type RowIssue = { code: IssueCode; value?: string };

export type RowOutcome = "create" | "exists" | "repeated" | "number_taken" | "error" | "excluded";
export const ROW_OUTCOMES: readonly RowOutcome[] = ["create", "exists", "repeated", "number_taken", "error", "excluded"];

/** O que vai para o banco (group_project_create_core + group_project_save). */
export type ProjectData = {
  name: string;
  priority: Priority;
  number?: number;
  category?: string;
  score?: number;
  status?: ProjectStatus;
  objective?: string;
  notes?: string;
  owner_id?: string;
  support_ids?: string[];
  partner_id?: string;
  partner_owner_id?: string;
  due_on?: string;
  value_cents?: number;
  plan?: Partial<Record<PlanField, string>>;
};

export type PreviewRow = {
  /** Linha na planilha (a mesma que o Excel mostra). */
  row: number;
  name: string;
  outcome: RowOutcome;
  /** create: o número que o projeto vai ganhar; exists/number_taken: o do projeto que já existe. */
  number: number | null;
  /** exists/number_taken: o nome do projeto que já existe. */
  existing: string | null;
  /** repeated: a linha anterior com o mesmo nome. */
  repeatedOf: number | null;
  data: ProjectData | null;
  errors: RowIssue[];
  warnings: RowIssue[];
  ownerName: string | null;
  supportNames: string[];
  partnerName: string | null;
  partnerOwnerName: string | null;
};

export type ColumnInfo = { index: number; header: string; samples: string[] };
export type Preview = {
  columns: ColumnInfo[];
  rows: PreviewRow[];
  /** Linhas com conteúdo depois do cabeçalho. */
  rowsTotal: number;
  /** Passou de 999 linhas: a pessoa divide a planilha. */
  tooMany: boolean;
  /** Nenhuma coluna virou "Projeto" (nome). */
  missingName: boolean;
  /** Valores de prioridade que a tela não reconhece (chave, como aparecem, quantas linhas). */
  unknownPriorities: Array<{ key: string; label: string; count: number }>;
  /** Linhas sem prioridade (célula vazia ou "usar a padrão") e sem prioridade padrão escolhida. */
  needsDefaultPriority: number;
  counts: Record<RowOutcome, number>;
};

const TOTAL_WORDS = new Set(["total", "totais", "subtotal", "sub total", "total geral", "grand total", "totales", "total general"]);

/** Cabeçalhos da linha escolhida (texto curto; vazio quando a coluna não tem título). */
export function sheetHeaders(sheet: Sheet, headerRow: number): string[] {
  const head = sheet.rows[headerRow - 1] ?? [];
  let width = head.length;
  for (let i = headerRow; i < sheet.rows.length; i++) width = Math.max(width, sheet.rows[i]?.length ?? 0);
  return Array.from({ length: width }, (_, i) => oneLine(head[i]).slice(0, 80));
}

/** Linhas de dados: depois do cabeçalho e com alguma célula preenchida. */
export function dataRows(sheet: Sheet, headerRow: number): Array<{ row: number; cells: Cell[] }> {
  const out: Array<{ row: number; cells: Cell[] }> = [];
  for (let i = headerRow; i < sheet.rows.length; i++) {
    const cells = sheet.rows[i] ?? [];
    if (cells.some((c) => oneLine(c) !== "")) out.push({ row: i + 1, cells });
  }
  return out;
}

/** Linhas que já começam fora da importação: as de total ("Total", "Subtotal") na coluna do nome. */
export function autoExcluded(sheet: Sheet, headerRow: number, mapping: readonly ColumnTarget[]): number[] {
  const col = mapping.indexOf("name");
  if (col < 0) return [];
  return dataRows(sheet, headerRow)
    .filter((r) => TOTAL_WORDS.has(planNameKey(cellText(r.cells[col]))))
    .map((r) => r.row);
}

/**
 * Valores da coluna de prioridade que não são um dos 4 níveis ("Alta", "P1"), com quantas linhas cada um: a tela pede a
 * correspondência de todos (os já ligados continuam na lista, para a pessoa poder trocar). Linhas tiradas não contam.
 */
export function priorityValuesToMap(sheet: Sheet, headerRow: number, mapping: readonly ColumnTarget[], excluded: readonly number[] = []): Array<{ key: string; label: string; count: number }> {
  const col = mapping.indexOf("priority");
  if (col < 0) return [];
  const skip = new Set(excluded);
  const found = new Map<string, { label: string; count: number }>();
  for (const r of dataRows(sheet, headerRow)) {
    if (skip.has(r.row)) continue;
    const text = oneLine(r.cells[col]);
    if (!text || priorityFromText(text)) continue;
    const key = planNameKey(text) || text.toLowerCase();
    const item = found.get(key) ?? { label: text, count: 0 };
    item.count += 1;
    found.set(key, item);
  }
  return [...found.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

type Columns = { first: Partial<Record<ImportField, number>>; append: number[] };
function columnsOf(mapping: readonly ColumnTarget[]): Columns {
  const first: Partial<Record<ImportField, number>> = {};
  const append: number[] = [];
  mapping.forEach((t, i) => {
    if (t === "append") append.push(i);
    else if (t !== "ignore" && first[t] === undefined) first[t] = i;
  });
  return { first, append };
}

type Parsed = Omit<PreviewRow, "outcome" | "number" | "existing" | "repeatedOf"> & { key: string; explicitNumber: number | null; priorityKey: string | null };

function parseRow(row: number, cells: Cell[], headers: string[], cols: Columns, settings: ImportSettings, ctx: ImportContext, today: string): Parsed {
  const errors: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  const extra: string[] = [];
  const cell = (f: ImportField): Cell | undefined => (cols.first[f] === undefined ? undefined : cells[cols.first[f] as number]);
  const label = (f: ImportField) => headers[cols.first[f] as number] || f;
  const keep = (f: ImportField, text: string) => extra.push(`${label(f)}: ${text}`);

  // nome (obrigatório)
  const name = oneLine(cell("name"));
  const key = planNameKey(name);
  if (!name) errors.push({ code: "name_missing" });
  else if (name.length > NAME_MAX) errors.push({ code: "name_long" });
  else if (name.length < 2 || !key) errors.push({ code: "name_invalid" });
  if (TOTAL_WORDS.has(key)) warnings.push({ code: "total_row" });

  // número (opcional; inválido derruba a linha: é a ordem oficial)
  const n = parseProjectNumber(cell("number"));
  if (n === null) errors.push({ code: "number_invalid", value: oneLine(cell("number")) });

  // prioridade (obrigatória: a da célula, a do valor ligado a um nível ou a padrão)
  const ptext = oneLine(cell("priority"));
  let priority: Priority | null = null;
  let priorityKey: string | null = null;
  if (ptext) {
    priority = priorityFromText(ptext);
    if (!priority) {
      priorityKey = planNameKey(ptext) || ptext.toLowerCase();
      const mapped = settings.priorityMap[priorityKey];
      if (mapped === "default") priority = settings.defaultPriority;
      else if (mapped) priority = mapped;
      if (!priority) errors.push({ code: mapped === "default" ? "priority_missing" : "priority_unknown", value: ptext });
    }
  } else {
    priority = settings.defaultPriority;
    if (!priority) errors.push({ code: "priority_missing" });
  }

  const data: Partial<ProjectData> = {};
  // textos
  const category = cut(oneLine(cell("category")), CATEGORY_MAX);
  if (category.text) data.category = category.text;
  if (category.cut) warnings.push({ code: "truncated", value: label("category") });
  const objective = cut(longText(cell("objective")), LONG_TEXT_MAX);
  if (objective.text) data.objective = objective.text;
  if (objective.cut) warnings.push({ code: "truncated", value: label("objective") });
  const plan: Partial<Record<PlanField, string>> = {};
  for (const f of IMPORT_FIELDS) {
    const pf = PLAN_OF[f];
    if (!pf) continue;
    const t = cut(longText(cell(f)), LONG_TEXT_MAX);
    if (t.text) plan[pf] = t.text;
    if (t.cut) warnings.push({ code: "truncated", value: label(f) });
  }
  if (Object.keys(plan).length > 0) data.plan = plan;

  // nota e situação
  const score = parseScore(cell("score"));
  if (score === null) {
    warnings.push({ code: "score_invalid", value: oneLine(cell("score")) });
    keep("score", oneLine(cell("score")));
  } else if (score !== undefined) data.score = score;
  const stext = oneLine(cell("status"));
  if (stext) {
    const status = statusFromText(stext);
    if (status) data.status = status;
    else {
      warnings.push({ code: "status_unknown", value: stext });
      keep("status", stext);
    }
  }

  // prazo e valor
  const due = parseDueDate(cell("due_on"), today);
  if (due === null) {
    warnings.push({ code: "due_invalid", value: oneLine(cell("due_on")) });
    keep("due_on", oneLine(cell("due_on")));
  } else if (due) {
    data.due_on = due.value;
    if (due.us) warnings.push({ code: "due_us", value: oneLine(cell("due_on")) });
    if (due.noYear) warnings.push({ code: "due_no_year", value: oneLine(cell("due_on")) });
  }
  const value = parseMoneyCents(cell("value"));
  if (value === null) {
    warnings.push({ code: "value_invalid", value: oneLine(cell("value")) });
    keep("value", oneLine(cell("value")));
  } else if (value !== undefined) data.value_cents = value;

  // pessoas: responsável e apoio (equipe Groscove), organização parceira e o responsável dela
  let ownerName: string | null = null;
  const otext = oneLine(cell("owner"));
  if (otext) {
    const m = matchByName(otext, ctx.members);
    if (m.item) {
      data.owner_id = m.item.id;
      ownerName = m.item.name;
      if (m.partial) warnings.push({ code: "owner_partial", value: otext });
    } else {
      warnings.push({ code: "owner_unmatched", value: otext });
      keep("owner", otext);
    }
  }
  const supportNames: string[] = [];
  const sptext = longText(cell("support")).replace(/\n/g, ", ");
  if (sptext) {
    const m = matchPeople(sptext, ctx.members);
    const ids = m.found.filter((p) => p.id !== data.owner_id);
    if (ids.length > SUPPORT_MAX) warnings.push({ code: "support_limit" });
    const chosen = ids.slice(0, SUPPORT_MAX);
    if (chosen.length > 0) data.support_ids = chosen.map((p) => p.id);
    supportNames.push(...chosen.map((p) => p.name));
    if (m.partial) warnings.push({ code: "support_partial", value: sptext });
    if (m.unmatched.length > 0) {
      warnings.push({ code: "support_unmatched", value: m.unmatched.join(", ") });
      keep("support", m.unmatched.join(", "));
    }
  }
  let partner: ImportPartner | null = null;
  const ptxt = oneLine(cell("partner"));
  if (ptxt) {
    const m = matchByName(ptxt, ctx.partners);
    if (m.item) {
      partner = m.item;
      if (m.partial) warnings.push({ code: "partner_partial", value: ptxt });
    } else {
      warnings.push({ code: "partner_unmatched", value: ptxt });
      keep("partner", ptxt);
    }
  }
  let partnerOwnerName: string | null = null;
  const potext = oneLine(cell("partner_owner"));
  if (potext) {
    // sem organização na linha: procura em todas e a organização vem junto com a pessoa
    const pool = partner ? partner.members.map((p) => ({ ...p, partner: partner as ImportPartner })) : ctx.partners.flatMap((pp) => pp.members.map((p) => ({ ...p, partner: pp })));
    const m = matchByName(potext, pool);
    if (m.item && (!ptxt || partner)) {
      if (!partner) {
        partner = m.item.partner;
        warnings.push({ code: "partner_inferred", value: partner.name });
      }
      data.partner_owner_id = m.item.id;
      partnerOwnerName = m.item.name;
      if (m.partial) warnings.push({ code: "partner_owner_partial", value: potext });
    } else {
      warnings.push({ code: "partner_owner_unmatched", value: potext });
      keep("partner_owner", potext);
    }
  }
  if (partner) data.partner_id = partner.id;

  // observações: as da coluna, as colunas que a pessoa juntou e o que não deu para usar acima
  const parts: string[] = [];
  const own = longText(cell("notes"));
  if (own) parts.push(own);
  for (const i of cols.append) {
    const t = longText(cells[i]);
    if (t) parts.push(`${headers[i] || `#${i + 1}`}: ${t}`);
  }
  parts.push(...extra);
  const notes = cut(parts.join("\n"), NOTES_MAX);
  if (notes.text) data.notes = notes.text;
  if (notes.cut) warnings.push({ code: "notes_truncated" });

  return {
    row,
    name,
    key,
    explicitNumber: typeof n === "number" ? n : null,
    priorityKey,
    data: errors.length === 0 && priority ? ({ ...data, name, priority, ...(typeof n === "number" ? { number: n } : {}) } as ProjectData) : null,
    errors,
    warnings,
    ownerName,
    supportNames,
    partnerName: partner?.name ?? null,
    partnerOwnerName,
  };
}

/**
 * Prévia da importação: cada linha com o que vai acontecer, na ordem em que o banco decide (repetida na planilha →
 * já existe → número usado → cria, com o próximo número livre quando a linha não traz um). `today` em AAAA-MM-DD
 * (ano dos prazos "31/12").
 */
export function buildPreview(sheet: Sheet, settings: ImportSettings, ctx: ImportContext, today: string): Preview {
  const headers = sheetHeaders(sheet, settings.headerRow);
  const mapping = headers.map((_, i) => settings.mapping[i] ?? "ignore");
  const cols = columnsOf(mapping);
  const all = dataRows(sheet, settings.headerRow);
  const columns: ColumnInfo[] = headers.map((header, index) => {
    const samples: string[] = [];
    for (const r of all) {
      const t = oneLine(r.cells[index]).slice(0, 40);
      if (t && !samples.includes(t)) samples.push(t);
      if (samples.length >= 3) break;
    }
    return { index, header, samples };
  });
  const counts = Object.fromEntries(ROW_OUTCOMES.map((o) => [o, 0])) as Record<RowOutcome, number>;
  const base = { columns, rowsTotal: all.length, counts };
  if (cols.first.name === undefined) return { ...base, rows: [], tooMany: false, missingName: true, unknownPriorities: [], needsDefaultPriority: 0 };
  if (all.length > IMPORT_MAX_ROWS) return { ...base, rows: [], tooMany: true, missingName: false, unknownPriorities: [], needsDefaultPriority: 0 };

  const excluded = new Set(settings.excluded);
  const existingByKey = new Map<string, { number: number; name: string }>();
  for (const p of [...ctx.projects].sort((a, b) => a.number - b.number)) {
    const k = planNameKey(p.name);
    if (k && !existingByKey.has(k)) existingByKey.set(k, p);
  }
  const byNumber = new Map(ctx.projects.map((p) => [p.number, p.name]));
  const used = new Set(ctx.projects.map((p) => p.number));
  const createdAt = new Map<string, number>();
  const unknown = new Map<string, { label: string; count: number }>();
  let needsDefault = 0;

  const next = (): number | null => {
    const max = Math.max(0, ...used);
    if (max < 999) return max + 1;
    for (let i = 1; i <= 999; i++) if (!used.has(i)) return i;
    return null;
  };

  const rows: PreviewRow[] = all.map(({ row, cells }) => {
    const p = parseRow(row, cells, headers, cols, settings, ctx, today);
    if (!excluded.has(row)) {
      for (const e of p.errors) {
        if (e.code === "priority_unknown" && p.priorityKey) {
          const u = unknown.get(p.priorityKey) ?? { label: e.value ?? p.priorityKey, count: 0 };
          u.count += 1;
          unknown.set(p.priorityKey, u);
        }
        if (e.code === "priority_missing") needsDefault += 1;
      }
    }
    const { key, explicitNumber } = p;
    const out: PreviewRow = {
      row: p.row,
      name: p.name,
      data: p.data,
      errors: p.errors,
      warnings: p.warnings,
      ownerName: p.ownerName,
      supportNames: p.supportNames,
      partnerName: p.partnerName,
      partnerOwnerName: p.partnerOwnerName,
      outcome: "error",
      number: null,
      existing: null,
      repeatedOf: null,
    };
    if (excluded.has(row)) return { ...out, outcome: "excluded" };
    if (p.errors.length > 0 || !p.data) return out;
    const earlier = createdAt.get(key);
    if (earlier !== undefined) return { ...out, outcome: "repeated", repeatedOf: earlier };
    const existing = existingByKey.get(key);
    if (existing) return { ...out, outcome: "exists", number: existing.number, existing: existing.name };
    if (explicitNumber !== null && used.has(explicitNumber)) return { ...out, outcome: "number_taken", number: explicitNumber, existing: byNumber.get(explicitNumber) ?? null };
    const number = explicitNumber ?? next();
    if (number === null) return { ...out, outcome: "error", errors: [...out.errors, { code: "plan_full" }] };
    used.add(number);
    byNumber.set(number, p.name);
    createdAt.set(key, row);
    return { ...out, outcome: "create", number };
  });
  for (const r of rows) counts[r.outcome] += 1;
  return {
    ...base,
    rows,
    tooMany: false,
    missingName: false,
    unknownPriorities: [...unknown.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    needsDefaultPriority: needsDefault,
  };
}

const SETTINGS_MAX = 19_000;
/** Tamanho como o banco mede (octet_length de jsonb::text, que põe um espaço depois de cada ":" e ","): conta por cima. */
export function storedJsonSize(value: unknown): number {
  const json = JSON.stringify(value);
  let separators = 0;
  for (const ch of json) if (ch === "," || ch === ":") separators += 1;
  return new TextEncoder().encode(json).length + separators;
}

/** Escolhas guardadas com a importação (o histórico mostra como a planilha foi lida). Cabe no limite do banco (20 mil
 *  bytes): se passar, corta primeiro o que menos importa (linhas de fora, linhas tiradas, títulos longos). */
export function settingsRecord(settings: ImportSettings, headers: readonly string[], preview: Preview): Record<string, unknown> {
  const out = {
    header_row: settings.headerRow,
    mapping: settings.mapping
      .map((target, i) => ({ column: (headers[i] ?? "").slice(0, 80), target }))
      .filter((m) => m.target !== "ignore")
      .slice(0, 60),
    default_priority: settings.defaultPriority,
    priority_map: Object.fromEntries(Object.entries(settings.priorityMap).slice(0, 50).map(([k, v]) => [k.slice(0, 60), v])),
    excluded: [...settings.excluded].sort((a, b) => a - b).slice(0, 999),
    left_out: preview.rows.filter((r) => r.outcome === "error").map((r) => ({ row: r.row, codes: r.errors.map((e) => e.code) })).slice(0, 300),
  };
  const shrink: Array<() => void> = [
    () => (out.left_out = out.left_out.slice(0, 50)),
    () => (out.excluded = out.excluded.slice(0, 200)),
    () => (out.priority_map = Object.fromEntries(Object.entries(out.priority_map).slice(0, 10))),
    () => (out.mapping = out.mapping.map((m) => ({ ...m, column: m.column.slice(0, 20) }))),
    () => {
      out.left_out = [];
      out.excluded = [];
    },
    () => {
      out.mapping = [];
      out.priority_map = {};
    },
  ];
  for (const step of shrink) {
    if (storedJsonSize(out) <= SETTINGS_MAX) break;
    step();
  }
  return out;
}

/** Lote da RPC: as linhas sem erro e não tiradas (as que já existem ou se repetem vão também: o banco confere de novo e
 *  o histórico guarda o motivo). */
export function toApplyPayload(preview: Preview): Array<{ row: number; data: ProjectData }> {
  return preview.rows.filter((r) => r.data && (r.outcome === "create" || r.outcome === "exists" || r.outcome === "repeated" || r.outcome === "number_taken")).map((r) => ({ row: r.row, data: r.data as ProjectData }));
}

/** Configuração inicial para uma aba: cabeçalho achado, colunas sugeridas e as linhas de total já fora. */
export function initialSettings(sheets: readonly Sheet[], sheet: number, partnerNames: readonly string[]): ImportSettings {
  const s = sheets[sheet] ?? sheets[0];
  const headerRow = detectHeaderRow(s, partnerNames);
  const mapping = suggestMapping(sheetHeaders(s, headerRow), partnerNames);
  return { sheet, headerRow, mapping, defaultPriority: null, priorityMap: {}, excluded: autoExcluded(s, headerRow, mapping) };
}

