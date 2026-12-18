"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { Button, Dialog, FormField, Input, Select, useToast } from "@/components/ui";
import { PRIORITIES, type Priority } from "@/lib/group-projects/format";
import { createGroupProjectAction } from "@/lib/group-projects/import-actions";

type Props = { members: Array<{ id: string; name: string }>; basePath: string };
type Values = { name: string; priority: Priority | ""; number: string; category: string; owner_id: string; due_on: string };
const EMPTY: Values = { name: "", priority: "", number: "", category: "", owner_id: "", due_on: "" };
const FORM_ID = "plan-new-project-form";

// Projeto novo pela tela (0152, Gestor+ da Groscove): nome e prioridade obrigatórios; o número é o próximo livre quando
// fica em branco. Entra com as 30 microetapas do modelo padrão e abre a ficha para completar o resto.
export function NewProjectDialog({ members, basePath }: Props) {
  const t = useTranslations("planImport.create");
  const tg = useTranslations("groupProjects");
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Values>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function close(next: boolean) {
    setOpen(next);
    if (!next) setError(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const name = v.name.trim();
    if (name.length < 2 || name.length > 120 || !v.priority) return setError(t("required"));
    const number = v.number.trim() ? Number(v.number.trim()) : null;
    if (number !== null && (!Number.isInteger(number) || number < 1 || number > 999)) return setError(t("numberInvalid"));
    const priority = v.priority;
    start(async () => {
      const result = await createGroupProjectAction({ name, priority, number, category: v.category.trim(), owner_id: v.owner_id, due_on: v.due_on });
      if (!result.ok) return setError(result.error);
      toast({ title: t("created", { number: result.number }), variant: "success" });
      setOpen(false);
      setV(EMPTY);
      router.push(`${basePath}/${result.number}`);
    });
  }

  return (
    <>
      <Button size="sm" leadingIcon={<Plus />} onClick={() => setOpen(true)} data-testid="plan-new-project">
        {t("open")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={close}
        title={t("title")}
        description={t("description")}
        dismissible={!pending}
        footer={
          <>
            <Button variant="secondary" onClick={() => close(false)} disabled={pending}>
              {t("cancel")}
            </Button>
            <Button type="submit" form={FORM_ID} loading={pending} disabled={pending} data-testid="plan-new-submit">
              {t("submit")}
            </Button>
          </>
        }
      >
        <form id={FORM_ID} onSubmit={submit} className="flex flex-col gap-3" noValidate data-testid="plan-new-form">
          {error ? (
            <p role="alert" className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 type-body-sm text-fg" data-testid="plan-new-error">
              {error}
            </p>
          ) : null}
          <FormField label={t("name")} required>
            <Input value={v.name} maxLength={120} autoComplete="off" onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="plan-new-name" />
          </FormField>
          <FormField label={t("priority")} required>
            <Select value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Priority | "" })} data-testid="plan-new-priority">
              <option value="" disabled>
                {t("choosePriority")}
              </option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {tg(`priorities.${p}.label`)}
                </option>
              ))}
            </Select>
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("number")} hint={t("numberHint")}>
              <Input inputMode="numeric" pattern="[0-9]*" maxLength={3} value={v.number} onChange={(e) => setV({ ...v, number: e.target.value.replace(/\D/g, "") })} data-testid="plan-new-number" />
            </FormField>
            <FormField label={t("due")}>
              <Input type="date" value={v.due_on} onChange={(e) => setV({ ...v, due_on: e.target.value })} data-testid="plan-new-due" />
            </FormField>
          </div>
          <FormField label={t("category")}>
            <Input value={v.category} maxLength={80} onChange={(e) => setV({ ...v, category: e.target.value })} data-testid="plan-new-category" />
          </FormField>
          <FormField label={t("owner")}>
            <Select value={v.owner_id} onChange={(e) => setV({ ...v, owner_id: e.target.value })} data-testid="plan-new-owner">
              <option value="">{t("ownerNone")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </FormField>
        </form>
      </Dialog>
    </>
  );
}
