"use client";

import { Download, FileSpreadsheet } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { planImportFileUrlAction } from "@/lib/group-projects/import-actions";
import type { PlanImportRecord } from "@/lib/group-projects/import-queries";

type Props = { imports: PlanImportRecord[]; locale: Locale; basePath: string };

// Histórico das importações do plano (0152): quando, quem, a planilha original para baixar e os projetos que ela criou.
export function PlanImportHistory({ imports, locale, basePath }: Props) {
  const t = useTranslations("planImport.history");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(id: string) {
    setBusy(id);
    setError(null);
    const result = await planImportFileUrlAction({ importId: id });
    setBusy(null);
    if (!result.ok) return setError(t("downloadFailed"));
    window.location.assign(result.url);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="plan-import-history" data-testid="plan-import-history">
      <h2 id="plan-import-history" className="type-h3 text-fg">
        {t("title")}
      </h2>
      {error ? (
        <p role="alert" className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 type-body-sm text-fg">
          {error}
        </p>
      ) : null}
      {imports.length === 0 ? (
        <p className="type-body-sm text-fg-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {imports.map((i) => (
            <li key={i.id} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-surface p-3" data-testid="plan-import-history-item" data-id={i.id}>
              <div className="flex min-w-0 items-start gap-2">
                <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-fg-muted" aria-hidden="true" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words type-body-sm font-semibold text-fg">{i.name}</span>
                  <span className="type-caption text-fg-muted">{i.by ? t("when", { date: formatDateTime(i.appliedAt, locale), name: i.by }) : t("whenNoName", { date: formatDateTime(i.appliedAt, locale) })}</span>
                  <span className="type-caption text-fg-muted" data-testid="plan-import-history-counts">
                    {t("counts", { rows: i.rowsTotal, created: i.created, left: Math.max(0, i.rowsTotal - i.created) })}
                    {i.sheet ? ` · ${t("sheet", { sheet: i.sheet })}` : ""}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" leadingIcon={<Download />} loading={busy === i.id} disabled={busy !== null} onClick={() => void download(i.id)} data-testid="plan-import-download">
                  {t("download")}
                </Button>
              </div>
              {i.projects.length > 0 ? (
                <details className="group">
                  <summary className="cursor-pointer type-body-sm font-semibold text-accent-text">{t("projects", { count: i.projects.length })}</summary>
                  <ul className="mt-2 flex flex-col gap-1">
                    {i.projects.map((p) => (
                      <li key={p.number} className="min-w-0 break-words type-body-sm">
                        <Link href={`${basePath}/${p.number}`} className="text-fg underline">
                          {t("project", { number: p.number, name: p.name })}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
