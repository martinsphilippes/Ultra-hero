import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CastingCard } from "@/components/agency/CastingCard";
import { CountryTabs } from "@/components/heroes/CountryTabs";
import { AGENCY_NAV, agencyNavKeys } from "@/lib/agency/roles";
import { filterHeroesByName, namePatterns } from "@/lib/heroes/categories";
import { directoryCursor, HERO_BLOCK_SIZE, HERO_MAX_OFFSET, heroCardText, parseHeroDirectory } from "@/lib/heroes/directory";
import { allRows, ROWS_PER_QUERY } from "@/lib/supabase/all-rows";
import { heroCountryFromParam } from "@/lib/talent/country";
import type agencyPt from "../../messages/pt-BR/agency.json";
import type navPt from "../../messages/pt-BR/nav.json";

// 0158 (23/12/2026): a lista de Heros do app mostra todos, com Todos | Brasil | EUA e o cartão do Portal; a tela "Casting"
// passou a se chamar "Heros"; nenhuma lista da equipe é cortada nas mil linhas por consulta da API.

type Messages = { agency: typeof agencyPt; nav: typeof navPt } & Record<string, unknown>;
const load = (locale: string) => {
  const dir = path.join(process.cwd(), "messages", locale);
  return Object.fromEntries(readdirSync(dir).map((file) => [file.replace(/\.json$/, ""), JSON.parse(readFileSync(path.join(dir, file), "utf8"))])) as Messages;
};
const locales = { "pt-BR": load("pt-BR"), en: load("en"), es: load("es") };
const pt = locales["pt-BR"];

describe("lista de Heros vinda do banco (heroes_directory)", () => {
  const hero = { id: "h1", slug: "ana", name: "Ana", headline: "Cantora", bio: "Pop · MPB", avatar_url: "/casting/ana.webp", country: "BR", is_fictional: false, categories: ["c1", 7] };

  it("lê os cartões, o total e quantos há em cada país", () => {
    const directory = parseHeroDirectory({ total: 2, countries: { all: 30, BR: 20, US: 10 }, categories: { c1: 3 }, items: [hero, { ...hero, id: "h2", slug: "bob", headline: " ", bio: null, avatar_url: "", categories: null }] });
    expect(directory?.items).toEqual([
      { id: "h1", slug: "ana", name: "Ana", headline: "Cantora", bio: "Pop · MPB", avatarUrl: "/casting/ana.webp", fictional: false, categoryIds: ["c1"] },
      { id: "h2", slug: "bob", name: "Ana", headline: null, bio: null, avatarUrl: null, fictional: false, categoryIds: [] },
    ]);
    expect(directory?.total).toBe(2);
    expect(directory?.countries).toEqual({ all: 30, BR: 20, US: 10 });
    expect(directory?.categoryCounts.get("c1")).toBe(3);
  });

  it("linha sem id, endereço ou nome fica de fora; resposta em outro formato não vira lista vazia", () => {
    expect(parseHeroDirectory({ total: 1, items: [{ ...hero, slug: null }, "x", null] })?.items).toEqual([]);
    expect(parseHeroDirectory({ total: 1, items: [hero] })?.countries).toEqual({ all: 0, BR: 0, US: 0 });
    for (const bad of [null, undefined, [], "texto", {}, { items: [] }, { total: 3 }]) expect(parseHeroDirectory(bad)).toBeNull();
  });

  it("continua de bloco em bloco até o fim, com um teto para pedido forjado", () => {
    const items = parseHeroDirectory({ total: 1, items: [hero] })!.items;
    expect(directoryCursor({ items, total: 1105 }, 0)).toEqual({ nextOffset: HERO_BLOCK_SIZE, hasMore: true });
    expect(directoryCursor({ items, total: 1105 }, 1080)).toEqual({ nextOffset: 1104, hasMore: true });
    expect(directoryCursor({ items, total: 1105 }, 1104)).toEqual({ nextOffset: 1128, hasMore: false });
    expect(directoryCursor({ items, total: HERO_BLOCK_SIZE }, 0).hasMore).toBe(false);
    // o banco parou de devolver: não fica pedindo para sempre
    expect(directoryCursor({ items: [], total: 1105 }, 48).hasMore).toBe(false);
    expect(directoryCursor({ items, total: 999_999 }, HERO_MAX_OFFSET).hasMore).toBe(false);
  });

  it("?pais= só aceita Brasil e EUA; o resto são todos", () => {
    expect(heroCountryFromParam("br")).toBe("BR");
    expect(heroCountryFromParam(" US ")).toBe("US");
    expect(heroCountryFromParam(["us", "br"])).toBe("US");
    for (const all of [undefined, null, "", "todos", "ar", "brasil"]) expect(heroCountryFromParam(all)).toBeNull();
  });
});

