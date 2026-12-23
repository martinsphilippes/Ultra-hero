import { SquarePlus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Button } from "@/components/ui";
import { publishShortcut } from "@/lib/publishing/shortcut";

/** Social: a faixa "Publicar foto ou vídeo", só para quem publica (a equipe da Indústria e os Heros). */
export async function PublishBar() {
  const target = await publishShortcut();
  if (!target) return null;
  const t = await getTranslations("discover.publish");
  return (
    <div className="px-gutter md:px-0">
      <Link
        href={target.href}
        data-testid="publish-bar"
        data-as={target.as}
        className="flex min-h-14 items-center gap-3 rounded-2xl border border-border bg-surface px-4 text-sm font-semibold text-fg transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <SquarePlus className="size-5 shrink-0 text-accent-text" aria-hidden="true" />
        {t("bar")}
      </Link>
    </div>
  );
}

/** Onda: o botão "Publicar", só para a equipe da Indústria (a Onda é o que ela publica). */
export async function PublishOndaButton({ secondary = false }: { secondary?: boolean }) {
  const target = await publishShortcut();
  if (target?.as !== "team") return null;
  const t = await getTranslations("discover.publish");
  return (
    <Button asChild variant={secondary ? "secondary" : "primary"} leadingIcon={<SquarePlus />}>
      <Link href={target.href} data-testid="publish-onda">
        {t("button")}
      </Link>
    </Button>
  );
}
