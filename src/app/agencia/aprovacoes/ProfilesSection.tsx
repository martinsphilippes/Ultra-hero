import type { ReactNode } from "react";
import { UserCheck } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import type { Locale } from "@/i18n/config";
import { formatDate } from "@/i18n/format";
import { getProfileReview } from "@/lib/access/profiles-server";
import { ProfileOption } from "./ProfileOption";
import { ProfileSearch } from "./ProfileSearch";

const card = "flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4";
const empty = "rounded-2xl border border-border bg-surface p-4 type-body-sm text-fg-muted";

// Aprovações › Perfis (0157): cada pessoa com um perfil só. Os pedidos de quem disse "Sou eu" no cadastro e as contas já
// aprovadas que têm o mesmo nome ou o mesmo e-mail de um perfil sem conta.
export async function ProfilesSection({ sections }: { sections: ReactNode }) {
  const [t, ta, locale, review] = await Promise.all([getTranslations("access.link"), getTranslations("access.queue"), getLocale() as Promise<Locale>, getProfileReview()]);
  return (
    <div className="flex flex-col gap-5" data-testid="profiles-review">
      <PageHeader title={t("title")} description={t("description")} />
      {sections}
      {!review ? (
        <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
          <EmptyState icon={<UserCheck />} title={ta("unavailable")} />
        </div>
      ) : (
        <>
          <section className="flex flex-col gap-3" aria-labelledby="profiles-claims">
            <div className="flex flex-col gap-1">
              <h2 id="profiles-claims" className="type-h3 text-fg">
                {t("claimsTitle")}
              </h2>
              <p className="type-body-sm text-fg-muted">{t("claimsHint")}</p>
            </div>
            {review.claims.length === 0 ? (
              <p className={empty} data-testid="profiles-claims-empty">
                {t("claimsEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3" data-testid="profiles-claims">
                {review.claims.map((claim) => (
                  <li key={claim.id} className={card} data-testid="profiles-claim" data-user={claim.userId}>
                    <AccountLine
                      name={claim.accountName ?? ta("noName")}
                      email={claim.email}
                      unverified={claim.emailVerified ? null : ta("emailUnverified")}
                      details={[
                        claim.stageName ? t("knownAs", { name: claim.stageName }) : null,
                        claim.createdAt ? ta("requestedAt", { date: formatDate(claim.createdAt, locale) }) : null,
                      ]}
                    />
                    <p className="type-body-sm text-fg">{t("claimLine", { name: claim.profile.name })}</p>
                    <ul>
                      <ProfileOption
                        account={{ userId: claim.userId, email: claim.email, emailVerified: claim.emailVerified, status: "approved" }}
                        card={{ ...claim.profile, match: claim.emailMatches ? "email" : null }}
                        claimId={claim.id}
                      />
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="flex flex-col gap-3" aria-labelledby="profiles-duplicates">
            <div className="flex flex-col gap-1">
              <h2 id="profiles-duplicates" className="type-h3 text-fg">
                {t("duplicatesTitle")}
              </h2>
              <p className="type-body-sm text-fg-muted">{t("duplicatesHint")}</p>
            </div>
            {review.duplicates.length === 0 ? (
              <p className={empty} data-testid="profiles-duplicates-empty">
                {t("duplicatesEmpty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3" data-testid="profiles-duplicates">
                {review.duplicates.map((d) => {
                  // o banco só diz se o e-mail foi comprovado nos pedidos; aqui, a tela pede para confirmar com a pessoa
                  const account = { userId: d.userId, email: d.email, emailVerified: false, status: "approved" as const, page: d.page?.name ?? null };
                  return (
                    <li key={d.userId} className={card} data-testid="profiles-duplicate" data-user={d.userId}>
                      <AccountLine
                        name={d.accountName ?? ta("noName")}
                        email={d.email ?? "—"}
                        details={[d.stageName ? t("knownAs", { name: d.stageName }) : null, d.page ? t("ownPage", { name: d.page.name }) : t("noOwnPage")]}
                      />
                      <ul className="flex flex-col gap-2">
                        {d.profiles.map((p) => (
                          <ProfileOption key={p.id} account={account} card={p} />
                        ))}
                      </ul>
                      <ProfileSearch account={account} label={t("searchOther")} />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function AccountLine({ name, email, unverified, details }: { name: string; email: string; unverified?: string | null; details: Array<string | null> }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-base font-semibold text-fg">{name}</span>
      <span className="flex flex-wrap items-center gap-2">
        <span className="break-all type-body-sm text-fg">{email}</span>
        {unverified ? (
          <Badge variant="warning" size="sm">
            {unverified}
          </Badge>
        ) : null}
      </span>
      <span className="type-caption text-fg-muted">{details.filter(Boolean).join(" · ")}</span>
    </div>
  );
}
