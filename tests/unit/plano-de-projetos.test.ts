import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { icuArgumentNames } from "../../scripts/icu-arguments";
import { agencyNavKeys } from "@/lib/agency/roles";
import { PLAN_FIELDS, STAGE_KEYS, countByPriority, formatScore, nextStepStatus, parsePlan, progressPercent } from "@/lib/group-projects/format";

// Plano de projetos da Groscove (0137): 25 projetos na ordem oficial, 5W2H e 5 etapas × 6 microetapas.

const sql = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0137_plano_de_projetos.sql"), "utf8");

describe("formato", () => {
  it("a microetapa avança em ciclo", () => {
    expect(nextStepStatus("todo")).toBe("doing");
    expect(nextStepStatus("doing")).toBe("done");
    expect(nextStepStatus("done")).toBe("todo");
  });
  it("percentual como no PDF (0 / 30 · 0%)", () => {
    expect(progressPercent(0, 30)).toBe(0);
    expect(progressPercent(15, 30)).toBe(50);
    expect(progressPercent(30, 30)).toBe(100);
    expect(progressPercent(5, 0)).toBe(0);
  });
  it("nota com vírgula em português", () => {
    expect(formatScore(4.17, "pt-BR")).toBe("4,17");
    expect(formatScore(5, "en")).toBe("5.00");
  });
  it("conta por prioridade e lê só os campos do 5W2H", () => {
    expect(countByPriority([{ priority: "urgent" }, { priority: "urgent" }, { priority: "structural" }] as const)).toEqual({ urgent: 2, important: 0, structural: 1, circumstantial: 0 });
    expect(parsePlan({ what: "A", budget: "x", how_much: "B", why: 3 })).toEqual({ what: "A", how_much: "B" });
    expect(PLAN_FIELDS).toHaveLength(7);
    expect(STAGE_KEYS).toHaveLength(5);
  });
});

describe("menu", () => {
  it("só a Groscove vê o plano de projetos, logo depois da Onda Digital", () => {
    expect(agencyNavKeys("staff")).not.toContain("groupProjects");
    const g = agencyNavKeys("staff", false, { groscove: true });
    expect(g.indexOf("groupProjects")).toBe(g.indexOf("ondaDigital") + 1);
  });
});

describe("migração 0137", () => {
  it("carrega os 25 projetos da ordem oficial, com o 4WAY no modelo padrão", () => {
    const seeds = sql.match(/select pg_temp\.gp_seed\((\d+),/g) ?? [];
    expect(seeds).toHaveLength(25);
    expect(sql).toContain("pg_temp.gp_seed(1, '4WAY - Escola de Inglês'");
    expect(sql).toContain("pg_temp.gp_seed(20, 'Rakuten', 'E-commerce / Comercial', 5.00, 'urgent'");
    expect(sql).toContain("on conflict (agency_id, number) do nothing");
  });
  it("tabelas fechadas e funções fora do anon", () => {
    expect(sql).toMatch(/revoke all on public\.%I from public, anon, authenticated/);
    for (const fn of ["group_projects_list()", "group_project_get(int)", "group_project_save(uuid, jsonb)", "group_project_step_set(uuid, int, int, text, text)", "group_project_members()"]) {
      expect(sql).toContain(`revoke execute on function public.${fn} from public, anon;`);
    }
    expect(sql).not.toMatch(/grant execute[^;]*to[^;]*\banon\b/i);
  });
  it("sem responsável definido ninguém além do gestor marca (coalesce na comparação)", () => {
    expect(sql).toContain("coalesce(auth.uid() = v.owner_id, false)");
  });
});

// ------------------------------------------------------------------------------------------------------------------------
// 0147: organização parceira (Belgos), prazo/valor/responsáveis na microetapa, alertas, comentários e anexos

import { createTranslator } from "use-intl/core";
import { DUE_CLASS, PRIORITY_CLASS } from "@/components/group-projects/priority";
import { agencyErrorCode } from "@/lib/agency/error-codes";
import {
  addDaysKey,
  attentionSteps,
  canBeContract,
  daysUntil,
  dueState,
  formatFileSize,
  guessPlanMime,
  isPlanView,
  matchesView,
  PLAN_FILE_ACCEPT,
  PLAN_FILE_MAX_BYTES,
  todayKey,
  toCents,
} from "@/lib/group-projects/format";
import { INBOX_KINDS, INBOX_TOKENS, inboxValues } from "@/lib/inbox/kinds";
import { PORTAL_LINKS } from "@/components/layout/portal-nav";
import { buildPortalItems, PARTNER_PLAN_PATH } from "@/lib/settings/sections";

const sql147 = readFileSync(path.join(process.cwd(), "supabase", "migrations", "0147_plano_belgos_anexos.sql"), "utf8");
const LOCALES = ["pt-BR", "en", "es"] as const;
const msgs = (locale: string, ns: string) => JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, `${ns}.json`), "utf8"));

