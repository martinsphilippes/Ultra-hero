"use client";

import { Building2, Check, FileText, Handshake, MessageSquare, MessageSquareReply, Paperclip, Send, ShieldCheck, Store, X } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { CompensationFields } from "@/components/compensation/CompensationFields";
import { CompensationView } from "@/components/compensation/CompensationView";
import { PaymentConditionFields, PaymentConditionSummary } from "@/components/finance/PaymentPlan";
import { Badge, Button, DatePicker, DateRangePicker, Dialog, FilePicker, FormField, Textarea, useToast, type BadgeVariant } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { ValueModelFields } from "@/components/value-model/ValueModelFields";
import { ValueTermsView } from "@/components/value-model/ValueTermsView";
import type { Locale } from "@/i18n/config";
import { formatDateTime, formatPlainDate } from "@/i18n/format";
import { draftFrom, draftToCompensation, isMoneyOnly, MONEY_ONLY, toDb, type CompensationDraft } from "@/lib/compensation/model";
import { negotiationActions, NEGOTIATION_MAX_FILES, NEGOTIATION_NOTE_MAX, type NegotiationEntry, type NegotiationSide, type NegotiationStatus, type NegotiationTerms, type NegotiationView } from "@/lib/deals/negotiation";
import { recordNegotiationAction, type RecordNegotiationInput } from "@/lib/deals/negotiation-actions";
import { confirmDocumentAction, reserveDocumentAction, signedUrlAction } from "@/lib/documents/actions";
import { DOCUMENT_MAX_BYTES, DOCUMENT_MIME_TYPES, type DocumentMime } from "@/lib/documents/constants";
import { conditionToDraft, draftToCondition, type PlanDraft } from "@/lib/finance/payment-plan";
import { formatFileSize } from "@/lib/group-projects/format";
import { brlToCents, centsToBrl } from "@/lib/money/brl-input";
import { createClient } from "@/lib/supabase/client";
import type { ValueModel } from "@/lib/value-model/model";

// Aba Negociação do negócio (0150, A14/D5): proposta em aberto, acordo, histórico em ordem cronológica (autor, data e
// hora) e os botões de quem registra. Indústria (Adm e Gestor): proposta, contraproposta, aceite, recusa e o que a marca
// respondeu fora da plataforma; marca: o dono decide, a equipe comenta; equipe do negócio e Hero só consultam (o Hero
// sem valores, condição, comentários e arquivos — o banco já não manda). Arquivos vão para os documentos do negócio
// (bucket privado) e abrem por URL assinada de 60 s.

export type NegotiationPortal = "agency" | "brand" | "talent";

type Props = {
  portal: NegotiationPortal;
  dealId: string;
  requestId: string | null;
  /** Indústria do negócio, quando o banco ainda não a manda na visão (para anexar arquivos). */
  agencyId?: string | null;
  view: NegotiationView;
  today: string;
  /** Página revalidada depois de anexar (a aba da Indústria ou a campanha da marca). */
  uploadPath: string | null;
};

type Dialogs = { kind: "proposal" | "accept" | "decline"; side: NegotiationSide } | null;

type ProposalDraft = {
  side: NegotiationSide;
  amountText: string;
  valueModel: ValueModel;
  maxHeroes: number | null;
  comp: CompensationDraft;
  pay: PlanDraft;
  deliverBy: string;
  periodStart: string;
  periodEnd: string;
  note: string;
};

type PickedFile = { key: string; file: File; id: string | null };

const STATUS_VARIANT: Record<NegotiationStatus, BadgeVariant> = { open: "info", agreed: "success", declined: "warning", empty: "neutral" };

function draftFromTerms(base: NegotiationTerms | null, side: NegotiationSide, today: string): ProposalDraft {
  const comp = base?.compensation ?? MONEY_ONLY;
  const money = comp.money;
  return {
    side,
    amountText: money ? centsToBrl(base?.amountCents ?? null) : "",
    valueModel: money ? (base?.valueModel ?? "fixo") : "fixo",
    maxHeroes: money && base?.valueModel === "por_heroi" ? (base.maxHeroes ?? null) : null,
    comp: draftFrom(comp, centsToBrl),
    pay: conditionToDraft(base?.payment ?? null, today),
    deliverBy: base?.deliverBy ?? "",
    periodStart: base?.periodStart ?? "",
    periodEnd: base?.periodEnd ?? "",
    note: "",
  };
}

