import { Compass } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { OndaExitButton } from "@/components/discover/OndaExit";
import { EmptyState } from "@/components/ui";

// Programa inexistente ou não publicado (RLS).
export default async function ProgramNotFound() {
  const t = await getTranslations("consume.program");
  return (
    <div className="rounded-2xl border border-border bg-surface">
      <EmptyState
        icon={<Compass />}
        title={t("notFoundTitle")}
        description={t("notFoundDescription")}
        action={<OndaExitButton>{t("backToExplore")}</OndaExitButton>}
      />
    </div>
  );
}
