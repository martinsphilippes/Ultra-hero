"use client";

import { AlertTriangle, CheckCircle2, FileUp, RotateCcw, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Badge, type BadgeVariant, Button, Checkbox, FormField, Select } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatCurrency, formatDateTime, formatPlainDate } from "@/i18n/format";
import { PRIORITIES, type Priority, formatFileSize } from "@/lib/group-projects/format";
import {
  type ColumnTarget,
  COLUMN_TARGETS,
  IMPORT_ACCEPT,
  IMPORT_HEADER_SCAN,
  IMPORT_MAX_BYTES,
  type ImportContext,
  type ImportSettings,
  type PreviewRow,
  type RowIssue,
  type RowOutcome,
  autoExcluded,
  buildPreview,
  firstUsefulSheet,
  importMime,
  initialSettings,
  priorityValuesToMap,
  sheetHeaders,
  suggestMapping,
} from "@/lib/group-projects/import";
import { type ApplyResult, applyPlanImportAction, reservePlanImportAction } from "@/lib/group-projects/import-actions";
import { type Workbook, cellText, readSpreadsheet } from "@/lib/spreadsheet/read";
import { columnName } from "@/lib/spreadsheet/write";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { PRIORITY_CLASS } from "./priority";

type Props = { context: ImportContext; today: string; locale: Locale; basePath: string };
type Filter = "all" | "create" | "skip" | "warnings";
type Applied = Extract<ApplyResult, { ok: true }>;
const PAGE = 50;

const OUTCOME_BADGE: Record<RowOutcome, BadgeVariant> = { create: "success", exists: "info", repeated: "neutral", number_taken: "warning", error: "danger", excluded: "neutral" };

async function sha256(buffer: ArrayBuffer): Promise<string> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

const isField = (t: ColumnTarget) => t !== "ignore" && t !== "append";

