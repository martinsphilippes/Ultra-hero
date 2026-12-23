import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countdownParts, isShopComingSoon, isShopComingSoonDisabled, ondaExit, pad2, resolveShopOpensAt, SHOP_OPENS_AT, shopHomeHref, shopLockedFor } from "@/lib/shop/coming-soon";

const OPEN = Date.parse("2027-01-01T03:00:00Z");

describe("Coming soon da loja (Comprar) e da Onda", () => {
  it("abre em 01/01/2027 00:00 de São Paulo", () => {
    expect(SHOP_OPENS_AT).toBe("2027-01-01T03:00:00Z");
    expect(resolveShopOpensAt({})).toBe("2027-01-01T03:00:00.000Z");
    const local = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(OPEN));
    expect(local).toBe("01/01/2027, 00:00");
  });

  it("vale até a abertura e desliga sozinho na data", () => {
    expect(isShopComingSoon(Date.parse("2026-11-04T12:00:00Z"), {})).toBe(true);
    expect(isShopComingSoon(OPEN - 1, {})).toBe(true);
    expect(isShopComingSoon(OPEN, {})).toBe(false);
    expect(isShopComingSoon(new Date(OPEN + 60_000), {})).toBe(false);
  });

  it("aceita data do ambiente só com fuso explícito", () => {
    expect(resolveShopOpensAt({ SHOP_OPENS_AT: "2026-12-01T00:00:00-03:00" })).toBe("2026-12-01T03:00:00.000Z");
    expect(resolveShopOpensAt({ SHOP_OPENS_AT: "2026-12-01T03:00:00Z" })).toBe("2026-12-01T03:00:00.000Z");
    // sem fuso ou inválida: padrão
    expect(resolveShopOpensAt({ SHOP_OPENS_AT: "2026-12-01T00:00" })).toBe("2027-01-01T03:00:00.000Z");
    expect(resolveShopOpensAt({ SHOP_OPENS_AT: "amanhã" })).toBe("2027-01-01T03:00:00.000Z");
    expect(
      isShopComingSoon(Date.parse("2026-12-02T00:00:00Z"), {
        SHOP_OPENS_AT: "2026-12-01T03:00:00Z",
      }),
    ).toBe(false);
  });

  it("kill switch SHOP_COMING_SOON_DISABLED", () => {
    expect(isShopComingSoonDisabled({ SHOP_COMING_SOON_DISABLED: "1" })).toBe(true);
    expect(isShopComingSoonDisabled({ SHOP_COMING_SOON_DISABLED: "true" })).toBe(true);
    expect(isShopComingSoonDisabled({ SHOP_COMING_SOON_DISABLED: "0" })).toBe(false);
    expect(isShopComingSoonDisabled({})).toBe(false);
    expect(isShopComingSoon(OPEN - 1, { SHOP_COMING_SOON_DISABLED: "1" })).toBe(false);
  });

  it("admin nunca fica trancado", () => {
    expect(shopLockedFor({ comingSoon: true, isAdmin: false })).toBe(true);
    expect(shopLockedFor({ comingSoon: true, isAdmin: true })).toBe(false);
    expect(shopLockedFor({ comingSoon: false, isAdmin: false })).toBe(false);
  });

  it("contagem em dias, horas, minutos e segundos", () => {
    const ms = ((58 * 24 + 15) * 3600 + 7 * 60 + 9) * 1000 + 999;
    expect(countdownParts(ms)).toEqual({
      days: 58,
      hours: 15,
      minutes: 7,
      seconds: 9,
      done: false,
    });
    expect(countdownParts(-5000)).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      done: true,
    });
    expect(pad2(7)).toBe("07");
    expect(pad2(123)).toBe("123");
  });

  it("aba padrão: Colecionáveis no modo, Loja depois", () => {
    expect(shopHomeHref(true)).toBe("/shop/colecionaveis");
    expect(shopHomeHref(false)).toBe("/shop");
  });

  it("tela sem conteúdo e voltar de um link: a Social enquanto a Onda está fechada para quem vê, a Onda depois", () => {
    expect(ondaExit(true)).toEqual({ href: "/inicio", social: true });
    expect(ondaExit(true, "/explore?tab=receitas")).toEqual({ href: "/inicio", social: true });
    expect(ondaExit(false)).toEqual({ href: "/explore", social: false });
    expect(ondaExit(false, "/explore?tab=receitas")).toEqual({ href: "/explore?tab=receitas", social: false });
  });

  it("nenhuma tela de não encontrado ou de erro manda direto para a Onda", () => {
    const app = path.join(process.cwd(), "src/app");
    const exits = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)(not-found|error)\.tsx$/.test(f));
    expect(exits.length).toBeGreaterThan(5);
    for (const f of exits) expect(readFileSync(path.join(app, f), "utf8"), f).not.toMatch(/\bhref="\/explore/);
  });

  it("a Social está aberta (22/12/2026); a Onda espera a data, com a equipe Groscove entrando antes", () => {
    const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
    const social = read("src/app/(app)/inicio/page.tsx");
    expect(social).not.toContain("ShopComingSoonGate");
    // o destaque dos colecionáveis leva à loja: só aparece para quem já pode entrar nela
    expect(social).toMatch(/\{shop\.locked \? null : \(/);
    expect(read("src/app/(app)/explore/page.tsx")).toContain('<ShopComingSoonGate section="explore"');
    const state = read("src/lib/shop/coming-soon-server.ts");
    expect(state).toContain("return state.locked ? { ...state, locked: !(await isGroscoveMember()) } : state;");
    expect(read("src/components/commerce/coming-soon/ShopComingSoonGate.tsx")).not.toMatch(/section === "social"|"social"/);
    for (const shell of ["AppShell", "PortalShell"]) expect(read(`src/components/layout/${shell}.tsx`)).toContain("ondaSoon={onda.locked}");
  });
});
