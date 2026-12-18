import { ExternalLink } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/config";
import { formatPlainDate } from "@/i18n/format";
import { compactCount, followersLabelKey, type PublicNumber } from "@/lib/talent/public-numbers";

type Props = { numbers: PublicNumber[] };

// Números públicos das redes (A15, D12): YouTube, Instagram, TikTok e Spotify, como a equipe da Indústria confirmou ou a
// API oficial leu, cada um com a data do dado e a origem ("API oficial" ou "informado pela equipe"). O número curto
// (1,2 mi) vai no cartão; o inteiro, no rótulo acessível. Sem número confirmado, a seção não aparece.
export async function HeroPublicNumbers({ numbers }: Props) {
  if (numbers.length === 0) return null;
  const [t, tn, locale] = await Promise.all([getTranslations("discover.personalities.profile.numbers"), getTranslations("mediaKit.networks"), getLocale()]);
  const full = new Intl.NumberFormat(locale);
  return (
    <section aria-labelledby="hero-numbers-title" className="flex flex-col gap-2" data-testid="hero-public-numbers">
      <h2 id="hero-numbers-title" className="text-sm font-semibold text-fg">
        {t("title")}
      </h2>
      <ul className="flex snap-x gap-2 overflow-x-auto pb-1">
        {numbers.map((n) => {
          const metrics = [
            ...(n.monthlyListeners !== null ? [{ key: "listeners" as const, value: n.monthlyListeners }] : []),
            ...(n.followers !== null ? [{ key: followersLabelKey(n.network), value: n.followers }] : []),
          ];
          const date = formatPlainDate(n.asOf, locale as Locale);
          const source = n.source === "api" ? t("sourceApi") : t("sourceTeam");
          const label = t("itemLabel", {
            network: tn(n.network),
            handle: n.handle,
            numbers: metrics.map((m) => t(`metricsFull.${m.key}`, { count: m.value, n: full.format(m.value) })).join(", "),
            date,
            source,
          });
          const body = (
            <>
              <span className="flex items-center gap-1 text-xs font-medium text-fg-muted">
                {tn(n.network)}
                {n.url ? <ExternalLink className="size-3 shrink-0" aria-hidden="true" /> : null}
              </span>
              {metrics.map((m) => (
                <span key={m.key} className="flex items-baseline gap-1">
                  <span className="text-base font-semibold text-fg type-numeric">{compactCount(m.value, locale)}</span>
                  <span className="text-xs text-fg-muted">{t(`metrics.${m.key}`, { count: m.value })}</span>
                </span>
              ))}
              <span className="type-caption text-fg-subtle">{t("asOf", { date, source })}</span>
            </>
          );
          const box = "flex min-w-36 snap-start flex-col gap-0.5 rounded-xl border border-border bg-surface px-3 py-2";
          return (
            <li key={`${n.network}:${n.handle}`} data-testid="hero-public-number" data-network={n.network}>
              {n.url ? (
                <a href={n.url} target="_blank" rel="noopener noreferrer nofollow" aria-label={label} className={`${box} hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus`}>
                  {body}
                </a>
              ) : (
                <div className={box} aria-label={label} role="group">
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
