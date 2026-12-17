"use client";

import { Check, Circle, CircleDot, Pencil } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button, Checkbox, FormField, Input, MoneyInput, Select, Sheet, Textarea } from "@/components/ui";
import { useCommitNudge } from "@/components/ui/use-commit-nudge";
import type { Locale } from "@/i18n/config";
import { formatCurrency, formatPlainDate } from "@/i18n/format";
import { saveGroupProjectAction, saveGroupProjectStepAction, setGroupProjectStepAction } from "@/lib/group-projects/actions";
import {
  type DueState,
  PLAN_FIELDS,
  PRIORITIES,
  PROJECT_STATUSES,
  type Plan,
  type PlanField,
  type Priority,
  type ProjectStatus,
  type StepStatus,
  nextStepStatus,
} from "@/lib/group-projects/format";
import { centsToBrl } from "@/lib/money/brl-input";
import { cn } from "@/lib/utils";
import { PlanThread, type ThreadComment, type ThreadFile, type ThreadPerson } from "./PlanThread";
import { DUE_CLASS } from "./priority";

// Plano de projetos (0137): a microetapa avança com um toque (a fazer → em andamento → concluída) e guarda uma
// anotação; o gestor edita a ficha inteira numa folha (responsável, apoio, prioridade, nota, prazo, 5W2H e metas).
// 0147: a microetapa mostra prazo (atrasada em vermelho, vence em até 3 dias em amarelo), valor e os dois responsáveis
// (Groscove e organização parceira); o gestor edita isso numa folha própria; conversa e anexos ficam no "Detalhes".

const ICON: Record<StepStatus, typeof Circle> = { todo: Circle, doing: CircleDot, done: Check };

export type MemberOption = { id: string; name: string };
export type PartnerOption = { id: string; name: string; members: MemberOption[] };

export type StepView = {
  id: string | null;
  stage: number;
  position: number;
  title: string;
  status: StepStatus;
  note: string;
  canMark: boolean;
  dueOn: string | null;
  due: DueState;
  valueCents: number | null;
  ownerId: string | null;
  partnerId: string | null;
  partnerOwnerId: string | null;
  /** Rótulos prontos (servidor): "Ana" e "Belgos · Bruno". */
  ownerName: string | null;
  partnerLabel: string | null;
};

export type StepThread = { comments: ThreadComment[]; files: ThreadFile[]; people: Record<string, ThreadPerson>; partnerName: string | null; canInternal: boolean };

