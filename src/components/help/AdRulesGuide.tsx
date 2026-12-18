import { CircleCheck, ExternalLink, Scale, TriangleAlert } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui";
import { CONAR_URL } from "@/lib/help/ad-rules";

// Publicidade e CONAR (Fase 7, A16, D11): o mesmo guia no portal da Indústria (/agencia/publicidade) e no "Como
// trabalhamos" do Hero (/heroi/como-trabalhamos/publicidade). Primeiro o que fazer antes de publicar; depois o porquê,
// seção a seção. Resumo para consulta (não é orientação jurídica): o texto oficial fica no site do CONAR.
const card = "flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={card} aria-labelledby={`${id}-title`} id={id} data-testid={`ad-rules-${id}`}>
      <h2 id={`${id}-title`} className="text-lg font-semibold text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

type Item = { title: string; text: string };

export async function AdRulesGuide({ backHref, backLabel }: { backHref?: string; backLabel?: string }) {
  const t = await getTranslations("adRules");
  const lines = (key: string) => Object.entries(t.raw(key) as Record<string, string>);
  const items = (key: string) => Object.entries(t.raw(key) as Record<string, Item>);

  return (
    <div className="flex flex-col gap-5" data-testid="ad-rules">
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("lead")} backHref={backHref} backLabel={backLabel} />

      <section role="note" className="flex flex-col gap-2 rounded-2xl border-l-4 border-warning bg-warning-soft p-4 sm:p-5" data-testid="ad-rules-notice">
        <p className="flex items-start gap-2 type-body-sm text-fg">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {t("notice")}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 type-caption text-fg-muted">
          <span>{t("basis")}</span>
          <a
            href={CONAR_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1 font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            data-testid="ad-rules-official"
          >
            {t("official")}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </p>
      </section>

      <Section id="antes-de-publicar" title={t("checklist.title")}>
        <ul className="flex flex-col gap-2 type-body-sm text-fg">
          {lines("checklist.items").map(([k, text]) => (
            <li key={k} className="flex items-start gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="quando" title={t("sections.when.title")}>
        <p className="type-body-sm text-fg">{t("sections.when.body")}</p>
        <p className="type-body-sm text-fg-muted">{t("sections.when.note")}</p>
      </Section>

      <Section id="situacoes" title={t("sections.kinds.title")}>
        <dl className="grid gap-3 sm:grid-cols-3">
          {items("sections.kinds.items").map(([k, item]) => (
            <div key={k} className="flex flex-col gap-1 rounded-xl border border-border p-3">
              <dt className="text-sm font-semibold text-fg">{item.title}</dt>
              <dd className="type-body-sm text-fg-muted">{item.text}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="como-identificar" title={t("sections.how.title")}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 type-body-sm text-fg">
          {lines("sections.how.items").map(([k, text]) => (
            <li key={k}>{text}</li>
          ))}
        </ul>
      </Section>

      <Section id="nao-basta" title={t("sections.notEnough.title")}>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 type-body-sm text-fg">
          {lines("sections.notEnough.items").map(([k, text]) => (
            <li key={k}>{text}</li>
          ))}
        </ul>
      </Section>

      <Section id="casos-especiais" title={t("sections.special.title")}>
        <dl className="grid gap-3 sm:grid-cols-2">
          {items("sections.special.items").map(([k, item]) => (
            <div key={k} className="flex flex-col gap-1 rounded-xl border border-border p-3">
              <dt className="text-sm font-semibold text-fg">{item.title}</dt>
              <dd className="type-body-sm text-fg-muted">{item.text}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="responsabilidade" title={t("sections.responsibility.title")}>
        <p className="flex items-start gap-2 type-body-sm text-fg">
          <Scale className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden="true" />
          {t("sections.responsibility.body")}
        </p>
      </Section>
    </div>
  );
}
