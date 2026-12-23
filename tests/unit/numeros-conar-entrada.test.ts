import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import EntryPage from "@/app/entrada/page";
import { PORTAL_LINKS } from "@/components/layout/portal-nav";
import { agencyNavKeys } from "@/lib/agency/roles";
import { HEROES_PATH, LOGIN_HOME, safeLoginNext, safeNext } from "@/lib/auth/safe-next";
import { AD_RULES_AGENCY_PATH, AD_RULES_HERO_PATH, CONAR_URL, adRulesHref } from "@/lib/help/ad-rules";
import { HERO_SEARCH_MAX, filterHeroesByName, parseSearchParam, personalitiesHref, searchKey } from "@/lib/heroes/categories";
import { autoReadNetworks, collectInstagramNumbers, collectYouTubeNumbers, instagramNumbersConfigured, youTubeNumbersConfigured } from "@/lib/media/social-collect";
import {
  compactCount,
  followersLabelKey,
  instagramOutcome,
  instagramUsername,
  safeProfileUrl,
  toPublicNumbers,
  youTubeChannelOutcome,
  youTubeChannelRef,
  type PublicNumberRow,
} from "@/lib/talent/public-numbers";
import { originMissing, originSchema, socialSchema } from "@/lib/talent/schemas";
import { API_NETWORKS, NETWORKS, PUBLIC_NUMBER_NETWORKS, SOCIAL_NETWORKS } from "@/lib/talent/vocab";

// Fase 7 do Roadmap Belgos + Groscove v2: números públicos das redes (A15, D12), regra de seguir e busca por nome
// (A7), entrada depois do login (a Social, desde 22/12/2026) e o guia de publicidade do CONAR (A16, D11).

const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const UC = "UC" + "a".repeat(22);
const UC2 = "UC" + "b".repeat(22);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("redes do Casting (0154, D12)", () => {
  it("Spotify entra só nas contas do Casting; a lista comum de redes não muda", () => {
    expect(SOCIAL_NETWORKS).toContain("spotify");
    expect(NETWORKS).not.toContain("spotify");
    expect(PUBLIC_NUMBER_NETWORKS).toEqual(["youtube", "instagram", "tiktok", "spotify"]);
    // só YouTube e Instagram têm API oficial gratuita para esses números
    expect(API_NETWORKS).toEqual(["youtube", "instagram"]);
  });

  it("origem: vazia ou de 2 a 140 caracteres, sem caracteres de controle", () => {
    expect(originSchema.safeParse("").success).toBe(true);
    expect(originSchema.safeParse("  Print do perfil em 10/12  ").data).toBe("Print do perfil em 10/12");
    expect(originSchema.safeParse("x").success).toBe(false);
    expect(originSchema.safeParse("a".repeat(141)).success).toBe(false);
    expect(originSchema.safeParse("linha\u0007").success).toBe(false);
  });

  it("a Indústria informa a origem de todo número; o Hero pode deixar em branco", () => {
    expect(originMissing("agency", { followers: 1200, origin: "" })).toBe(true);
    expect(originMissing("agency", { followers: null, monthlyListeners: 50_000, origin: "  " })).toBe(true);
    expect(originMissing("agency", { followers: 1200, origin: "Painel do Instagram" })).toBe(false);
    expect(originMissing("agency", { followers: null, monthlyListeners: null })).toBe(false);
    expect(originMissing("office", { followers: 1200, origin: "" })).toBe(false);
  });

  it("ouvintes mensais só no Spotify", () => {
    const base = {
      talentId: "6f1c2d3e-4b5a-4c6d-8e7f-901234567890",
      id: null,
      handle: "@artista",
      url: "",
      followers: 10,
      avgViews: null,
      avgReach: null,
      engagementBp: null,
      asOf: new Date().toISOString().slice(0, 10),
      audience: {},
    };
    expect(socialSchema.safeParse({ ...base, network: "spotify", monthlyListeners: 80_000, origin: "Spotify for Artists" }).success).toBe(true);
    const wrong = socialSchema.safeParse({ ...base, network: "instagram", monthlyListeners: 80_000 });
    expect(wrong.success).toBe(false);
    expect(wrong.error?.issues[0]?.message).toBe("listeners_spotify_only");
    // sem os campos novos (tela antiga): padrão sem ouvintes e sem origem
    const old = socialSchema.parse({ ...base, network: "youtube" });
    expect(old.monthlyListeners).toBeNull();
    expect(old.origin).toBe("");
  });
});

