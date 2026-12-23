"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Quando os empurrões acontecem, em ms depois da ação (o segundo cobre resposta que ainda vinha chegando). */
export const COMMIT_NUDGE_DELAYS_MS = [300, 1500] as const;

/** Enquanto algo carrega (Spinner na tela) ou uma tela nova não chega (barra de progresso no topo): um empurrão a cada tanto. */
export const NAVIGATION_NUDGE_MS = 700;

/**
 * Empurrão para a tela depois de uma ação do servidor.
 *
 * O Next 15.5 traz o React 19.2 (canary de 18/08/2025). Às vezes a atualização que a ação devolve (a página
 * revalidada) fica "suspensa" no React sem o aviso de retomada: a resposta chegou inteira, o banco já gravou, mas a
 * tela fica em "Carregando" até a próxima atualização de estado qualquer (uma tecla, o sino perguntando de novo 30 s
 * depois). Medido no E2E local do plano de projetos: ~5% dos anexos seguidos; com uma tecla, a tela destravava em
 * ~0,2 s. A raiz do React nesse estado: a faixa da transição em pendingLanes e suspendedLanes, pingedLanes = 0 e
 * nada agendado.
 *
 * Depois de cada ação, chame nudge(): duas atualizações vazias de estado (0,3 s e 1,5 s depois) fazem o React tentar
 * de novo a transição suspensa. Se a tela já mudou, só este componente re-renderiza. Navegação por link tem o mesmo
 * defeito (o filtro "Com atraso" do plano ficou parado no E2E): a barra de progresso (NavigationProgress) empurra a
 * cada NAVIGATION_NUDGE_MS enquanto corre.
 *
 * Desde 23/12/2026 o Spinner traz o próprio empurrão (CommitNudge): botão com `loading` e lista que carrega mais já estão
 * cobertos, sem ninguém precisar lembrar. Este hook fica para a ação que não mostra o Spinner. Tirar tudo quando o Next
 * trouxer um React que não perca o aviso (conferir com scripts/e2e-local e o spec do plano).
 */
export function useCommitNudge(): () => void {
  const [, setTick] = useState(0);
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((t) => window.clearTimeout(t));
      pending.clear();
    };
  }, []);
  return useCallback(() => {
    for (const ms of COMMIT_NUDGE_DELAYS_MS) {
      const id = window.setTimeout(() => {
        timers.current.delete(id);
        setTick((n) => n + 1);
      }, ms);
      timers.current.add(id);
    }
  }, []);
}

/** O mesmo empurrão, repetido enquanto estiver na tela. Não desenha nada. */
export function CommitNudge(): null {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), NAVIGATION_NUDGE_MS);
    return () => window.clearInterval(id);
  }, []);
  return null;
}
