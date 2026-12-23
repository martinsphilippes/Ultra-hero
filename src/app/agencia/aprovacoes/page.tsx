import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ShieldCheck, UserCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { PriorApprovalCard } from "@/components/prior-approval/PriorApprovalCard";
import { PriorApprovalRulesForm } from "@/components/prior-approval/PriorApprovalForms";
import { canApproveAccess, getPresidencyPendingCount, getPresidencyQueue } from "@/lib/access/presidency";
import { hasFreeProfile, type ProfileCard } from "@/lib/access/profiles";
import { getProfileMatches, getProfilePendingCount } from "@/lib/access/profiles-server";
import type { QueueItem } from "@/lib/access/status";
import { getPriorApprovalPendingCount, getPriorApprovalQueue, getPriorApprovalRules } from "@/lib/prior-approval/server";
import { cn } from "@/lib/utils";
import { DecisionForm } from "./DecisionForm";
import { ProfileOption, type LinkAccount } from "./ProfileOption";
import { ProfileSearch } from "./ProfileSearch";
import { ProfilesSection } from "./ProfilesSection";
import { UnlinkForm } from "./UnlinkForm";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("access.meta");
  return { title: t("queue") };
}

type SearchParams = Promise<{ aba?: string; ver?: string }>;

const pill = (active: boolean) =>
  cn(
    "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold",
    active ? "border-accent bg-accent-soft text-accent-text" : "border-border bg-surface text-fg-muted hover:text-fg",
  );

// Fila de aprovação (0141/0146): toda conta nova espera aqui. Abrem a tela a Presidência e os ADMs (admin da plataforma e
// Adm da indústria Groscove); o banco confere de novo a identidade em cada leitura e em cada decisão
// (presidency_access_queue / presidency_access_decide). Vale a primeira decisão; "Decididos" mostra quem decidiu.
// 0148: a mesma tela tem a seção "Envios para marcas" (?aba=envios): o que a Indústria Groscove quer mandar para a marca
// espera a Presidência; sem decisão no prazo, vai também aos ADMs (as mesmas pessoas que aprovam cadastros).
// 0157: cada cadastro mostra os perfis que a Groscove já criou e podem ser da pessoa ("Aprovar e ligar a este perfil"), e a
// seção "Perfis" (?aba=perfis) tem os pedidos "Sou eu" e as contas repetidas. Banco sem a 0157: a fila fica como era.
export default async function AccessApprovalsPage({ searchParams }: { searchParams: SearchParams }) {
  if (!(await canApproveAccess())) redirect("/agencia");
  const { aba, ver } = await searchParams;
  const [ta, accountsCount, profilesCount, sendsCount] = await Promise.all([
    getTranslations("priorApproval.tabs"),
    getPresidencyPendingCount(),
    getProfilePendingCount(),
    getPriorApprovalPendingCount(),
  ]);
  const section = aba === "envios" ? "sends" : aba === "perfis" && profilesCount !== null ? "profiles" : "accounts";

  const sections = (
    <nav aria-label={ta("sectionsLabel")} className="flex flex-wrap gap-2" data-testid="approvals-sections">
      <Link href="/agencia/aprovacoes" aria-current={section === "accounts" ? "page" : undefined} className={pill(section === "accounts")} data-testid="approvals-section-accounts">
        {ta("accounts")}
        {accountsCount ? <Badge size="sm" variant="accent">{accountsCount}</Badge> : null}
      </Link>
      {profilesCount !== null ? (
        <Link href="/agencia/aprovacoes?aba=perfis" aria-current={section === "profiles" ? "page" : undefined} className={pill(section === "profiles")} data-testid="approvals-section-profiles">
          {ta("profiles")}
          {profilesCount ? <Badge size="sm" variant="accent">{profilesCount}</Badge> : null}
        </Link>
      ) : null}
      <Link href="/agencia/aprovacoes?aba=envios" aria-current={section === "sends" ? "page" : undefined} className={pill(section === "sends")} data-testid="approvals-section-sends">
        {ta("sends")}
        {sendsCount ? <Badge size="sm" variant="accent">{sendsCount}</Badge> : null}
      </Link>
    </nav>
  );

  if (section === "sends") return <SendsSection view={ver === "decididos" ? "decided" : "pending"} sections={sections} />;
  if (section === "profiles") return <ProfilesSection sections={sections} />;

  const view = aba === "decididos" ? "decided" : "pending";
  const [t, locale, queue] = await Promise.all([getTranslations("access"), getLocale() as Promise<Locale>, getPresidencyQueue(view)]);
  // perfis da Groscove que podem ser de cada conta; nulo = banco sem a 0157 (nem sugestão nem busca)
  const matches = queue.available && profilesCount !== null ? await getProfileMatches(view === "pending" ? queue.items.map((i) => i.userId) : []) : null;

  const tab = (key: "pending" | "decided", href: string, label: string) => (
    <Link href={href} aria-current={view === key ? "page" : undefined} className={pill(view === key)} data-testid={`approvals-tab-${key}`}>
      {label}
    </Link>
  );

  return (
    <div className="flex flex-col gap-5" data-testid="presidency-approvals">
      <PageHeader title={t("queue.title")} description={t("queue.description")} />
      {sections}
      <p className="type-body-sm text-fg-muted">{t("queue.emailHint")}</p>
      <nav aria-label={t("queue.tabsLabel")} className="flex flex-wrap gap-2">
        {tab("pending", "/agencia/aprovacoes", t("queue.tabPending"))}
        {tab("decided", "/agencia/aprovacoes?aba=decididos", t("queue.tabDecided"))}
      </nav>
      {!queue.available ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<UserCheck />} title={t("queue.unavailable")} />
        </div>
      ) : queue.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted" data-testid="approvals-empty">
          {view === "pending" ? t("queue.emptyPending") : t("queue.emptyDecided")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="approvals-list">
          {queue.items.map((item) => (
            <QueueRow key={item.userId} item={item} view={view} matches={matches} t={t} locale={locale} />
          ))}
        </ul>
      )}
    </div>
  );
}

