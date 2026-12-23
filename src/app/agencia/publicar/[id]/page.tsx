import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { readVideoUploadConfigured } from "@/app/heroi/_lib/video-post";
import { ImageAuthorizationNotice } from "@/components/catalog/ImageAuthorizationNotice";
import { PostComposer } from "@/components/creator/post/PostComposer";
import { Button, PageHeader } from "@/components/ui";
import { isUuid } from "@/lib/acting-hero/constants";
import { actingClient, getActingPublisher } from "@/lib/acting-hero/server";
import { getUser } from "@/lib/auth/session";
import { needsImageAuthorization } from "@/lib/catalog/rights";
import { isHouseSlug } from "@/lib/heroes/house";
import { loadComposerOptions } from "@/lib/post-blocks/queries";
import { getPostPhotoState } from "@/lib/post-photo/availability";
import { loadMyDrafts } from "@/lib/publishing/drafts";
import { requirePublisher } from "@/lib/publishing/server";
import { PILLARS, type Pillar } from "@/lib/supabase/helpers";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("creator.post");
  return { title: t("title") };
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ rascunho?: string | string[] }> };

// Novo post pela Indústria (0070 e 0156), na página escolhida em "Publicar": o mesmo composer do Hero. As actions agem
// pela página escolhida, o banco confere o direito e quem publicou fica gravado.
export default async function PublishComposerPage({ params, searchParams }: Props) {
  await requirePublisher();
  const [{ id }, query, acting, user] = await Promise.all([params, searchParams, getActingPublisher(), getUser()]);
  if (acting.status !== "ok" || acting.hero.id !== id || !user) redirect("/agencia/publicar");
  const house = isHouseSlug(acting.hero.slug);
  const [t, tp, supabase, photoState] = await Promise.all([getTranslations("creator.post"), getTranslations("agency.publish"), actingClient(id), getPostPhotoState()]);
  const [{ data: page }, configured, blockOptions, drafts] = await Promise.all([
    supabase.from("creator_profiles").select("pillars, is_fictional, rights_status, rights_valid_until").eq("id", id).maybeSingle(),
    readVideoUploadConfigured(supabase),
    house ? Promise.resolve({ recipes: [], products: [], programs: [] }) : loadComposerOptions(supabase, id),
    loadMyDrafts(supabase, { pageId: id, userId: user.id, placeholders: [t("draftTitle"), t("photo.draftTitle")] }),
  ]);
  const first = page?.pillars?.[0];
  const defaultPillar: Pillar = first && PILLARS.includes(first) ? first : "routine";
  const chosen = typeof query.rascunho === "string" && isUuid(query.rascunho) ? query.rascunho.toLowerCase() : null;
  const resume = drafts.find((draft) => draft.contentId === chosen) ?? null;
  // só na escolha da foto ou do vídeo: com o envio começado, o próprio post em andamento apareceria aqui
  const draftList =
    !resume && drafts.length > 0 ? (
      <section aria-labelledby="my-drafts" className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4" data-testid="publish-drafts">
        <h2 id="my-drafts" className="text-sm font-semibold text-fg">
          {tp("drafts.title")}
        </h2>
        <p className="type-caption text-fg-muted">{tp("drafts.hint")}</p>
        <ul className="flex flex-col divide-y divide-border">
          {drafts.map((draft) => {
            const name = draft.title || tp(draft.kind === "photo" ? "drafts.photo" : "drafts.video");
            return (
              <li key={draft.contentId} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate text-sm text-fg">{name}</span>
                <Button asChild size="sm" variant="secondary">
                  <Link href={`/agencia/publicar/${id}?rascunho=${draft.contentId}`} aria-label={tp("drafts.continueNamed", { title: name })}>
                    {tp("drafts.continue")}
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
    ) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t("title")} description={house ? tp("composer.house", { name: acting.hero.name }) : tp("composer.hero", { name: acting.hero.name })} backHref="/agencia/publicar" backLabel={tp("title")} />
      {!house && page && needsImageAuthorization(page) ? <ImageAuthorizationNotice audience="agency" compact /> : null}
      {/* receitas e vínculos de produto não são da Indústria (0045): o atalho leva à página pública do Hero */}
      {/* a chave vem do endereço, e não do rascunho achado: ao publicar, ele deixa de ser rascunho, a página se atualiza e a
          tela não pode recomeçar do zero (sumia o "Publicado!", e a pessoa podia publicar de novo) */}
      <PostComposer
        key={chosen ?? "novo"}
        configured={configured}
        photoState={photoState}
        defaultPillar={defaultPillar}
        blockOptions={blockOptions}
        blockHrefs={{ newRecipe: `/personalities/${acting.hero.slug}`, links: `/personalities/${acting.hero.slug}` }}
        page={{ id, name: acting.hero.name, house }}
        resume={resume}
        intro={draftList}
      />
    </div>
  );
}