function periodText(t: Pick<NegotiationTerms, "periodStart" | "periodEnd">, locale: Locale): string | null {
  if (!t.periodStart) return null;
  const a = formatPlainDate(t.periodStart, locale);
  return t.periodEnd && t.periodEnd !== t.periodStart ? `${a} – ${formatPlainDate(t.periodEnd, locale)}` : a;
}

// ---------------------------------------------------------------- termos (proposta em aberto, acordo e histórico)
function TermsList({ terms, values, testId }: { terms: NegotiationTerms; values: boolean; testId?: string }) {
  const t = useTranslations("negotiation.terms");
  const tc = useTranslations("compensation");
  const locale = useLocale() as Locale;
  const c = terms.compensation;
  const moneyOnly = isMoneyOnly(c);
  const period = periodText(terms, locale);
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2" data-testid={testId}>
      <div className="flex flex-col gap-1">
        <dt className="type-caption text-fg-muted">{moneyOnly ? t("value") : tc("label")}</dt>
        <dd className="flex flex-col gap-1.5">
          {values && c.money ? (
            terms.amountCents !== null ? (
              <ValueTermsView model={terms.valueModel} amountCents={terms.amountCents} maxHeroes={terms.maxHeroes} />
            ) : (
              <span className="text-fg-muted">{t("noValue")}</span>
            )
          ) : null}
          {!values && moneyOnly ? <span className="text-fg-muted">{t("valueHidden")}</span> : null}
          {moneyOnly ? null : <CompensationView compensation={c} canValues={values} />}
        </dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="type-caption text-fg-muted">{t("deliverBy")}</dt>
        <dd className={terms.deliverBy ? "text-fg" : "text-fg-muted"}>{terms.deliverBy ? formatPlainDate(terms.deliverBy, locale) : t("missing")}</dd>
      </div>
      {values ? (
        <div className="flex flex-col gap-1 sm:col-span-2">
          <dt className="type-caption text-fg-muted">{t("payment")}</dt>
          <dd>{terms.payment ? <PaymentConditionSummary condition={terms.payment} testId={testId ? `${testId}-payment` : undefined} /> : <span className="text-fg-muted">{c.money || c.performance ? t("missing") : t("paymentOptional")}</span>}</dd>
        </div>
      ) : null}
      {period ? (
        <div className="flex flex-col gap-1">
          <dt className="type-caption text-fg-muted">{t("period")}</dt>
          <dd className="text-fg">{period}</dd>
        </div>
      ) : null}
    </dl>
  );
}

