import { COUNTRY_FLAG, type CastingCountry } from "@/lib/talent/country";
import { cn } from "@/lib/utils";

export type CountryTab = {
  /** null = todos os países. */
  country: CastingCountry | null;
  href: string;
  label: string;
  /** Quantos Heros, já no formato do idioma. */
  count: string;
  selected: boolean;
};

type Props = { label: string; tabs: CountryTab[]; testId: string };

// Heros por país: o mesmo seletor na lista pública (Todos | Brasil | EUA, 0158) e no Portal (Brasil | EUA, 0144).
// Navegação de documento (<a>), como os outros filtros por endereço.
export function CountryTabs({ label, tabs, testId }: Props) {
  const three = tabs.length > 2;
  return (
    <nav aria-label={label} className={cn("grid gap-1 rounded-2xl border border-border bg-surface-hover p-1", three ? "grid-cols-3" : "grid-cols-2")} data-testid={testId}>
      {tabs.map((tab) => (
        <a
          key={tab.country ?? "all"}
          href={tab.href}
          aria-current={tab.selected ? "page" : undefined}
          data-testid={`${testId}-${(tab.country ?? "all").toLowerCase()}`}
          className={cn(
            "inline-flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
            // com três, no celular o número desce para baixo do nome
            three ? "flex-col gap-0.5 px-1 py-1.5 sm:flex-row sm:gap-2 sm:px-3" : "gap-2 px-3",
            tab.selected ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
          )}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {tab.country ? <span aria-hidden="true">{COUNTRY_FLAG[tab.country]}</span> : null}
            {tab.label}
          </span>
          <span className="rounded-full bg-surface-hover px-2 py-0.5 text-xs font-medium tabular-nums text-fg-muted">{tab.count}</span>
        </a>
      ))}
    </nav>
  );
}
