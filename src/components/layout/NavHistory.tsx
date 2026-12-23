"use client";

import { usePathname, useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import { bumpNavDepth } from "@/lib/nav-history";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// A troca de tela dentro do app, em toda página:
// 1. conta as telas visitadas nesta aba (ver lib/nav-history): o botão de voltar usa isso;
// 2. a tela nova começa no topo.
export function NavHistory() {
  const pathname = usePathname();
  // A tela, e não o endereço: o editor de receitas troca o próprio endereço no meio da edição (history.replaceState).
  const screen = useSelectedLayoutSegments().join("/");
  const shown = useRef(screen);
  const poppedTo = useRef<string | null>(null);
  const keepScroll = useRef(false);

  useEffect(() => {
    bumpNavDepth();
  }, [pathname]);

  useEffect(() => {
    // voltar e avançar: quem devolve a posição é o navegador
    const onPop = () => (poppedTo.current = window.location.pathname);
    // link que pede para não rolar (scroll={false} entre telas): marcado com data-keep-scroll
    const onClick = (e: MouseEvent) => (keepScroll.current = e.target instanceof Element && Boolean(e.target.closest("a[data-keep-scroll]")));
    window.addEventListener("popstate", onPop);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  // O Next só rola quando o topo da tela nova está fora da vista. No celular, com a página rolada, a tela de carregamento é
  // mais curta: o navegador encosta a rolagem no fim dela, o topo aparece, o Next não rola, e o conteúdo que chega devolve a
  // posição antiga. A pessoa entrava no meio da tela nova.
  useBrowserLayoutEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    const stay = keepScroll.current || poppedTo.current === window.location.pathname || window.location.hash !== "";
    keepScroll.current = false;
    poppedTo.current = null;
    if (!stay) window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [screen]);

  return null;
}
