import { Handshake } from "lucide-react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DealOffer } from "@/components/deals/DealOffer";
import { Negotiation } from "@/components/deals/Negotiation";
import { PriorApprovalPanel } from "@/components/prior-approval/PriorApprovalPanel";
import { EmptyState } from "@/components/ui";
import { zonedDayKey } from "@/lib/calendar/grid";
import { getDealNegotiation, getDealOffer } from "@/lib/deals/queries";
import { loadDeal } from "../_lib";

type Props = { params: Promise<{ id: string }> };

// Aba Negociação do negócio (0150, Roadmap Belgos + Groscove v2, A14/D5): propostas, contrapropostas, valores,
// condições, comentários, arquivos e decisões, com autor, data e hora. Adm e Gestor registram; a equipe do negócio
// consulta. Banco ainda sem a 0150 (o site publica antes da migração): a proposta da marca da 0106, como antes.
export default async function DealNegotiationPage({ params }: Props) {
  const { id } = await params;
  const { ctx, deal } = await loadDeal(id);
  const t = await getTranslations("negotiation");
  if (deal.brand.id === "") return <EmptyState icon={<Handshake />} title={t("tab.noBrand")} size="sm" />;
  const negotiation = await getDealNegotiation(deal.id);
  if (!negotiation.available) {
    const offer = await getDealOffer(deal.id);
    return offer && offer.enabled && (offer.open || offer.rounds.length > 0) ? (
      <DealOffer portal="agency" dealId={deal.id} requestId={deal.requestId} view={offer} />
    ) : (
      <EmptyState icon={<Handshake />} title={t("tab.unavailable")} size="sm" />
    );
  }
  if (!negotiation.view) notFound();
  const today = zonedDayKey(new Date(), ctx.agency.timezone || "America/Sao_Paulo");
  return (
    <div className="flex flex-col gap-5" data-testid="deal-negotiation-page">
      <p className="type-body-sm text-fg-muted">{t("tab.description")}</p>
      {/* 0148: a proposta da Indústria à marca que espera (ou passou pela) aprovação da Presidência */}
      <div className="empty:hidden">
        <PriorApprovalPanel scope="deal" id={deal.id} agencyId={ctx.agency.id} actions={["deal_negotiation_proposal", "deal_offer_counter"]} />
      </div>
      <Negotiation
        portal="agency"
        dealId={deal.id}
        requestId={deal.requestId}
        agencyId={ctx.agency.id}
        view={negotiation.view}
        today={today}
        uploadPath={`/agencia/negocios/${deal.id}/negociacao`}
      />
    </div>
  );
}