export function StepItem({
  projectId,
  number,
  step,
  extended,
  editor,
  thread,
}: {
  projectId: string;
  number: number;
  step: StepView;
  /** Banco com a 0147: prazo, valor, responsáveis, conversa e anexos. */
  extended: boolean;
  /** Gestor+: edita título, responsáveis, prazo e valor. */
  editor?: { members: MemberOption[]; partners: PartnerOption[] } | null;
  thread?: StepThread | null;
}) {
  const t = useTranslations("groupProjects.step");
  const locale = useLocale() as Locale;
  const { stage, position, title, status, note, canMark } = step;
  const [value, setValue] = useState<StepStatus>(status);
  const [text, setText] = useState(note);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nudge = useCommitNudge();
  const Icon = ICON[value];
  const due = value === "done" && step.dueOn ? "done" : step.due;
  const extras = thread ? thread.comments.length + thread.files.length : 0;

  function save(next: StepStatus, nextNote: string) {
    const prev = value;
    setValue(next);
    setError(null);
    start(async () => {
      const r = await setGroupProjectStepAction({ projectId, number, stage, position, status: next, note: nextNote });
      nudge();
      if (!r.ok) {
        setValue(prev);
        setError(r.error);
        return;
      }
      // a ação revalida o plano e devolve a página nova na mesma ida ao servidor; um router.refresh() a mais, logo depois
      // de outra ação (marcar duas microetapas seguidas), deixava a tela parada em "Carregando". O nudge() acima cobre a
      // transição que o React às vezes deixa suspensa sem retomar (ver use-commit-nudge)
    });
  }

  return (
    <li className="flex flex-col gap-1 py-2" id={`etapa-${stage}-${position}`} data-testid={`step-${stage}-${position}`} data-status={value} data-due={extended ? due : undefined}>
      <div className="flex items-start gap-3">
        {canMark ? (
          <button
            type="button"
            onClick={() => save(nextStepStatus(value), text)}
            disabled={pending}
            aria-label={t("toggle", { title })}
            title={t(value)}
            className={cn(
              "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
              value === "done" ? "border-success bg-success text-white" : value === "doing" ? "border-warning text-warning" : "border-border-strong text-fg-muted",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </button>
        ) : (
          <span
            className={cn(
              "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border-2",
              value === "done" ? "border-success bg-success text-white" : value === "doing" ? "border-warning text-warning" : "border-border text-fg-subtle",
            )}
            title={t(value)}
          >
            <Icon className="size-4" aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className={cn("text-sm text-fg", value === "done" && "text-fg-muted line-through")}>
            <span className="mr-1.5 font-mono text-xs text-fg-muted">{`${stage}.${position}`}</span>
            {title}
          </p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 type-caption text-fg-muted">
            <span>{t(value)}</span>
            {extended && step.dueOn ? (
              <span className={cn("rounded-full border px-2 py-0.5 font-semibold", DUE_CLASS[due])} data-testid="step-due">
                {t(`due.${due}`, { date: formatPlainDate(step.dueOn, locale) })}
              </span>
            ) : null}
            {extended && step.valueCents ? <span className="tabular-nums">{formatCurrency(step.valueCents / 100, locale)}</span> : null}
          </p>
          {extended && (step.ownerName || step.partnerLabel) ? (
            <p className="type-caption text-fg-muted" data-testid="step-owners">
              {[step.ownerName ? t("groscoveOwner", { name: step.ownerName }) : null, step.partnerLabel].filter(Boolean).join(" · ")}
            </p>
          ) : null}
          {note && !canMark ? <p className="type-caption text-fg">{note}</p> : null}
          {canMark || thread || editor ? (
            <details className="pt-1" data-testid="step-details">
              <summary className="cursor-pointer type-caption font-semibold text-accent-text">
                {canMark ? (text ? text : t("note")) : t("details")}
                {extras > 0 ? <span className="ml-1 font-normal text-fg-muted">{t("extras", { count: extras })}</span> : null}
              </summary>
              <div className="flex flex-col gap-3 pt-2">
                {canMark ? (
                  <div className="flex flex-col gap-2">
                    <Textarea rows={2} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} aria-label={t("note")} />
                    <Button size="sm" variant="secondary" loading={pending} disabled={text.trim() === note} onClick={() => save(value, text)} className="w-fit">
                      {t("saveNote")}
                    </Button>
                  </div>
                ) : null}
                {editor && step.id ? <StepEditor number={number} step={step} members={editor.members} partners={editor.partners} /> : null}
                {thread && step.id ? (
                  <PlanThread
                    projectId={projectId}
                    number={number}
                    stepId={step.id}
                    comments={thread.comments}
                    files={thread.files}
                    people={thread.people}
                    partnerName={thread.partnerName}
                    canUpload={canMark}
                    canInternal={thread.canInternal}
                    testId={`step-thread-${stage}-${position}`}
                  />
                ) : null}
              </div>
            </details>
          ) : null}
          {error ? (
            <p role="alert" className="type-caption text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** Gestor+: título, responsável Groscove, organização parceira e o responsável dela, prazo e valor da microetapa. */
function StepEditor({ number, step, members, partners }: { number: number; step: StepView; members: MemberOption[]; partners: PartnerOption[] }) {
  const t = useTranslations("groupProjects.stepEditor");
  const [open, setOpen] = useState(false);
  // o formulário desmonta ao salvar: o empurrão (ver use-commit-nudge) fica no invólucro, que continua na tela
  const nudge = useCommitNudge();
  return (
    <>
      <Button size="sm" variant="ghost" leadingIcon={<Pencil />} onClick={() => setOpen(true)} className="w-fit" data-testid="step-edit">
        {t("open")}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title={t("title")} description={`${step.stage}.${step.position} · ${step.title}`}>
        {/* o <dialog> fechado continua no DOM: o formulário só existe aberto (30 microetapas não deixam 30 formulários na
            página) e cada abertura parte dos dados atuais da microetapa, não dos da primeira montagem */}
        {open ? (
          <StepEditorForm
            number={number}
            step={step}
            members={members}
            partners={partners}
            onDone={() => {
              setOpen(false);
              nudge();
            }}
          />
        ) : null}
      </Sheet>
    </>
  );
}

function StepEditorForm({
  number,
  step,
  members,
  partners,
  onDone,
}: {
  number: number;
  step: StepView;
  members: MemberOption[];
  partners: PartnerOption[];
  onDone: () => void;
}) {
  const t = useTranslations("groupProjects.stepEditor");
  const [v, setV] = useState({
    title: step.title,
    owner_id: step.ownerId ?? "",
    partner_id: step.partnerId ?? "",
    partner_owner_id: step.partnerOwnerId ?? "",
    due_on: step.dueOn ?? "",
    value: centsToBrl(step.valueCents),
    cents: step.valueCents,
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const partner = partners.find((p) => p.id === v.partner_id) ?? null;
  const valid = v.title.trim().length >= 2;

  return (
    <form
      className="flex flex-col gap-3"
      data-testid="step-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || !step.id) return;
        setError(null);
        start(async () => {
          const r = await saveGroupProjectStepAction({
            stepId: step.id as string,
            number,
            data: { title: v.title, owner_id: v.owner_id, partner_id: v.partner_id, partner_owner_id: v.partner_id ? v.partner_owner_id : "", due_on: v.due_on, value_cents: v.cents },
          });
          if (!r.ok) return setError(r.error);
          onDone();
        });
      }}
    >
      <FormField label={t("name")} required>
        <Input value={v.title} maxLength={160} onChange={(e) => setV({ ...v, title: e.target.value })} />
      </FormField>
      <FormField label={t("owner")} hint={t("ownerHint")}>
        <Select value={v.owner_id} onChange={(e) => setV({ ...v, owner_id: e.target.value })}>
          <option value="">{t("none")}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("partner")} hint={partners.length === 0 ? t("noPartners") : t("partnerHint")}>
        <Select value={v.partner_id} onChange={(e) => setV({ ...v, partner_id: e.target.value, partner_owner_id: "" })} disabled={partners.length === 0}>
          <option value="">{t("none")}</option>
          {partners.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </FormField>
      {partner ? (
        <FormField label={t("partnerOwner", { partner: partner.name })} hint={partner.members.length === 0 ? t("noMembers") : undefined}>
          <Select value={v.partner_owner_id} onChange={(e) => setV({ ...v, partner_owner_id: e.target.value })} disabled={partner.members.length === 0}>
            <option value="">{t("orgOnly")}</option>
            {partner.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("due")}>
          <Input type="date" value={v.due_on} onChange={(e) => setV({ ...v, due_on: e.target.value })} />
        </FormField>
        <FormField label={t("value")}>
          <MoneyInput value={v.value} maxCents={100_000_000_000} onValueChange={(text, cents) => setV((cur) => ({ ...cur, value: text, cents }))} />
        </FormField>
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="submit" loading={pending} disabled={!valid}>
          {t("save")}
        </Button>
        {error ? (
          <p role="alert" className="type-caption text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </form>
  );
}

type EditorProject = {
  id: string;
  number: number;
  name: string;
  category: string;
  score: number;
  priority: Priority;
  status: ProjectStatus;
  objective: string;
  plan: Plan;
  stageGoals: string[];
  ownerId: string | null;
  supportIds: string[];
  dueOn: string | null;
  notes: string;
  // 0147
  extended?: boolean;
  valueCents?: number | null;
  partnerId?: string | null;
  partnerOwnerId?: string | null;
};

export function ProjectEditor({ project, members, partners = [] }: { project: EditorProject; members: MemberOption[]; partners?: PartnerOption[] }) {
  const t = useTranslations("groupProjects");
  const [open, setOpen] = useState(false);
  const extended = project.extended === true;
  const [v, setV] = useState({
    name: project.name,
    category: project.category,
    score: String(project.score),
    priority: project.priority,
    status: project.status,
    objective: project.objective,
    notes: project.notes,
    due_on: project.dueOn ?? "",
    owner_id: project.ownerId ?? "",
    support_ids: project.supportIds,
    plan: Object.fromEntries(PLAN_FIELDS.map((f) => [f, project.plan[f] ?? ""])) as Record<PlanField, string>,
    stage_goals: [0, 1, 2, 3, 4].map((i) => project.stageGoals[i] ?? ""),
    value: centsToBrl(project.valueCents ?? null),
    cents: project.valueCents ?? null,
    partner_id: project.partnerId ?? "",
    partner_owner_id: project.partnerOwnerId ?? "",
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const nudge = useCommitNudge();
  const score = Number(v.score.replace(",", "."));
  const valid = v.name.trim().length >= 2 && Number.isFinite(score) && score >= 0 && score <= 5;
  const partner = partners.find((p) => p.id === v.partner_id) ?? null;

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="project-edit">
        {t("detail.edit")}
      </Button>
      {msg?.ok ? (
        <p role="status" className="type-caption text-success">
          {msg.text}
        </p>
      ) : null}
      <Sheet open={open} onOpenChange={setOpen} title={t("editor.title")} description={`${String(project.number).padStart(2, "0")} · ${project.name}`}>
        <form
          className="flex flex-col gap-3"
          data-testid="project-editor"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            start(async () => {
              setMsg(null);
              const r = await saveGroupProjectAction({
                id: project.id,
                number: project.number,
                data: {
                  name: v.name,
                  category: v.category,
                  score,
                  priority: v.priority,
                  status: v.status,
                  objective: v.objective,
                  notes: v.notes,
                  due_on: v.due_on,
                  owner_id: v.owner_id,
                  support_ids: v.support_ids,
                  plan: v.plan,
                  stage_goals: v.stage_goals,
                  // 0147: valor e organização parceira só vão quando o banco já tem a migração (extended)
                  ...(extended ? { value_cents: v.cents, partner_id: v.partner_id, partner_owner_id: v.partner_id ? v.partner_owner_id : "" } : {}),
                },
              });
              nudge();
              if (!r.ok) return setMsg({ ok: false, text: r.error });
              setOpen(false);
              setMsg({ ok: true, text: t("editor.saved") });
            });
          }}
        >
          <FormField label={t("editor.name")} required>
            <Input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t("editor.priority")}>
              <Select value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Priority })}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priorities.${p}.label`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("editor.score")}>
              <Input inputMode="decimal" value={v.score} onChange={(e) => setV({ ...v, score: e.target.value })} />
            </FormField>
            <FormField label={t("editor.status")}>
              <Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as ProjectStatus })}>
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`statuses.${s}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("editor.due")}>
              <Input type="date" value={v.due_on} onChange={(e) => setV({ ...v, due_on: e.target.value })} />
            </FormField>
            {extended ? (
              <FormField label={t("editor.value")}>
                <MoneyInput value={v.value} maxCents={100_000_000_000} onValueChange={(text, cents) => setV((cur) => ({ ...cur, value: text, cents }))} />
              </FormField>
            ) : null}
          </div>
          <FormField label={t("editor.category")}>
            <Input value={v.category} maxLength={80} onChange={(e) => setV({ ...v, category: e.target.value })} />
          </FormField>
          <FormField label={t("editor.owner")}>
            <Select value={v.owner_id} onChange={(e) => setV({ ...v, owner_id: e.target.value })}>
              <option value="">{t("editor.none")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </FormField>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-semibold text-fg">{t("editor.support")}</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {members.map((m) => (
                <Checkbox
                  key={m.id}
                  label={m.name}
                  checked={v.support_ids.includes(m.id)}
                  onChange={(e) =>
                    setV({ ...v, support_ids: e.target.checked ? [...v.support_ids, m.id].slice(0, 10) : v.support_ids.filter((x) => x !== m.id) })
                  }
                />
              ))}
            </div>
          </fieldset>
          {extended ? (
            <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-3" data-testid="project-partner">
              <legend className="px-1 text-sm font-semibold text-fg">{t("editor.partnerTitle")}</legend>
              <p className="type-caption text-fg-muted">{t("editor.partnerHint")}</p>
              <FormField label={t("editor.partner")} hint={partners.length === 0 ? t("stepEditor.noPartners") : undefined}>
                <Select value={v.partner_id} onChange={(e) => setV({ ...v, partner_id: e.target.value, partner_owner_id: "" })} disabled={partners.length === 0}>
                  <option value="">{t("editor.noPartner")}</option>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              {partner ? (
                <FormField label={t("stepEditor.partnerOwner", { partner: partner.name })} hint={partner.members.length === 0 ? t("stepEditor.noMembers") : undefined}>
                  <Select value={v.partner_owner_id} onChange={(e) => setV({ ...v, partner_owner_id: e.target.value })} disabled={partner.members.length === 0}>
                    <option value="">{t("stepEditor.orgOnly")}</option>
                    {partner.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : null}
            </fieldset>
          ) : null}
          <FormField label={t("editor.objective")}>
            <Textarea rows={3} value={v.objective} maxLength={1000} onChange={(e) => setV({ ...v, objective: e.target.value })} />
          </FormField>
          {PLAN_FIELDS.map((f) => (
            <FormField key={f} label={t(`plan.${f}`)}>
              <Textarea rows={2} value={v.plan[f]} maxLength={1000} onChange={(e) => setV({ ...v, plan: { ...v.plan, [f]: e.target.value } })} />
            </FormField>
          ))}
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-semibold text-fg">{t("editor.goals")}</legend>
            {v.stage_goals.map((g, i) => (
              <Input
                key={i}
                value={g}
                maxLength={300}
                aria-label={`${t("detail.stageGoal")} ${i + 1}`}
                onChange={(e) => setV({ ...v, stage_goals: v.stage_goals.map((x, j) => (j === i ? e.target.value : x)) })}
              />
            ))}
          </fieldset>
          <FormField label={t("editor.notes")}>
            <Textarea rows={3} value={v.notes} maxLength={2000} onChange={(e) => setV({ ...v, notes: e.target.value })} />
          </FormField>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="submit" loading={pending} disabled={!valid}>
              {t("editor.save")}
            </Button>
            {msg && !msg.ok ? (
              <p role="alert" className="type-caption text-danger">
                {msg.text}
              </p>
            ) : null}
          </div>
        </form>
      </Sheet>
    </>
  );
}
