import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LAUNCH_AT } from "@/lib/launch";

// Ficha das lojas (docs/lojas.md, §10; opção 3, "As três abas", escolhida em 23/12/2026). Os blocos ```loja <língua>
// <campo> são o texto que vai para a App Store e o Google Play. Este teste guarda os limites de cada loja e as regras do
// texto: as três abas com o nome da barra, "Hero" no lugar de "Creator", nada de agência nem demonstração, nada do que
// ainda está "Em breve", nada de compra, sem preço nos campos curtos e sem nome de plataforma no que vale para as duas.
const LOCALES = ["pt-BR", "en", "es"] as const;
const FIELDS = ["nome", "subtitulo", "descricao-breve", "promocional", "palavras-chave", "descricao", "novidades"] as const;
type Field = (typeof FIELDS)[number];

// Em caracteres; as palavras-chave a App Store conta em bytes (UTF-8: acento vale 2). As novidades seguem o limite do
// Google Play (500), menor que o da App Store (4000), para o mesmo texto servir às duas.
const LIMITS: Record<Field, number> = { nome: 30, subtitulo: 30, "descricao-breve": 80, promocional: 170, "palavras-chave": 100, descricao: 4000, novidades: 500 };
const SHORT_FIELDS: readonly Field[] = ["nome", "subtitulo", "descricao-breve", "palavras-chave"];

const DOC = readFileSync(path.join(process.cwd(), "docs", "lojas.md"), "utf8");
const BLOCKS = [...DOC.matchAll(/^```loja (\S+) (\S+)\n([\s\S]*?)\n```$/gm)].map(([, locale, field, text]) => ({ locale, field, text }));

function text(locale: string, field: Field): string {
  return BLOCKS.find((block) => block.locale === locale && block.field === field)?.text ?? "";
}

function size(field: Field, value: string): number {
  return field === "palavras-chave" ? Buffer.byteLength(value, "utf8") : [...value].length;
}

const AGENCY = /ag[eê]nci|agency|agencies/i;
const DEMO = /demonstra|demostra|\bdemo\b|simulad|fict[ií]ci|ilustrativ|de teste|de prueba/i;
const CREATOR = /creator|criador|creador/i;
const SOON = /em breve|coming soon|pr[oó]ximamente|colecion|collectible|coleccionable/i;
// área que ainda abre em "Em breve" (com maiúscula, como no menu). A Onda abre no lançamento: a ficha espera por ela
const SOON_AREA = /\b(Hoje|Today|Hoy)\b/;
const SHOP = /\bcomprar\b|\bshop\b|\bstore\b|\bloja\b|\btienda\b|checkout|carrinho|carrito|\bcart\b/i;
const PRICE = /gr[aá]tis|gratuit|\bfree\b|R\$|US\$|\$|€/i;
const PLATFORM = /android|iphone|ipad|\bios\b|apple|google|play store|app store/i;