// Importação do Plano de projetos (0152), para o Gestor+ da Groscove: planilha (.xlsx/.csv, lida aqui no navegador) →
// aba e linha do cabeçalho → o que é cada coluna (sugerido pelos títulos em pt/en/es) → prioridade padrão e valores
// próprios da planilha ("Alta") → prévia linha a linha (novo, já existe, repetido, número usado, com problema) →
// confirmação. Ao confirmar, o arquivo vai para o Storage e o servidor relê o original e refaz a mesma prévia com estas
// escolhas: nada que o navegador montou entra direto no banco.
export function PlanImportWizard({ context, today, locale, basePath }: Props) {
  const t = useTranslations("planImport");
  const tg = useTranslations("groupProjects");
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [hash, setHash] = useState("");
  const [settings, setSettings] = useState<ImportSettings | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<Applied | null>(null);
  const [resultRows, setResultRows] = useState<Map<number, string>>(new Map());
  const [inputKey, setInputKey] = useState(0);
  const [pending, start] = useTransition();

  const partnerNames = useMemo(() => context.partners.map((p) => p.name), [context.partners]);
  const sheet = workbook && settings ? (workbook.sheets[settings.sheet] ?? null) : null;
  const preview = useMemo(() => (sheet && settings ? buildPreview(sheet, settings, context, today) : null), [sheet, settings, context, today]);
  const priorityValues = useMemo(() => (sheet && settings ? priorityValuesToMap(sheet, settings.headerRow, settings.mapping, settings.excluded) : []), [sheet, settings]);
  const sameFile = hash ? context.imports.find((i) => i.sha256 === hash) : undefined;

  const counts = preview?.counts;
  const withWarnings = preview ? preview.rows.filter((r) => r.warnings.length > 0).length : 0;
  const visible = useMemo(() => {
    const rows = preview?.rows ?? [];
    if (filter === "create") return rows.filter((r) => r.outcome === "create");
    if (filter === "skip") return rows.filter((r) => r.outcome !== "create");
    if (filter === "warnings") return rows.filter((r) => r.warnings.length > 0);
    return rows;
  }, [preview, filter]);
  const undecided = preview ? preview.needsDefaultPriority > 0 || preview.unknownPriorities.length > 0 : false;
  const canConfirm = Boolean(preview && !preview.missingName && !preview.tooMany && (counts?.create ?? 0) > 0 && !undecided);

  function reset() {
    setFile(null);
    setWorkbook(null);
    setSettings(null);
    setHash("");
    setFilter("all");
    setLimit(PAGE);
    setError(null);
    setResult(null);
    setResultRows(new Map());
    setInputKey((k) => k + 1);
  }

  async function onFile(f: File | undefined) {
    reset();
    if (!f) return;
    if (f.size > IMPORT_MAX_BYTES) return setError(t("errors.file_too_large"));
    setReading(true);
    try {
      const buffer = await f.arrayBuffer();
      const read = readSpreadsheet(new Uint8Array(buffer), f.name);
      if (!read.ok) return setError(t(`errors.read.${read.error}`));
      if (!importMime(f.name, f.type)) return setError(t("errors.invalid_file_type"));
      const index = firstUsefulSheet(read.workbook.sheets);
      setFile(f);
      setWorkbook(read.workbook);
      setSettings(initialSettings(read.workbook.sheets, index, partnerNames));
      setHash(await sha256(buffer));
    } catch {
      setError(t("errors.read.invalid_file"));
    } finally {
      setReading(false);
    }
  }

  function update(patch: Partial<ImportSettings>) {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    setLimit(PAGE);
  }

  function chooseSheet(index: number) {
    if (!workbook) return;
    setSettings((s) => ({ ...initialSettings(workbook.sheets, index, partnerNames), defaultPriority: s?.defaultPriority ?? null }));
    setLimit(PAGE);
  }

  function chooseHeaderRow(row: number) {
    if (!sheet) return;
    const mapping = suggestMapping(sheetHeaders(sheet, row), partnerNames);
    update({ headerRow: row, mapping, excluded: autoExcluded(sheet, row, mapping) });
  }

  function chooseTarget(column: number, target: ColumnTarget) {
    if (!sheet || !settings) return;
    const width = Math.max(settings.mapping.length, column + 1);
    // cada campo em uma coluna só: escolher "Prioridade" aqui tira a prioridade da coluna que a tinha
    const mapping = Array.from({ length: width }, (_, i) => (i === column ? target : isField(target) && settings.mapping[i] === target ? "ignore" : (settings.mapping[i] ?? "ignore")));
    const nameMoved = mapping.indexOf("name") !== settings.mapping.indexOf("name");
    update({ mapping, ...(nameMoved ? { excluded: autoExcluded(sheet, settings.headerRow, mapping) } : {}) });
  }

  function toggleRow(row: number, include: boolean) {
    if (!settings) return;
    const excluded = include ? settings.excluded.filter((r) => r !== row) : [...settings.excluded.filter((r) => r !== row), row];
    setSettings({ ...settings, excluded });
  }

  function confirm() {
    if (!file || !settings || !preview || !canConfirm) return;
    setError(null);
    const names = new Map(preview.rows.map((r) => [r.row, r.name]));
    start(async () => {
      const reserved = await reservePlanImportAction({ name: file.name, type: file.type, size: file.size });
      if (!reserved.ok) return setError(reserved.error);
      // o Storage confere o tipo reservado (o Windows manda CSV como "application/vnd.ms-excel")
      const body = file.type === reserved.mime ? file : new File([file], file.name, { type: reserved.mime });
      const { error: uploadError } = await createClient().storage.from("agency-docs").upload(reserved.path, body, { upsert: false, contentType: reserved.mime });
      if (uploadError) return setError(t("errors.uploadFailed"));
      const applied = await applyPlanImportAction({ importId: reserved.id, path: reserved.path, settings });
      if (!applied.ok) return setError(applied.error);
      setResultRows(names);
      setResult(applied);
      setWorkbook(null);
      setSettings(null);
      router.refresh();
    });
  }

  const issueText = (i: RowIssue) => t(`issues.${i.code}`, { value: i.value ?? "" });

  if (result) {
    return (
      <section className="flex flex-col gap-3 rounded-2xl border border-success/40 bg-surface p-4" data-testid="plan-import-result" aria-live="polite">
        <h2 className="flex items-center gap-2 type-h3 text-fg">
          <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden="true" />
          {t("result.title")}
        </h2>
        <p className="type-body-sm text-fg" data-testid="plan-import-result-summary">
          {t("result.summary", { created: result.created, skipped: result.skipped })}
        </p>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
          {result.rows.map((r) => {
            const name = resultRows.get(r.row) ?? "";
            const linked = (r.outcome === "created" || r.outcome === "exists") && r.number !== null;
            return (
              <li key={r.row} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="plan-import-result-row" data-outcome={r.outcome} data-row={r.row}>
                <span className="font-mono text-xs text-fg-subtle">{t("result.row", { row: r.row })}</span>
                <span className="min-w-0 flex-1 break-words type-body-sm font-semibold text-fg">{name}</span>
                {linked ? (
                  <Link href={`${basePath}/${r.number}`} className="type-body-sm font-semibold text-accent-text underline">
                    {t(`result.outcome.${r.outcome}`, { number: r.number ?? 0 })}
                  </Link>
                ) : (
                  <Badge size="sm" variant={r.outcome === "invalid" ? "danger" : "neutral"}>
                    {t(`result.outcome.${r.outcome}`, { number: r.number ?? 0 })}
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="primary" size="md">
            <Link href={basePath}>{t("result.open")}</Link>
          </Button>
          <Button variant="secondary" size="md" leadingIcon={<RotateCcw />} onClick={reset} data-testid="plan-import-again">
            {t("result.another")}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="plan-import-wizard">
      {/* 1. Planilha */}
      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" aria-labelledby="plan-import-step-file">
        <h2 id="plan-import-step-file" className="type-h3 text-fg">
          {t("steps.file")}
        </h2>
        <label className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border-strong px-4 py-3 text-center text-sm font-semibold text-fg hover:bg-surface-hover">
          <FileUp className="size-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{reading ? t("file.reading") : file ? `${file.name} · ${formatFileSize(file.size, locale)} · ${t("file.change")}` : t("file.pick")}</span>
          <input key={inputKey} type="file" accept={IMPORT_ACCEPT} className="sr-only" disabled={reading || pending} onChange={(e) => void onFile(e.target.files?.[0])} data-testid="plan-import-file" />
        </label>
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 type-body-sm text-fg" data-testid="plan-import-error">
            {error}
          </p>
        ) : null}
        {sameFile ? (
          <p className="flex items-start gap-2 rounded-xl border border-warning/50 bg-warning-soft px-3 py-2 type-body-sm text-fg" data-testid="plan-import-same-file">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span>{t("file.sameFile", { date: formatDateTime(sameFile.appliedAt, locale), count: sameFile.createdCount })}</span>
          </p>
        ) : null}
        {workbook && settings && sheet ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {workbook.sheets.length > 1 ? (
              <FormField label={t("file.sheet")}>
                <Select value={settings.sheet} onChange={(e) => chooseSheet(Number(e.target.value))} data-testid="plan-import-sheet">
                  {workbook.sheets.map((s, i) => (
                    <option key={`${i}-${s.name}`} value={i}>
                      {s.hidden ? t("file.sheetHidden", { name: s.name }) : s.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : null}
            <FormField label={t("file.headerRow")}>
              <Select value={settings.headerRow} onChange={(e) => chooseHeaderRow(Number(e.target.value))} data-testid="plan-import-header-row">
                {Array.from({ length: Math.max(1, Math.min(IMPORT_HEADER_SCAN, sheet.rows.length)) }, (_, i) => i + 1).map((row) => {
                  const text = (sheet.rows[row - 1] ?? [])
                    .map((c) => cellText(c).replace(/\s+/g, " ").trim())
                    .filter(Boolean)
                    .slice(0, 4)
                    .join(" · ")
                    .slice(0, 60);
                  return (
                    <option key={row} value={row}>
                      {text ? t("file.headerRowOption", { row, text }) : t("file.headerRowEmpty", { row })}
                    </option>
                  );
                })}
              </Select>
            </FormField>
            <p className="type-caption text-fg-muted sm:col-span-2">{t("file.rows", { count: preview?.rowsTotal ?? 0 })}</p>
            {sheet.truncated ? <p className="type-caption text-warning sm:col-span-2">{t("file.truncated")}</p> : null}
          </div>
        ) : null}
      </section>

      {preview && settings ? (
        <>
          {/* 2. Colunas */}
          <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" aria-labelledby="plan-import-step-columns" id="plan-import-columns">
            <div className="flex flex-col gap-1">
              <h2 id="plan-import-step-columns" className="type-h3 text-fg">
                {t("steps.columns")}
              </h2>
              <p className="type-body-sm text-fg-muted">{t("columns.help")}</p>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2" data-testid="plan-import-columns">
              {preview.columns.map((c) => {
                const target = settings.mapping[c.index] ?? "ignore";
                const letter = columnName(c.index);
                return (
                  <li
                    key={c.index}
                    className={cn("flex min-w-0 flex-col gap-2 rounded-xl border p-3", target === "ignore" ? "border-border bg-bg" : "border-accent/40 bg-surface")}
                    data-testid="plan-import-column"
                    data-column={c.index}
                    data-target={target}
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="type-caption text-fg-subtle">{t("columns.column", { letter })}</span>
                      <span className="break-words type-body-sm font-semibold text-fg">{c.header || t("columns.untitled")}</span>
                      <span className="break-words type-caption text-fg-muted">{c.samples.length > 0 ? t("columns.samples", { values: c.samples.join(" · ") }) : t("columns.noSamples")}</span>
                    </div>
                    <Select
                      aria-label={`${t("columns.targetLabel")}: ${t("columns.column", { letter })}`}
                      selectSize="sm"
                      value={target}
                      onChange={(e) => chooseTarget(c.index, e.target.value as ColumnTarget)}
                      data-testid="plan-import-target"
                    >
                      {(["ignore", "append", ...COLUMN_TARGETS.filter((x) => x !== "ignore" && x !== "append")] as ColumnTarget[]).map((x) => {
                        const usedAt = isField(x) && x !== target ? settings.mapping.indexOf(x) : -1;
                        return (
                          <option key={x} value={x}>
                            {usedAt >= 0 ? `${t(`columns.targets.${x}`)} · ${t("columns.taken", { letter: columnName(usedAt) })}` : t(`columns.targets.${x}`)}
                          </option>
                        );
                      })}
                    </Select>
                  </li>
                );
              })}
            </ul>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={t("columns.defaultPriority")} error={preview.needsDefaultPriority > 0 && !settings.defaultPriority ? t("columns.needsDefault", { count: preview.needsDefaultPriority }) : undefined}>
                <Select
                  value={settings.defaultPriority ?? ""}
                  invalid={preview.needsDefaultPriority > 0 && !settings.defaultPriority}
                  onChange={(e) => update({ defaultPriority: (e.target.value || null) as Priority | null })}
                  data-testid="plan-import-default-priority"
                >
                  <option value="">{t("columns.choose")}</option>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {tg(`priorities.${p}.label`)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>

            {priorityValues.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border p-3" data-testid="plan-import-priority-values">
                <div className="flex flex-col gap-0.5">
                  <h3 className="type-body-sm font-semibold text-fg">{t("columns.unknownTitle")}</h3>
                  <p className="type-caption text-fg-muted">{t("columns.unknownHelp")}</p>
                </div>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {priorityValues.map((v) => {
                    const chosen = settings.priorityMap[v.key] ?? "";
                    const open = preview.unknownPriorities.some((u) => u.key === v.key);
                    return (
                      <li key={v.key} className="flex min-w-0 flex-col gap-1" data-testid="plan-import-priority-map" data-key={v.key}>
                        <span className="break-words type-caption font-semibold text-fg">{t("columns.unknownValue", { value: v.label, count: v.count })}</span>
                        <Select
                          aria-label={t("columns.unknownValue", { value: v.label, count: v.count })}
                          selectSize="sm"
                          value={chosen}
                          invalid={open}
                          onChange={(e) => update({ priorityMap: { ...settings.priorityMap, [v.key]: e.target.value as Priority | "default" } })}
                        >
                          <option value="" disabled>
                            {t("columns.choose")}
                          </option>
                          {PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                              {tg(`priorities.${p}.label`)}
                            </option>
                          ))}
                          <option value="default">{t("columns.useDefault")}</option>
                        </Select>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </section>

          {/* 3. Prévia e confirmação */}
          <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" aria-labelledby="plan-import-step-preview">
            <h2 id="plan-import-step-preview" className="type-h3 text-fg">
              {t("steps.preview")}
            </h2>
            {preview.missingName ? (
              <p className="rounded-xl border border-warning/50 bg-warning-soft px-3 py-2 type-body-sm text-fg" data-testid="plan-import-missing-name">
                {t("preview.missingName")}
              </p>
            ) : preview.tooMany ? (
              <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 type-body-sm text-fg" data-testid="plan-import-too-many">
                {t("preview.tooMany")}
              </p>
            ) : (
              <>
                <p className="type-body-sm font-semibold text-fg" data-testid="plan-import-summary" data-create={counts?.create ?? 0}>
                  {t("preview.summary", { create: counts?.create ?? 0, skip: preview.rows.length - (counts?.create ?? 0) })}
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("preview.filters.label")}>
                  {(
                    [
                      ["all", preview.rows.length],
                      ["create", counts?.create ?? 0],
                      ["skip", preview.rows.length - (counts?.create ?? 0)],
                      ["warnings", withWarnings],
                    ] as Array<[Filter, number]>
                  ).map(([f, count]) => (
                    <Button
                      key={f}
                      size="sm"
                      variant={filter === f ? "primary" : "secondary"}
                      aria-pressed={filter === f}
                      onClick={() => {
                        setFilter(f);
                        setLimit(PAGE);
                      }}
                      data-testid={`plan-import-filter-${f}`}
                    >
                      {t(`preview.filters.${f}`, { count })}
                    </Button>
                  ))}
                </div>
                {visible.length === 0 ? (
                  <p className="type-body-sm text-fg-muted">{t("preview.empty")}</p>
                ) : (
                  <ol className="flex flex-col gap-2" data-testid="plan-import-rows">
                    {visible.slice(0, limit).map((r) => (
                      <PreviewItem key={r.row} row={r} locale={locale} excluded={settings.excluded.includes(r.row)} onToggle={(include) => toggleRow(r.row, include)} issueText={issueText} />
                    ))}
                  </ol>
                )}
                {visible.length > limit ? (
                  <Button variant="secondary" size="sm" className="self-start" onClick={() => setLimit((l) => l + PAGE)} data-testid="plan-import-more">
                    {t("preview.more", { count: Math.min(PAGE, visible.length - limit) })}
                  </Button>
                ) : null}
              </>
            )}
          </section>

          <div className="sticky bottom-3 z-10 flex flex-col gap-2 rounded-2xl border border-border bg-surface-elevated p-3 shadow-lg">
            {undecided ? (
              <p className="flex items-start gap-2 type-caption text-fg" data-testid="plan-import-undecided">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <a href="#plan-import-columns" className="underline">
                  {t("preview.decide")}
                </a>
              </p>
            ) : (
              <p className="type-caption text-fg-muted">{(counts?.create ?? 0) > 0 ? t("preview.note") : t("preview.nothingToCreate")}</p>
            )}
            <Button size="lg" leadingIcon={<Upload />} onClick={confirm} loading={pending} disabled={pending || !canConfirm} data-testid="plan-import-confirm">
              {pending ? t("preview.confirming") : t("preview.confirm", { count: counts?.create ?? 0 })}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function PreviewItem({ row, locale, excluded, onToggle, issueText }: { row: PreviewRow; locale: Locale; excluded: boolean; onToggle: (include: boolean) => void; issueText: (i: RowIssue) => string }) {
  const t = useTranslations("planImport");
  const tg = useTranslations("groupProjects");
  const d = row.data;
  const outcome =
    row.outcome === "create"
      ? t("preview.outcome.create", { number: row.number ?? 0 })
      : row.outcome === "exists"
        ? t("preview.outcome.exists", { number: row.number ?? 0 })
        : row.outcome === "repeated"
          ? t("preview.outcome.repeated", { row: row.repeatedOf ?? 0 })
          : row.outcome === "number_taken"
            ? t("preview.outcome.number_taken", { number: row.number ?? 0, name: row.existing ?? "" })
            : t(`preview.outcome.${row.outcome}`);
  const details = [
    row.ownerName ? t("preview.owner", { name: row.ownerName }) : null,
    row.supportNames.length > 0 ? t("preview.support", { names: row.supportNames.join(", ") }) : null,
    row.partnerName ? (row.partnerOwnerName ? t("preview.partnerOwner", { partner: row.partnerName, name: row.partnerOwnerName }) : t("preview.partner", { name: row.partnerName })) : null,
    d?.due_on ? t("preview.due", { date: formatPlainDate(d.due_on, locale) }) : null,
    d?.value_cents !== undefined && d?.value_cents !== null ? t("preview.value", { value: formatCurrency(d.value_cents / 100, locale) }) : null,
  ].filter((x): x is string => Boolean(x));

  return (
    <li
      className={cn("flex min-w-0 flex-col gap-2 rounded-xl border p-3", row.outcome === "create" ? "border-success/40" : row.outcome === "error" ? "border-danger/40" : "border-border", excluded && "border-dashed")}
      data-testid="plan-import-row"
      data-row={row.row}
      data-outcome={row.outcome}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-xs text-fg-subtle">{t("preview.row", { row: row.row })}</span>
        <Badge size="sm" variant={OUTCOME_BADGE[row.outcome]}>
          {outcome}
        </Badge>
        {d ? <span className={cn("rounded-full border px-2 py-0.5 text-xs font-bold uppercase", PRIORITY_CLASS[d.priority])}>{tg(`priorities.${d.priority}.label`)}</span> : null}
      </div>
      <p className="break-words type-body-sm font-semibold text-fg">{row.name || t("preview.noName")}</p>
      {details.length > 0 ? <p className="break-words type-caption text-fg-muted">{details.join(" · ")}</p> : null}
      {row.errors.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {row.errors.map((e, i) => (
            <li key={`e${i}`} className="break-words type-caption font-semibold text-danger" data-testid="plan-import-row-error" data-code={e.code}>
              {issueText(e)}
            </li>
          ))}
        </ul>
      ) : null}
      {row.warnings.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {row.warnings.map((w, i) => (
            <li key={`w${i}`} className="break-words type-caption text-warning" data-testid="plan-import-row-warning" data-code={w.code}>
              {issueText(w)}
            </li>
          ))}
        </ul>
      ) : null}
      <Checkbox id={`plan-import-include-${row.row}`} label={t("preview.include", { row: row.row })} checked={!excluded} onChange={(e) => onToggle(e.target.checked)} data-testid="plan-import-include" />
    </li>
  );
}