describe("cores das prioridades (D6)", () => {
  it("urgente vermelho, importante amarelo, estrutural e circunstancial azul", () => {
    expect(PRIORITY_CLASS.urgent).toContain("text-danger");
    expect(PRIORITY_CLASS.important).toContain("text-warning");
    expect(PRIORITY_CLASS.structural).toContain("text-info");
    expect(PRIORITY_CLASS.circumstantial).toContain("text-info");
    // os quatro níveis continuam distinguíveis: estrutural cheio, circunstancial só contorno
    expect(PRIORITY_CLASS.structural).not.toBe(PRIORITY_CLASS.circumstantial);
    expect(Object.values(PRIORITY_CLASS).join(" ")).not.toMatch(/neutral|fg-muted/);
  });
  it("prazo: atrasado vermelho, vence logo amarelo", () => {
    expect(DUE_CLASS.overdue).toContain("text-danger");
    expect(DUE_CLASS.soon).toContain("text-warning");
  });
});

describe("prazos (A3)", () => {
  const today = "2026-12-17";
  it("hoje no fuso da Groscove e contas de dia sem horário de verão", () => {
    expect(todayKey(new Date("2026-12-18T02:30:00Z"))).toBe("2026-12-17"); // 23h30 em São Paulo
    expect(todayKey(new Date("2026-12-18T03:30:00Z"))).toBe("2026-12-18");
    expect(addDaysKey("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysUntil("2026-12-17", "2026-12-20")).toBe(3);
    expect(daysUntil("2026-12-17", "2026-12-10")).toBe(-7);
  });
  it("atrasada, vence em até 3 dias, no prazo, concluída e sem prazo", () => {
    expect(dueState("2026-12-16", false, today)).toBe("overdue");
    expect(dueState("2026-12-17", false, today)).toBe("soon");
    expect(dueState("2026-12-20", false, today)).toBe("soon");
    expect(dueState("2026-12-21", false, today)).toBe("later");
    expect(dueState("2026-12-01", true, today)).toBe("done");
    expect(dueState(null, false, today)).toBe("none");
  });
  it("a mesma janela de 3 dias do banco (lista)", () => {
    expect(sql147).toContain("s.due_on between v_today and v_today + 3");
    expect(sql147).toContain("s.due_on < v_today");
    expect(sql147).toContain("(now() at time zone 'America/Sao_Paulo')::date");
  });
  it("atenção: atrasadas primeiro, depois as que vencem logo, da mais antiga para a mais nova", () => {
    const steps = [
      { stage: 1, position: 1, status: "todo", due_on: "2026-12-19" },
      { stage: 1, position: 2, status: "done", due_on: "2026-12-01" },
      { stage: 2, position: 1, status: "doing", due_on: "2026-12-15" },
      { stage: 2, position: 2, status: "todo", due_on: "2026-12-10" },
      { stage: 3, position: 1, status: "todo", due_on: "2027-01-30" },
      { stage: 3, position: 2, status: "todo", due_on: null },
    ] as const;
    expect(attentionSteps(steps, today).map((s) => [`${s.stage}.${s.position}`, s.due])).toEqual([
      ["2.2", "overdue"],
      ["2.1", "overdue"],
      ["1.1", "soon"],
    ]);
  });
  it("filtros da lista (?ver=)", () => {
    const p = { overdue: 2, due_soon: 0, mine_open: 1 };
    expect(matchesView(p, "late")).toBe(true);
    expect(matchesView(p, "soon")).toBe(false);
    expect(matchesView(p, "mine")).toBe(true);
    expect(matchesView(p, null)).toBe(true);
    expect(isPlanView("late")).toBe(true);
    expect(isPlanView("x")).toBe(false);
  });
});

describe("valor (A3)", () => {
  it("centavos do banco (número ou texto do bigint), sem negativo nem acima do limite", () => {
    expect(toCents(150000)).toBe(150000);
    expect(toCents("150000")).toBe(150000);
    expect(toCents(null)).toBeNull();
    expect(toCents("")).toBeNull();
    expect(toCents(-1)).toBeNull();
    expect(toCents(1.5)).toBeNull();
    expect(toCents(100_000_000_001)).toBeNull();
    expect(sql147).toContain("value_cents bigint");
    expect(sql147).toMatch(/value_cents between 0 and 100000000000/);
  });
});

describe("anexos (A4)", () => {
  it("PDF, contrato, imagem e planilha, até 20 MB", () => {
    expect(guessPlanMime("contrato.pdf", "application/pdf")).toBe("application/pdf");
    expect(guessPlanMime("foto.JPG", "")).toBe("image/jpeg");
    // Windows manda CSV como planilha do Excel antigo
    expect(guessPlanMime("lista.csv", "application/vnd.ms-excel")).toBe("text/csv");
    expect(guessPlanMime("plano.xlsx", "")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(guessPlanMime("virus.exe", "application/octet-stream")).toBeNull();
    expect(guessPlanMime("pagina.html", "text/html")).toBeNull();
    expect(PLAN_FILE_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(PLAN_FILE_ACCEPT).toContain(".pdf");
    expect(sql147).toContain("check (size_bytes between 1 and 20971520)");
  });
  it("só documento vira contrato", () => {
    expect(canBeContract("application/pdf")).toBe(true);
    expect(canBeContract("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true);
    expect(canBeContract("image/png")).toBe(false);
    expect(canBeContract(null)).toBe(false);
  });
  it("tamanho legível", () => {
    expect(formatFileSize(820 * 1024, "pt-BR")).toBe("820 KB");
    expect(formatFileSize(1.4 * 1024 * 1024, "pt-BR")).toBe("1,4 MB");
    expect(formatFileSize(100, "en")).toBe("1 KB");
  });
  it("bucket privado: caminho escolhido pelo banco, políticas do Storage pelas mesmas regras, limpeza de reservas", () => {
    expect(sql147).toContain("v_path := v_g::text || '/plan/' || p_project::text || '/' || v_id::text || '.' || v_ext;");
    expect(sql147).toContain("create policy agency_docs_plan_select on storage.objects for select to authenticated");
    expect(sql147).toContain("create policy agency_docs_plan_insert on storage.objects for insert to authenticated");
    expect(sql147).not.toMatch(/agency_docs_plan_\w+ on storage\.objects for (update|delete)/);
    expect(sql147).toContain("created_at < now() - interval '24 hours'");
  });
});

describe("organização parceira (A2)", () => {
  it("tabelas fechadas, funções fora do anon, ajudantes só para o sistema", () => {
    expect(sql147).toContain("foreach t in array array['group_project_partners', 'group_project_partner_members', 'group_project_comments', 'group_project_files'] loop");
    expect(sql147).toContain("execute format('alter table public.%I enable row level security', t);");
    expect(sql147).toMatch(/revoke all on public\.%I from public, anon, authenticated/);
    expect(sql147).not.toMatch(/grant execute[^;]*to[^;]*\banon\b/i);
    for (const helper of ["group_project_my_partner()", "group_project_side(uuid)", "group_project_step_can_mark(uuid)", "group_project_can_contribute(uuid)", "group_project_person(uuid, boolean)"]) {
      expect(sql147).toContain(`'public.${helper}'`);
    }
    expect(sql147).toContain("execute format('revoke execute on function %s from public, anon, authenticated', f);");
  });
  it("a parceira não recebe e-mail de ninguém nem o que a Groscove marcou como só da equipe", () => {
    expect(sql147).toContain("case when p_with_email then u.email::text end");
    expect(sql147).toContain("public.group_project_person(x, v_internal)");
    expect(sql147).toContain("(v_internal or c.audience = 'all')");
    expect(sql147).toContain("(v_internal or f.audience = 'all')");
  });
  it("comentário não se edita nem se apaga (histórico)", () => {
    expect(sql147).not.toMatch(/function public\.group_project_comment_(update|delete|remove|edit)/);
    expect(sql147).not.toMatch(/delete from public\.group_project_comments/);
  });
  it("portal: a pessoa da parceira abre o Plano de projetos (também no app das lojas)", () => {
    expect(buildPortalItems(["consumer"], undefined, { planPartner: true })).toEqual([{ kind: "portal", key: "partner", href: PARTNER_PLAN_PATH, nativeHidden: false }]);
    expect(buildPortalItems(["consumer"]).map((p) => p.key)).toEqual([]);
    expect(PORTAL_LINKS.project[0]).toEqual({ key: "plan", href: "/projetos/plano" });
  });
  it("erros novos com mensagem nos três idiomas", () => {
    for (const code of ["partner_exists", "already_partner", "already_groscove", "no_account"] as const) {
      expect(agencyErrorCode({ message: code })).toBe(code);
      for (const locale of LOCALES) expect(msgs(locale, "agency").errors[code], `${locale} ${code}`).toBeTruthy();
    }
    // a busca é por trecho: os códigos novos não roubam os antigos
    expect(agencyErrorCode({ message: "already_member" })).toBe("already_member");
    expect(agencyErrorCode({ message: "partner_suspended" })).toBe("partner_suspended");
  });
});

describe("sino (avisos do plano e tokens)", () => {
  it("todo token usado nos textos dos avisos é preenchido (nenhum aviso cai na chave)", () => {
    const known = new Set<string>(INBOX_TOKENS);
    for (const locale of LOCALES) {
      const kinds = msgs(locale, "inbox").kinds as Record<string, { title: string; body: string }>;
      for (const [kind, text] of Object.entries(kinds)) {
        for (const s of [text.title, text.body]) {
          // argumentos de verdade (o texto de um ramo de select, mesmo de uma palavra só, não conta)
          const names = icuArgumentNames(s);
          expect(names, `${locale} ${kind}: ICU que não fecha`).not.toBeNull();
          for (const name of names ?? []) expect(known.has(name), `${locale} ${kind}: {${name}}`).toBe(true);
        }
      }
    }
  });
  it("todo tipo renderiza nos três idiomas sem parâmetro nenhum", () => {
    for (const locale of LOCALES) {
      const errors: string[] = [];
      const t = createTranslator({ locale, messages: { inbox: msgs(locale, "inbox") }, namespace: "inbox", onError: (e) => errors.push(e.message) });
      for (const kind of INBOX_KINDS) {
        expect(t(`kinds.${kind}.title` as never, inboxValues({}) as never)).not.toContain("inbox.kinds");
        expect(t(`kinds.${kind}.body` as never, inboxValues({}) as never)).not.toContain("inbox.kinds");
      }
      expect(errors, locale).toEqual([]);
    }
  });
  it("responsável da parceira e da microetapa têm o próprio texto", () => {
    const t = createTranslator({ locale: "pt-BR", messages: { inbox: msgs("pt-BR", "inbox") }, namespace: "inbox" });
    const text = (role: string) => t("kinds.group_project_assigned.title" as never, inboxValues({ role, project: "4WAY", step: "Contrato" }) as never);
    expect(text("owner")).toBe("Você é o responsável por um projeto");
    expect(text("partner_owner")).toBe("Você é o responsável da sua organização num projeto");
    expect(text("partner")).toBe("Sua organização entrou num projeto da Groscove");
    expect(text("step_owner")).toBe("Uma microetapa ficou com você");
    expect(t("kinds.group_project_assigned.body" as never, inboxValues({ role: "step_partner_owner", project: "4WAY", step: "Contrato" }) as never)).toBe(
      "4WAY · Contrato. Veja o prazo e marque o andamento no Plano de projetos.",
    );
    expect(t("kinds.group_project_partner_added.body" as never, inboxValues({ partner: "Belgos" }) as never)).toContain("Belgos");
  });
  it("aviso novo no check do banco e um aviso por pessoa e projeto (sem repetir)", () => {
    expect(sql147).toContain("'group_project_partner_added'");
    expect(sql147).toContain("'gp_partner:' || g.id || ':' || r.user_id");
    expect(sql147).toContain("'gp_powner:' || v.id || ':' || v_powner");
  });
});
