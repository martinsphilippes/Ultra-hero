import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import {
  type Plan,
  type PlanFileKind,
  type PlanSide,
  type Priority,
  type ProjectStatus,
  type StepStatus,
  isPlanFileKind,
  isPlanSide,
  isPriority,
  isProjectStatus,
  isStepStatus,
  parsePlan,
  toCents,
} from "./format";

// Plano de projetos da Groscove (0137): lista na ordem oficial, ficha completa e a equipe (responsável e apoio).
// 0147: organização parceira (ex.: Belgos) com responsável próprio, prazo e valor também na microetapa, comentários e
// anexos. As mesmas RPCs atendem a equipe Groscove e a parceira (o banco decide o que cada uma vê). Antes da 0147 no banco,
// os campos novos chegam vazios e as telas escondem o que depende deles (`extended`).

export type ProjectRow = {
  id: string;
  number: number;
  name: string;
  category: string;
  score: number;
  priority: Priority;
  status: ProjectStatus;
  due_on: string | null;
  owner_id: string | null;
  owner: string | null;
  support_ids: string[];
  done: number;
  doing: number;
  total: number;
  updated_at: string;
  // 0147
  value_cents: number | null;
  steps_value_cents: number;
  partner_id: string | null;
  partner: string | null;
  partner_owner_id: string | null;
  partner_owner: string | null;
  step_partners: string[];
  overdue: number;
  due_soon: number;
  next_due: string | null;
  mine_open: number;
  viewer_side: PlanSide;
  /** O banco já tem a 0147 (prazo, valor e parceira na lista). */
  extended: boolean;
};

export type ProjectStep = {
  stage: number;
  position: number;
  title: string;
  status: StepStatus;
  note: string;
  updated_at: string;
  // 0147 (antes dela: id null e can_mark igual ao do projeto)
  id: string | null;
  owner_id: string | null;
  partner_id: string | null;
  partner_owner_id: string | null;
  due_on: string | null;
  value_cents: number | null;
  can_mark: boolean;
};

/** Como a pessoa aparece no plano: nome e organização (a parceira nunca recebe e-mail). */
export type PlanPerson = { id: string; org: PlanSide | null; name: string | null; active: boolean; partnerId: string | null; partner: string | null };
export type PlanComment = { id: string; stepId: string | null; authorId: string; side: PlanSide; internal: boolean; body: string; createdAt: string };
export type PlanFile = {
  id: string;
  stepId: string | null;
  name: string;
  mime: string;
  kind: PlanFileKind;
  size: number;
  internal: boolean;
  uploadedBy: string;
  side: PlanSide;
  createdAt: string;
  canRemove: boolean;
};

export type ProjectDetail = {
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
  updatedAt: string;
  steps: ProjectStep[];
  canEdit: boolean;
  canMark: boolean;
  // 0147
  extended: boolean;
  viewerSide: PlanSide;
  myPartnerId: string | null;
  valueCents: number | null;
  partnerId: string | null;
  partnerOwnerId: string | null;
  canContribute: boolean;
  partners: Record<string, string>;
  people: Record<string, PlanPerson>;
  comments: PlanComment[];
  files: PlanFile[];
};
export type GroupMember = { id: string; name: string; role: string };

export type PlanPartnerMember = { userId: string; name: string; email: string | null; addedAt: string };
export type PlanPartner = { id: string; name: string; status: "active" | "archived"; createdAt: string; members: PlanPartnerMember[]; projects: number };

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Os projetos na ordem oficial (null quando a pessoa não é da Groscove nem de uma organização parceira). */
export async function listGroupProjects(): Promise<ProjectRow[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_projects_list");
  if (error) return null;
  return arr<Record<string, unknown>>(data)
    .filter((p) => isPriority(p.priority) && isProjectStatus(p.status))
    .map((p) => ({
      id: String(p.id),
      number: num(p.number),
      name: String(p.name ?? ""),
      category: String(p.category ?? ""),
      score: num(p.score),
      priority: p.priority as Priority,
      status: p.status as ProjectStatus,
      due_on: str(p.due_on),
      owner_id: str(p.owner_id),
      owner: str(p.owner),
      support_ids: arr<string>(p.support_ids),
      done: num(p.done),
      doing: num(p.doing),
      total: num(p.total),
      updated_at: String(p.updated_at ?? ""),
      value_cents: toCents(p.value_cents),
      steps_value_cents: toCents(p.steps_value_cents) ?? 0,
      partner_id: str(p.partner_id),
      partner: str(p.partner),
      partner_owner_id: str(p.partner_owner_id),
      partner_owner: str(p.partner_owner),
      step_partners: arr<unknown>(p.step_partners).filter((x): x is string => typeof x === "string"),
      overdue: num(p.overdue),
      due_soon: num(p.due_soon),
      next_due: str(p.next_due),
      mine_open: num(p.mine_open),
      viewer_side: isPlanSide(p.viewer_side) ? p.viewer_side : "groscove",
      extended: isPlanSide(p.viewer_side),
    }));
}

