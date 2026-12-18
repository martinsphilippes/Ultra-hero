// Modelo da importação do Plano de projetos (0152): a planilha que a equipe baixa, preenche e envia de volta. Os títulos
// das colunas são os do idioma da pessoa e a importação os reconhece nos três idiomas (teste em import-template.test.ts).
// A aba de dados vem só com o cabeçalho (exemplo dentro dela viraria projeto se ficasse esquecido); as regras e exemplos
// ficam na aba "Como preencher". Lógica pura: a rota monta os rótulos com as traduções e chama estas funções.

import { type SheetCell, type SheetSpec, buildCsv, buildXlsx } from "@/lib/spreadsheet/write";
import { PRIORITIES, PROJECT_STATUSES, type Priority, type ProjectStatus } from "./format";

/** Colunas do modelo, na ordem (as do 5W2H ficam fora: a importação as aceita, mas o modelo fica curto). */
export const TEMPLATE_FIELDS = ["number", "name", "priority", "category", "score", "status", "objective", "owner", "support", "partner", "partner_owner", "due_on", "value", "notes"] as const;
export type TemplateField = (typeof TEMPLATE_FIELDS)[number];

const WIDTHS: Record<TemplateField, number> = {
  number: 6,
  name: 36,
  priority: 16,
  category: 18,
  score: 8,
  status: 16,
  objective: 40,
  owner: 26,
  support: 26,
  partner: 24,
  partner_owner: 26,
  due_on: 14,
  value: 14,
  notes: 40,
};

export type TemplateLabels = {
  sheetName: string;
  instructionsSheet: string;
  columns: Record<TemplateField, string>;
  priorities: Record<Priority, string>;
  statuses: Record<ProjectStatus, string>;
  /** Linhas da aba de instruções (a primeira é o título). */
  instructions: string[];
};

export const TEMPLATE_FORMATS = ["xlsx", "csv"] as const;
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number];
export function isTemplateFormat(v: unknown): v is TemplateFormat {
  return typeof v === "string" && (TEMPLATE_FORMATS as readonly string[]).includes(v);
}

/** Cabeçalho da aba de dados. */
export function templateHeader(labels: TemplateLabels): string[] {
  return TEMPLATE_FIELDS.map((f) => labels.columns[f]);
}

/** As duas abas do .xlsx: dados (cabeçalho congelado, listas de prioridade e situação) e instruções. */
export function templateSheets(labels: TemplateLabels): SheetSpec[] {
  const header: SheetCell[] = templateHeader(labels);
  return [
    {
      name: labels.sheetName,
      rows: [header],
      header: true,
      widths: TEMPLATE_FIELDS.map((f) => WIDTHS[f]),
      lists: {
        [TEMPLATE_FIELDS.indexOf("priority")]: PRIORITIES.map((p) => labels.priorities[p]),
        [TEMPLATE_FIELDS.indexOf("status")]: PROJECT_STATUSES.map((s) => labels.statuses[s]),
      },
    },
    {
      name: labels.instructionsSheet,
      rows: labels.instructions.map((line) => [line]),
      header: true,
      widths: [110],
      wrap: true,
    },
  ];
}

export function templateXlsx(labels: TemplateLabels): Uint8Array {
  return buildXlsx(templateSheets(labels));
}

/** CSV só com o cabeçalho; separador do idioma (";" onde a vírgula é decimal, como no Excel em português). */
export function templateCsv(labels: TemplateLabels, separator: "," | ";"): string {
  return buildCsv([templateHeader(labels)], separator);
}

/** Separador do CSV pelo idioma: o Excel em pt-BR e es abre com ";", em inglês com ",". */
export function csvSeparatorFor(locale: string): "," | ";" {
  return locale.startsWith("en") ? "," : ";";
}

/** Nome do arquivo para o download (sem acento nem espaço). */
export function templateFileName(base: string, format: TemplateFormat): string {
  const safe =
    base
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "template";
  return `${safe}.${format}`;
}