// Envios para marcas (0148): a fila de quem decide (a Presidência vê tudo; o ADM, o que passou do prazo) ou os decididos.
// Aprovar envia na hora, em nome de quem pediu; recusar e pedir ajuste não enviam. A regra fica embaixo: só a Presidência muda.
async function SendsSection({ view, sections }: { view: "pending" | "decided"; sections: ReactNode }) {
  const [t, queue, rules] = await Promise.all([getTranslations("priorApproval"), getPriorApprovalQueue(view), getPriorApprovalRules()]);
  const hours = rules?.hours ?? 24;

  return (
    <div className="flex flex-col gap-5" data-testid="prior-approvals">
      <PageHeader title={t("queue.title")} description={t("queue.description")} />
      {sections}
      {queue.available ? (
        <p className="type-body-sm text-fg-muted" data-testid="prior-approvals-role" data-role={queue.role}>
          {queue.role === "presidency" ? t("queue.rolePresidency", { hours }) : t("queue.roleAdmin")}
        </p>
      ) : null}
      <nav aria-label={t("tabs.viewsLabel")} className="flex flex-wrap gap-2">
        <Link href="/agencia/aprovacoes?aba=envios" aria-current={view === "pending" ? "page" : undefined} className={pill(view === "pending")} data-testid="prior-approvals-tab-pending">
          {t("tabs.pending")}
        </Link>
        <Link
          href="/agencia/aprovacoes?aba=envios&ver=decididos"
          aria-current={view === "decided" ? "page" : undefined}
          className={pill(view === "decided")}
          data-testid="prior-approvals-tab-decided"
        >
          {t("tabs.decided")}
        </Link>
      </nav>
      {!queue.available ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<ShieldCheck />} title={t("queue.unavailable")} />
        </div>
      ) : queue.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted" data-testid="prior-approvals-empty">
          {view === "pending" ? t("queue.emptyPending") : t("queue.emptyDecided")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="prior-approvals-list">
          {queue.items.map((item) => (
            <li key={item.id}>
              <PriorApprovalCard item={item} />
            </li>
          ))}
        </ul>
      )}
      {rules?.canEdit && rules.agencyId ? (
        <details className="rounded-2xl border border-border bg-surface p-4" data-testid="prior-approval-rules-panel">
          <summary className="cursor-pointer text-base font-semibold text-fg">{t("rules.title")}</summary>
          <div className="mt-3 flex flex-col gap-3">
            <p className="type-body-sm text-fg-muted">{t("rules.description")}</p>
            <PriorApprovalRulesForm agencyId={rules.agencyId} rules={rules} />
          </div>
        </details>
      ) : null}
    </div>
  );
}

