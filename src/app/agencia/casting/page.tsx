import type { Metadata } from "next";
import { BookOpen, ChevronDown, Contact, ListChecks, Plus, Search } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { FilterAnchor } from "@/components/admin-ops/FilterAnchor";
import { PaginationNav } from "@/components/admin-ops/PaginationNav";
import { CastingCard } from "@/components/agency/CastingCard";
import { CastingRequestsView } from "@/components/casting-open/CastingRequestsView";
import { OpenCastingView } from "@/components/casting-open/OpenCastingView";
import { CountryTabs } from "@/components/heroes/CountryTabs";
import { Button, EmptyState, EntitySelect, Input, PageHeader, Select } from "@/components/ui";
import { agencyCan } from "@/lib/agency/roles";
import { requireAgency } from "@/lib/agency/server";
import { resolveTalentAccess } from "@/lib/talent/access";
import { CASTING_COUNTRIES, castingCountryFromParam, castingCountryParam, withCastingCountry } from "@/lib/talent/country";
import { formatCount } from "@/lib/talent/media-kit";
import { countTalentsByCountry, countWithoutPage, listManagers, listSegments, listTalentAccess, listTalents, type TalentDetail } from "@/lib/talent/queries";
import { AVAILABILITIES, COMMERCIAL_STATUSES } from "@/lib/talent/vocab";
import { memberOption } from "@/lib/ui/entity";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("agency.meta");
  return { title: t("casting") };
}

type Props = { searchParams: Promise<{ aba?: string; territorio?: string; segmento?: string; disponibilidade?: string; situacao?: string; gestor?: string; q?: string; status?: string; page?: string; pais?: string; pagina?: string }> };

/** Velocidade: 24 cartões por página (são mais de mil Heros; antes ia tudo de uma vez, ~1,5 MB). */
const PAGE_SIZE = 24;

const pick = (value: string | undefined, allowed: readonly string[]) => (value && allowed.includes(value) ? value : undefined);

