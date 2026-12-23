import { describe, expect, it, vi } from "vitest";
import en from "../../messages/en/creator.json";
import es from "../../messages/es/creator.json";
import pt from "../../messages/pt-BR/creator.json";
import { agencyNavKeys, canPublishForAgency } from "@/lib/agency/roles";

// Toda a equipe da Groscove publica (0156, pedido de 22/12/2026): quem vê "Publicar", a trava da página trocada e os textos.
// O banco decide de novo em cada chamada (cenários S156); o caminho inteiro está em tests/e2e/publicar-groscove.spec.ts.

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/acting-hero/server", () => ({ actingClient: vi.fn(), getActingHero: vi.fn(), getActingPublisher: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getRoles: vi.fn(), getUser: vi.fn(), hasRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const { pageChanged } = await import("@/app/heroi/_lib/creator-action");

describe("quem publica pela Indústria", () => {
  it("Gestor, Adm e admin da plataforma sempre; o Colaborador só com a chave da Indústria ligada", () => {
    for (const open of [true, false]) {
      expect(canPublishForAgency("admin", open)).toBe(true);
      expect(canPublishForAgency("manager", open)).toBe(true);
      expect(canPublishForAgency(null, open, true)).toBe(true);
      expect(canPublishForAgency("staff", open)).toBe(open);
      expect(canPublishForAgency(null, open)).toBe(false);
    }
  });

  it("Publicar vem logo depois do Início, e só para quem publica", () => {
    expect(agencyNavKeys("staff", false, { groscove: true, publisher: true }).slice(0, 3)).toEqual(["dashboard", "publish", "casting"]);
    expect(agencyNavKeys("manager", false, { publisher: true }).slice(0, 4)).toEqual(["dashboard", "publish", "casting", "heroes"]);
    expect(agencyNavKeys("admin", false, { publisher: true, approver: true }).slice(0, 6)).toEqual(["dashboard", "publish", "casting", "heroes", "approvals", "access"]);
    expect(agencyNavKeys("staff", false, { groscove: true })).not.toContain("publish");
  });
});

describe("a página trocada em outra aba", () => {
  const page = "11111111-1111-4111-8111-111111111111";
  const ctx = { creatorId: page } as Parameters<typeof pageChanged>[0];
  it("para em vez de publicar no nome errado", () => {
    expect(pageChanged(ctx, page)).toBeNull();
    expect(pageChanged(ctx, page.toUpperCase())).toBeNull();
    // o Hero que publica por ele mesmo não manda a página
    expect(pageChanged(ctx, null)).toBeNull();
    expect(pageChanged(ctx, "22222222-2222-4222-8222-222222222222")).toEqual({ ok: false, error: "page_changed" });
  });
});

describe("textos da equipe", () => {
  const keys = (value: unknown, prefix = ""): string[] =>
    value && typeof value === "object" ? Object.entries(value).flatMap(([k, v]) => keys(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)];
  it("as três línguas têm os mesmos textos", () => {
    expect(keys(en.post.team).sort()).toEqual(keys(pt.post.team).sort());
    expect(keys(es.post.team).sort()).toEqual(keys(pt.post.team).sort());
  });
});
