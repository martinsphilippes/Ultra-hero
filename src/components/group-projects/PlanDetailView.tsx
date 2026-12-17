import { AlertTriangle, Clock } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Badge, PageHeader, ProgressBar } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatCurrency, formatDateTime, formatPlainDate } from "@/i18n/format";
import { PLAN_FIELDS, STAGE_KEYS, STAGES, attentionSteps, dueState, formatScore, progressPercent, todayKey } from "@/lib/group-projects/format";
import type { GroupMember, ProjectDetail } from "@/lib/group-projects/queries";
import { cn } from "@/lib/utils";
import { PlanThread, type ThreadPerson } from "./PlanThread";
import { type PartnerOption, ProjectEditor, StepItem, type StepView } from "./ProjectControls";
import { DUE_CLASS, PRIORITY_CLASS } from "./priority";

// Ficha do projeto (0137), a mesma para a equipe Groscove e para a organização parceira (0147): objetivo final,
// responsáveis dos dois lados, 5W2H, o plano de execução em 5 etapas com 6 microetapas (prazo, valor e responsáveis em
// cada uma), os alertas de prazo, a conversa e os anexos. O banco já entrega só o que quem olha pode ver.

const card = "flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5";

type Props = {
  project: ProjectDetail;
  basePath: string;
  locale: Locale;
  /** Equipe Groscove (lista de quem pode ser responsável e nomes antes da 0147); vazia para a parceira. */
  members: GroupMember[];
  /** Organizações parceiras ativas com as pessoas (editores do gestor). */
  partners: PartnerOption[];
};

