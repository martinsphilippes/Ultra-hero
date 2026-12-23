import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PostResume } from "@/components/creator/post/PostComposer";
import type { Database } from "@/lib/supabase/database.types";

const DRAFTS_SIZE = 5;

// Rascunhos da própria pessoa numa página em que ela publica pela Indústria (0156): foto ou vídeo já enviado que não chegou
// a ser publicado (fechou a tela, o vídeo demorou). Quem publica por outra página não tem "Meus conteúdos"; sem isto, o
// rascunho ficaria perdido. O cliente precisa levar o cabeçalho da página (a RLS só mostra rascunho a quem age por ela).
export async function loadMyDrafts(
  supabase: SupabaseClient<Database>,
  { pageId, userId, placeholders }: { pageId: string; userId: string; placeholders: readonly string[] },
): Promise<PostResume[]> {
  const { data } = await supabase
    .from("content")
    .select("id, title, summary, cover_url, body:content_bodies!inner(media_provider)")
    .eq("creator_id", pageId)
    .eq("created_by", userId)
    .eq("status", "draft")
    .is("published_at", null)
    .in("body.media_provider", ["upload", "cloudflare_stream"])
    .order("updated_at", { ascending: false })
    .limit(DRAFTS_SIZE);
  return (data ?? []).map((draft) => {
    const body = Array.isArray(draft.body) ? draft.body[0] : draft.body;
    const photo = body?.media_provider === "upload";
    return {
      contentId: draft.id,
      kind: photo ? ("photo" as const) : ("video" as const),
      // título provisório do envio não é título: a pessoa escreve o dela
      title: placeholders.includes(draft.title) ? "" : draft.title,
      caption: draft.summary ?? "",
      previewUrl: photo ? draft.cover_url : null,
    };
  });
}
