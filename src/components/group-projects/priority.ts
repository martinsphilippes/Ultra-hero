// Plano de projetos: cores das prioridades pela decisão D6 do roadmap (13/11/2026) — urgente vermelho, importante
// amarelo, estrutural e circunstancial azul. Os quatro níveis continuam: o estrutural é o azul cheio e o circunstancial,
// o azul só de contorno (o nome escrito no selo e na legenda separa os dois, para quem não distingue a cor).
import type { DueState, Priority } from "@/lib/group-projects/format";

export const PRIORITY_CLASS: Record<Priority, string> = {
  urgent: "border-danger/40 bg-danger-soft text-danger",
  important: "border-warning/50 bg-warning-soft text-warning",
  structural: "border-info/40 bg-info-soft text-info",
  circumstantial: "border-info/40 bg-surface text-info",
};

/** Selo do prazo: atrasado vermelho, vence em até 3 dias amarelo, no prazo neutro. */
export const DUE_CLASS: Record<DueState, string> = {
  overdue: "border-danger/40 bg-danger-soft text-danger",
  soon: "border-warning/50 bg-warning-soft text-warning",
  later: "border-border bg-surface text-fg-muted",
  done: "border-border bg-surface text-fg-muted",
  none: "border-border bg-surface text-fg-subtle",
};