export async function PlanDetailView({ project, basePath, locale, members, partners }: Props) {
  const t = await getTranslations("groupProjects");
  const today = todayKey();
  const ext = project.extended;
  const groscove = project.viewerSide === "groscove";
  const personName = (id: string | null): string | null => (id ? (project.people[id]?.name ?? members.find((m) => m.id === id)?.name ?? null) : null);
  const partnerName = (id: string | null): string | null => (id ? (project.partners[id] ?? null) : null);
  const projectPartner = partnerName(project.partnerId);
  const hasPartner = Boolean(project.partnerId) || project.steps.some((s) => s.partner_id);
  const canInternal = ext && groscove && hasPartner;
  const done = project.steps.filter((s) => s.status === "done").length;
  const pct = progressPercent(done, project.steps.length);
  const projectDue = dueState(project.dueOn, project.status === "done" || project.status === "cancelled", today);
  const attention = ext ? attentionSteps(project.steps, today) : [];
  const people: Record<string, ThreadPerson> = Object.fromEntries(Object.values(project.people).map((p) => [p.id, { name: p.name, org: p.org, partner: p.partner }]));
  const memberOptions = members.map((m) => ({ id: m.id, name: m.name }));
  const editor = ext && project.canEdit ? { members: memberOptions, partners } : null;
  const partnerLabel = (pid: string | null, uid: string | null): string | null => {
    const org = partnerName(pid);
    if (!org) return null;
    const who = personName(uid);
    return who ? `${org} · ${who}` : org;
  };
  const steps: StepView[] = project.steps.map((s) => ({
    id: s.id,
    stage: s.stage,
    position: s.position,
    title: s.title,
    status: s.status,
    note: s.note,
    canMark: s.can_mark,
    dueOn: s.due_on,
    due: dueState(s.due_on, s.status === "done", today),
    valueCents: s.value_cents,
    ownerId: s.owner_id,
    partnerId: s.partner_id,
    partnerOwnerId: s.partner_owner_id,
    ownerName: personName(s.owner_id),
    partnerLabel: partnerLabel(s.partner_id, s.partner_owner_id),
  }));

  return (
    <div className="flex flex-col gap-5" data-testid="group-project" data-side={project.viewerSide}>
      <PageHeader
        eyebrow={`${String(project.number).padStart(2, "0")} · ${project.category}`}
        title={project.name}
        backHref={basePath}
        backLabel={t("detail.back")}
        actions={
          project.canEdit ? (
            <ProjectEditor
              project={{
                id: project.id,
                number: project.number,
                name: project.name,
                category: project.category,
                score: project.score,
                priority: project.priority,
                status: project.status,
                objective: project.objective,
                plan: project.plan,
                stageGoals: project.stageGoals,
                ownerId: project.ownerId,
                supportIds: project.supportIds,
                dueOn: project.dueOn,
                notes: project.notes,
                extended: ext,
                valueCents: project.valueCents,
                partnerId: project.partnerId,
                partnerOwnerId: project.partnerOwnerId,
              }}
              members={memberOptions}
              partners={partners}
            />
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-bold uppercase", PRIORITY_CLASS[project.priority])}>{t(`priorities.${project.priority}.label`)}</span>
        <span className="type-caption tabular-nums text-fg-muted">{t("score", { score: formatScore(project.score, locale) })}</span>
        <Badge size="sm" variant={project.status === "done" ? "success" : project.status === "active" ? "info" : "neutral"}>
          {t(`statuses.${project.status}`)}
        </Badge>
        {project.dueOn ? (
          <span className={cn("rounded-full border px-2 py-0.5 type-caption font-semibold", ext ? DUE_CLASS[projectDue] : "border-border text-fg-muted")} data-testid="project-due">
            {`${t("detail.due")}: ${formatPlainDate(project.dueOn, locale)}`}
            {ext && (projectDue === "overdue" || projectDue === "soon") ? ` · ${t(`step.dueShort.${projectDue}`)}` : ""}
          </span>
        ) : (
          <span className="type-caption text-fg-muted">{t("detail.noDue")}</span>
        )}
        {ext && project.valueCents ? (
          <span className="type-caption font-semibold tabular-nums text-fg" data-testid="project-value">
            {t("value", { value: formatCurrency(project.valueCents / 100, locale) })}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <ProgressBar value={pct} label={t("progress", { done, total: project.steps.length, percent: pct })} />
        <p className="type-caption tabular-nums text-fg-muted">{t("progress", { done, total: project.steps.length, percent: pct })}</p>
      </div>
      {groscove ? (
        !project.canEdit ? <p className="type-caption text-fg-muted">{t("readOnly")}</p> : null
      ) : (
        <p className="type-caption text-fg-muted" data-testid="partner-hint">
          {t("partnerView.hint", { partner: partnerName(project.myPartnerId) ?? t("thread.partner") })}
        </p>
      )}

      {attention.length > 0 ? (
        <section aria-labelledby="gp-attention" className="flex flex-col gap-2 rounded-2xl border border-danger/30 bg-danger-soft/40 p-4" data-testid="plan-attention">
          <h2 id="gp-attention" className="flex items-center gap-2 text-base font-semibold text-fg">
            <AlertTriangle className="size-4 text-danger" aria-hidden="true" />
            {t("attention.title")}
          </h2>
          <ul className="flex flex-col gap-1">
            {attention.map((s) => {
              const label = [personName(s.owner_id), partnerLabel(s.partner_id, s.partner_owner_id)].filter(Boolean).join(" · ");
              return (
                <li key={`${s.stage}-${s.position}`} className="flex flex-wrap items-center gap-2 type-body-sm">
                  <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 type-caption font-semibold", DUE_CLASS[s.due])}>
                    {s.due === "overdue" ? <AlertTriangle className="size-3" aria-hidden="true" /> : <Clock className="size-3" aria-hidden="true" />}
                    {t(`step.due.${s.due}`, { date: formatPlainDate(s.due_on as string, locale) })}
                  </span>
                  <a href={`#etapa-${s.stage}-${s.position}`} className="font-medium text-accent-text underline-offset-2 hover:underline">
                    {`${s.stage}.${s.position} ${s.title}`}
                  </a>
                  {label ? <span className="type-caption text-fg-muted">{label}</span> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className={card} aria-labelledby="gp-objective">
        <h2 id="gp-objective" className="text-base font-semibold text-fg">
          {t("detail.objective")}
        </h2>
        <p className="type-body-sm text-fg">{project.objective}</p>
      </section>

      <section className={card} aria-labelledby="gp-people">
        <h2 id="gp-people" className="text-base font-semibold text-fg">
          {t("detail.people")}
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="type-caption font-semibold text-fg-muted">{t(ext ? "detail.ownerGroscove" : "detail.owner")}</dt>
            <dd className="type-body-sm text-fg">{personName(project.ownerId) ?? t("detail.toDefine")}</dd>
          </div>
          <div>
            <dt className="type-caption font-semibold text-fg-muted">{t("detail.support")}</dt>
            <dd className="type-body-sm text-fg">
              {project.supportIds.length > 0 ? project.supportIds.map((id) => personName(id) ?? "—").join(", ") : t("detail.toDefine")}
            </dd>
          </div>
          {ext && projectPartner ? (
            <div data-testid="project-partner-owner">
              <dt className="type-caption font-semibold text-fg-muted">{t("detail.ownerPartner", { partner: projectPartner })}</dt>
              <dd className="type-body-sm text-fg">{personName(project.partnerOwnerId) ?? t("detail.partnerOrgOnly")}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <section className={card} aria-labelledby="gp-plan">
        <h2 id="gp-plan" className="text-base font-semibold text-fg">
          {t("detail.plan")}
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          {PLAN_FIELDS.map((f) => (
            <div key={f} className="flex flex-col gap-0.5 rounded-xl border border-border p-3">
              <dt className="type-caption font-semibold uppercase tracking-wide text-accent-text">{t(`plan.${f}`)}</dt>
              <dd className="type-body-sm text-fg">{project.plan[f] || "—"}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="gp-execution">
        <div className="flex flex-col gap-1">
          <h2 id="gp-execution" className="text-lg font-semibold text-fg">
            {t("detail.execution")}
          </h2>
          {steps.some((s) => s.canMark) ? <p className="type-caption text-fg-muted">{t("step.hint")}</p> : null}
        </div>
        <ol className="grid gap-3 lg:grid-cols-2">
          {STAGES.map((stage, i) => {
            const stageSteps = steps.filter((s) => s.stage === stage);
            const stageDone = stageSteps.filter((s) => s.status === "done").length;
            return (
              <li key={stage} className={card} data-testid={`stage-${stage}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold text-fg">{`${stage}. ${t(`stages.${STAGE_KEYS[i]}`)}`}</h3>
                  <Badge size="sm" variant={stageDone === stageSteps.length && stageSteps.length > 0 ? "success" : "neutral"}>
                    {t("detail.stageProgress", { done: stageDone })}
                  </Badge>
                </div>
                <ul className="divide-y divide-border">
                  {stageSteps.map((s) => (
                    <StepItem
                      key={`${s.stage}-${s.position}`}
                      projectId={project.id}
                      number={project.number}
                      step={s}
                      extended={ext}
                      editor={editor}
                      thread={
                        ext && s.id
                          ? {
                              comments: project.comments.filter((c) => c.stepId === s.id),
                              files: project.files.filter((f) => f.stepId === s.id),
                              people,
                              partnerName: partnerName(s.partnerId) ?? projectPartner,
                              canInternal,
                            }
                          : null
                      }
                    />
                  ))}
                </ul>
                {project.stageGoals[i] ? (
                  <p className="rounded-xl bg-accent-soft px-3 py-2 type-body-sm text-fg">
                    <strong className="font-semibold">{`${t("detail.stageGoal")}: `}</strong>
                    {project.stageGoals[i]}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      {ext ? (
        <section className={card} aria-labelledby="gp-thread">
          <div className="flex flex-col gap-1">
            <h2 id="gp-thread" className="text-base font-semibold text-fg">
              {t("thread.title")}
            </h2>
            <p className="type-caption text-fg-muted">{t("thread.hint")}</p>
          </div>
          <PlanThread
            projectId={project.id}
            number={project.number}
            stepId={null}
            comments={project.comments.filter((c) => c.stepId === null)}
            files={project.files.filter((f) => f.stepId === null)}
            people={people}
            partnerName={projectPartner}
            canUpload={project.canContribute}
            canInternal={canInternal}
            testId="project-thread"
          />
        </section>
      ) : null}

      {project.notes ? (
        <section className={card} aria-labelledby="gp-notes">
          <h2 id="gp-notes" className="text-base font-semibold text-fg">
            {t("detail.notes")}
          </h2>
          <p className="type-body-sm whitespace-pre-line text-fg">{project.notes}</p>
        </section>
      ) : null}
      <p className="type-caption text-fg-muted">{t("detail.updated", { date: formatDateTime(project.updatedAt, locale) })}</p>
    </div>
  );
}
