import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isActivePath, isPortalPath, NAV_ITEMS, portalNavHref } from "@/components/layout/nav-items";

describe("navegação principal", () => {
  it("só Social e Onda (22/12/2026); o Portal entra por último para quem tem, e Hero, Comprar e Perfil não são abas", () => {
    expect(NAV_ITEMS.map((i) => i.key)).toEqual(["home", "explore"]);
    expect(NAV_ITEMS.map((i) => i.href)).toEqual(["/inicio", "/explore"]);
    const nav = readFileSync(path.join(process.cwd(), "src/components/layout/AppNav.tsx"), "utf8");
    expect(nav.indexOf("NAV_ITEMS.map")).toBeLessThan(nav.indexOf('data-testid="nav-portal"'));
  });

  it("os nomes das abas são Social, Onda e Portal nas três línguas", () => {
    for (const locale of ["pt-BR", "en", "es"]) {
      const { tabs } = JSON.parse(readFileSync(path.join(process.cwd(), `messages/${locale}/nav.json`), "utf8")) as { tabs: Record<string, string> };
      expect([tabs.home, tabs.explore, tabs.portal]).toEqual(["Social", "Onda", "Portal"]);
      expect(tabs.personalities).toBeUndefined();
    }
  });

  it("a lista de Heros e a página de cada um se abrem pela Social e a deixam marcada", () => {
    for (const p of ["/inicio", "/personalities", "/personalities/erick-jacquin", "/personalities/erick-jacquin/produtos"]) expect(isActivePath(p, "/inicio")).toBe(true);
    for (const p of ["/personalitiesx", "/explore", "/profile"]) expect(isActivePath(p, "/inicio")).toBe(false);
    expect(isActivePath("/personalities/erick-jacquin", "/explore")).toBe(false);
  });

  it("Perfil e Comprar ficam no menu do avatar; Comprar some no app das lojas", () => {
    const menu = readFileSync(path.join(process.cwd(), "src/components/layout/AccountMenu.tsx"), "utf8");
    expect(menu).toContain('data-testid="header-profile-link"');
    expect(menu).toMatch(/<li className="native:hidden">\s*<Link href=\{shop\.href\} data-testid="header-shop-link"/);
  });

  it("Evolução fica ativa sob o Perfil", () => {
    expect(isActivePath("/profile/evolution", "/profile")).toBe(true);
  });

  it("Configurações contam como Perfil", () => {
    expect(isActivePath("/configuracoes", "/profile")).toBe(true);
    expect(isActivePath("/configuracoesx", "/profile")).toBe(false);
    expect(isActivePath("/configuracoes", "/explore")).toBe(false);
  });

  it("Comprar vale na loja e na página do produto, não no carrinho", () => {
    expect(isActivePath("/shop", "/shop")).toBe(true);
    expect(isActivePath("/shop/e-creatina-po", "/shop")).toBe(true);
    expect(isActivePath("/shopping", "/shop")).toBe(false);
    expect(isActivePath("/cart", "/shop")).toBe(false);
    // Colecionáveis e Minhas compras moram dentro de Comprar (0057)
    expect(isActivePath("/shop/colecionaveis", "/shop")).toBe(true);
    expect(isActivePath("/shop/compras", "/shop")).toBe(true);
  });

  it("Início só fica ativo na raiz e prefixos exigem fronteira de segmento", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/explore", "/")).toBe(false);
    expect(isActivePath("/profiles", "/profile")).toBe(false);
  });
});

describe("aba Portal", () => {
  it("nenhum portal: sem aba; um: direto nele; mais de um: a escolha", () => {
    expect(portalNavHref([])).toBeNull();
    expect(portalNavHref(["/agencia"])).toBe("/agencia");
    expect(portalNavHref(["/agencia", "/marca", "/admin"])).toBe("/portais");
  });
  it("fica ativa nos portais e na escolha, não nas outras abas", () => {
    for (const path of ["/portais", "/heroi", "/heroi/agenda", "/agencia", "/marca/pagamentos", "/admin/users"]) expect(isPortalPath(path)).toBe(true);
    for (const path of ["/personalities", "/marcas", "/profile", "/explore"]) expect(isPortalPath(path)).toBe(false);
  });
});

describe("links legais", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  it("Termos e Privacidade ficam no Perfil, não em todas as abas; a exclusão só entre as páginas legais", () => {
    expect(read("src/components/layout/AppShell.tsx")).not.toContain("LegalLinks");
    expect(read("src/app/(app)/profile/page.tsx")).toContain("<LegalLinks />");
    expect(read("src/app/legal/layout.tsx")).toContain("<LegalLinks withDeletion />");
  });
});
