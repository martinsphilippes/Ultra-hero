"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect } from "react";
import { Button, ErrorState } from "@/components/ui";
import { HEROES_PATH } from "@/lib/auth/safe-next";

type Props = { error: Error & { digest?: string }; reset: () => void };

// Limite de erro do grupo (app): cobre a Social e rotas sem error.tsx próprio. A saída é a busca de Heros, aberta a todos.
export default function AppError({ error, reset }: Props) {
  const tc = useTranslations("common.actions");
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="rounded-2xl border border-border bg-surface">
      <ErrorState
        onRetry={reset}
        digest={error.digest}
        action={
          <Button asChild variant="ghost">
            <Link href={HEROES_PATH}>{tc("search")}</Link>
          </Button>
        }
      />
    </div>
  );
}
