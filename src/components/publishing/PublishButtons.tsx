"use client";

import { SquarePlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { choosePublishPageAction, setTeamPublishingAction } from "@/app/agencia/publicar/actions";
import { Button, Switch, useToast } from "@/components/ui";
import { CommitNudge } from "@/components/ui/use-commit-nudge";

/** Escolhe a página (o banco confere e registra) e abre o Novo post dela. */
export function PublishAsButton({ pageId, label, ariaLabel, primary = false, testId }: { pageId: string; label: string; ariaLabel?: string; primary?: boolean; testId?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Button
        size={primary ? "md" : "sm"}
        variant={primary ? "primary" : "secondary"}
        leadingIcon={primary ? <SquarePlus /> : undefined}
        loading={pending}
        aria-label={ariaLabel}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await choosePublishPageAction(pageId);
            if (!result.ok) setError(result.error);
            else router.push(`/agencia/publicar/${pageId}`);
          })
        }
        data-testid={testId}
      >
        {label}
      </Button>
      {error ? (
        <span role="alert" className="type-caption text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Configurações (só o Adm): toda a equipe publica, ou só Gestores e Adm. */
export function TeamPublishingSwitch({ initial, label, description, locked }: { initial: boolean; label: string; description: string; locked: boolean }) {
  const { toast } = useToast();
  const [on, setOn] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      <Switch
        id="team-publishing"
        checked={on}
        disabled={pending || locked}
        label={label}
        description={description}
        onCheckedChange={(next) =>
          startTransition(async () => {
            setError(null);
            const result = await setTeamPublishingAction(next);
            if (!result.ok) return setError(result.error);
            setOn(result.on);
            toast({ title: result.message, variant: "success" });
          })
        }
        data-testid="team-publishing"
      />
      {/* a chave não mostra o Spinner: sem isto ela podia ficar apagada depois da resposta (ver use-commit-nudge) */}
      {pending ? <CommitNudge /> : null}
      {error ? (
        <p role="alert" className="type-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
