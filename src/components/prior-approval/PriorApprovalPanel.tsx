import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { getPriorApprovalRules, getPriorApprovalsFor } from "@/lib/prior-approval/server";
import type { PriorApprovalAction, PriorApprovalScope } from "@/lib/prior-approval/vocab";
import { PriorApprovalCard } from "./PriorApprovalCard";

// Painel "Aprovação da Presidência" nas telas do item (negócio, termos, entregas, pedido da marca, patrocínio e a
// oportunidade do Hero): a regra que vale para quem lê e os pedidos daquele item, com o histórico. Sem pedido, só a linha
// da regra (quando ela vale para quem lê); sem os dois, não aparece. O banco decide quem vê cada pedido e se os valores aparecem (prior_approvals_for, 0148).
export async function PriorApprovalPanel({
  scope,
  id,
  agencyId,
  actions,
  showOpen = false,
}: {
  scope: PriorApprovalScope;
  id: string;
  /** Indústria do item, para mostrar a regra que vale para quem lê; null = a da Groscove (a única com a regra, ex.: na
   *  tela do Hero, que não sabe o id da Indústria). Sem o campo, só os pedidos. */
  agencyId?: string | null;
  /** Só estes tipos de envio (ex.: a tela de termos mostra só os termos). */
  actions?: readonly PriorApprovalAction[];
  /** Link "Abrir o item" em cada pedido (desligado quando o painel já está no próprio item). */
  showOpen?: boolean;
}) {
  const [all, rules] = await Promise.all([getPriorApprovalsFor(scope, id), agencyId !== undefined ? getPriorApprovalRules(agencyId) : Promise.resolve(null)]);
  const items = actions ? all.filter((item) => actions.includes(item.action)) : all;
  const ruleApplies = Boolean(
    rules?.appliesToMe &&
      (actions === undefined ||
        actions.some((action) => (action === "terms_send" ? rules.contracts : action === "deliverable_submit" ? rules.materials : rules.offers))),
  );
  if (items.length === 0 && !ruleApplies) return null;
  const t = await getTranslations("priorApproval.panel");
  // sem pedido: só a linha da regra (o que vai para a marca passa antes pela Presidência)
  if (items.length === 0) {
    return (
      <p className="rounded-2xl border border-border bg-surface px-4 py-3 type-body-sm text-fg-muted" data-testid="prior-approval-hint">
        {t("hint", { hours: rules?.hours ?? 24 })}
      </p>
    );
  }
  const canDecideSome = items.some((item) => item.canDecide);

  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="prior-approval-panel" aria-label={t("title")}>
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-fg">{t("title")}</h2>
        {ruleApplies && rules ? <p className="type-body-sm text-fg-muted">{t("hint", { hours: rules.hours })}</p> : null}
      </div>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id}>
            <PriorApprovalCard item={item} showOpen={showOpen} showTitle={false} />
          </li>
        ))}
      </ul>
      {canDecideSome ? (
        <Link href="/agencia/aprovacoes?aba=envios" className="self-start type-body-sm font-semibold text-accent-text underline underline-offset-2">
          {t("openQueue")}
        </Link>
      ) : null}
    </section>
  );
}
