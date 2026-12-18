"use client";

import { X } from "lucide-react";
import { useCallback, useSyncExternalStore, type ReactNode } from "react";

// Aviso que a pessoa fecha uma vez e que não volta neste aparelho (localStorage). Sem armazenamento (navegação privada,
// WebView sem storage), fecha só até a próxima carga. No servidor e na hidratação aparece aberto.
const listeners = new Set<() => void>();
const closedHere = new Set<string>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function isClosed(key: string): boolean {
  if (closedHere.has(key)) return true;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function DismissibleNotice({ storageKey, closeLabel, className, testId, children }: { storageKey: string; closeLabel: string; className?: string; testId?: string; children: ReactNode }) {
  const closed = useSyncExternalStore(subscribe, () => isClosed(storageKey), () => false);
  const close = useCallback(() => {
    closedHere.add(storageKey);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // sem armazenamento: fica fechado só nesta visita
    }
    listeners.forEach((listener) => listener());
  }, [storageKey]);
  if (closed) return null;
  return (
    <div className={className} data-testid={testId}>
      {children}
      <button
        type="button"
        onClick={close}
        aria-label={closeLabel}
        data-testid={testId ? `${testId}-close` : undefined}
        className="-mr-2 -mt-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