describe("leitura dos perfis (A15)", () => {
  it("YouTube: link com @, /channel/UC…, /user/… ou o perfil digitado", () => {
    expect(youTubeChannelRef(null, "https://www.youtube.com/@Canal.Teste")).toEqual({ kind: "handle", value: "@Canal.Teste" });
    expect(youTubeChannelRef(null, `youtube.com/channel/${UC}`)).toEqual({ kind: "id", value: UC });
    expect(youTubeChannelRef(null, "https://m.youtube.com/user/antigo123")).toEqual({ kind: "username", value: "antigo123" });
    expect(youTubeChannelRef("@meucanal", null)).toEqual({ kind: "handle", value: "@meucanal" });
    expect(youTubeChannelRef(UC, null)).toEqual({ kind: "id", value: UC });
    // link de outro site não vale; cai no perfil digitado
    expect(youTubeChannelRef("canal", "https://example.com/@x")).toEqual({ kind: "handle", value: "@canal" });
    expect(youTubeChannelRef("nome com espaço", null)).toBeNull();
    expect(youTubeChannelRef("", "")).toBeNull();
  });

  it("Instagram: usuário do link (fora as páginas de post) ou o perfil digitado, em minúsculas", () => {
    expect(instagramUsername(null, "https://www.instagram.com/Ana.Silva/")).toBe("ana.silva");
    expect(instagramUsername("@outro", "https://instagram.com/p/AbC123/")).toBe("outro");
    expect(instagramUsername("@Joao_1", null)).toBe("joao_1");
    expect(instagramUsername("nome inválido!", null)).toBeNull();
  });

  it("YouTube: inscritos, canal que esconde o número e resposta estranha", () => {
    expect(youTubeChannelOutcome({ id: UC, statistics: { subscriberCount: "15300" } })).toEqual({ id: UC, outcome: { followers: 15300 } });
    expect(youTubeChannelOutcome({ id: UC, statistics: { hiddenSubscriberCount: true, subscriberCount: "0" } })).toEqual({ id: UC, outcome: { error: "hidden" } });
    expect(youTubeChannelOutcome({ id: UC, statistics: { subscriberCount: "-1" } })).toEqual({ id: UC, outcome: { error: "not_available" } });
    expect(youTubeChannelOutcome({ id: "x", statistics: {} })).toBeNull();
    expect(youTubeChannelOutcome(null)).toBeNull();
  });

  it("Instagram: seguidores, perfil não achado, conta pessoal e quando parar a rodada", () => {
    expect(instagramOutcome(200, { business_discovery: { followers_count: 4200 } })).toEqual({ followers: 4200 });
    expect(instagramOutcome(200, {})).toEqual({ error: "not_available" });
    expect(instagramOutcome(400, { error: { code: 110, error_subcode: 2207013 } })).toEqual({ error: "not_found" });
    expect(instagramOutcome(400, { error: { code: 100 } })).toEqual({ error: "not_available" });
    // token vencido, permissão, limite de chamadas e falha do servidor param tudo (nada é gravado como erro do perfil)
    expect(instagramOutcome(400, { error: { code: 190 } })).toBe("stop");
    expect(instagramOutcome(403, { error: { code: 10 } })).toBe("stop");
    expect(instagramOutcome(400, { error: { code: 4 } })).toBe("stop");
    expect(instagramOutcome(429, null)).toBe("stop");
    expect(instagramOutcome(503, null)).toBe("stop");
  });
});

describe("números na página do Hero (A15)", () => {
  const row = (over: Partial<PublicNumberRow>): PublicNumberRow => ({
    network: "instagram",
    handle: "@hero",
    url: "https://instagram.com/hero",
    followers: 1000,
    monthly_listeners: null,
    as_of: "2026-12-10",
    metric_source: "manual",
    ...over,
  });

  it("na ordem da D12, com a data e a origem; o que não tem número fica de fora", () => {
    const out = toPublicNumbers([
      row({ network: "spotify", handle: "Artista", url: "https://open.spotify.com/artist/x", followers: null, monthly_listeners: 90_000 }),
      row({ network: "tiktok", followers: 5000 }),
      row({ network: "youtube", followers: 15300, metric_source: "api", as_of: "2026-12-17" }),
      row({ network: "instagram", followers: null }),
      row({ network: "x", followers: 10 }),
      row({ network: "instagram", followers: 10, as_of: "ontem" }),
    ]);
    expect(out.map((n) => n.network)).toEqual(["youtube", "tiktok", "spotify"]);
    expect(out[0]).toMatchObject({ followers: 15300, source: "api", asOf: "2026-12-17" });
    expect(out[2]).toMatchObject({ followers: null, monthlyListeners: 90_000, source: "manual" });
    expect(toPublicNumbers(null)).toEqual([]);
  });

  it("ouvintes só contam no Spotify, e o link só vai com https", () => {
    const [ig] = toPublicNumbers([row({ monthly_listeners: 999, url: "http://instagram.com/hero" })]);
    expect(ig.monthlyListeners).toBeNull();
    expect(ig.url).toBeNull();
    expect(safeProfileUrl("instagram.com/hero")).toBe("https://instagram.com/hero");
    expect(safeProfileUrl("javascript:alert(1)")).toBeNull();
    expect(safeProfileUrl("")).toBeNull();
  });

  it("número curto no cartão e o rótulo certo por rede", () => {
    expect(compactCount(1_250_000, "pt-BR")).toMatch(/^1,3\s?mi/);
    expect(compactCount(1_250_000, "en")).toBe("1.3M");
    expect(followersLabelKey("youtube")).toBe("subscribers");
    expect(followersLabelKey("instagram")).toBe("followers");
  });
});

