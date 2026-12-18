import { beforeEach, describe, expect, it, vi } from "vitest";

// Primeiro acesso: a tela de "pronto" do passo a passo não pode sumir. Com revalidatePath na action, a resposta
// redesenhava /primeiro-acesso já sem passo em aberto e a pessoa via "Nada para criar" no lugar de "Marca criada"
// (achado do E2E de cadastro → aprovação → primeiro acesso, Fase 8). As actions de sucesso só devolvem o destino; o botão
// da tela de pronto faz uma navegação completa.

const state = vi.hoisted(() => ({ rpcCalls: [] as [string, unknown][], revalidated: [] as unknown[][] }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void state.revalidated.push(args) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/access/server", () => ({ heroChannelBlocked: async () => false }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string, args: unknown) => {
      state.rpcCalls.push([fn, args]);
      return { data: null, error: null };
    },
  }),
}));

const actions = await import("@/app/primeiro-acesso/actions");

beforeEach(() => {
  state.rpcCalls = [];
  state.revalidated = [];
});

describe("primeiro acesso: a tela de pronto fica na tela", () => {
  it("Marca: cria pela RPC, devolve o portal da Marca e não redesenha a página", async () => {
    await expect(actions.createBrandAction({ name: "Marca Nova", cnpj: "11.222.333/0001-81", siteUrl: "marca.test" })).resolves.toEqual({ ok: true, home: "/marca" });
    expect(state.rpcCalls).toEqual([["onboarding_create_brand", { p_name: "Marca Nova", p_cnpj: "11222333000181", p_segment: null, p_site_url: "https://marca.test" }]]);
    expect(state.revalidated).toEqual([]);
  });

  it("Hero, Indústria, fornecedor e profissional também só devolvem o destino", async () => {
    await expect(actions.createHeroAction({ name: "Caio Hero" })).resolves.toEqual({ ok: true, home: "/heroi" });
    await expect(actions.createAgencyAction({ name: "Indústria Nova" })).resolves.toEqual({ ok: true, home: "/agencia" });
    await expect(actions.createSellerAction({ name: "Fornecedor Novo" })).resolves.toEqual({ ok: true, home: "/seller" });
    await expect(actions.createProfessionalAction({ name: "Ana Nutri", specialty: "nutritionist", registryNumber: "12345", registryUf: "SP" })).resolves.toEqual({
      ok: true,
      home: "/profissional",
    });
    expect(state.rpcCalls.map(([fn]) => fn)).toEqual(["creator_create_my_hero", "onboarding_create_agency", "onboarding_create_seller", "onboarding_create_professional"]);
    expect(state.revalidated).toEqual([]);
  });

  it("'Agora não' encerra o passo e volta ao início, também sem redesenhar", async () => {
    await expect(actions.cancelSelfOnboardingAction({ kind: "brand" })).resolves.toEqual({ ok: true, home: "/" });
    expect(state.rpcCalls).toEqual([["self_onboarding_cancel", { p_kind: "brand" }]]);
    expect(state.revalidated).toEqual([]);
  });

  it("erro de validação não chama a RPC", async () => {
    const result = await actions.createBrandAction({ name: "M", siteUrl: "marca.test" });
    expect(result.ok).toBe(false);
    expect(state.rpcCalls).toEqual([]);
  });
});