// ---------------------------------------------------------------- arquivos
function DocumentLinks({ docs }: { docs: NegotiationEntry["documents"] }) {
  const t = useTranslations("negotiation.files");
  const locale = useLocale() as Locale;
  const { toast } = useToast();
  const [pending, start] = useTransition();
  if (docs.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1" data-testid="negotiation-files">
      {docs.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
          <FileText className="size-4 text-fg-muted" aria-hidden="true" />
          <button
            type="button"
            className="font-medium text-accent-text underline-offset-2 hover:underline disabled:opacity-60"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await signedUrlAction({ id: d.id });
                if (!r.ok || !r.url) {
                  toast({ title: r.ok ? t("openFailed") : r.error, variant: "error" });
                  return;
                }
                window.open(r.url, "_blank", "noopener,noreferrer");
              })
            }
          >
            {d.title}
          </button>
          {d.sizeBytes > 0 ? <span className="type-caption text-fg-muted">{formatFileSize(d.sizeBytes, locale)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function FilesField({ files, onChange, disabled }: { files: PickedFile[]; onChange: (files: PickedFile[]) => void; disabled: boolean }) {
  const t = useTranslations("negotiation.files");
  const [pickerKey, setPickerKey] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  function add(file: File | null) {
    setPickerKey((k) => k + 1);
    if (!file) return;
    if (!(DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) return setProblem(t("type"));
    if (file.size > DOCUMENT_MAX_BYTES) return setProblem(t("size"));
    if (files.length >= NEGOTIATION_MAX_FILES) return setProblem(t("tooMany", { max: NEGOTIATION_MAX_FILES }));
    setProblem(null);
    onChange([...files, { key: `${file.name}-${file.size}-${Date.now()}`, file, id: null }]);
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5 text-sm font-medium text-fg">
        <Paperclip className="size-4" aria-hidden="true" />
        {t("label")}
      </span>
      {files.length > 0 ? (
        <ul className="flex flex-col gap-1" data-testid="negotiation-picked-files">
          {files.map((f) => (
            <li key={f.key} className="flex items-center gap-2 text-sm text-fg">
              <span className="truncate">{f.file.name}</span>
              <button type="button" className="type-caption text-danger underline-offset-2 hover:underline" disabled={disabled} onClick={() => onChange(files.filter((x) => x.key !== f.key))}>
                {t("remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.length < NEGOTIATION_MAX_FILES ? (
        <FilePicker key={pickerKey} accept={DOCUMENT_MIME_TYPES.join(",")} disabled={disabled} onFileChange={add} aria-label={t("add")} data-testid="negotiation-file-input" />
      ) : null}
      <p className="type-caption text-fg-muted">{t("hint")}</p>
      {problem ? (
        <p role="alert" className="type-caption text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- histórico
function EntryRow({ entry, values }: { entry: NegotiationEntry; values: boolean }) {
  const t = useTranslations("negotiation");
  const locale = useLocale() as Locale;
  const SideIcon = entry.side === "agency" ? Building2 : Store;
  const terms = entry.kind === "proposal" || entry.kind === "counter" || entry.kind === "accept";
  return (
    <li className="relative flex flex-col gap-1.5" data-testid="negotiation-entry" data-kind={entry.kind} data-side={entry.side}>
      <span className="absolute -left-[1.42rem] top-1 flex size-5 items-center justify-center rounded-full border border-border bg-surface">
        {entry.kind === "comment" ? <MessageSquare className="size-3 text-fg-muted" aria-hidden="true" /> : <SideIcon className="size-3 text-accent-text" aria-hidden="true" />}
      </span>
      <span className="text-sm font-semibold text-fg">{t(`history.kind.${entry.kind}`, { side: entry.side })}</span>
      <span className="type-caption text-fg-muted">
        {entry.actorLabel ? `${entry.actorLabel} · ` : ""}
        {entry.createdAt ? formatDateTime(entry.createdAt, locale) : ""}
        {entry.recordedSide !== entry.side ? ` · ${t("history.recordedByAgency")}` : ""}
      </span>
      {terms ? <TermsList terms={entry} values={values} /> : null}
      {entry.note ? <p className="whitespace-pre-wrap type-body-sm text-fg">“{entry.note}”</p> : null}
      <DocumentLinks docs={entry.documents} />
    </li>
  );
}

// ---------------------------------------------------------------- aba
export function Negotiation({ portal, dealId, requestId, agencyId, view, today, uploadPath }: Props) {
  const t = useTranslations("negotiation");
  const tcomp = useTranslations("compensation");
  const tplan = useTranslations("payments.plan");
  const locale = useLocale() as Locale;
  const { toast } = useToast();
  const nudge = useCommitNudge();
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [draft, setDraft] = useState<ProposalDraft>(() => draftFromTerms(null, "agency", today));
  const [answerNote, setAnswerNote] = useState("");
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [comment, setComment] = useState("");
  const [commentFiles, setCommentFiles] = useState<PickedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const acts = negotiationActions(view);
  const own: NegotiationSide = portal === "brand" ? "brand" : "agency";
  const live = view.live;
  const fromOther = live !== null && portal !== "talent" && live.side !== own;
  const set = (patch: Partial<ProposalDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // os arquivos são reservados na Indústria do negócio (a que o banco manda; a da página, se faltar)
  const docAgency = view.agencyId ?? agencyId ?? null;
  const canAttach = docAgency !== null && uploadPath !== null;

  async function uploadAll(list: PickedFile[], onUpdate: (next: PickedFile[]) => void): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
    if (list.length === 0) return { ok: true, ids: [] };
    if (!docAgency || !uploadPath) return { ok: false, error: t("files.failed") };
    const next = [...list];
    for (let i = 0; i < next.length; i++) {
      const item = next[i];
      if (item.id) continue;
      const mime = item.file.type as DocumentMime;
      const reserved = await reserveDocumentAction({
        agencyId: docAgency,
        scopeType: "deal",
        scopeId: dealId,
        kind: "other",
        title: item.file.name.trim().slice(0, 120) || t("files.untitled"),
        mimeType: mime,
        sizeBytes: item.file.size,
        // a Indústria anexa sem compartilhar; ao registrar, o banco compartilha com a marca o que entrou na negociação
        shareBrand: false,
        revalidate: uploadPath,
      });
      if (!reserved.ok || !reserved.id || !reserved.path) return { ok: false, error: reserved.ok ? t("files.failed") : reserved.error };
      const { error: uploadError } = await createClient().storage.from("agency-docs").upload(reserved.path, item.file, { upsert: false, contentType: mime });
      if (uploadError) return { ok: false, error: t("files.failed") };
      const confirmed = await confirmDocumentAction({ id: reserved.id, revalidate: uploadPath });
      if (!confirmed.ok) return { ok: false, error: confirmed.error };
      next[i] = { ...item, id: reserved.id };
      onUpdate([...next]);
    }
    return { ok: true, ids: next.map((f) => f.id!) };
  }

  /** Registra (dentro da transição de quem chama): true quando deu certo (toast já mostrado). */
  async function record(entry: RecordNegotiationInput["entry"], setFail: (e: string | null) => void): Promise<boolean> {
    const result = await recordNegotiationAction({ portal: portal === "brand" ? "brand" : "agency", dealId, requestId, entry });
    nudge();
    if (!result.ok) {
      setFail(result.error);
      return false;
    }
    toast({ title: result.message, variant: result.status === "pending_approval" ? "info" : "success" });
    return true;
  }

  function openProposal(side: NegotiationSide) {
    setError(null);
    setFiles([]);
    // começa da proposta em aberto (contraproposta ou revisão); sem ela, do último acordo
    setDraft(draftFromTerms(live ?? view.agreed, side, today));
    setDialog({ kind: "proposal", side });
  }

  function openAnswer(kind: "accept" | "decline", side: NegotiationSide) {
    setError(null);
    setFiles([]);
    setAnswerNote("");
    setDialog({ kind, side });
  }

  function submitProposal() {
    setError(null);
    const checked = draftToCompensation(draft.comp, brlToCents);
    if (!checked.ok) return setError(tcomp(`errors.${checked.error}`));
    const compensation = toDb(checked.value);
    const needsCondition = compensation.money || compensation.performance !== null;
    let payment = null;
    if (needsCondition) {
      const cond = draftToCondition(draft.pay, today);
      if (!cond.ok) return setError(tplan(`errors.${cond.problem}`));
      payment = cond.condition;
    }
    if (!draft.deliverBy) return setError(t("errors.deadline_required"));
    const money = compensation.money;
    start(async () => {
      const up = await uploadAll(files, setFiles);
      if (!up.ok) return setError(up.error);
      const ok = await record(
        {
          kind: "proposal",
          side: draft.side,
          amountCents: money ? brlToCents(draft.amountText) : null,
          valueModel: money ? draft.valueModel : "fixo",
          maxHeroes: money && draft.valueModel === "por_heroi" ? draft.maxHeroes : null,
          compensation,
          payment,
          deliverBy: draft.deliverBy,
          periodStart: draft.periodStart,
          periodEnd: draft.periodStart ? draft.periodEnd : "",
          note: draft.note,
          documentIds: up.ids,
        },
        setError,
      );
      if (ok) {
        setDialog(null);
        setFiles([]);
      }
    });
  }

  function submitAnswer(kind: "accept" | "decline", side: NegotiationSide) {
    if (!live) return;
    setError(null);
    start(async () => {
      const up = await uploadAll(files, setFiles);
      if (!up.ok) return setError(up.error);
      const ok = await record({ kind, side, target: live.id, note: answerNote, documentIds: up.ids }, setError);
      if (ok) {
        setDialog(null);
        setFiles([]);
      }
    });
  }

  function submitComment() {
    setCommentError(null);
    if (!comment.trim() && commentFiles.length === 0) return setCommentError(t("errors.note_required"));
    start(async () => {
      const up = await uploadAll(commentFiles, setCommentFiles);
      if (!up.ok) return setCommentError(up.error);
      const ok = await record({ kind: "comment", note: comment, documentIds: up.ids }, setCommentError);
      if (ok) {
        setComment("");
        setCommentFiles([]);
      }
    });
  }

  // situação em uma linha, do ponto de vista de quem lê
  const statusLine = (() => {
    if (!view.open && view.status !== "agreed") return t("status.closed");
    if (view.status === "agreed") return t("status.agreed", { date: view.agreed?.createdAt ? formatPlainDate(view.agreed.createdAt.slice(0, 10), locale) : "" });
    if (view.status === "declined") return t(`status.declined.${portal}`);
    if (!live) return t(`status.empty.${portal}`);
    if (portal === "talent") return t("status.talentOpen", { side: live.side });
    if (live.side === own) return t(`status.waiting.${portal}`);
    return live.complete ? t(`status.yourTurn.${portal}`) : t(`status.incomplete.${portal}`);
  })();

  const errorLine = error ? (
    <p role="alert" className="type-body-sm text-danger">
      {error}
    </p>
  ) : null;
  const footer = (label: string, run: () => void, testId: string, danger = false) => (
    <>
      <Button type="button" variant="secondary" onClick={() => setDialog(null)} disabled={pending}>
        {t("actions.back")}
      </Button>
      <Button type="button" variant={danger ? "danger" : "primary"} onClick={run} loading={pending} data-testid={testId}>
        {label}
      </Button>
    </>
  );
  const showCondition = draft.comp.money || draft.comp.performance;
  const mineToBrand = dialog?.kind === "proposal" && dialog.side === "agency" && portal === "agency";

  return (
    <section id="negociacao" className="flex scroll-mt-20 flex-col gap-5" aria-labelledby="negotiation-title" data-testid="negotiation" data-status={view.status}>
      <div className={`flex flex-col gap-3 rounded-2xl border p-4 sm:p-5 ${fromOther && acts.propose ? "border-accent/50 bg-accent-soft/40" : view.status === "agreed" ? "border-success/30 bg-success-soft/30" : "border-border bg-surface"}`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="negotiation-title" className="flex items-center gap-2 text-base font-semibold text-fg">
            <Handshake className={`size-5 ${view.status === "agreed" ? "text-success" : "text-accent-text"}`} aria-hidden="true" />
            {t("title")}
          </h2>
          <Badge size="sm" variant={STATUS_VARIANT[view.status]} data-testid="negotiation-status-badge">
            {t(`statusBadge.${view.status}`)}
          </Badge>
        </div>
        <p role="status" className="text-sm font-medium text-fg" data-testid="negotiation-status">
          {statusLine}
        </p>
        {view.pendingApproval ? (
          <p className="flex items-start gap-2 rounded-xl border border-info/40 bg-info-soft px-3 py-2 type-body-sm text-fg" data-testid="negotiation-pending-approval">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {view.pendingApproval.mine
              ? t("approval.pendingMine", { date: formatDateTime(view.pendingApproval.createdAt, locale) })
              : t("approval.pending", { name: view.pendingApproval.requesterLabel || "—", date: formatDateTime(view.pendingApproval.createdAt, locale) })}
          </p>
        ) : null}

        {live ? (
          <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3" data-testid="negotiation-live" data-side={live.side} data-complete={live.complete ? "true" : "false"}>
            <p className="type-caption font-medium text-fg-muted">
              {live.id === "request" ? t("live.request") : t("live.title", { side: live.side })}
              {live.actorLabel ? ` · ${live.actorLabel}` : ""}
              {live.createdAt ? ` · ${formatDateTime(live.createdAt, locale)}` : ""}
            </p>
            <TermsList terms={live} values={view.values} testId="negotiation-live-terms" />
            {!live.complete && portal !== "talent" ? <p className="type-caption text-warning">{t("live.incomplete")}</p> : null}
          </div>
        ) : null}

        {acts.propose || acts.accept || acts.decline || acts.recordBrand ? (
          <div className="flex flex-col gap-2">
            <div className="grid gap-2 sm:flex sm:flex-wrap">
              {acts.accept ? (
                <Button type="button" size="lg" leadingIcon={<Check />} onClick={() => openAnswer("accept", own)} className="w-full sm:w-auto" data-testid="negotiation-accept">
                  {t("actions.accept")}
                </Button>
              ) : null}
              {acts.propose ? (
                <Button type="button" size="lg" variant={acts.accept || !fromOther ? "secondary" : "primary"} leadingIcon={<MessageSquareReply />} onClick={() => openProposal(own)} className="w-full sm:w-auto" data-testid="negotiation-propose">
                  {fromOther ? t("actions.counter") : live && live.side === own ? t("actions.revise") : t("actions.propose")}
                </Button>
              ) : null}
              {acts.decline ? (
                <Button type="button" size="lg" variant="ghost" leadingIcon={<X />} onClick={() => openAnswer("decline", own)} className="w-full sm:w-auto" data-testid="negotiation-decline">
                  {t("actions.decline")}
                </Button>
              ) : null}
            </div>
            {acts.incomplete ? <p className="type-caption text-fg-muted">{t("live.answerWithProposal")}</p> : null}
            {acts.recordBrand ? (
              <details className="rounded-xl border border-dashed border-border px-3 py-2" data-testid="negotiation-record-brand">
                <summary className="cursor-pointer text-sm font-medium text-fg">{t("recordBrand.title")}</summary>
                <p className="mt-1 type-caption text-fg-muted">{t("recordBrand.hint")}</p>
                <div className="mt-2 grid gap-2 sm:flex sm:flex-wrap">
                  <Button type="button" variant="secondary" size="sm" leadingIcon={<Store />} onClick={() => openProposal("brand")} data-testid="negotiation-brand-proposal">
                    {t("recordBrand.proposal")}
                  </Button>
                  {acts.recordBrandAccept ? (
                    <Button type="button" variant="secondary" size="sm" leadingIcon={<Check />} onClick={() => openAnswer("accept", "brand")} data-testid="negotiation-brand-accept">
                      {t("recordBrand.accept")}
                    </Button>
                  ) : null}
                  {acts.recordBrandDecline ? (
                    <Button type="button" variant="ghost" size="sm" leadingIcon={<X />} onClick={() => openAnswer("decline", "brand")} data-testid="negotiation-brand-decline">
                      {t("recordBrand.decline")}
                    </Button>
                  ) : null}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
        {portal === "brand" && view.open && !view.canRecord ? <p className="type-caption text-fg-muted">{t("ownerOnly")}</p> : null}
        {portal === "agency" && view.open && !view.canRecord ? <p className="type-caption text-fg-muted">{t("readOnlyAgency")}</p> : null}
      </div>

      {view.agreed ? (
        <section className="flex flex-col gap-3 rounded-2xl border border-success/30 bg-surface p-4 sm:p-5" aria-labelledby="negotiation-agreed-title" data-testid="negotiation-agreed">
          <h3 id="negotiation-agreed-title" className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Check className="size-4 text-success" aria-hidden="true" />
            {t("agreed.title")}
          </h3>
          <p className="type-caption text-fg-muted">
            {t("agreed.by", { side: view.agreed.side, name: view.agreed.actorLabel || "—", date: view.agreed.createdAt ? formatDateTime(view.agreed.createdAt, locale) : "" })}
          </p>
          <TermsList terms={view.agreed} values={view.values} testId="negotiation-agreed-terms" />
          {portal === "agency" && view.values ? <p className="type-caption text-fg-muted">{t("agreed.next")}</p> : null}
        </section>
      ) : null}

      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5" aria-labelledby="negotiation-history-title">
        <h3 id="negotiation-history-title" className="text-sm font-semibold text-fg">
          {t("history.title")}
        </h3>
        {view.entries.length === 0 ? (
          <p className="type-body-sm text-fg-muted">{t("history.empty")}</p>
        ) : (
          <ol className="flex flex-col gap-4 border-l-2 border-border pl-4" data-testid="negotiation-history">
            {view.entries.map((e) => (
              <EntryRow key={e.id} entry={e} values={view.values} />
            ))}
          </ol>
        )}
        {portal === "talent" ? <p className="type-caption text-fg-muted">{t("talentHint")}</p> : null}
      </section>

      {acts.comment ? (
        <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5" aria-labelledby="negotiation-comment-title" data-testid="negotiation-comment-box">
          <h3 id="negotiation-comment-title" className="text-sm font-semibold text-fg">
            {t("comment.title")}
          </h3>
          <FormField label={t("comment.label")} hint={t("comment.hint")}>
            <Textarea value={comment} rows={3} maxLength={NEGOTIATION_NOTE_MAX} onChange={(e) => setComment(e.target.value)} disabled={pending} data-testid="negotiation-comment" />
          </FormField>
          {canAttach ? <FilesField files={commentFiles} onChange={setCommentFiles} disabled={pending} /> : null}
          {commentError ? (
            <p role="alert" className="type-body-sm text-danger">
              {commentError}
            </p>
          ) : null}
          <Button type="button" leadingIcon={<Send />} onClick={submitComment} loading={pending} className="w-full sm:w-fit" data-testid="negotiation-comment-send">
            {t("comment.send")}
          </Button>
        </section>
      ) : null}

      {/* proposta / contraproposta (própria ou da marca, registrada pela Indústria); aceite e recusa. Só para quem
          registra: o Hero, a equipe da marca e o Colaborador não recebem os formulários */}
      {view.canRecord ? (
        <>
          <Dialog
            open={dialog?.kind === "proposal"}
            onOpenChange={(o) => !o && setDialog(null)}
            title={dialog?.side === "brand" && portal === "agency" ? t("proposalDialog.titleBrand") : fromOther ? t("proposalDialog.titleCounter") : t("proposalDialog.title")}
            description={dialog?.side === "brand" && portal === "agency" ? t("proposalDialog.hintBrand") : t("proposalDialog.hint")}
            footer={footer(mineToBrand && view.needsApproval ? t("actions.askApproval") : t("actions.send"), submitProposal, "negotiation-proposal-run")}
          >
            <div className="flex flex-col gap-4" data-testid="negotiation-proposal-form">
              {mineToBrand && view.needsApproval ? (
                <p className="flex items-start gap-2 rounded-xl border border-info/40 bg-info-soft px-3 py-2 type-body-sm text-fg" data-testid="negotiation-needs-approval">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {t("approval.needed")}
                </p>
              ) : null}
              <CompensationFields
                idPrefix="negotiation"
                draft={draft.comp}
                onChange={(comp) => set({ comp })}
                disabled={pending}
                money={
                  <ValueModelFields
                    idPrefix="negotiation"
                    model={draft.valueModel}
                    onModelChange={(m) => set({ valueModel: m, maxHeroes: m === "por_heroi" ? (draft.maxHeroes ?? 3) : null })}
                    amountText={draft.amountText}
                    onAmountChange={(text) => set({ amountText: text })}
                    maxHeroes={draft.maxHeroes}
                    onMaxHeroesChange={(n) => set({ maxHeroes: n })}
                    disabled={pending}
                    amountTestId="negotiation-amount"
                    required
                  />
                }
              />
              {showCondition ? (
                <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-3" data-testid="negotiation-payment">
                  <legend className="px-1 text-sm font-semibold text-fg">
                    {t("terms.payment")}
                    <span aria-hidden="true" className="ml-0.5 text-danger">
                      *
                    </span>
                  </legend>
                  <PaymentConditionFields draft={draft.pay} onChange={(patch) => set({ pay: { ...draft.pay, ...patch } })} today={today} disabled={pending} testIdPrefix="negotiation-pay" />
                </fieldset>
              ) : (
                <p className="type-caption text-fg-muted">{t("terms.paymentOptional")}</p>
              )}
              <FormField label={t("terms.deliverBy")} required hint={t("proposalDialog.deliverByHint")}>
                <DatePicker value={draft.deliverBy} onChange={(v) => set({ deliverBy: v })} disabled={pending} data-testid="negotiation-deliver-by" />
              </FormField>
              <FormField label={t("terms.period")} hint={t("proposalDialog.periodHint")}>
                <DateRangePicker start={draft.periodStart} end={draft.periodEnd} onChange={(a, b) => set({ periodStart: a, periodEnd: b })} disabled={pending} data-testid="negotiation-period" />
              </FormField>
              <FormField label={t("proposalDialog.note")}>
                <Textarea value={draft.note} rows={3} maxLength={NEGOTIATION_NOTE_MAX} onChange={(e) => set({ note: e.target.value })} disabled={pending} data-testid="negotiation-note" />
              </FormField>
              {canAttach ? <FilesField files={files} onChange={setFiles} disabled={pending} /> : null}
              {errorLine}
            </div>
          </Dialog>

          {/* aceite e recusa da proposta em aberto (própria resposta ou a da marca, registrada pela Indústria) */}
          <Dialog
            open={dialog?.kind === "accept"}
            onOpenChange={(o) => !o && setDialog(null)}
            title={dialog?.side === "brand" && portal === "agency" ? t("acceptDialog.titleBrand") : t("acceptDialog.title")}
            description={t("acceptDialog.hint")}
            footer={footer(t("actions.acceptShort"), () => submitAnswer("accept", dialog?.side ?? own), "negotiation-accept-run")}
          >
            <div className="flex flex-col gap-3">
              {live ? <TermsList terms={live} values={view.values} /> : null}
              <FormField label={t("acceptDialog.note")}>
                <Textarea value={answerNote} rows={2} maxLength={NEGOTIATION_NOTE_MAX} onChange={(e) => setAnswerNote(e.target.value)} disabled={pending} />
              </FormField>
              {canAttach ? <FilesField files={files} onChange={setFiles} disabled={pending} /> : null}
              {errorLine}
            </div>
          </Dialog>
          <Dialog
            open={dialog?.kind === "decline"}
            onOpenChange={(o) => !o && setDialog(null)}
            title={dialog?.side === "brand" && portal === "agency" ? t("declineDialog.titleBrand") : t("declineDialog.title")}
            description={t("declineDialog.hint")}
            footer={footer(t("actions.decline"), () => submitAnswer("decline", dialog?.side ?? own), "negotiation-decline-run", true)}
          >
            <div className="flex flex-col gap-3">
              <FormField label={t("declineDialog.reason")}>
                <Textarea value={answerNote} rows={3} maxLength={NEGOTIATION_NOTE_MAX} onChange={(e) => setAnswerNote(e.target.value)} disabled={pending} data-testid="negotiation-decline-reason" />
              </FormField>
              {canAttach ? <FilesField files={files} onChange={setFiles} disabled={pending} /> : null}
              {errorLine}
            </div>
          </Dialog>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- resumo (visão geral do negócio)
/** Cartão curto na visão geral do negócio: situação, a proposta em aberto ou o acordo e o link para a aba. */
export function NegotiationCard({ view, href, children }: { view: NegotiationView; href: string; children?: ReactNode }) {
  const t = useTranslations("negotiation");
  const acts = negotiationActions(view);
  const live = view.live;
  const yourTurn = Boolean(live && live.side !== "agency" && acts.propose);
  return (
    <section
      className={`flex flex-col gap-3 rounded-2xl border p-4 sm:p-5 ${yourTurn ? "border-accent/50 bg-accent-soft/40" : view.status === "agreed" ? "border-success/30 bg-success-soft/30" : "border-border bg-surface"}`}
      aria-labelledby="negotiation-card-title"
      data-testid="negotiation-card"
      data-status={view.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="negotiation-card-title" className="flex items-center gap-2 text-base font-semibold text-fg">
          <Handshake className="size-5 text-accent-text" aria-hidden="true" />
          {t("title")}
        </h2>
        <Badge size="sm" variant={STATUS_VARIANT[view.status]}>
          {t(`statusBadge.${view.status}`)}
        </Badge>
      </div>
      {view.agreed ? <TermsList terms={view.agreed} values={view.values} /> : live ? <TermsList terms={live} values={view.values} /> : <p className="type-body-sm text-fg-muted">{t("status.empty.agency")}</p>}
      {children}
      <Link href={href} className="w-fit text-sm font-medium text-accent-text underline-offset-2 hover:underline" data-testid="negotiation-card-link">
        {yourTurn ? t("card.answer") : t("card.open")}
      </Link>
    </section>
  );
}