describe("leitura automática pelo cron (A15)", () => {
  type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
  const adminWith = (rpc: Rpc) => ({ rpc: vi.fn(rpc) }) as unknown as Parameters<typeof collectYouTubeNumbers>[0];
  const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

  it("sem chave nada é lido nem inventado", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "");
    vi.stubEnv("INSTAGRAM_GRAPH_TOKEN", "");
    const fetchSpy = vi.fn();
    const admin = adminWith(async () => ({ data: [], error: null }));
    expect(youTubeNumbersConfigured()).toBe(false);
    expect(instagramNumbersConfigured()).toBe(false);
    expect(autoReadNetworks()).toEqual([]);
    expect(await collectYouTubeNumbers(admin, fetchSpy as never)).toEqual({ youtube_numbers: "not_configured" });
    expect(await collectInstagramNumbers(admin, fetchSpy as never)).toEqual({ instagram_numbers: "not_configured" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Instagram só com token e id numérico da conta profissional", () => {
    vi.stubEnv("INSTAGRAM_GRAPH_TOKEN", "token");
    vi.stubEnv("INSTAGRAM_BUSINESS_ACCOUNT_ID", "conta");
    expect(instagramNumbersConfigured()).toBe(false);
    vi.stubEnv("INSTAGRAM_BUSINESS_ACCOUNT_ID", "17841400000000");
    vi.stubEnv("YOUTUBE_API_KEY", "chave");
    expect(autoReadNetworks()).toEqual(["youtube", "instagram"]);
  });

  it("antes da 0154 o cron segue sem erro", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "chave");
    const admin = adminWith(async () => ({ data: null, error: { code: "PGRST202", message: "not found" } }));
    expect(await collectYouTubeNumbers(admin, vi.fn() as never)).toEqual({ youtube_numbers: "not_migrated" });
  });

  it("YouTube: ids em lote, @ um por um, perfil ilegível como não achado, e grava tudo de uma vez", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "chave-teste");
    const stored: unknown[] = [];
    const admin = adminWith(async (name, args) => {
      if (name === "talent_social_collect_queue") {
        expect(args).toEqual({ p_network: "youtube", p_limit: 300 });
        return {
          data: [
            { id: "a1", handle: UC, url: null },
            { id: "a2", handle: "x", url: `https://www.youtube.com/channel/${UC2}` },
            { id: "a3", handle: "@meucanal", url: null },
            { id: "a4", handle: "nome com espaço", url: null },
          ],
          error: null,
        };
      }
      stored.push(...(args.p_rows as unknown[]));
      return { data: (args.p_rows as unknown[]).length, error: null };
    });
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("forHandle=")) return json(200, { items: [{ id: UC, statistics: { subscriberCount: "777" } }] });
      return json(200, { items: [{ id: UC, statistics: { subscriberCount: "15300" } }, { id: UC2, statistics: { hiddenSubscriberCount: true } }] });
    });
    const out = await collectYouTubeNumbers(admin, fetchSpy as never);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(`part=id,statistics&id=${UC},${UC2}&key=chave-teste`);
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain("forHandle=%40meucanal");
    expect(stored).toEqual(
      expect.arrayContaining([
        { id: "a1", followers: 15300 },
        { id: "a2", error: "hidden" },
        { id: "a3", followers: 777 },
        { id: "a4", error: "not_found" },
      ]),
    );
    expect(out).toEqual({ youtube_numbers: { queued: 4, read: 4, stored: 4 } });
  });

  it("YouTube: cota estourada (403) para a rodada e não grava erro nos perfis que faltaram", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "chave");
    const stored: unknown[] = [];
    const admin = adminWith(async (name, args) => {
      if (name === "talent_social_collect_queue") return { data: [{ id: "a1", handle: UC, url: null }], error: null };
      stored.push(...(args.p_rows as unknown[]));
      return { data: 0, error: null };
    });
    const out = await collectYouTubeNumbers(admin, vi.fn(async () => json(403, {})) as never);
    expect(stored).toEqual([]);
    expect(out).toEqual({ youtube_numbers: { queued: 1, read: 0, stored: 0, stopped: "quota_or_key" } });
  });

  it("Instagram: Business Discovery por usuário; token vencido para a rodada", async () => {
    vi.stubEnv("INSTAGRAM_GRAPH_TOKEN", "token-teste");
    vi.stubEnv("INSTAGRAM_BUSINESS_ACCOUNT_ID", "17841400000000");
    vi.stubEnv("INSTAGRAM_GRAPH_VERSION", "");
    const stored: unknown[] = [];
    const admin = adminWith(async (name, args) => {
      if (name === "talent_social_collect_queue") {
        return {
          data: [
            { id: "i1", handle: "@ana", url: null },
            { id: "i2", handle: "nome inválido!", url: null },
          ],
          error: null,
        };
      }
      stored.push(...(args.p_rows as unknown[]));
      return { data: (args.p_rows as unknown[]).length, error: null };
    });
    const fetchSpy = vi.fn<(url: string) => Promise<Response>>(async () => json(200, { business_discovery: { followers_count: 4200 } }));
    const out = await collectInstagramNumbers(admin, fetchSpy as never);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = decodeURIComponent(String(fetchSpy.mock.calls[0]?.[0]));
    expect(url).toContain("https://graph.facebook.com/v25.0/17841400000000?fields=business_discovery.username(ana){followers_count}");
    expect(stored).toEqual(expect.arrayContaining([{ id: "i1", followers: 4200 }, { id: "i2", error: "not_found" }]));
    expect(out).toEqual({ instagram_numbers: { queued: 2, read: 2, stored: 2 } });

    const expired = await collectInstagramNumbers(admin, vi.fn(async () => json(400, { error: { code: 190 } })) as never);
    expect(expired).toMatchObject({ instagram_numbers: { stopped: "token_or_limit" } });
  });
});