type T = Awaited<ReturnType<typeof getTranslations<"access">>>;

// só quem é (ou pode ser) Hero tem perfil para ligar: marca e Indústria ficam de fora
const canHaveProfile = (item: QueueItem) => item.requestedProfile === "hero" || item.requestedProfile === "consumer";

type RowProps = { item: QueueItem; view: "pending" | "decided"; matches: Record<string, ProfileCard[]> | null; t: T; locale: Locale };

function QueueRow({ item, view, matches, t, locale }: RowProps) {
  const suggested = matches?.[item.userId] ?? [];
  const linkable = matches !== null && !item.linkedProfile && canHaveProfile(item);
  const account: LinkAccount = { userId: item.userId, email: item.email, emailVerified: item.emailVerified, status: item.status, requestedProfile: item.requestedProfile };
  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4" data-testid="approvals-item" data-user={item.userId}>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold text-fg">{item.name ?? t("queue.noName")}</span>
          <Badge variant={item.requestedProfile === "hero" ? "accent" : "neutral"} size="sm">
            {t(`profiles.${item.requestedProfile}`)}
          </Badge>
          {view === "decided" ? (
            <Badge variant={item.status === "approved" ? "success" : "danger"} size="sm">
              {item.status === "approved" ? t("queue.statusApproved") : t("queue.statusRejected")}
            </Badge>
          ) : null}
        </div>
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all type-body-sm text-fg">{item.email ?? "—"}</span>
          {!item.emailVerified ? (
            <Badge variant="warning" size="sm" data-testid="approvals-email-unverified">
              {t("queue.emailUnverified")}
            </Badge>
          ) : null}
        </span>
        {item.stageName ? <span className="type-body-sm text-fg">{t("link.knownAs", { name: item.stageName })}</span> : null}
        <span className="type-caption text-fg-muted">
          {t(`origins.${item.origin}`)}
          {item.requestedAt ? ` · ${t("queue.requestedAt", { date: formatDateTime(item.requestedAt, locale) })}` : ""}
          {!item.profileConfirmed ? ` · ${t("queue.profileUnconfirmed")}` : ""}
        </span>
        {view === "decided" && item.decidedAt ? (
          <span className="type-caption text-fg-muted" data-testid="approvals-decided">
            {t("queue.decidedAt", { status: item.status, date: formatDateTime(item.decidedAt, locale), name: item.decidedByName ?? "—" })}
          </span>
        ) : null}
        {item.decisionNote ? <span className="type-body-sm text-fg">“{item.decisionNote}”</span> : null}
      </div>
      {view === "pending" && suggested.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-accent p-3" data-testid="profile-suggestions">
          <p className="text-sm font-semibold text-fg">{t("link.suggested", { count: suggested.length })}</p>
          <ul className="flex flex-col gap-2">
            {suggested.map((card) => (
              <ProfileOption key={card.id} account={account} card={card} />
            ))}
          </ul>
        </div>
      ) : null}
      {linkable ? <ProfileSearch account={account} label={suggested.length > 0 ? t("link.searchOther") : t("link.searchOpen")} /> : null}
      {view === "decided" && item.status === "approved" && item.linkedProfile && matches !== null ? <UnlinkForm userId={item.userId} name={item.linkedProfile} /> : null}
      {view === "pending" ? <DecisionForm userId={item.userId} mode="pending" profile={item.requestedProfile} suggested={hasFreeProfile(suggested)} /> : null}
      {view === "decided" && item.status === "rejected" ? <DecisionForm userId={item.userId} mode="rejected" profile={item.requestedProfile} /> : null}
    </li>
  );
}
