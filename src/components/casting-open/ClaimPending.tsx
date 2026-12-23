import { Clock } from "lucide-react";
import { getTranslations } from "next-intl/server";

// O pedido "Sou eu" foi enviado e espera quem aprova (0126/0157).
export async function ClaimPending({ talent, agency }: { talent: string; agency: string }) {
  const t = await getTranslations("heroClaim");
  return (
    <div className="flex items-start gap-3 rounded-2xl border-2 border-accent bg-accent-soft p-4" data-testid="hero-claim-pending">
      <Clock className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden="true" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold text-fg">{t("pendingTitle")}</p>
        <p className="type-body-sm text-fg-muted">{t("pendingBody", { talent, agency })}</p>
      </div>
    </div>
  );
}