describe("migração 0154", () => {
  const sql = read("supabase/migrations/0154_numeros_publicos_e_seguir.sql");

  it("leitura e gravação automáticas e a lista pública só pelo servidor (nada novo para o anônimo)", () => {
    for (const fn of ["talent_social_collect_queue(text, integer)", "talent_social_collected(jsonb)", "hero_public_numbers(uuid)"]) {
      expect(sql).toContain(`revoke execute on function public.${fn} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn} to service_role;`);
    }
    expect(sql).toContain("revoke execute on function public.talent_social_save(uuid, uuid, jsonb) from public, anon;");
  });

  it("ninguém segue a própria página, e o PostgREST recarrega o esquema", () => {
    expect(sql).toMatch(/create policy hero_favorites_insert_own on public\.hero_favorites[\s\S]+is distinct from \(select auth\.uid\(\)\)/);
    expect(sql).toContain("notify pgrst, 'reload schema';");
  });
});

describe("busca por nome na aba Hero (A7)", () => {
  const heroes = [
    { name: "Ana Clara Ribeiro", slug: "ana-clara" },
    { name: "João Pedro", slug: "joao-pedro" },
    { name: "Mariana Souza", slug: "mari-fit" },
  ];

  it("lê ?q= com limite e sem caracteres de controle", () => {
    expect(parseSearchParam("  ana   clara ")).toBe("ana clara");
    expect(parseSearchParam(["ana", "x"])).toBe("ana");
    expect(parseSearchParam("a\u0000b")).toBe("a b");
    expect(parseSearchParam("x".repeat(80))).toHaveLength(HERO_SEARCH_MAX);
    expect(parseSearchParam(undefined)).toBe("");
  });

  it("sem acento e sem maiúsculas, cada palavra no nome ou no endereço da página", () => {
    expect(searchKey("JOÃO-Pedro!")).toBe("joao pedro");
    expect(filterHeroesByName(heroes, "joao").map((h) => h.slug)).toEqual(["joao-pedro"]);
    expect(filterHeroesByName(heroes, "ANA").map((h) => h.slug)).toEqual(["ana-clara", "mari-fit"]);
    expect(filterHeroesByName(heroes, "clara ana").map((h) => h.slug)).toEqual(["ana-clara"]);
    expect(filterHeroesByName(heroes, "fit").map((h) => h.slug)).toEqual(["mari-fit"]);
    expect(filterHeroesByName(heroes, "zzz")).toEqual([]);
    expect(filterHeroesByName(heroes, "  ")).toHaveLength(3);
  });

  it("a busca segue na categoria e no país", () => {
    expect(personalitiesHref({ category: "fitness", q: "ana", country: "BR" })).toBe("/personalities?categoria=fitness&q=ana&pais=br");
    expect(personalitiesHref({ q: " " })).toBe("/personalities");
    expect(personalitiesHref({ q: "joão" })).toBe("/personalities?q=jo%C3%A3o");
  });
});