describe("ficha das lojas (docs/lojas.md, §10)", () => {
  it("cada língua tem os sete campos, uma vez só, e nenhuma outra língua aparece", () => {
    expect([...new Set(BLOCKS.map((block) => block.locale))].sort()).toEqual([...LOCALES].sort());
    for (const locale of LOCALES) {
      const fields = BLOCKS.filter((block) => block.locale === locale).map((block) => block.field);
      expect(fields.sort(), locale).toEqual([...FIELDS].sort());
    }
  });

  for (const locale of LOCALES) {
    describe(locale, () => {
      for (const field of FIELDS) {
        it(`${field}: cabe no limite da loja (${LIMITS[field]}) e não tem espaço sobrando`, () => {
          const value = text(locale, field);
          expect(value.length).toBeGreaterThan(0);
          expect(size(field, value)).toBeLessThanOrEqual(LIMITS[field]);
          expect(value).toBe(value.trim());
          expect(value).not.toMatch(/\r|\t| {2}/);
        });
      }

      it("sem agência, demonstração, Creator, o que está em breve, compra ou nome de plataforma", () => {
        for (const field of FIELDS) {
          const value = text(locale, field);
          expect(value, field).not.toMatch(AGENCY);
          expect(value, field).not.toMatch(DEMO);
          expect(value, field).not.toMatch(SOON);
          expect(value, field).not.toMatch(SOON_AREA);
          expect(value, field).not.toMatch(SHOP);
          expect(value, field).not.toMatch(PLATFORM);
          // as palavras-chave não aparecem para ninguém e usam os termos de busca do mercado (creators)
          if (field !== "palavras-chave") expect(value, field).not.toMatch(CREATOR);
        }
      });

      it("sem preço nem grátis no nome, no subtítulo, na descrição breve e nas palavras-chave", () => {
        for (const field of SHORT_FIELDS) expect(text(locale, field), field).not.toMatch(PRICE);
      });

      it("fala dos Heros: em pt-BR e es é \"Heros\", nunca heróis nem héroes; en segue o site (\"heroes\")", () => {
        for (const field of FIELDS.filter((name) => !["nome", "palavras-chave"].includes(name))) {
          expect(text(locale, field), field).toMatch(locale === "en" ? /\bhero(es)?\b/i : /\bHeros?\b/);
          if (locale !== "en") expect(text(locale, field), field).not.toMatch(/her[oó]i|h[eé]roe/i);
        }
      });

      it("apresenta as três abas com o nome da barra e na ordem dela", () => {
        const { tabs } = JSON.parse(readFileSync(path.join(process.cwd(), "messages", locale, "nav.json"), "utf8")) as { tabs: Record<string, string> };
        for (const field of ["promocional", "descricao", "novidades"] as const) {
          const at = [tabs.home, tabs.explore, tabs.portal].map((name) => text(locale, field).search(new RegExp(`\\b${name}\\b`)));
          expect(Math.min(...at), field).toBeGreaterThanOrEqual(0);
          expect(at, field).toEqual([...at].sort((a, b) => a - b));
        }
      });

      it("palavras-chave: vírgula sem espaço, sem repetir e sem repetir o nome e o subtítulo (a App Store já indexa)", () => {
        const keywords = text(locale, "palavras-chave");
        expect(keywords).toMatch(/^[^\s,]+(,[^\s,]+)*$/u);
        const items = keywords.split(",").map((item) => item.toLocaleLowerCase(locale));
        expect(new Set(items).size).toBe(items.length);
        const indexed = new Set(`${text(locale, "nome")} ${text(locale, "subtitulo")}`.toLocaleLowerCase(locale).split(/[\s,.:;]+/u).filter(Boolean));
        expect(items.filter((item) => indexed.has(item))).toEqual([]);
      });
    });
  }

  it("as três línguas dizem a mesma coisa: mesmo nome, mesmas seções e mesmos itens", () => {
    const shape = (value: string) => value.split("\n").map((line) => (line.startsWith("• ") ? "item" : line === "" ? "" : line === line.toLocaleUpperCase() ? "seção" : "texto"));
    for (const locale of LOCALES) {
      expect(text(locale, "nome")).toBe("Groscove Ultra");
      expect(shape(text(locale, "descricao")), locale).toEqual(shape(text("pt-BR", "descricao")));
      expect(shape(text(locale, "novidades")), locale).toEqual(shape(text("pt-BR", "novidades")));
    }
  });

  it("a ficha cita a Onda: o roteiro manda esperar a data em que ela abre", () => {
    const opens = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(new Date(LAUNCH_AT));
    expect(DOC).toContain(`**Só enviar a partir de ${opens}.**`);
  });

  it("o roteiro não fala mais em conta demo: a revisão usa a conta pré-aprovada", () => {
    expect(DOC).not.toMatch(/\bdemo\b/i);
    expect(DOC).toMatch(/conta de revisão/);
  });
});
