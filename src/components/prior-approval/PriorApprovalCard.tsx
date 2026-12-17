import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Badge, type BadgeVariant } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { safeInboxLink } from "@/lib/inbox/kinds";
import { failureKey, isOverdue, type PriorApprovalItem, type PriorApprovalStatus } from "@/lib/prior-approval/vocab";
import { PriorApprovalDecisionForm, PriorApprovalWithdrawForm } from "./PriorApprovalForms";
import { PriorApprovalSummary } from "./PriorApprovalSummary";

// Um pedido de aprovação prévia (0148): o que é, quem pediu, prazo, decisão e histórico (nada se apaga). Decidir e
// retirar aparecem só quando o banco diz que quem lê pode (can_decide / can_withdraw) e o banco confere de novo.

const STATUS_VARIANT: Record<PriorApprovalStatus, BadgeVariant> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  changes_requested: "info",
  withdrawn: "neutral",
  superseded: "neutral",
  failed: "danger",
};

export async function PriorApprovalCard({ item, showOpen = true, showTitle = true }: { item: PriorApprovalItem; showOpen?: boolean; showTitle?: boolean }) {
  const [t, locale] = await Promise.all([getTranslations("priorApproval"), getLocale() as Promise<Locale>]);
  const overdue = isOverdue(item);
  const when = (value: string) => formatDateTime(value, locale);

  return (
    <article
      className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4"
      data-testid="prior-approval-card"
      data-id={item.id}
      data-status={item.status}
      data-action={item.action}
    >
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="type-caption font-semibold uppercase tracking-wide text-fg-muted">{t(`actions.${item.action}`)}</span>
          <Badge variant={STATUS_VARIANT[item.status]} size="sm" data-testid="prior-approval-status">
            {t(`status.${item.status}`)}
          </Badge>
          {overdue ? (
            <Badge variant="danger" size="sm" data-testid="prior-approval-overdue">
              {t("item.overdue")}
            </Badge>
          ) : null}
          {item.mine ? (
            <Badge variant="neutral" size="sm">
              {t("item.mine")}
            </Badge>
          ) : null}
        </div>
        {showTitle && item.title ? <h3 className="text-base font-semibold text-fg">{item.title}</h3> : null}
        <span className="type-caption text-fg-muted">
          {t(item.requesterSide === "talent" ? "item.requestedByHero" : "item.requestedBy", { name: item.requesterLabel || "—", date: when(item.createdAt) })}
        </span>
        {item.status === "pending" ? (
          <span className="type-caption text-fg-muted" data-testid="prior-approval-deadline">
            {t("item.deadline", { date: when(item.escalateAt) })}
            {item.escalatedAt ? ` · ${t("item.escalated")}` : ""}
          </span>
        ) : null}
      </header>

      {item.requestNote ? (
        <p className="type-body-sm text-fg">
          <span className="font-semibold">{t("item.requestNote")}:</span> “{item.requestNote}”
        </p>
      ) : null}

      {item.decidedAt && item.status !== "pending" ? (
        <div className="flex flex-col gap-1 rounded-xl bg-surface-elevated p-3" data-testid="prior-approval-decision">
          <span className="type-caption font-semibold text-fg-muted">
            {t("item.decided", { role: item.decidedRole ?? "admin", name: item.decidedLabel || "—", date: when(item.decidedAt) })}
          </span>
          {item.decisionComment ? (
            <p className="type-body-sm text-fg">
              <span className="sr-only">{t("item.comment")}: </span>“{item.decisionComment}”
            </p>
          ) : null}
        </div>
      ) : null}

      {item.status === "failed" ? (
        <p role="note" className="type-body-sm font-medium text-danger" data-testid="prior-approval-failure">
          {t(`failure.${failureKey(item.failureCode)}`, { code: item.failureCode ?? "" })}
        </p>
      ) : null}

      <details className="group rounded-xl border border-border p-3" open={item.status === "pending" && item.canDecide}>
        <summary className="cursor-pointer type-body-sm font-semibold text-fg">{t("item.details")}</summary>
        <div className="mt-3 flex flex-col gap-2">
          <PriorApprovalSummary item={item} />
          {!item.valuesVisible ? <p className="type-caption text-fg-muted">{t("item.valuesHidden")}</p> : null}
        </div>
      </details>

      {item.events.length > 0 ? (
        <details className="rounded-xl border border-border p-3" data-testid="prior-approval-history">
          <summary className="cursor-pointer type-body-sm font-semibold text-fg">{t("history.title")}</summary>
          <ol className="mt-3 flex flex-col gap-2">
            {item.events.map((event, index) => (
              <li key={`${event.at}-${index}`} className="flex flex-col gap-0.5" data-event={event.event}>
                <span className="type-caption text-fg-muted">
                  <span className="font-semibold text-fg">{t(`history.events.${event.event}`)}</span>
                  {" · "}
                  {event.actor || t("history.system")}
                  {" · "}
                  {when(event.at)}
                </span>
                {event.comment ? <span className="type-body-sm text-fg">“{event.comment}”</span> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}

      {showOpen ? (
        <Link href={safeInboxLink(item.link)} className="self-start type-body-sm font-semibold text-accent-text underline underline-offset-2" data-testid="prior-approval-open">
          {t("item.open")}
        </Link>
      ) : null}

      {item.canDecide ? <PriorApprovalDecisionForm id={item.id} /> : null}
      {item.canWithdraw ? <PriorApprovalWithdrawForm id={item.id} /> : null}
    </article>
  );
}