describe("o que vai no corpo do cartão", () => {
  it("os temas da ficha viram linhas; a bio escrita pela pessoa vai como texto", () => {
    expect(heroCardText("Pop · MPB ·  Samba ")).toEqual({ topics: ["Pop", "MPB", "Samba"], text: null });
    expect(heroCardText("Sertanejo")).toEqual({ topics: ["Sertanejo"], text: null });
    expect(heroCardText("Chef de cozinha.")).toEqual({ topics: [], text: "Chef de cozinha." });
    const long = "Pop, rock e o que mais a vida pedir, sempre no palco";
    expect(heroCardText(long)).toEqual({ topics: [], text: long });
    expect(heroCardText("Pop · Pop")).toEqual({ topics: ["Pop"], text: null });
    for (const empty of [null, "", "  \n "]) expect(heroCardText(empty)).toEqual({ topics: [], text: null });
  });

  const render = (props: Partial<ComponentProps<typeof CastingCard>>) =>
    renderToStaticMarkup(
      // arquivo .ts (sem JSX): o tipo do provider exige children nas props
      // eslint-disable-next-line react/no-children-prop
      createElement(NextIntlClientProvider, {
        locale: "pt-BR",
        timeZone: "America/Sao_Paulo",
        messages: { agency: pt.agency },
        children: createElement(CastingCard, { href: "/personalities/ana", name: "Ana", photoUrl: null, category: "Cantora", topics: ["Pop"], ...props }),
      }),
    );

  it("na lista pública o cartão não diz que a pessoa está verificada; no Portal continua igual", () => {
    const seal = `aria-label="${pt.agency.casting.card.verified}"`;
    expect(render({})).toContain(seal);
    expect(render({ verified: false })).not.toContain(seal);
  });

  it("temas ou texto, e o botão fica fora do link que cobre o cartão", () => {
    expect(render({ text: "Bio" })).not.toContain("Bio");
    expect(render({ topics: [], text: "Bio" })).toContain("Bio");
    const html = render({ verified: false, action: createElement("button", null, "Seguir") });
    expect(html).toContain('<div class="relative z-10 self-start"><button>Seguir</button></div>');
    expect(html).toContain('href="/personalities/ana"');
  });
});

describe("Todos | Brasil | EUA", () => {
  const tabs = [
    { country: null, href: "/personalities", label: "Todos", count: "1.105", selected: false },
    { country: "BR" as const, href: "/personalities?pais=br", label: "Brasil", count: "349", selected: true },
    { country: "US" as const, href: "/personalities?pais=us", label: "EUA", count: "756", selected: false },
  ];

  it("três links com o número de cada um; o escolhido é marcado para o leitor de tela", () => {
    const html = renderToStaticMarkup(createElement(CountryTabs, { label: "Heros por país", testId: "heroes-country", tabs }));
    expect(html).toContain('aria-label="Heros por país"');
    for (const id of ["all", "br", "us"]) expect(html).toContain(`data-testid="heroes-country-${id}"`);
    for (const { href, count } of tabs) {
      expect(html).toContain(`href="${href}"`);
      expect(html).toContain(`>${count}</span>`);
    }
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/href="\/personalities\?pais=br" aria-current="page"/);
  });
});

