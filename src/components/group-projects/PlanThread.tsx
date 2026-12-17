"use client";

import { FileSpreadsheet, FileText, Image as ImageIcon, Lock, Paperclip, ScrollText, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";
import { Badge, Button, Checkbox, FilePicker, Textarea } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { addGroupProjectCommentAction, planFileUrlAction, publishPlanFileAction, removePlanFileAction, reservePlanFileAction } from "@/lib/group-projects/actions";
import { PLAN_FILE_ACCEPT, PLAN_FILE_MAX_BYTES, type PlanFileKind, type PlanSide, canBeContract, formatFileSize, guessPlanMime } from "@/lib/group-projects/format";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

// Plano de projetos (0147): conversa e anexos de um projeto ou de uma microetapa. Comentário não se edita nem se apaga
// (histórico); anexo vai para o bucket privado (o banco escolhe o caminho, o navegador envia e o banco publica) e abre por
// URL assinada de 60 s. "Só equipe Groscove" esconde da organização parceira.

export type ThreadPerson = { name: string | null; org: PlanSide | null; partner: string | null };
export type ThreadComment = { id: string; authorId: string; side: PlanSide; internal: boolean; body: string; createdAt: string };
export type ThreadFile = { id: string; name: string; mime: string; kind: PlanFileKind; size: number; internal: boolean; uploadedBy: string; side: PlanSide; createdAt: string; canRemove: boolean };

const KIND_ICON: Record<PlanFileKind, typeof FileText> = { document: FileText, contract: ScrollText, image: ImageIcon, spreadsheet: FileSpreadsheet };

type Props = {
  projectId: string;
  number: number;
  stepId: string | null;
  comments: ThreadComment[];
  files: ThreadFile[];
  people: Record<string, ThreadPerson>;
  /** Nome da organização parceira do projeto (rótulo de quem é de lá e não tem nome). */
  partnerName: string | null;
  canUpload: boolean;
  /** Equipe Groscove num projeto com organização parceira: pode marcar "só equipe Groscove". */
  canInternal: boolean;
  testId?: string;
};

export function PlanThread({ projectId, number, stepId, comments, files, people, partnerName, canUpload, canInternal, testId }: Props) {
  const t = useTranslations("groupProjects.thread");
  const locale = useLocale() as Locale;
  // a tela se atualiza pela própria ação (revalidatePlan devolve a página nova na mesma ida ao servidor, como na sala do
  // projeto): um router.refresh() a mais, logo depois de outra ação, deixava a transição pendurada em "Carregando".
  // O empurrão cobre a transição que o React às vezes deixa suspensa sem retomar (ver use-commit-nudge)
  const nudge = useCommitNudge();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [contract, setContract] = useState(false);
  const [fileInternal, setFileInternal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const mime = file ? guessPlanMime(file.name, file.type) : null;

  function who(id: string, side: PlanSide): string {
    const p = people[id];
    const org = side === "groscove" ? t("groscove") : (p?.partner ?? partnerName ?? t("partner"));
    return p?.name ? `${p.name} · ${org}` : org;
  }

  function comment(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const text = body.trim();
    if (!text) return setError(t("required"));
    start(async () => {
      const r = await addGroupProjectCommentAction({ projectId, number, stepId, body: text, internal: canInternal && internal });
      nudge();
      if (!r.ok) return setError(r.error);
      setBody("");
      setInternal(false);
      setNotice(t("sent"));
    });
  }

  function upload(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!file) return setError(t("fileRequired"));
    if (!mime) return setError(t("badType"));
    if (file.size < 1 || file.size > PLAN_FILE_MAX_BYTES) return setError(t("tooLarge"));
    start(async () => {
      const reserved = await reservePlanFileAction({ projectId, stepId, name: file.name, type: file.type, size: file.size, contract: contract && canBeContract(mime), internal: canInternal && fileInternal });
      if (!reserved.ok || !reserved.id || !reserved.path) return setError(reserved.ok ? t("uploadFailed") : reserved.error);
      // o Storage confere o tipo da parte do arquivo (File.type), não a opção contentType: vai com o tipo reservado
      // (ex.: .csv que o Windows descreve como application/vnd.ms-excel, fora da lista do bucket)
      const body = file.type === mime ? file : new File([file], file.name, { type: mime });
      const { error: uploadError } = await createClient().storage.from("agency-docs").upload(reserved.path, body, { upsert: false, contentType: mime });
      if (uploadError) return setError(t("uploadFailed"));
      const published = await publishPlanFileAction({ fileId: reserved.id, number });
      nudge();
      if (!published.ok) return setError(published.error);
      setFile(null);
      setFileKey((k) => k + 1);
      setContract(false);
      setFileInternal(false);
      setNotice(t("uploaded"));
    });
  }

  function open(id: string) {
    setError(null);
    start(async () => {
      const r = await planFileUrlAction({ fileId: id });
      if (!r.ok || !r.url) return setError(r.ok ? t("openFailed") : r.error);
      window.open(r.url, "_blank", "noopener,noreferrer");
    });
  }

  function remove(id: string, name: string) {
    if (!window.confirm(t("removeConfirm", { name }))) return;
    setError(null);
    start(async () => {
      const r = await removePlanFileAction({ fileId: id, number });
      nudge();
      if (!r.ok) return setError(r.error);
      setNotice(t("removed"));
    });
  }

  return (
    <div className="flex flex-col gap-4" data-testid={testId}>
      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold text-fg">{t("files", { count: files.length })}</h4>
        {files.length === 0 ? (
          <p className="type-caption text-fg-muted">{t("noFiles")}</p>
        ) : (
          <ul className="flex flex-col gap-1.5" data-testid="plan-files">
            {files.map((f) => {
              const Icon = KIND_ICON[f.kind];
              return (
                <li key={f.id} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2", f.internal ? "border-warning/40 bg-warning-soft/30" : "border-border bg-surface")} data-testid="plan-file">
                  <Icon className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => open(f.id)}
                      disabled={pending}
                      className="max-w-full truncate text-left text-sm font-medium text-accent-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      {f.name}
                    </button>
                    <p className="type-caption text-fg-muted">
                      {`${t(`kinds.${f.kind}`)} · ${formatFileSize(f.size, locale)} · ${who(f.uploadedBy, f.side)} · ${formatDateTime(f.createdAt, locale)}`}
                    </p>
                    {f.internal ? (
                      <Badge size="sm" variant="warning" icon={<Lock />}>
                        {t("internalBadge")}
                      </Badge>
                    ) : null}
                  </div>
                  {f.canRemove ? (
                    <button
                      type="button"
                      onClick={() => remove(f.id, f.name)}
                      disabled={pending}
                      aria-label={t("remove", { name: f.name })}
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {canUpload ? (
          <form onSubmit={upload} className="flex flex-col gap-2" data-testid="plan-file-form">
            <FilePicker key={fileKey} accept={PLAN_FILE_ACCEPT} onFileChange={setFile} data-testid="plan-file-input" />
            <p className="type-caption text-fg-muted">{t("fileHint")}</p>
            {file && canBeContract(mime) ? <Checkbox label={t("contract")} checked={contract} onChange={(e) => setContract(e.target.checked)} /> : null}
            {canInternal ? <Checkbox label={t("internal")} checked={fileInternal} onChange={(e) => setFileInternal(e.target.checked)} /> : null}
            <Button type="submit" size="sm" variant="secondary" loading={pending} disabled={!file} leadingIcon={<Paperclip />} className="w-fit">
              {t("attach")}
            </Button>
          </form>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold text-fg">{t("comments", { count: comments.length })}</h4>
        {comments.length === 0 ? (
          <p className="type-caption text-fg-muted">{t("noComments")}</p>
        ) : (
          <ol className="flex flex-col gap-1.5" data-testid="plan-comments">
            {comments.map((c) => (
              <li key={c.id} className={cn("flex flex-col gap-0.5 rounded-xl border px-3 py-2", c.internal ? "border-warning/40 bg-warning-soft/30" : "border-border bg-surface")} data-testid="plan-comment" data-internal={c.internal ? "true" : undefined}>
                <p className="flex flex-wrap items-center gap-1.5 type-caption text-fg-muted">
                  <span className="font-medium text-fg">{who(c.authorId, c.side)}</span>
                  <span>· {formatDateTime(c.createdAt, locale)}</span>
                  {c.internal ? (
                    <Badge size="sm" variant="warning" icon={<Lock />}>
                      {t("internalBadge")}
                    </Badge>
                  ) : null}
                </p>
                <p className="type-body-sm whitespace-pre-line text-fg">{c.body}</p>
              </li>
            ))}
          </ol>
        )}
        <form onSubmit={comment} className="flex flex-col gap-2" data-testid="plan-comment-form">
          <Textarea rows={2} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} aria-label={t("commentLabel")} placeholder={t("commentPlaceholder")} />
          {canInternal ? <Checkbox label={t("internal")} checked={internal} onChange={(e) => setInternal(e.target.checked)} /> : null}
          <Button type="submit" size="sm" loading={pending} disabled={body.trim() === ""} className="w-fit">
            {t("send")}
          </Button>
        </form>
      </div>

      {error ? (
        <p role="alert" className="type-caption text-danger">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="type-caption text-success">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
