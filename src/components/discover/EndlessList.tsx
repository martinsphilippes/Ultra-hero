"use client";

import { RefreshCw, TriangleAlert } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { joinSentences } from "@/components/discover/explore/tiles";
import { Button, Spinner } from "@/components/ui";
import { cn } from "@/lib/utils";

export type LoadMoreResult = { ok: true; nodes: ReactNode; count: number; hasMore: boolean; nextOffset: number } | { ok: false; error: string };

export type EndlessLabels = {
  loading: string;
  loadMore: string;
  loadError: string;
  retry: string;
  /** Fim da lista; null = não mostra. */
  end: string | null;
  /** Aviso ao leitor de tela depois de cada bloco. */
  loaded: (count: number) => string;
};

type Props = {
  nextOffset: number;
  hasMore: boolean;
  /** Busca o próximo bloco, já renderizado no servidor. Precisa ser estável (useCallback). */
  loadMore: (offset: number) => Promise<LoadMoreResult>;
  labels: EndlessLabels;
  /** Elemento da lista; "ul" recebe <li> direto dos blocos. */
  as?: "div" | "ul";
  className?: string;
  footerClassName?: string;
  testId?: string;
  sentinelTestId?: string;
  /**
   * Identidade da lista (filtros + idioma + conta). Com ela, os blocos carregados e a posição ficam na memória da aba: quem
   * abre um item e volta encontra a lista inteira no mesmo ponto. Sem ela, a lista recomeça do primeiro bloco.
   */
  memoryKey?: string;
  /** Primeiro bloco, já renderizado no servidor. */
  children: ReactNode;
};

type Batch = { id: number; nodes: ReactNode };
type Cursor = { offset: number; hasMore: boolean };

// Só a última lista, só na memória desta aba (recarregar a página limpa) e só para quem volta pelo histórico.
let saved: { key: string; batches: Batch[]; cursor: Cursor; scrollY: number } | null = null;
let lastPopState = 0;
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    lastPopState = Date.now();
  });
}

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Lista infinita: ao se aproximar do fim, o próximo bloco chega já renderizado do servidor e o cliente só anexa. Usada pelo
// feed da Social e pela lista de Heros.
export function EndlessList({
  nextOffset,
  hasMore,
  loadMore,
  labels,
  as: List = "div",
  className,
  footerClassName,
  testId,
  sentinelTestId,
  memoryKey,
  children,
}: Props) {
  const [restored] = useState(() => (memoryKey && saved?.key === memoryKey && Date.now() - lastPopState < 10_000 ? saved : null));
  const [batches, setBatches] = useState<Batch[]>(restored?.batches ?? []);
  const [cursor, setCursor] = useState<Cursor>(restored?.cursor ?? { offset: nextOffset, hasMore });
  const [error, setError] = useState(false);
  const [announce, setAnnounce] = useState<{ id: number; text: string } | null>(null);
  const [observerSupported, setObserverSupported] = useState(true);
  const [pending, startTransition] = useTransition();
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { loaded, end } = labels;

  const load = useCallback(() => {
    if (loadingRef.current || !cursor.hasMore) return;
    loadingRef.current = true;
    setError(false);
    startTransition(async () => {
      try {
        const result = await loadMore(cursor.offset);
        if (!result.ok) {
          setError(true);
          return;
        }
        setBatches((prev) => [...prev, { id: cursor.offset, nodes: result.nodes }]);
        setCursor({ offset: result.nextOffset, hasMore: result.hasMore });
        setAnnounce((prev) => ({
          id: (prev?.id ?? 0) + 1,
          text: joinSentences([result.count > 0 ? loaded(result.count) : null, result.hasMore ? null : end]),
        }));
      } catch {
        setError(true);
      } finally {
        loadingRef.current = false;
      }
    });
  }, [cursor, end, loadMore, loaded]);

  // Sentinela perto do fim: carrega o próximo bloco um pouco antes de a pessoa chegar lá.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setObserverSupported(false);
      return;
    }
    const node = sentinelRef.current;
    if (!node || !cursor.hasMore || error) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, error, load]);

  useEffect(() => {
    if (memoryKey && batches.length > 0) saved = { key: memoryKey, batches, cursor, scrollY: saved?.key === memoryKey ? saved.scrollY : 0 };
  }, [memoryKey, batches, cursor]);

  // Na saída guarda a rolagem; na volta, com os blocos já no lugar, devolve a pessoa ao mesmo ponto.
  useBrowserLayoutEffect(() => {
    if (!memoryKey) return;
    if (restored) window.scrollTo(0, restored.scrollY);
    return () => {
      if (saved?.key === memoryKey) saved.scrollY = window.scrollY;
    };
  }, [memoryKey, restored]);

  return (
    <div className="flex flex-col gap-6">
      <List className={className} data-testid={testId}>
        {children}
        {batches.map((batch) =>
          List === "ul" ? (
            // <li> direto na lista (um <div> entre <ul> e <li> não é válido)
            <Fragment key={batch.id}>{batch.nodes}</Fragment>
          ) : (
            <div key={batch.id} className="contents">
              {batch.nodes}
            </div>
          ),
        )}
      </List>

      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" data-testid={sentinelTestId} />

      <p aria-live="polite" className="sr-only">
        {announce ? <span key={announce.id}>{announce.text}</span> : null}
      </p>

      <div className={cn("flex flex-col items-center gap-3", footerClassName)}>
        {error ? (
          <div role="alert" className="flex w-full flex-col items-start gap-3 rounded-xl border border-danger/30 bg-danger-soft/40 p-4">
            <p className="flex items-center gap-2 text-sm text-fg">
              <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden="true" />
              {labels.loadError}
            </p>
            <Button variant="secondary" size="sm" leadingIcon={<RefreshCw />} onClick={load}>
              {labels.retry}
            </Button>
          </div>
        ) : pending ? (
          <p className="flex items-center gap-2 type-caption text-fg-muted" aria-hidden="true">
            <Spinner size="sm" label="" />
            {labels.loading}
          </p>
        ) : cursor.hasMore && !observerSupported ? (
          <Button variant="secondary" onClick={load}>
            {labels.loadMore}
          </Button>
        ) : !cursor.hasMore && end ? (
          <p className="type-caption text-fg-muted">{end}</p>
        ) : null}
      </div>
    </div>
  );
}
