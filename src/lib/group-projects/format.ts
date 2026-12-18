// Plano de projetos da Groscove (0137): ordem oficial, nota, prioridade, 5W2H e as 5 etapas com 6 microetapas.
// Lógica pura, usada pelas telas e pelos testes.

export const PRIORITIES = ["urgent", "important", "structural", "circumstantial"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PROJECT_STATUSES = ["active", "paused", "done", "cancelled"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const STEP_STATUSES = ["todo", "doing", "done"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

/** As 5 etapas padrão da Groscove, na ordem. */
export const STAGES = [1, 2, 3, 4, 5] as const;
export const STAGE_KEYS = ["structuring", "planning", "preparation", "execution", "conclusion"] as const;

/** Campos da ficha 5W2H, na ordem do PDF. */
export const PLAN_FIELDS = ["what", "why", "where", "when", "who", "how", "how_much"] as const;
export type PlanField = (typeof PLAN_FIELDS)[number];
export type Plan = Partial<Record<PlanField, string>>;

export function isPriority(v: unknown): v is Priority {
  return typeof v === "string" && (PRIORITIES as readonly string[]).includes(v);
}
export function isProjectStatus(v: unknown): v is ProjectStatus {
  return typeof v === "string" && (PROJECT_STATUSES as readonly string[]).includes(v);
}
export function isStepStatus(v: unknown): v is StepStatus {
  return typeof v === "string" && (STEP_STATUSES as readonly string[]).includes(v);
}

/** Próxima situação ao tocar na microetapa: a fazer → em andamento → concluída → a fazer. */
export function nextStepStatus(s: StepStatus): StepStatus {
  return s === "todo" ? "doing" : s === "doing" ? "done" : "todo";
}

/** Percentual concluído (0–100, inteiro), como no "0 / 30 · 0%" do PDF. */
export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((Math.min(done, total) / total) * 100);
}

/** Nota no formato do PDF: "4,17" (vírgula no português). */
export function formatScore(score: number, locale: string): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(score);
}

/** Contagem por prioridade para os filtros da lista. */
export function countByPriority<T extends { priority: Priority }>(items: readonly T[]): Record<Priority, number> {
  const out = { urgent: 0, important: 0, structural: 0, circumstantial: 0 } as Record<Priority, number>;
  for (const i of items) out[i.priority] += 1;
  return out;
}

/** JSON do banco → ficha 5W2H (só os campos conhecidos, em texto). */
export function parsePlan(v: unknown): Plan {
  const out: Plan = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const k of PLAN_FIELDS) {
    const val = (v as Record<string, unknown>)[k];
    if (typeof val === "string") out[k] = val;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------------
// 0147: prazo, valor, organizações parceiras e anexos do plano

/** Quem olha o plano: a equipe Groscove ou uma organização parceira (ex.: Belgos). */
export const PLAN_SIDES = ["groscove", "partner"] as const;
export type PlanSide = (typeof PLAN_SIDES)[number];
export function isPlanSide(v: unknown): v is PlanSide {
  return typeof v === "string" && (PLAN_SIDES as readonly string[]).includes(v);
}

/** Prazo próximo: vence hoje ou nos próximos 3 dias (a mesma janela que a lista usa no banco). */
export const DUE_SOON_DAYS = 3;
export type DueState = "overdue" | "soon" | "later" | "done" | "none";

/** "Hoje" no fuso da Groscove, como "AAAA-MM-DD" (o banco usa o mesmo fuso para atrasado e próximo). */
export function todayKey(now: Date = new Date(), timeZone = "America/Sao_Paulo"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Soma dias a "AAAA-MM-DD" (conta em UTC: sem horário de verão no meio). */
export function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Dias de `from` até `to` (negativo quando `to` já passou). */
export function daysUntil(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Situação do prazo: o que está concluído não atrasa; sem data, sem prazo. */
export function dueState(dueOn: string | null | undefined, done: boolean, today: string): DueState {
  if (!dueOn) return "none";
  if (done) return "done";
  if (dueOn < today) return "overdue";
  if (dueOn <= addDaysKey(today, DUE_SOON_DAYS)) return "soon";
  return "later";
}

/** Microetapas que pedem atenção (atrasadas primeiro, depois as que vencem logo), da mais antiga para a mais nova. */
export function attentionSteps<T extends { due_on: string | null; status: StepStatus; stage: number; position: number }>(steps: readonly T[], today: string): Array<T & { due: "overdue" | "soon" }> {
  const out: Array<T & { due: "overdue" | "soon" }> = [];
  for (const s of steps) {
    const due = dueState(s.due_on, s.status === "done", today);
    if (due === "overdue" || due === "soon") out.push({ ...s, due });
  }
  return out.sort((a, b) => (a.due === b.due ? (a.due_on ?? "").localeCompare(b.due_on ?? "") || a.stage - b.stage || a.position - b.position : a.due === "overdue" ? -1 : 1));
}

/** Centavos vindos do banco (bigint chega como número ou texto); fora do intervalo ou inválido: null. */
export function toCents(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000_000 ? n : null;
}

/** Filtros de prazo da lista (?ver=): atrasados, vencendo em até 3 dias e os com pendência minha. */
export const PLAN_VIEWS = ["late", "soon", "mine"] as const;
export type PlanView = (typeof PLAN_VIEWS)[number];
export function isPlanView(v: unknown): v is PlanView {
  return typeof v === "string" && (PLAN_VIEWS as readonly string[]).includes(v);
}
export function matchesView(p: { overdue: number; due_soon: number; mine_open: number }, view: PlanView | null): boolean {
  if (view === "late") return p.overdue > 0;
  if (view === "soon") return p.due_soon > 0;
  if (view === "mine") return p.mine_open > 0;
  return true;
}

// Anexos (0147): PDF, contrato, imagem e planilha, até 20 MB, no bucket privado agency-docs
export const PLAN_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const PLAN_FILE_MIMES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
] as const;
export type PlanFileMime = (typeof PLAN_FILE_MIMES)[number];
export const PLAN_FILE_KINDS = ["document", "contract", "image", "spreadsheet"] as const;
export type PlanFileKind = (typeof PLAN_FILE_KINDS)[number];
export function isPlanFileKind(v: unknown): v is PlanFileKind {
  return typeof v === "string" && (PLAN_FILE_KINDS as readonly string[]).includes(v);
}
const PLAN_EXT: Record<string, PlanFileMime> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};
/** O que o seletor de arquivo oferece. */
export const PLAN_FILE_ACCEPT = [...Object.keys(PLAN_EXT).map((e) => `.${e}`), ...PLAN_FILE_MIMES].join(",");

/** Tipo aceito a partir do que o navegador informou ou da extensão (o Windows manda CSV como "application/vnd.ms-excel"). */
export function guessPlanMime(fileName: string, browserType: string): PlanFileMime | null {
  if ((PLAN_FILE_MIMES as readonly string[]).includes(browserType)) return browserType as PlanFileMime;
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  return PLAN_EXT[ext] ?? null;
}

/** Só documento (PDF ou Word) pode ser marcado como contrato; imagem e planilha têm o próprio tipo. */
export function canBeContract(mime: string | null): boolean {
  return mime === "application/pdf" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

/** Tamanho legível ("820 KB", "1,4 MB"). */
export function formatFileSize(bytes: number, locale: string): string {
  if (bytes >= 1024 * 1024) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