describe("entrada depois do login (22/12/2026: a Social para todos, no lugar da D7)", () => {
  it("sem destino pedido, todo login passa por /entrada", () => {
    expect(LOGIN_HOME).toBe("/entrada");
    expect(safeLoginNext(undefined)).toBe(LOGIN_HOME);
    expect(safeLoginNext("")).toBe(LOGIN_HOME);
    expect(safeLoginNext("//evil.com")).toBe(LOGIN_HOME);
    expect(safeLoginNext("/login")).toBe(LOGIN_HOME);
  });

  it("a lista de Heros sozinha não é destino pedido; o resto é respeitado", () => {
    expect(safeLoginNext(HEROES_PATH)).toBe(LOGIN_HOME);
    expect(safeLoginNext("/personalities?q=ana")).toBe("/personalities?q=ana");
    expect(safeLoginNext("/personalities/ana-clara")).toBe("/personalities/ana-clara");
    expect(safeLoginNext("/agencia/negocios")).toBe("/agencia/negocios");
    // o safeNext comum segue igual
    expect(safeNext(HEROES_PATH, "/x")).toBe(HEROES_PATH);
  });

  it("/entrada leva à Social, com ou sem portal", () => {
    expect(() => EntryPage()).toThrow("NEXT_REDIRECT");
    expect(read("src/app/entrada/page.tsx")).toContain("redirect(SOCIAL_TAB)");
    expect(read("mobile/src/App.tsx")).toContain("/entrada");
  });
});

describe("publicidade e CONAR (A16, D11)", () => {
  it("Indústria e equipe leem no portal da Indústria; Heros, no Como trabalhamos; os demais não veem", () => {
    expect(adRulesHref(["/agencia", "/heroi"])).toBe(AD_RULES_AGENCY_PATH);
    expect(adRulesHref(["/admin", "/agencia", "/marca"])).toBe(AD_RULES_AGENCY_PATH);
    expect(adRulesHref(["/heroi"])).toBe(AD_RULES_HERO_PATH);
    expect(adRulesHref(["/marca"])).toBeNull();
    expect(adRulesHref(["/projetos/plano"])).toBeNull();
    expect(adRulesHref([])).toBeNull();
    expect(AD_RULES_HERO_PATH.startsWith("/heroi/como-trabalhamos/")).toBe(true);
    expect(CONAR_URL).toBe("https://www.conar.org.br/");
  });

  it("todo membro da Indústria (e o admin geral) vê o item no menu, logo antes dos avisos", () => {
    for (const keys of [agencyNavKeys("staff"), agencyNavKeys("admin"), agencyNavKeys(null, true), agencyNavKeys("staff", false, { groscove: true })]) {
      expect(keys.indexOf("adRules")).toBe(keys.indexOf("notifications") - 1);
    }
    expect(PORTAL_LINKS.agency.find((l) => l.key === "adRules")?.href).toBe(AD_RULES_AGENCY_PATH);
    // a marca não vê (D11)
    expect(PORTAL_LINKS.brand.some((l) => l.key === "adRules")).toBe(false);
  });

  it("o guia existe nos três idiomas, com o aviso de que não é orientação jurídica", () => {
    for (const locale of ["pt-BR", "en", "es"]) {
      const m = JSON.parse(read(`messages/${locale}/adRules.json`)) as Record<string, unknown> & { sections: Record<string, { title: string }> };
      expect(Object.keys(m.sections)).toEqual(["when", "kinds", "how", "notEnough", "special", "responsibility"]);
      expect(String(m.notice).length).toBeGreaterThan(40);
      const nav = JSON.parse(read(`messages/${locale}/nav.json`)) as { agency: Record<string, string> };
      expect(nav.agency.adRules).toContain("CONAR");
    }
    const pt = read("messages/pt-BR/adRules.json");
    expect(pt).toContain("não substitui orientação jurídica");
    expect(pt).toContain("visível sem abrir “ver mais”");
  });
});
