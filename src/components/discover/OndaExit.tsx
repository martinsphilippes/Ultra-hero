import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui";
import { BackLink } from "@/components/ui/back-link";
import { getOndaExit } from "@/lib/shop/coming-soon-server";

// Saídas que levavam à Onda. Enquanto ela está fechada para quem vê (abre em 01/01/2027; a equipe Groscove entra antes),
// levam à Social: ninguém sai de uma tela sem conteúdo para cair no "Em breve".

type BackProps = {
  /** Lugar da Onda para onde a tela volta (ex.: a aba Receitas). */
  ondaHref?: string;
  className?: string;
};

/** Voltar das telas da Onda (post, programa, página da casa) abertas por link, sem tela anterior no app. */
export async function OndaBackLink({ ondaHref, className }: BackProps) {
  const [exit, t] = await Promise.all([getOndaExit(ondaHref), getTranslations("nav.tabs")]);
  return (
    <BackLink href={exit.href} className={className}>
      {t(exit.social ? "home" : "explore")}
    </BackLink>
  );
}

type ButtonProps = {
  ondaHref?: string;
  variant?: "primary" | "secondary";
  size?: "sm";
  /** O texto do botão quando ele leva à Onda. */
  children: ReactNode;
};

/** Botão de tela sem conteúdo: não encontrado e listas vazias. */
export async function OndaExitButton({ ondaHref, variant = "primary", size, children }: ButtonProps) {
  const [exit, tc] = await Promise.all([getOndaExit(ondaHref), getTranslations("common.actions")]);
  return (
    <Button asChild variant={variant} size={size}>
      <Link href={exit.href}>{exit.social ? tc("goSocial") : children}</Link>
    </Button>
  );
}