describe("mais de mil linhas por consulta", () => {
  /** Faz o papel da API: devolve no máximo mil linhas por pedido. */
  const table = (size: number, failAt?: number) => {
    const asked: [number, number][] = [];
    const block = async (from: number, to: number) => {
      asked.push([from, to]);
      if (asked.length - 1 === failAt) return { data: null, error: { message: "falhou" } };
      return { data: Array.from({ length: Math.max(0, Math.min(size, to + 1) - from) }, (_, i) => from + i), error: null };
    };
    return { asked, block };
  };

  it("lê todos os blocos, sem repetir nem pular", async () => {
    for (const size of [0, 1, 999, 1000, 1001, 2105]) {
      const { asked, block } = table(size);
      const { data, error } = await allRows(block);
      expect(error).toBeNull();
      expect(data).toHaveLength(size);
      expect(new Set(data).size).toBe(size);
      expect(asked.every(([from, to]) => to - from + 1 === ROWS_PER_QUERY)).toBe(true);
      expect(asked).toHaveLength(Math.floor(size / ROWS_PER_QUERY) + 1);
    }
  });

  it("erro em qualquer bloco devolve o erro, nunca uma parte da lista", async () => {
    expect(await allRows(table(2105, 1).block)).toEqual({ data: [], error: { message: "falhou" } });
  });

  it("nunca entra em laço sem fim", async () => {
    const { asked, block } = table(Number.MAX_SAFE_INTEGER);
    await allRows(block);
    expect(asked).toHaveLength(20);
  });
});

describe("busca por nome feita pelo banco (listas da equipe)", () => {
  const found = (q: string, name: string) => namePatterns(q).every((pattern) => new RegExp(pattern, "iu").test(name));

  it("acha com ou sem acento, em qualquer ordem, como a lista pública", () => {
    for (const [q, name] of [["joao", "João Gomes"], ["JOÃO", "Joao Gomes"], ["gomes joão", "João Gomes"], ["beyonce", "Beyoncé"], ["mo", "MØ"], ["ac/dc", "AC/DC"], ["p!nk", "P!nk"]]) {
      expect(found(q, name), `${q} → ${name}`).toBe(true);
      if (name !== "MØ") expect(filterHeroesByName([{ name }], q)).toHaveLength(1);
    }
    expect(found("ana", "Bruno")).toBe(false);
    expect(found("ana maria", "Ana Paula")).toBe(false);
  });

  it("nada do que se digita vira expressão regular", () => {
    expect(namePatterns("")).toEqual([]);
    expect(namePatterns(" .*+?^${}()|[]\\ ")).toEqual([]);
    expect(namePatterns("b.b (king)")).toEqual(["b", "b", "k[iíìîï][nñ]g"]);
    expect(namePatterns("x".repeat(500)).join("")).toHaveLength(60);
  });
});

describe('o Portal chama a tela de "Heros"', () => {
  it("o nome novo no menu, no título e nas abas, nas três línguas", () => {
    const names = Object.entries(locales).map(([locale, m]) => [locale, m.nav.agency.casting, m.nav.agency.heroes]);
    expect(names).toEqual([
      ["pt-BR", "Heros", "Páginas dos Heros"],
      ["en", "Heroes", "Hero pages"],
      ["es", "Heros", "Páginas de los Heros"],
    ]);
    for (const m of Object.values(locales)) {
      expect(m.agency.casting.title).toBe(m.nav.agency.casting);
      expect(m.agency.heroes.title).toBe(m.nav.agency.heroes);
    }
  });

  it("nenhum menu do Portal tem dois itens com o mesmo nome", () => {
    for (const m of Object.values(locales)) {
      const labels = AGENCY_NAV.map((key) => m.nav.agency[key]);
      expect(new Set(labels).size).toBe(labels.length);
    }
    const keys = agencyNavKeys("admin", true, { groscove: true, approver: true, publisher: true });
    expect(keys.indexOf("heroes")).toBe(keys.indexOf("casting") + 1);
  });

  // "casting" segue só onde fala do serviço da Groscove (apresentar perfis a anunciantes) e nos termos jurídicos
  const ALLOWED = [
    /^creatorGuide\.(hero\.moment|limits\.items\.p2|notInCasting)$/,
    /^creatorMeetings\.guide\.(purpose\.moment\.a|limits\.items\.[bc])$/,
    /^legal\.partner\.sections\./,
  ];
  const texts = (value: unknown, path: string): [string, string][] =>
    typeof value === "string" ? [[path, value]] : value && typeof value === "object" ? Object.entries(value).flatMap(([key, v]) => texts(v, `${path}.${key}`)) : [];

  it("nenhum outro texto do app fala em casting", () => {
    const left = Object.entries(locales).flatMap(([locale, m]) =>
      Object.entries(m)
        .flatMap(([name, value]) => texts(value, name))
        .filter(([path, text]) => /\b(casting|roster)\b/i.test(text) && !ALLOWED.some((rule) => rule.test(path)))
        .map(([path]) => `${locale}: ${path}`),
    );
    expect(left).toEqual([]);
  });
});