function parseStep(s: Record<string, unknown>, projectCanMark: boolean): ProjectStep {
  return {
    stage: num(s.stage),
    position: num(s.position),
    title: String(s.title ?? ""),
    status: s.status as StepStatus,
    note: String(s.note ?? ""),
    updated_at: String(s.updated_at ?? ""),
    id: str(s.id),
    owner_id: str(s.owner_id),
    partner_id: str(s.partner_id),
    partner_owner_id: str(s.partner_owner_id),
    due_on: str(s.due_on),
    value_cents: toCents(s.value_cents),
    can_mark: typeof s.can_mark === "boolean" ? s.can_mark : projectCanMark,
  };
}

function parsePerson(id: string, v: unknown): PlanPerson {
  const p = obj(v);
  return { id, org: isPlanSide(p.org) ? p.org : null, name: str(p.name), active: p.active !== false, partnerId: str(p.partner_id), partner: str(p.partner) };
}

export async function loadGroupProject(number: number): Promise<ProjectDetail | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_get", { p_number: number });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (!isPriority(d.priority) || !isProjectStatus(d.status)) return null;
  const canMark = d.can_mark === true;
  const extended = isPlanSide(d.viewer_side);
  const people = Object.fromEntries(Object.entries(obj(d.people)).map(([id, v]) => [id, parsePerson(id, v)]));
  const partners = Object.fromEntries(Object.entries(obj(d.partners)).filter((e): e is [string, string] => typeof e[1] === "string"));
  return {
    id: String(d.id),
    number: Number(d.number),
    name: String(d.name),
    category: String(d.category ?? ""),
    score: Number(d.score),
    priority: d.priority,
    status: d.status,
    objective: String(d.objective ?? ""),
    plan: parsePlan(d.plan),
    stageGoals: arr<string>(d.stage_goals),
    ownerId: str(d.owner_id),
    supportIds: arr<string>(d.support_ids),
    dueOn: str(d.due_on),
    notes: String(d.notes ?? ""),
    updatedAt: String(d.updated_at),
    steps: arr<Record<string, unknown>>(d.steps)
      .filter((s) => isStepStatus(s.status))
      .map((s) => parseStep(s, canMark)),
    canEdit: d.can_edit === true,
    canMark,
    extended,
    viewerSide: isPlanSide(d.viewer_side) ? d.viewer_side : "groscove",
    myPartnerId: str(d.my_partner_id),
    valueCents: toCents(d.value_cents),
    partnerId: str(d.partner_id),
    partnerOwnerId: str(d.partner_owner_id),
    canContribute: d.can_contribute === true,
    partners,
    people,
    comments: arr<Record<string, unknown>>(d.comments)
      .filter((c) => typeof c.id === "string" && typeof c.body === "string")
      .map((c) => ({
        id: String(c.id),
        stepId: str(c.step_id),
        authorId: String(c.author_id ?? ""),
        side: isPlanSide(c.side) ? c.side : "groscove",
        internal: c.audience === "internal",
        body: String(c.body),
        createdAt: String(c.created_at ?? ""),
      })),
    files: arr<Record<string, unknown>>(d.files)
      .filter((f) => typeof f.id === "string" && isPlanFileKind(f.kind))
      .map((f) => ({
        id: String(f.id),
        stepId: str(f.step_id),
        name: String(f.name ?? ""),
        mime: String(f.mime ?? ""),
        kind: f.kind as PlanFileKind,
        size: num(f.size),
        internal: f.audience === "internal",
        uploadedBy: String(f.uploaded_by ?? ""),
        side: isPlanSide(f.side) ? f.side : "groscove",
        createdAt: String(f.created_at ?? ""),
        canRemove: f.can_remove === true,
      })),
  };
}

export async function listGroupMembers(): Promise<GroupMember[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_members");
  if (error) return [];
  return arr<GroupMember>(data);
}

/** A organização parceira de quem está logado (aba Portal e /projetos); null para os demais e antes da 0147. */
export const myPlanPartner = cache(async (): Promise<{ id: string; name: string } | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_partner_me");
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  return typeof d.id === "string" && typeof d.name === "string" ? { id: d.id, name: d.name } : null;
});

/** Organizações parceiras com as pessoas (e-mail só para o Adm); null fora da Groscove ou antes da 0147. */
export async function listPlanPartners(): Promise<PlanPartner[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("group_project_partners_list");
  if (error) return null;
  return arr<Record<string, unknown>>(data)
    .filter((p) => typeof p.id === "string" && typeof p.name === "string")
    .map((p) => ({
      id: String(p.id),
      name: String(p.name),
      status: p.status === "archived" ? "archived" : "active",
      createdAt: String(p.created_at ?? ""),
      projects: num(p.projects),
      members: arr<Record<string, unknown>>(p.members)
        .filter((m) => typeof m.user_id === "string")
        .map((m) => ({ userId: String(m.user_id), name: String(m.name ?? ""), email: str(m.email), addedAt: String(m.added_at ?? "") })),
    }));
}