// Heros da Indústria (6.2; até 23/12/2026 a tela se chamava "Casting", e o endereço ficou): todos os Heros, com e sem
// página pública. Filtros por parâmetro com formulário GET e <a> (nunca next/link na mesma página). Gestor+ cadastra; o
// colaborador consulta.
export default async function CastingPage({ searchParams }: Props) {
  const ctx = await requireAgency("staff");
  const sp = await searchParams;
  // 0126: abas Meus Heros | Outras indústrias (os Heros delas) | Pedidos (Adm: contato pedido e "É você?")
  const isAdmin = agencyCan(ctx.role, "admin", ctx.platformAdmin);
  const tab = sp.aba === "aberto" ? "aberto" : sp.aba === "pedidos" && isAdmin ? "pedidos" : "meu";
  const tc = await getTranslations("castingOpen");
  const tabs = (
    <nav aria-label={tc("tabsLabel")} className="flex gap-1 overflow-x-auto rounded-2xl border border-border bg-surface-hover p-1" data-testid="casting-tabs">
      {(["meu", "aberto", ...(isAdmin ? ["pedidos"] : [])] as const).map((k) => (
        <a
          key={k}
          href={k === "meu" ? "/agencia/casting" : `/agencia/casting?aba=${k}`}
          aria-current={tab === k ? "page" : undefined}
          className={`inline-flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${tab === k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
        >
          {tc(`tabs.${k}`)}
        </a>
      ))}
    </nav>
  );
  if (tab !== "meu") {
    const tt = await getTranslations("agency.casting");
    return (
      <div className="flex flex-col gap-5">
        {tabs}
        <PageHeader title={tt("title")} description={tc(tab === "aberto" ? "openSubtitle" : "requestsSubtitle")} />
        {tab === "aberto" ? (
          <OpenCastingView agencyId={ctx.agency.id} q={sp.q?.slice(0, 60)} segment={sp.territorio} page={Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1)} canRequest={agencyCan(ctx.role, "manager", ctx.platformAdmin)} />
        ) : (
          <CastingRequestsView agencyId={ctx.agency.id} />
        )}
      </div>
    );
  }
  const archived = sp.status === "arquivados";
  // 0144: o casting se divide por país (Brasil | EUA); sem ?pais é o Brasil, o casting de sempre
  const country = castingCountryFromParam(sp.pais);
  const filters = {
    segment: sp.segmento,
    availability: pick(sp.disponibilidade, AVAILABILITIES),
    status: pick(sp.situacao, COMMERCIAL_STATUSES),
    manager: sp.gestor,
    q: sp.q?.slice(0, 60),
    archived,
    country,
    noPage: !archived && sp.pagina === "sem",
  };
  // a página vem do banco (o casting passou de mil Heros): só os 24 cartões da página e o total
  const requestedPage = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const firstPage = listTalents(ctx.agency.id, filters, { page: requestedPage, pageSize: PAGE_SIZE });
  // selo do acesso do creator (0087), só dos Heros da página; arquivado não tem acesso a mostrar
  const accessOf = (items: TalentDetail[]) => (archived ? Promise.resolve(new Map()) : listTalentAccess(ctx.agency.id, items.map((i) => i.id)));
  const [t, tm, tp, locale, firstList, segments, managers, firstAccess, countryCounts, withoutPage] = await Promise.all([
    getTranslations("agency.casting"),
    getTranslations("creatorMeetings"),
    getTranslations("pickers"),
    getLocale(),
    firstPage,
    listSegments(ctx.agency.id),
    listManagers(ctx.agency.id),
    firstPage.then((first) => accessOf(first.items)),
    countTalentsByCountry(ctx.agency.id, archived),
    archived ? Promise.resolve(0) : countWithoutPage(ctx.agency.id, country),
  ]);
  const canEdit = agencyCan(ctx.role, "manager", ctx.platformAdmin);
  const segmentName = new Map(segments.map((s) => [s.id, s.name]));
  const managerName = new Map(managers.map((m) => [m.userId, m.name]));
  const filtered = Boolean(filters.segment || filters.availability || filters.status || filters.manager || filters.q || filters.noPage);
  const total = firstList.total;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(lastPage, requestedPage);
  // endereço antigo para uma página que não existe mais: mostra a última
  const list = page === requestedPage ? firstList : await listTalents(ctx.agency.id, filters, { page, pageSize: PAGE_SIZE });
  const access = page === requestedPage ? firstAccess : await accessOf(list.items);
  const pageItems = list.items;
  const pageParams = { segmento: sp.segmento, disponibilidade: sp.disponibilidade, situacao: sp.situacao, gestor: sp.gestor, q: sp.q, status: sp.status, pagina: filters.noPage ? "sem" : undefined, pais: castingCountryParam(country) };
  const moreActive = [filters.segment, filters.availability, filters.status, filters.manager].filter(Boolean).length;
  const listHref = (path: string) => withCastingCountry(path, country);
  const newHeroHref = listHref("/agencia/casting/novo");

  if (!list.available) {
    return (
      <div className="rounded-2xl border border-border bg-surface" data-testid="module-unavailable">
        <EmptyState icon={<Contact />} title={t("unavailable")} description={t("unavailableHint")} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {tabs}
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="secondary" leadingIcon={<ListChecks />}>
              <Link href="/agencia/casting/encaminhamentos">{tm("list.actions")}</Link>
            </Button>
            {ctx.agency.slug === "groscove" || ctx.platformAdmin ? (
              <Button asChild size="sm" variant="ghost" leadingIcon={<BookOpen />}>
                <Link href="/agencia/casting/guia-da-reuniao">{tm("list.guide")}</Link>
              </Button>
            ) : null}
            {canEdit ? (
              <Button asChild size="sm" leadingIcon={<Plus />}>
                <Link href={newHeroHref}>{t("new")}</Link>
              </Button>
            ) : null}
          </div>
        }
      />
      {/* 0144: uma lista por país — o seletor troca a lista inteira (filtros e páginas valem dentro do país) */}
      <CountryTabs
        label={t("countryLabel")}
        testId="casting-country"
        tabs={CASTING_COUNTRIES.map((c) => ({
          country: c,
          href: withCastingCountry(archived ? "/agencia/casting?status=arquivados" : "/agencia/casting", c),
          label: t(`countries.${c}`),
          count: countryCounts[c].toLocaleString(locale),
          selected: country === c,
        }))}
      />
      <nav aria-label={t("filterLabel")} className="flex flex-wrap gap-2">
        <FilterAnchor href={listHref("/agencia/casting")} active={!archived} label={t("filterActive")} />
        <FilterAnchor href={listHref("/agencia/casting?status=arquivados")} active={archived} label={t("filterArchived")} />
      </nav>
      {/* a lista de Heros do app mostra quem tem página pública: o aviso só aparece quando falta alguém */}
      {canEdit && (withoutPage > 0 || filters.noPage) ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 rounded-xl border border-border bg-surface-hover px-3 py-1 type-body-sm text-fg" data-testid="casting-no-page">
          <span className="py-2">{t("noPage.notice", { count: withoutPage })}</span>
          <a
            href={listHref(filters.noPage ? "/agencia/casting" : "/agencia/casting?pagina=sem")}
            className="inline-flex min-h-11 items-center font-semibold text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            {filters.noPage ? t("noPage.all") : t("noPage.see")}
          </a>
        </p>
      ) : null}
      <form method="get" action="/agencia/casting" className="flex flex-col gap-2" data-testid="casting-filters">
        {archived ? <input type="hidden" name="status" value="arquivados" /> : null}
        {castingCountryParam(country) ? <input type="hidden" name="pais" value={castingCountryParam(country)} /> : null}
        {filters.noPage ? <input type="hidden" name="pagina" value="sem" /> : null}
        {/* uma linha: busca compacta + filtrar + "Mais filtros" (os demais filtros ficam recolhidos) */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-48">
            <span className="sr-only">{t("filters.search")}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <Input name="q" defaultValue={filters.q ?? ""} maxLength={60} placeholder={t("filters.searchPlaceholder")} className="h-10 pl-9 text-sm" />
          </label>
          <Button type="submit" size="sm" variant="secondary">
            {t("filters.apply")}
          </Button>
          {filtered ? (
            <a href={listHref(archived ? "/agencia/casting?status=arquivados" : "/agencia/casting")} className="inline-flex min-h-9 items-center px-1 text-sm text-fg-muted underline-offset-2 hover:underline">
              {t("filters.clear")}
            </a>
          ) : null}
        </div>
        <details className="group rounded-2xl border border-border bg-surface open:p-3" open={moreActive > 0}>
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium text-fg-muted group-open:px-0 group-open:pb-2 [&::-webkit-details-marker]:hidden">
            <span>{moreActive > 0 ? t("filters.moreActive", { count: moreActive }) : t("filters.more")}</span>
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />
          </summary>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
          {t("filters.segment")}
          <Select name="segmento" defaultValue={filters.segment ?? ""}>
            <option value="">{t("filters.all")}</option>
            {segments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
          {t("filters.availability")}
          <Select name="disponibilidade" defaultValue={filters.availability ?? ""}>
            <option value="">{t("filters.all")}</option>
            {AVAILABILITIES.map((a) => (
              <option key={a} value={a}>
                {t(`availability.${a}`)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
          {t("filters.status")}
          <Select name="situacao" defaultValue={filters.status ?? ""}>
            <option value="">{t("filters.all")}</option>
            {COMMERCIAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
          {t("filters.manager")}
          <EntitySelect name="gestor" defaultValue={filters.manager ?? ""} emptyLabel={t("filters.all")} extraOptions={[{ value: "none", label: t("filters.noManager") }]} options={managers.map((m) => memberOption(tp, m))} />
        </label>
          </div>
        </details>
      </form>

      {pageItems.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3" data-testid="casting-list">
          {pageItems.map((talent) => {
            const accessState = talent.archived ? null : resolveTalentAccess(access.get(talent.id), talent);
            const manager = talent.managerId ? managerName.get(talent.managerId) : null;
            const followers = talent.topFollowers !== null ? t("topFollowers", { count: formatCount(talent.topFollowers, locale) ?? "" }) : null;
            return (
              <li key={talent.id}>
                <CastingCard
                  href={`/agencia/casting/${talent.id}`}
                  name={talent.name}
                  photoUrl={talent.hero?.avatarUrl ?? talent.photoUrl}
                  category={talent.category}
                  topics={talent.topics.length > 0 ? talent.topics : talent.segmentIds.map((id) => segmentName.get(id)).filter((n): n is string => Boolean(n))}
                  instagram={talent.instagram}
                  testId="casting-card"
                  meta={
                    <>
                      <span className="block">
                        {[
                          talent.archived ? t("archivedTag") : null,
                          t(`status.${talent.commercialStatus}`),
                          t(`availability.${talent.availability}`),
                          accessState ? t(`access.${accessState}`) : null,
                          talent.catalogVisible ? t("inCatalog") : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <span className="block truncate">{[manager ? t("card.manager", { name: manager }) : t("card.noManager"), followers].filter(Boolean).join(" · ")}</span>
                    </>
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {total > PAGE_SIZE ? (
        <PaginationNav basePath="/agencia/casting" params={pageParams} page={page} hasNext={page < lastPage} total={total} />
      ) : null}
      {total > 0 ? null : (
        <div className="rounded-2xl border border-border bg-surface">
          <EmptyState
            icon={<Contact />}
            title={filtered ? t("emptyFiltered") : archived ? t("emptyArchived") : country === "US" ? t("emptyUs") : t("empty")}
            description={canEdit && !archived && !filtered ? t("emptyHint") : undefined}
            action={
              canEdit && !archived && !filtered ? (
                <Button asChild leadingIcon={<Plus />}>
                  <Link href={newHeroHref}>{t("new")}</Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
