import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../messages/en/access.json";
import es from "../../messages/es/access.json";
import pt from "../../messages/pt-BR/access.json";
import { hasFreeProfile, parseProfileCard, parseProfileMatches, parseProfileReview, PROFILE_LINK_ERRORS, PROFILE_MATCHES, profileLinkError } from "@/lib/access/profiles";
import { parseAccountAccess, parseQueue } from "@/lib/access/status";

// O cadastro continua o perfil que a Groscove já criou (0157): leitura das RPCs, erros e a criação do Hero que pergunta
// "É você?" em vez de duplicar. Quem decide (e o que cada um vê) está nos cenários S157 do banco e no E2E.

type Answer = (fn: string, args: unknown) => { data?: unknown; error?: { message: string; code?: string } | null };
const state = vi.hoisted(() => ({ calls: [] as [string, unknown][], answer: (() => ({ data: null, error: null })) as Answer }));
vi.mock("server-only", () => ({}));
const { createMyHero, findClaimCandidates } = await import("@/lib/casting-open/create-hero");

const client = {
  rpc: async (fn: string, args: unknown) => {
    state.calls.push([fn, args]);
    return { data: null, error: null, ...state.answer(fn, args) };
  },
} as unknown as Parameters<typeof createMyHero>[0];

beforeEach(() => {
  state.calls = [];
  state.answer = () => ({ data: null, error: null });
});

const card = { id: "t1", talent_id: "t1", name: "Ágata Fit", slug: "agata-fit", page_status: "active", photo: null, category: "Fitness", city: "São Paulo", state: "SP", contact: "c•••@casting.test", account: null, match: "name" };

describe("perfis que podem ser da pessoa", () => {
  it("lê o cartão do perfil; sem id ou nome, descarta", () => {
    expect(parseProfileCard(card)).toEqual({
      id: "t1", talentId: "t1", name: "Ágata Fit", slug: "agata-fit", live: true, photo: null, category: "Fitness", city: "São Paulo", state: "SP", contact: "c•••@casting.test", account: null, match: "name",
    });
    expect(parseProfileCard({ ...card, page_status: "pending", match: "outro" })).toMatchObject({ live: false, match: null });
    expect(parseProfileCard({ ...card, name: " " })).toBeNull();
    expect(parseProfileCard(null)).toBeNull();
  });

  it("agrupa por conta e ignora resposta fora do formato", () => {
    expect(Object.keys(parseProfileMatches({ u1: [card, { id: 1 }], u2: [], u3: "x" }))).toEqual(["u1"]);
    expect(parseProfileMatches(null)).toEqual({});
    expect(parseProfileMatches([])).toEqual({});
  });

  it("só pede confirmação para aprovar sem ligar quando há perfil livre", () => {
    const free = parseProfileCard(card)!;
    expect(hasFreeProfile([])).toBe(false);
    expect(hasFreeProfile([{ ...free, account: "x•••@gmail.com" }])).toBe(false);
    expect(hasFreeProfile([{ ...free, account: "x•••@gmail.com" }, free])).toBe(true);
  });

  it("aba Perfis: pedidos e contas repetidas", () => {
    const review = parseProfileReview({
      claims: [{ id: "k1", user_id: "u1", email: "a@gmail.com", email_matches: true, email_verified: false, account_name: "Ana", stage_name: null, created_at: "2026-12-22T10:00:00Z", profile: card }, { id: "k2" }],
      duplicates: [
        { user_id: "u2", email: "b@gmail.com", account_name: null, stage_name: "Bia", page: { name: "Bia", slug: "bia", status: "active" }, profiles: [card] },
        { user_id: "u3", profiles: [] },
      ],
    });
    expect(review.claims).toHaveLength(1);
    expect(review.claims[0]).toMatchObject({ id: "k1", userId: "u1", emailMatches: true, emailVerified: false, accountName: "Ana", profile: { name: "Ágata Fit" } });
    expect(review.duplicates).toEqual([expect.objectContaining({ userId: "u2", stageName: "Bia", page: { name: "Bia", slug: "bia" } })]);
    expect(parseProfileReview(undefined)).toEqual({ claims: [], duplicates: [] });
  });
});

