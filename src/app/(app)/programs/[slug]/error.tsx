"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect } from "react";
import { Button, ErrorState } from "@/components/ui";
import { SOCIAL_TAB } from "@/lib/auth/safe-next";

type Props = { error: Error & { digest?: string }; reset: () => void };

// Erro da página de programa (dentro da casca do app).
export default function ProgramError({ error, reset }: Props) {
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
            <Link href={SOCIAL_TAB}>{tc("goHome")}</Link>
          </Button>
        }
      />
    </div>
  );
}
