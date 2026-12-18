"use client";

import { Building2, UserMinus, UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type FormEvent, useState, useTransition } from "react";
import { Badge, Button, FormField, Input } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import { addPlanPartnerMemberAction, removePlanPartnerMemberAction, savePlanPartnerAction } from "@/lib/group-projects/actions";

// Organizações parceiras do plano (0147): o Adm da Groscove cadastra a organização (ex.: Belgos) e as pessoas dela pela
// conta que já existe; a equipe vê a lista. Tirar a pessoa corta o acesso na hora; o que ela fez fica no histórico.

export type PartnerAdminItem = {
  id: string;
  name: string;
  status: "active" | "archived";
  projects: number;
  members: { userId: string; name: string; email: string | null }[];
};

export function PartnerAdmin({ partners, canManage }: { partners: PartnerAdminItem[]; canManage: boolean }) {
  const t = useTranslations("groupProjects.partners");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nudge = useCommitNudge();

  function run(action: () => Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await action();
      nudge();
      if (!r.ok) return setError(r.error ?? t("failed"));
      after?.();
      // a ação revalida a página e a devolve atualizada na mesma ida ao servidor (sem router.refresh() a mais); o
      // nudge() cobre a transição que o React às vezes deixa suspensa sem retomar (ver use-commit-nudge)
      setNotice(done);
    });
  }

  function create(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return;
    run(() => savePlanPartnerAction({ id: null, name: name.trim(), status: "active" }), t("created"), () => setName(""));
  }

  return (
    <div className="flex flex-col gap-4" data-testid="plan-partners">
      {canManage ? (
        <form onSubmit={create} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-end" data-testid="partner-create">
          <FormField label={t("newName")} className="flex-1">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <Button type="submit" loading={pending} disabled={name.trim().length < 2} leadingIcon={<Building2 />}>
            {t("create")}
          </Button>
        </form>
      ) : (
        <p className="type-caption text-fg-muted">{t("readOnly")}</p>
      )}

      {error ? (
        <p role="alert" className="type-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="type-body-sm text-success">
          {notice}
        </p>
      ) : null}

      {partners.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {partners.map((p) => (
            <PartnerCard key={p.id} partner={p} canManage={canManage} pending={pending} run={run} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PartnerCard({
  partner,
  canManage,
  pending,
  run,
}: {
  partner: PartnerAdminItem;
  canManage: boolean;
  pending: boolean;
  run: (action: () => Promise<{ ok: boolean; error?: string }>, done: string, after?: () => void) => void;
}) {
  const t = useTranslations("groupProjects.partners");
  const [rename, setRename] = useState(partner.name);
  const [email, setEmail] = useState("");
  const [person, setPerson] = useState("");
  const active = partner.status === "active";

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="partner-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-fg">{partner.name}</h2>
        <Badge size="sm" variant={active ? "success" : "neutral"}>
          {t(`status.${partner.status}`)}
        </Badge>
        <span className="type-caption text-fg-muted">{t("projects", { count: partner.projects })}</span>
      </div>

      <div className="flex flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-fg">{t("members", { count: partner.members.length })}</h3>
        {partner.members.length === 0 ? (
          <p className="type-caption text-fg-muted">{t("noMembers")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {partner.members.map((m) => (
              <li key={m.userId} className="flex items-center gap-2 px-3 py-2" data-testid="partner-member">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-fg">{m.name || m.email || "—"}</p>
                  {m.email && m.email !== m.name ? <p className="truncate type-caption text-fg-muted">{m.email}</p> : null}
                </div>
                {canManage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    leadingIcon={<UserMinus />}
                    onClick={() => {
                      if (!window.confirm(t("removeConfirm", { name: m.name || m.email || "", partner: partner.name }))) return;
                      run(() => removePlanPartnerMemberAction({ partnerId: partner.id, userId: m.userId }), t("removed"));
                    }}
                  >
                    {t("remove")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {canManage && active ? (
        <form
          className="flex flex-col gap-2"
          data-testid="partner-member-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!email.trim()) return;
            run(() => addPlanPartnerMemberAction({ partnerId: partner.id, email: email.trim(), name: person.trim() }), t("added"), () => {
              setEmail("");
              setPerson("");
            });
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label={t("email")} hint={t("emailHint")}>
              <Input type="email" autoComplete="off" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
            </FormField>
            <FormField label={t("personName")}>
              <Input value={person} maxLength={80} onChange={(e) => setPerson(e.target.value)} />
            </FormField>
          </div>
          <Button type="submit" size="sm" variant="secondary" loading={pending} disabled={!email.trim()} leadingIcon={<UserPlus />} className="w-fit">
            {t("add")}
          </Button>
        </form>
      ) : null}

      {canManage ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-end">
          <FormField label={t("rename")} className="flex-1">
            <Input value={rename} maxLength={80} onChange={(e) => setRename(e.target.value)} />
          </FormField>
          <Button
            size="sm"
            variant="secondary"
            disabled={pending || rename.trim().length < 2 || rename.trim() === partner.name}
            onClick={() => run(() => savePlanPartnerAction({ id: partner.id, name: rename.trim(), status: partner.status }), t("saved"))}
          >
            {t("saveName")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (active && !window.confirm(t("archiveConfirm", { partner: partner.name }))) return;
              run(() => savePlanPartnerAction({ id: partner.id, name: partner.name, status: active ? "archived" : "active" }), active ? t("archived") : t("reactivated"));
            }}
          >
            {active ? t("archive") : t("reactivate")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