describe("erros da ligação", () => {
  it("o mais específico vence", () => {
    expect(profileLinkError("profile_not_found")).toBe("profile_not_found");
    expect(profileLinkError("not_found")).toBe("not_found");
    expect(profileLinkError("profile_conflict:brand")).toBe("profile_conflict");
    expect(profileLinkError("already_claimed")).toBe("already_claimed");
    expect(profileLinkError("claim_link_failed")).toBe("unknown");
    expect(profileLinkError(null)).toBe("unknown");
  });

  it("cada erro e cada motivo de sugestão têm texto nas três línguas, sem sobrar nenhum", () => {
    for (const m of [pt, en, es]) {
      expect(Object.keys(m.link.errors).sort()).toEqual([...PROFILE_LINK_ERRORS, "unknown"].sort());
      expect(Object.keys(m.link.match).sort()).toEqual([...PROFILE_MATCHES].sort());
    }
    expect(Object.keys(en.link).sort()).toEqual(Object.keys(pt.link).sort());
    expect(Object.keys(es.link).sort()).toEqual(Object.keys(pt.link).sort());
  });
});

describe("nome artístico", () => {
  it("a tela só pergunta quando o banco já tem a coluna", () => {
    expect(parseAccountAccess({ status: "pending", requested_profile: "hero" })?.stageName).toBeUndefined();
    expect(parseAccountAccess({ status: "pending", requested_profile: "hero", stage_name: null })?.stageName).toBeNull();
    expect(parseAccountAccess({ status: "pending", requested_profile: "hero", stage_name: "Ágata Fit" })?.stageName).toBe("Ágata Fit");
  });
  it("a fila traz o nome artístico e o perfil a que a conta foi ligada", () => {
    expect(parseQueue([{ user_id: "u1", stage_name: "Ágata Fit", linked_profile: "Ágata" }, { user_id: "u2" }])).toEqual([
      expect.objectContaining({ userId: "u1", stageName: "Ágata Fit", linkedProfile: "Ágata" }),
      expect.objectContaining({ userId: "u2", stageName: null, linkedProfile: null }),
    ]);
  });
});

describe("criar o próprio Hero sem repetir um perfil", () => {
  const found = (id: string, email_matches = false) => ({ id, name: id, city: null, state: null, category: null, agency: "Groscove", email_matches, photo: null });

  it("procura por cada nome que a pessoa usa, sem repetir, com o do mesmo e-mail primeiro", async () => {
    state.answer = (fn, args) => ({ data: fn === "hero_claim_candidates" && (args as { p_name: string }).p_name === "Ágata" ? [found("a"), found("b")] : [found("b"), found("c", true)] });
    expect((await findClaimCandidates(client, ["Ágata", " Maria Souza ", "Ágata", "", null, "x"])).map((c) => c.id)).toEqual(["c", "a", "b"]);
    expect(state.calls).toEqual([["hero_claim_candidates", { p_name: "Ágata" }], ["hero_claim_candidates", { p_name: "Maria Souza" }]]);
  });

  it("nome de perfil sem conta: não cria e devolve quem pode ser", async () => {
    state.answer = (fn) => (fn === "creator_create_my_hero" ? { error: { message: "profile_exists" } } : { data: [found("a")] });
    expect(await createMyHero(client, "Ágata", false)).toMatchObject({ ok: false, exists: { code: "profile_exists", candidates: [{ id: "a" }] } });
  });

  it("nome de Hero que já tem conta: avisa, sem mostrar de quem é", async () => {
    state.answer = () => ({ error: { message: "hero_exists" } });
    expect(await createMyHero(client, "Ágata", false)).toMatchObject({ ok: false, exists: { code: "hero_exists", candidates: [] } });
    expect(state.calls.map(([fn]) => fn)).toEqual(["creator_create_my_hero"]);
  });

  it("confirmou que é outra pessoa: cria; outro erro segue o caminho de sempre", async () => {
    expect(await createMyHero(client, "Ágata", true)).toEqual({ ok: true });
    expect(state.calls).toEqual([["creator_create_new_hero", { p_name: "Ágata" }]]);
    state.answer = () => ({ error: { message: "has_hero" } });
    const failed = await createMyHero(client, "Ágata", false);
    expect(failed.ok === false && failed.exists).toBeUndefined();
  });
});
