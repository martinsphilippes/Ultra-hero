import { Plus } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { DataTable, StatusBadge, type Column } from "@/components/admin";
import { CredentialsQueue } from "@/components/admin-ops/CredentialsQueue";
import { PaginationNav } from "@/components/admin-ops/PaginationNav";
import { CreatorStatusButton } from "@/components/admin-ops/StatusActions";
import { FilterBar, type FilterField } from "@/components/admin-content/FilterBar";
import { ImageAuthorizationNotice } from "@/components/catalog/ImageAuthorizationNotice";
import { Avatar, Badge, Button, PageHeader, PillarBadge } from "@/components/ui";
import { needsImageAuthorization } from "@/lib/catalog/rights";
import { namePatterns, parseSearchParam } from "@/lib/heroes/categories";
import type { Tables } from "@/lib/supabase/helpers";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("nav");
  return { title: `${t("portals.admin")} · ${t("admin.creators")}` };
}

type CreatorRow = Pick<Tables<"creator_profiles">, "id" | "slug" | "name" | "pillars" | "status" | "user_id" | "is_fictional" | "avatar_url" | "sort_order" | "rights_status" | "rights_valid_until">;
type RightsStatus = "fictional" | "pending" | "authorized";
const RIGHTS_VARIANT: Record<RightsStatus, "neutral" | "info" | "success"> = { fictional: "neutral", pending: "info", authorized: "success" };

const STATES = ["pending", "active", "suspended"] as const;
/** 50 por vez, com busca pelo nome: são mais de mil páginas (a lista inteira era cortada em 1.000 pelo banco). */
const PAGE_SIZE = 50;

type Props = { searchParams: Promise<{ q?: string | string[]; status?: string; page?: string }> };

// Heros: lista com status, pilares, vínculo e ações auditadas.
export default async function AdminCreatorsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const [t, tc, ts, tn] = await Promise.all([
    getTranslations("adminOps.creators"),
    getTranslations("adminOps.common"),
    getTranslations("adminCommon.status"),
    getTranslations("nav"),
  ]);
  const supabase = await createClient();
  const q = parseSearchParam(sp.q);
  const status = STATES.find((s) => s === sp.status);
  // 0092: Heros aguardando aprovação primeiro (pending é o primeiro valor do tipo no banco), com o aviso e o Aprovar na linha
  const load = (page: number) => {
    let query = supabase
      .from("creator_profiles")
      .select("id, slug, name, pillars, status, user_id, is_fictional, avatar_url, sort_order, rights_status, rights_valid_until", { count: "exact" })
      .order("status")
      .order("sort_order")
      .order("name")
      .order("id");
    for (const word of namePatterns(q)) query = query.regexIMatch("name", word);
    if (status) query = query.eq("status", status);
    return query.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  };
  const requested = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  let page = requested;
  const [first, pending] = await Promise.all([load(page), supabase.from("creator_profiles").select("id", { count: "exact", head: true }).eq("status", "pending")]);
  let result = first;
  // página que não existe mais: a API responde com erro de intervalo; volta à primeira
  if (result.error && requested > 1) {
    page = 1;
    result = await load(page);
  }
  if (result.error) throw new Error(result.error.message);
  const rows = (result.data ?? []) as CreatorRow[];
  const total = result.count ?? rows.length;
  const pendingCount = pending.count ?? 0;
  const tst = await getTranslations("adminOps.creators.status");
  const fields: FilterField[] = [
    { name: "q", label: t("columns.name"), type: "text", value: q, placeholder: t("searchPlaceholder") },
    { name: "status", label: t("columns.status"), type: "select", value: status ?? "", options: STATES.map((s) => ({ value: s, label: ts(s) })) },
  ];

  const columns: Column<CreatorRow>[] = [
    {
      key: "name",
      header: t("columns.name"),
      cell: (c) => (
        <Link href={`/admin/herois/${c.id}`} className="flex min-w-0 items-center gap-3 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          <Avatar src={c.avatar_url} name={c.name} size="sm" alt="" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium text-accent-text hover:underline">{c.name}</span>
            <span className="truncate font-mono type-caption text-fg-muted">{c.slug}</span>
          </span>
        </Link>
      ),
    },
    {
      key: "pillars",
      header: t("columns.pillars"),
      cell: (c) => (
        <span className="flex flex-wrap gap-1">
          {c.pillars.map((p) => (
            <PillarBadge tone="pillar" key={p} pillar={p} size="sm" />
          ))}
        </span>
      ),
    },
    { key: "status", header: t("columns.status"), cell: (c) => <StatusBadge status={c.status} label={ts(c.status)} /> },
    {
      key: "user",
      header: t("columns.user"),
      hideOnMobile: true,
      cell: (c) =>
        c.user_id ? (
          <Link href={`/admin/users/${c.user_id}`} className="font-mono text-xs text-accent-text hover:underline">
            {c.user_id.slice(0, 8)}…
          </Link>
        ) : (
          <span className="type-caption text-fg-subtle">{tc("noUser")}</span>
        ),
    },
    {
      key: "fictional",
      header: t("columns.fictional"),
      hideOnMobile: true,
      cell: (c) => (
        <Badge variant={c.is_fictional ? "neutral" : "danger"} size="sm">
          {c.is_fictional ? tc("fictional") : tc("no")}
        </Badge>
      ),
    },
    {
      key: "rights",
      header: t("columns.rights"),
      hideOnMobile: true,
      cell: (c) => {
        const rights = (c.rights_status as RightsStatus) in RIGHTS_VARIANT ? (c.rights_status as RightsStatus) : "fictional";
        return (
          <span className="flex flex-col items-start gap-1">
            <Badge variant={RIGHTS_VARIANT[rights]} size="sm">
              {t(`rights.${rights}`)}
            </Badge>
            {/* pessoa real sem autorização válida (pendente ou vencida): aviso interno com o atalho para os direitos */}
            {needsImageAuthorization(c) ? <ImageAuthorizationNotice audience="admin" href={`/admin/herois/${c.id}#creator-rights`} compact /> : null}
          </span>
        );
      },
    },
    { key: "actions", header: "", align: "right", cell: (c) => <CreatorStatusButton id={c.id} status={c.status} /> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        eyebrow={tn("portals.admin")}
        actions={
          <Button asChild>
            <Link href="/admin/herois/new">
              <Plus className="size-4" aria-hidden="true" />
              {t("create")}
            </Link>
          </Button>
        }
      />
      {pendingCount > 0 ? (
        <p role="status" data-testid="pending-heroes-banner" className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm font-medium text-fg">
          {tst("pendingBanner", { count: pendingCount })}
        </p>
      ) : null}
      <FilterBar action="/admin/herois" fields={fields} active={Boolean(q || status)} />
      <DataTable columns={columns} rows={rows} rowKey={(c) => c.id} caption={t("tableCaption")} emptyTitle={t("empty")} emptyDescription={q || status ? t("emptySearch") : t("emptyDescription")} />
      {total > PAGE_SIZE ? <PaginationNav basePath="/admin/herois" params={{ q: q || undefined, status }} page={page} hasNext={page * PAGE_SIZE < total} total={total} /> : null}
      {/* fila de credenciais do chef (P7): aprovação antes de o texto ir ao perfil público */}
      <CredentialsQueue />
    </div>
  );
}
