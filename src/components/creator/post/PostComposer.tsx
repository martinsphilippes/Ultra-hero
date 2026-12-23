"use client";

import { ArrowLeft, Camera, CircleCheck, ExternalLink, Images, LoaderCircle, Plus, RotateCcw, Send, Trash2, TriangleAlert, Video } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode, type Ref } from "react";
import type { Upload } from "tus-js-client";
import { discardVideoPost, publishVideoPost, startVideoPost } from "@/app/heroi/post/actions";
import { discardPhotoPost, publishPhotoPost, startPhotoPost } from "@/app/heroi/post/photo-actions";
import { ContentLevelPicker } from "./ContentLevelPicker";
import type { ContentLevel } from "@/lib/content-level/levels";
import { Button, Chip, Dialog, FormField, Input, ProgressBar, Textarea, useToast } from "@/components/ui";
import { AvatarPrepareError, prepareFittedImage } from "@/lib/avatar/resize";
import { POST_PHOTO_MAX_EDGE, POST_PHOTO_MAX_UPLOAD_BYTES, type PostPhotoState } from "@/lib/post-photo/constants";
import { mediaKindOf, pickOptions, validatePhotoSource, type MediaKind } from "@/lib/post-photo/validation";
import { draftToBlock, emptyDrafts, type BlockDrafts } from "@/lib/post-blocks/schema";
import { PILLARS, type Pillar } from "@/lib/supabase/helpers";
import { UPLOAD_RIGHTS_REQUIRED } from "@/lib/partner-terms/version";
import { campaignReturnHref } from "@/lib/hero-work/campaign";
import { cn } from "@/lib/utils";
import { UploadRightsDialog } from "../UploadRightsDialog";
import { PillarBlockEditor, type PillarBlockOptions } from "./PillarBlockEditor";
import { CAPTION_MAX, TITLE_MAX, normalizeDuration, uploadPercent, validateDuration, validateVideoFile } from "./validation";

type Props = {
  configured: boolean;
  photoState: PostPhotoState;
  defaultPillar: Pillar;
  /** Receitas e produtos que o bloco de nutrição/cardápio pode apontar (0075). */
  blockOptions: PillarBlockOptions;
  /** Atalhos de cadastro quando a lista está vazia. */
  blockHrefs: { newRecipe: string; links: string };
  /**
   * Criar para a campanha (?campanha=, validado no servidor): legenda já com as marcas obrigatórias do briefing,
   * vídeo ou foto em destaque na primeira etapa (atalhos Vídeo/Fotos) e, publicado, a volta para a campanha com o
   * link pronto para a entrega. Sem ele, nada muda.
   */
  campaign?: { id: string; caption: string; mode: "video" | "photo" | null } | null;
  /**
   * Publicar pela Indústria (0156): a página escolhida em /agencia/publicar. O servidor confere que a escolha não mudou
   * em outra aba. A página da casa não é um Hero: não escolhe pilar nem abre os campos dele.
   */
  page?: { id: string; name: string; house: boolean } | null;
  /** Rascunho da própria pessoa que parou no meio (foto ou vídeo já enviado): a tela abre no texto, pronta para publicar. */
  resume?: PostResume | null;
  /** Aparece só na escolha da foto ou do vídeo (ex.: os rascunhos da pessoa nesta página). */
  intro?: ReactNode;
};
export type PostResume = { contentId: string; kind: MediaKind; title: string; caption: string; previewUrl: string | null };
type PickSource = "photoCamera" | "videoCamera" | "gallery";

type Step = "pick" | "compose" | "done";
type UploadState =
  | { state: "idle" }
  | { state: "starting" }
  | { state: "uploading"; pct: number }
  | { state: "done" }
  | { state: "error"; error: string };
type PublishState = { state: "idle" } | { state: "publishing" } | { state: "processing" } | { state: "error"; error: string };

// 8 MiB: múltiplo de 256 KiB (exigência do Cloudflare) e acima do mínimo de 5 MiB; pedaço menor
// reenvia menos quando a rede móvel oscila.
const CHUNK_SIZE = 8 * 1024 * 1024;
const RETRY_DELAYS = [0, 3000, 5000, 10000];
const POLL_MS = 3000;
const POLL_LIMIT_MS = 3 * 60 * 1000;
const METADATA_TIMEOUT_MS = 10_000;
// Logo depois do tus terminar o Cloudflare ainda pode marcar pendingupload por um instante.
const INCOMPLETE_GRACE_TRIES = 3;
// Envio que parou por rede com o navegador "online" (sinal fraco, Wi-Fi sem internet, aba suspensa):
// o evento "online" nunca chega, então tenta de novo sozinho nesses intervalos (o último se repete).
const AUTO_RETRY_MS = [5000, 15000, 30000, 60000];

// Lê a duração bruta pelo próprio navegador; sem metadados (codec que o desktop não abre) devolve null.
function readDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.muted = true;
    const finish = (value: number | null) => {
      window.clearTimeout(timer);
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), METADATA_TIMEOUT_MS);
    probe.onloadedmetadata = () => finish(Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : null);
    probe.onerror = () => finish(null);
    probe.src = url;
  });
}

// Erro do tus: link vencido/apagado pede um envio novo; sem rede é "a conexão caiu".
function classifyUploadError(error: unknown): string {
  const status = (error as { originalResponse?: { getStatus?: () => number } | null })?.originalResponse?.getStatus?.();
  if (status === 404 || status === 410) return "upload_expired";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "network";
  if (!status) return "network";
  return "upload_failed";
}

// Link interno comum (mesma origem, mesma aba, sem tecla modificadora) que tiraria a pessoa da tela.
function leavingLink(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const anchor = (event.target as Element | null)?.closest?.("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return false;
  if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return false;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return false; // externo: o beforeunload cobre
  return url.pathname !== window.location.pathname || url.search !== window.location.search;
}

// Composer de post do Hero, pensado para o celular: escolher → enviar e escrever → publicado.
// Vídeo: o envio (tus, direto para o Cloudflare) roda em segundo plano enquanto a pessoa escreve.
// Foto (0043): reduzida no aparelho e enviada pelo servidor ao bucket post-photos; não depende do Stream.
export function PostComposer({ configured, photoState, defaultPillar, blockOptions, blockHrefs, campaign = null, page = null, resume = null, intro = null }: Props) {
  const pageId = page?.id ?? null;
  const t = useTranslations("creator.post");
  const te = useTranslations("creator.post.errors");
  const tpe = useTranslations("creator.post.photo.errors");
  const tp = useTranslations("common.pillars");
  const tc = useTranslations("common.actions");
  const tsteps = useTranslations("creator.post.steps");
  const { toast } = useToast();
  const router = useRouter();
  const titleId = useId();

  const photoCameraRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  // Tipo do post em andamento: os callbacks leem o ref (atual no mesmo tique); a tela, o estado.
  const kindRef = useRef<MediaKind>(resume?.kind ?? "video");
  const photoRef = useRef<{ blob: Blob; mime: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const uploadRef = useRef<Upload | null>(null);
  const sessionRef = useRef<{ contentId: string; uploadUrl: string } | null>(null);
  const fileRef = useRef<{ file: File; durationSec: number | null } | null>(null);
  const pollRef = useRef<number | null>(null);
  const lastQuarterRef = useRef(0);
  const firstStepRef = useRef(true);
  // Entrada extra no histórico que segura o "voltar" enquanto sair perde algo. Controlada por ref:
  // o roteador do Next reescreve history.state a cada action com revalidatePath, então uma marca
  // no estado some e a guarda era empilhada de novo (entradas mortas no voltar do Android).
  const guardRef = useRef({ armed: false, ignorePop: false });
  const leaveRef = useRef<string | null>(null);
  const autoRetryRef = useRef(0);
  // Cada vídeo escolhido (e a saída da tela) ganha uma geração: respostas atrasadas de um vídeo
  // descartado ou de uma tela desmontada são ignoradas.
  const generationRef = useRef(0);

  const [step, setStep] = useState<Step>(resume ? "compose" : "pick");
  const [kind, setKind] = useState<MediaKind>(resume?.kind ?? "video");
  const [checking, setChecking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(resume?.previewUrl ?? null);
  const [upload, setUpload] = useState<UploadState>({ state: resume ? "done" : "idle" });
  // primeiro envio sem a declaração de direitos (Termos do Parceiro): confirma e envia de novo
  const [rightsOpen, setRightsOpen] = useState(false);
  const [publish, setPublish] = useState<PublishState>({ state: "idle" });
  const [title, setTitle] = useState(resume?.title ?? "");
  const [caption, setCaption] = useState(resume?.caption ?? campaign?.caption ?? "");
  // o que já está gravado no rascunho retomado: sair sem mudar o texto não perde nada
  const [saved, setSaved] = useState({ title: resume?.title ?? "", caption: resume?.caption ?? "" });
  // 0127: nível do conteúdo e aceite de responsabilidade antes de publicar
  const [level, setLevel] = useState<ContentLevel | null>(null);
  const [responsible, setResponsible] = useState(false);
  const [pillar, setPillar] = useState<Pillar>(defaultPillar);
  // bloco do pilar (0075): um rascunho por pilar, para trocar de pilar e voltar sem perder o texto
  const [drafts, setDrafts] = useState<BlockDrafts>(() => emptyDrafts());
  const [blockError, setBlockError] = useState<string | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [contentId, setContentId] = useState<string | null>(resume?.contentId ?? null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // Leitor de tela ouve só mudanças de estado (e o envio a cada 25%), não cada ponto percentual.
  const [announcement, setAnnouncement] = useState("");

  // Texto do tipo: a variante "photo.<chave>" quando existe, senão a do vídeo. Quem publica pela Indústria não tem "Meus
  // conteúdos": os avisos de rascunho têm a variante "team.<chave>".
  const byTeam = Boolean(page);
  const text = useCallback(
    (k: MediaKind, key: string, values?: Record<string, string | number>) =>
      byTeam && t.has(`team.${key}`) ? t(`team.${key}`, values) : k === "photo" && t.has(`photo.${key}`) ? t(`photo.${key}`, values) : t(key, values),
    [t, byTeam],
  );
  const errorText = useCallback(
    (k: MediaKind, code: string) => (byTeam && t.has(`team.errors.${code}`) ? t(`team.errors.${code}`) : k === "photo" && tpe.has(code) ? tpe(code) : te.has(code) ? te(code) : te("generic")),
    [t, te, tpe, byTeam],
  );
  const message = useCallback((code: string) => errorText(kind, code), [errorText, kind]);
  const options = pickOptions({ videoConfigured: configured, photo: photoState });

  function chooseKind(next: MediaKind) {
    kindRef.current = next;
    setKind(next);
  }

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) window.clearTimeout(pollRef.current);
    pollRef.current = null;
  }, []);

  const updateUpload = useCallback(
    (next: UploadState) => {
      setUpload(next);
      const k = kindRef.current;
      if (next.state === "starting") {
        lastQuarterRef.current = 0;
        setAnnouncement(text(k, "sr.starting"));
      } else if (next.state === "uploading") {
        const quarter = Math.floor(next.pct / 25) * 25;
        if (quarter > lastQuarterRef.current && quarter < 100) {
          lastQuarterRef.current = quarter;
          setAnnouncement(t("sr.progress", { pct: quarter }));
        }
      } else if (next.state === "done") {
        setAnnouncement(text(k, "sr.uploaded"));
      } else if (next.state === "error") {
        setAnnouncement(`${text(k, "sr.error")} ${errorText(k, next.error)}`);
      }
    },
    [t, text, errorText],
  );

  // Ao sair da tela: invalida respostas pendentes, para o envio (fica retomável no Cloudflare até
  // o link vencer) e o polling.
  useEffect(() => {
    const generation = generationRef;
    const tus = uploadRef;
    return () => {
      generation.current += 1;
      stopPolling();
      void tus.current?.abort(false).catch(() => undefined);
    };
  }, [stopPolling]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Foco no título da etapa quando ela muda (não na primeira renderização).
  useEffect(() => {
    if (firstStepRef.current) {
      firstStepRef.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const uploadBusy = upload.state === "starting" || upload.state === "uploading";
  const publishBusy = publish.state === "publishing" || publish.state === "processing";
  // Vídeo enviado e texto digitado mas ainda não publicado: título e legenda só são salvos ao
  // publicar, então sair também perde algo (o rascunho fica com o título provisório).
  const unsavedText = step === "compose" && upload.state === "done" && publish.state === "idle" && (title.trim() !== saved.title || caption.trim() !== saved.caption);
  const leaveMessage = uploadBusy ? text(kind, "leaveWarning") : publishBusy ? text(kind, "leaveWarningProcessing") : unsavedText ? text(kind, "leaveWarningText") : null;
  const guarding = leaveMessage !== null;

  useEffect(() => {
    leaveRef.current = leaveMessage;
  }, [leaveMessage]);

  // Voltar do navegador: um listener só, que decide pelos refs. Ao sair da entrada de guarda,
  // confirma; se ficar, empilha de novo; se sair, segue o voltar.
  useEffect(() => {
    const guard = guardRef.current;
    const onPop = () => {
      if (guard.ignorePop) {
        guard.ignorePop = false; // o history.back() que consumiu a guarda
        return;
      }
      if (!guard.armed) return;
      guard.armed = false;
      const leaving = leaveRef.current;
      if (!leaving || window.confirm(leaving)) {
        window.history.back();
        return;
      }
      window.history.pushState(window.history.state, "", window.location.href);
      guard.armed = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Guarda empilhada uma vez enquanto sair perde algo; quando deixa de perder (enviado, erro,
  // publicado, descartado) ela é consumida, senão o 1º "voltar" depois ficava parado na tela.
  useEffect(() => {
    const guard = guardRef.current;
    if (guarding && !guard.armed) {
      window.history.pushState(window.history.state, "", window.location.href);
      guard.armed = true;
    } else if (!guarding && guard.armed) {
      guard.armed = false;
      guard.ignorePop = true;
      window.history.back();
    }
  }, [guarding]);

  // Campanha: publicado, volta para a campanha (lá a entrega já vem com o link). Espera a guarda do "voltar" ser
  // consumida (o history.back() acima é assíncrono) para não desfazer a navegação; o botão da tela final cobre o resto.
  useEffect(() => {
    if (step !== "done" || !campaign || !slug) return;
    const href = campaignReturnHref(campaign.id, slug);
    let gone = false;
    const go = () => {
      if (gone) return;
      gone = true;
      window.removeEventListener("popstate", onPop);
      window.clearTimeout(timer);
      router.replace(href);
    };
    const onPop = () => window.setTimeout(go, 0);
    const timer = window.setTimeout(go, 1500);
    if (guardRef.current.ignorePop) window.addEventListener("popstate", onPop);
    else go();
    return () => {
      gone = true;
      window.removeEventListener("popstate", onPop);
      window.clearTimeout(timer);
    };
  }, [step, campaign, slug, router]);

  // Fechar/recarregar (beforeunload) e links internos do app (clique em captura, antes do roteador).
  useEffect(() => {
    if (!leaveMessage) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = leaveMessage;
      return leaveMessage;
    };
    const onClick = (event: MouseEvent) => {
      if (!leavingLink(event) || window.confirm(leaveMessage)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onClick, true);
    };
  }, [leaveMessage]);

  const runTus = useCallback(
    async (file: File, uploadUrl: string, generation: number) => {
      const current = () => generation === generationRef.current;
      try {
        const { Upload: TusUpload } = await import("tus-js-client");
        if (!current()) return;
        const tus = new TusUpload(file, {
          uploadUrl,
          chunkSize: CHUNK_SIZE,
          retryDelays: RETRY_DELAYS,
          // O link vem do servidor a cada envio; nada a guardar no navegador.
          storeFingerprintForResuming: false,
          onProgress: (sent, total) => {
            if (!current()) return;
            autoRetryRef.current = 0; // voltou a andar: a próxima queda recomeça do intervalo curto
            updateUpload({ state: "uploading", pct: uploadPercent(sent, total) });
          },
          onSuccess: () => current() && updateUpload({ state: "done" }),
          onError: (error) => current() && updateUpload({ state: "error", error: classifyUploadError(error) }),
        });
        uploadRef.current = tus;
        updateUpload({ state: "uploading", pct: 0 });
        tus.start();
      } catch {
        // Falha ao carregar o cliente tus (rede caiu no meio) ou ao iniciar: nada de ficar em "Preparando…".
        if (current()) updateUpload({ state: "error", error: "network" });
      }
    },
    [updateUpload],
  );

  // Foto: uma server action só (reserva, grava no bucket e cria o rascunho). Resposta de uma foto
  // já descartada (ou de uma tela que saiu) apaga o rascunho criado, para não sobrar nada.
  const beginPhotoUpload = useCallback(async () => {
    const picked = photoRef.current;
    if (!picked) return;
    const generation = generationRef.current;
    if (sessionRef.current) {
      updateUpload({ state: "done" });
      return;
    }
    updateUpload({ state: "starting" });
    try {
      const form = new FormData();
      form.append("file", new File([picked.blob], picked.mime === "image/webp" ? "foto.webp" : "foto.jpg", { type: picked.mime }));
      if (pageId) form.append("pageId", pageId);
      const result = await startPhotoPost(form);
      if (generation !== generationRef.current) {
        if (result.ok) void discardPhotoPost({ contentId: result.contentId }).catch(() => undefined);
        return;
      }
      if (!result.ok) {
        if (result.error === UPLOAD_RIGHTS_REQUIRED) setRightsOpen(true);
        updateUpload({ state: "error", error: result.error });
        return;
      }
      sessionRef.current = { contentId: result.contentId, uploadUrl: "" };
      setContentId(result.contentId);
      updateUpload({ state: "done" });
    } catch {
      if (generation === generationRef.current) updateUpload({ state: "error", error: "network" });
    }
  }, [updateUpload, pageId]);

  const beginUpload = useCallback(async () => {
    if (kindRef.current === "photo") return beginPhotoUpload();
    const picked = fileRef.current;
    if (!picked) return;
    const generation = generationRef.current;
    updateUpload({ state: "starting" });
    let session = sessionRef.current;
    if (!session) {
      try {
        const result = await startVideoPost({ fileSize: picked.file.size, fileName: picked.file.name, durationSec: picked.durationSec, pageId });
        if (generation !== generationRef.current) return;
        if (!result.ok) {
          if (result.error === UPLOAD_RIGHTS_REQUIRED) setRightsOpen(true);
          updateUpload({ state: "error", error: result.error });
          return;
        }
        session = { contentId: result.contentId, uploadUrl: result.uploadUrl };
        sessionRef.current = session;
        setContentId(result.contentId);
      } catch {
        if (generation === generationRef.current) updateUpload({ state: "error", error: "network" });
        return;
      }
    }
    await runTus(picked.file, session.uploadUrl, generation);
  }, [runTus, updateUpload, beginPhotoUpload, pageId]);

  // Envio parado por rede retoma sozinho: no evento "online" (estava offline), ao voltar para a aba
  // e, com o navegador dizendo que está online (sinal fraco, timeout), por tempo.
  const networkDown = upload.state === "error" && upload.error === "network";
  useEffect(() => {
    if (!networkDown) return;
    let done = false;
    const resume = () => {
      if (done) return;
      done = true;
      // anúncio depois do beginUpload: ele anuncia "Preparando" de forma síncrona e o
      // "Retomando" sobrescreveria só se viesse antes (o leitor ouviria que recomeçou do zero)
      void beginUpload();
      setAnnouncement(t("sr.resuming"));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) resume();
    };
    let timer: number | null = null;
    if (navigator.onLine !== false) {
      const delay = AUTO_RETRY_MS[Math.min(autoRetryRef.current, AUTO_RETRY_MS.length - 1)];
      autoRetryRef.current += 1;
      timer = window.setTimeout(resume, delay);
    }
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [networkDown, beginUpload, t]);

  async function retryUpload() {
    autoRetryRef.current = 0;
    // Link vencido: o rascunho antigo (e o vídeo incompleto) é descartado e um envio novo começa.
    if (upload.state === "error" && upload.error === "upload_expired" && sessionRef.current) {
      const old = sessionRef.current;
      const generation = generationRef.current;
      sessionRef.current = null;
      setContentId(null);
      updateUpload({ state: "starting" });
      try {
        await discardVideoPost({ contentId: old.contentId });
      } catch {
        // a limpeza diária apaga o que sobrar
      }
      if (generation !== generationRef.current) return;
    }
    void beginUpload();
  }

  // Cada botão abre um input; o arquivo escolhido vai para a foto ou para o vídeo pelo MIME
  // (a galeria aceita os dois). No servidor o tipo da foto vem dos bytes, nunca do navegador.
  async function onFile(event: ChangeEvent<HTMLInputElement>, source: PickSource) {
    const file = event.target.files?.[0];
    event.target.value = ""; // permite escolher o mesmo arquivo de novo
    if (!file) return;
    setPickError(null);
    const picked = mediaKindOf(file);
    if (!picked) {
      setPickError(source === "photoCamera" ? "not_image" : source === "videoCamera" ? "not_video" : "not_media");
      return;
    }
    if (picked === "photo") {
      if (!options.takePhoto) {
        setPickError(photoState === "disabled" ? "photo_disabled" : "photo_not_configured");
        return;
      }
      await onPhoto(file);
      return;
    }
    if (!configured) {
      setPickError("video_not_configured");
      return;
    }
    await onVideo(file);
  }

  async function onPhoto(file: File) {
    chooseKind("photo");
    const problem = validatePhotoSource(file);
    if (problem) {
      setPickError(problem);
      return;
    }
    const generation = generationRef.current;
    setChecking(true);
    let prepared: Awaited<ReturnType<typeof prepareFittedImage>>;
    try {
      prepared = await prepareFittedImage(file, { maxEdge: POST_PHOTO_MAX_EDGE, maxBytes: POST_PHOTO_MAX_UPLOAD_BYTES });
    } catch (error) {
      if (generation === generationRef.current) {
        setChecking(false);
        setPickError(error instanceof AvatarPrepareError ? error.code : "decode_failed");
      }
      return;
    }
    if (generation !== generationRef.current) return; // a tela saiu enquanto preparava
    setChecking(false);
    generationRef.current += 1;
    photoRef.current = { blob: prepared.blob, mime: prepared.mime };
    fileRef.current = null;
    sessionRef.current = null;
    setContentId(null);
    setPreviewUrl(URL.createObjectURL(prepared.blob));
    setPublish({ state: "idle" });
    setStep("compose");
    void beginUpload();
  }

  async function onVideo(file: File) {
    chooseKind("video");
    const problem = validateVideoFile(file);
    if (problem) {
      setPickError(problem);
      return;
    }
    const generation = generationRef.current;
    setChecking(true);
    const url = URL.createObjectURL(file);
    const rawSeconds = await readDuration(url);
    if (generation !== generationRef.current) {
      URL.revokeObjectURL(url); // a tela saiu (ou outro vídeo entrou) enquanto lia
      return;
    }
    setChecking(false);
    const tooLong = validateDuration(rawSeconds);
    if (tooLong) {
      URL.revokeObjectURL(url);
      setPickError(tooLong);
      return;
    }
    generationRef.current += 1;
    photoRef.current = null;
    fileRef.current = { file, durationSec: normalizeDuration(rawSeconds) };
    sessionRef.current = null;
    setContentId(null);
    setPreviewUrl(url);
    setPublish({ state: "idle" });
    setStep("compose");
    void beginUpload();
  }

  function reset() {
    generationRef.current += 1;
    stopPolling();
    void uploadRef.current?.abort(false).catch(() => undefined);
    uploadRef.current = null;
    sessionRef.current = null;
    fileRef.current = null;
    photoRef.current = null;
    lastQuarterRef.current = 0;
    setPreviewUrl(null);
    setUpload({ state: "idle" });
    setPublish({ state: "idle" });
    setTitle("");
    setCaption(campaign?.caption ?? "");
    setSaved({ title: "", caption: "" });
    setPillar(defaultPillar);
    setDrafts(emptyDrafts());
    setBlockError(null);
    setSlug(null);
    setContentId(null);
    setPickError(null);
    setAnnouncement("");
    chooseKind("video");
    setStep("pick");
  }

  async function confirmDiscard() {
    setDiscarding(true);
    stopPolling();
    try {
      await uploadRef.current?.abort(false);
    } catch {
      // o descarte apaga o vídeo de qualquer jeito
    }
    const id = contentId;
    const discardedKind = kindRef.current;
    let failure: string | null = null;
    if (id) {
      try {
        const result = discardedKind === "photo" ? await discardPhotoPost({ contentId: id }) : await discardVideoPost({ contentId: id });
        if (!result.ok) failure = result.error;
      } catch {
        failure = "network";
      }
    }
    setDiscarding(false);
    setDiscardOpen(false);
    if (failure) {
      // Nada foi apagado: a tela fica como estava (o rascunho segue em Meus conteúdos) e o envio
      // interrompido acima volta a andar.
      toast({ title: t("discardFailed"), description: text(discardedKind, "discardFailedDescription"), variant: "error" });
      if (discardedKind === "video" && (upload.state === "starting" || upload.state === "uploading")) void beginUpload();
      return;
    }
    // foto ainda subindo (sem contentId): o reset invalida a resposta, que apaga o rascunho ao chegar
    reset();
    if (id) toast({ title: text(discardedKind, "discarded"), description: text(discardedKind, "discardedDeleted"), variant: "success" });
  }

  const trimmedTitle = title.trim();
  const uploadDone = upload.state === "done";
  const publishing = publish.state === "publishing" || publish.state === "processing";
  const canPublish = uploadDone && trimmedTitle.length > 0 && !publishing && contentId !== null && level !== null && responsible;

  async function doPublish() {
    if (!contentId || !canPublish) return;
    const id = contentId;
    // bloco do pilar: rascunho vazio sai sem bloco; preenchido pela metade avisa antes de publicar
    const blockResult = page?.house ? { ok: true as const, block: null } : draftToBlock(pillar, drafts);
    if (!blockResult.ok) {
      setBlockError(t(`blocks.errors.${blockResult.error}`));
      return;
    }
    setBlockError(null);
    // Texto congelado no toque: os campos ficam desabilitados enquanto publica/processa.
    const payload = { contentId: id, pageId, title: trimmedTitle, caption: caption.trim(), pillar, block: blockResult.block, level: level ?? 0, responsibility: responsible };
    stopPolling();
    setPublish({ state: "publishing" });
    setAnnouncement(t("sr.publishing"));
    const startedAt = Date.now();
    const generation = generationRef.current;
    let incompleteTries = 0;
    let announcedProcessing = false;
    const photo = kindRef.current === "photo";
    const attempt = async () => {
      try {
        const result = photo ? await publishPhotoPost(payload) : await publishVideoPost(payload);
        if (generation !== generationRef.current) return;
        if (result.ok) {
          setSlug(result.slug);
          setPublish({ state: "idle" });
          setStep("done");
          return;
        }
        const stillArriving = result.error === "upload_incomplete" && incompleteTries++ < INCOMPLETE_GRACE_TRIES;
        if (result.error === "processing" || stillArriving) {
          // O Cloudflare ainda está recebendo/codificando: tenta de novo a cada 3 s, por até 3 minutos.
          if (Date.now() - startedAt >= POLL_LIMIT_MS) {
            setPublish({ state: "error", error: "processing_timeout" });
            return;
          }
          if (!announcedProcessing) {
            announcedProcessing = true;
            setAnnouncement(t("sr.processing"));
          }
          setPublish({ state: "processing" });
          pollRef.current = window.setTimeout(() => void attempt(), POLL_MS);
          return;
        }
        setPublish({ state: "error", error: result.error });
      } catch {
        // código próprio: "network" fala do envio que retoma sozinho; publicar só retoma no toque
        if (generation === generationRef.current) setPublish({ state: "error", error: "publish_network" });
      }
    };
    await attempt();
  }

  // ------------------------------------------------------------------ passo 3
  if (step === "done") {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <Steps current="done" />
        <div role="status" className="flex flex-col items-center gap-3 rounded-2xl border border-success/30 bg-success-soft px-5 py-8 text-center">
          <CircleCheck className="size-12 text-success" aria-hidden="true" />
          <StepHeading ref={headingRef} className="text-2xl font-bold text-fg">
            {t("doneTitle")}
          </StepHeading>
          <p className="type-body-sm text-fg-muted">{page ? t(page.house ? "team.doneHouse" : "team.doneHero", { name: page.name }) : t("doneDescription")}</p>
        </div>
        <div className="flex flex-col gap-3">
          {campaign && slug ? (
            <Button asChild size="lg" block leadingIcon={<ArrowLeft />} className="min-h-14">
              <Link href={campaignReturnHref(campaign.id, slug)} data-testid="post-back-campaign">
                {t("backToCampaign")}
              </Link>
            </Button>
          ) : null}
          {slug && (
            <Button asChild size="lg" block variant={campaign ? "secondary" : undefined} trailingIcon={<ExternalLink />} className="min-h-14">
              <Link href={`/content/${slug}`}>{t("viewPost")}</Link>
            </Button>
          )}
          <Button type="button" size="lg" variant="secondary" block leadingIcon={<Plus />} className="min-h-14" onClick={reset}>
            {t("another")}
          </Button>
          {page ? (
            <Button asChild size="lg" variant="ghost" block className="min-h-14">
              <Link href="/agencia/publicar" data-testid="post-other-page">
                {t("team.otherPage")}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ passo 1
  if (step === "pick") {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <Steps current="pick" />
        <StepHeading ref={headingRef} className="sr-only">
          {tsteps("pick")}
        </StepHeading>
        {intro}
        {/* Avisos independentes: sem o Stream a foto continua funcionando, e vice-versa. */}
        {!configured && campaign?.mode !== "photo" && (
          <div role="status" data-testid="video-not-configured" className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-fg">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p>{t("notConfigured")}</p>
          </div>
        )}
        {photoState !== "ready" && campaign?.mode !== "video" && (
          <div role="status" data-testid="photo-unavailable" className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-fg">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p>{photoState === "disabled" ? t("photo.disabled") : t("photo.unavailable")}</p>
          </div>
        )}
        <div className="flex flex-col gap-3">
          {campaign?.mode === "video" ? null : (
          <BigChoice
            icon={<Camera />}
            label={t("photo.take")}
            hint={t("photo.takeHint")}
            disabled={!options.takePhoto || checking}
            onClick={() => photoCameraRef.current?.click()}
          />
          )}
          {campaign?.mode === "photo" ? null : (
          <BigChoice
            icon={<Video />}
            label={t("record")}
            hint={t("recordHint")}
            disabled={!options.recordVideo || checking}
            onClick={() => cameraRef.current?.click()}
          />
          )}
          <BigChoice
            icon={<Images />}
            label={t("gallery")}
            hint={t("galleryHint")}
            disabled={!options.gallery || checking}
            onClick={() => galleryRef.current?.click()}
          />
          {/* Inputs escondidos: o botão grande é o alvo de toque; capture abre a câmera traseira no celular. */}
          <input ref={photoCameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void onFile(e, "photoCamera")} data-testid="post-photo-camera-input" />
          <input ref={cameraRef} type="file" accept="video/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void onFile(e, "videoCamera")} data-testid="post-camera-input" />
          <input ref={galleryRef} type="file" accept={campaign?.mode === "photo" ? "image/*" : campaign?.mode === "video" ? "video/*" : "image/*,video/*"} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void onFile(e, "gallery")} data-testid="post-gallery-input" />
        </div>
        <p className="type-caption text-center text-fg-muted">{t("limits")}</p>
        {checking && (
          <p role="status" className="flex items-center justify-center gap-2 text-sm text-fg-muted">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> {text(kind, "checking")}
          </p>
        )}
        {pickError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-fg">
            {message(pickError)}
          </p>
        )}
      </div>
    );
  }

  // ------------------------------------------------------------------ passo 2
  const pct = upload.state === "uploading" ? upload.pct : upload.state === "done" ? 100 : 0;
  const uploadText =
    upload.state === "starting"
      ? text(kind, "starting")
      : upload.state === "uploading"
        ? t("uploading", { pct: upload.pct })
        : upload.state === "done"
          ? text(kind, "uploaded")
          : upload.state === "error"
            ? message(upload.error)
            : "";
  const publishHint = !uploadDone ? text(kind, "publishHintUpload") : !trimmedTitle ? t("publishHintTitle") : level === null || !responsible ? t("publishHintLevel") : null;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6">
      <Steps current="compose" />
      <StepHeading ref={headingRef} className="sr-only">
        {tsteps("compose")}
      </StepHeading>
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="upload-announcer">
        {announcement}
      </p>

      <div className="flex flex-col gap-3">
        {previewUrl && kind === "photo" && (
          // prévia local (blob, já reduzida no aparelho): o otimizador de imagens não se aplica
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt={t("photo.preview")} className="max-h-[60vh] w-full rounded-2xl border border-border bg-surface-elevated object-contain" data-testid="post-photo-preview" />
        )}
        {previewUrl && kind === "video" && (
          <video
            src={previewUrl}
            muted
            playsInline
            controls
            autoPlay
            loop
            aria-label={t("preview")}
            className="max-h-[60vh] w-full rounded-2xl bg-black object-contain"
          />
        )}
        <div className="flex flex-col gap-2">
          <ProgressBar value={pct} label={text(kind, "uploadLabel")} tone={upload.state === "error" ? "danger" : upload.state === "done" ? "success" : "accent"} />
          <p className={cn("flex items-center gap-2 text-sm", upload.state === "error" ? "text-danger" : "text-fg-muted")} data-testid="upload-status">
            {(upload.state === "starting" || upload.state === "uploading") && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}
            {upload.state === "done" && <CircleCheck className="size-4 text-success" aria-hidden="true" />}
            {uploadText}
          </p>
          {(upload.state === "starting" || upload.state === "uploading") && <p className="type-caption text-fg-muted">{text(kind, "uploadInBackground")}</p>}
          {upload.state === "error" && (
            <Button type="button" variant="secondary" size="lg" block leadingIcon={<RotateCcw />} onClick={() => void retryUpload()}>
              {t("retry")}
            </Button>
          )}
        </div>
      </div>

      <form
        className="flex flex-col gap-5"
        aria-labelledby={titleId}
        onSubmit={(event) => {
          event.preventDefault();
          void doPublish();
        }}
      >
        <h2 id={titleId} className="sr-only">
          {t("formTitle")}
        </h2>
        {/* Travado enquanto publica/processa: o polling reenvia o texto do toque, não o que mudar depois. */}
        <fieldset disabled={publishing} className="flex min-w-0 flex-col gap-5" data-testid="post-fields">
          <FormField label={t("titleLabel")} required hint={t("counter", { count: title.length, max: TITLE_MAX })}>
            <Input value={title} maxLength={TITLE_MAX} placeholder={t("titlePlaceholder")} onChange={(e) => setTitle(e.target.value)} className="h-12 text-base" />
          </FormField>
          <FormField label={t("captionLabel")} optionalLabel={t("optional")} hint={t("counter", { count: caption.length, max: CAPTION_MAX })}>
            <Textarea value={caption} maxLength={CAPTION_MAX} rows={3} placeholder={text(kind, "captionPlaceholder")} onChange={(e) => setCaption(e.target.value)} />
          </FormField>
          {/* a página da casa (0156) publica novidade, não pilar */}
          {page?.house ? null : (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-semibold text-fg">{t("pillarLabel")}</legend>
                <div className="flex flex-wrap gap-2">
                  {PILLARS.map((p) => (
                    <Chip
                      key={p}
                      selected={pillar === p}
                      onClick={() => {
                        setPillar(p);
                        setBlockError(null);
                      }}
                      className="min-h-12 px-5 text-base disabled:opacity-55"
                    >
                      {tp(p)}
                    </Chip>
                  ))}
                </div>
              </fieldset>
              {/* o pilar abre os campos dele (0075): Rotina não abre nada */}
              <PillarBlockEditor pillar={pillar} drafts={drafts} onChange={setDrafts} options={blockOptions} hrefs={blockHrefs} error={blockError} disabled={publishing} />
            </>
          )}
        </fieldset>

        <ContentLevelPicker level={level} onLevel={setLevel} accepted={responsible} onAccepted={setResponsible} disabled={publishing} />

        {publish.state === "processing" && <p className="type-caption text-fg-muted">{t("processingHint")}</p>}
        {publish.state === "error" && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-fg">
            {message(publish.error)}
          </p>
        )}

        <div className="flex flex-col gap-2">
          <Button type="submit" size="lg" block className="min-h-14 text-base" disabled={!canPublish} loading={publishing} leadingIcon={publishing ? undefined : <Send />}>
            {publish.state === "processing" ? t("processing") : publish.state === "publishing" ? t("publishing") : publish.state === "error" ? t("retryPublish") : t("publish")}
          </Button>
          {publishHint && <p className="type-caption text-center text-fg-muted">{publishHint}</p>}
        </div>
      </form>

      <Button type="button" variant="ghost" size="lg" block leadingIcon={<Trash2 />} onClick={() => setDiscardOpen(true)} disabled={publishing}>
        {text(kind, "discard")}
      </Button>
      <Dialog
        open={discardOpen}
        onOpenChange={(next) => {
          if (!discarding) setDiscardOpen(next);
        }}
        title={text(kind, "discardTitle")}
        description={text(kind, "discardDescription")}
        size="sm"
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDiscardOpen(false)} disabled={discarding}>
              {tc("cancel")}
            </Button>
            <Button type="button" variant="danger" onClick={() => void confirmDiscard()} loading={discarding}>
              {t("discardConfirm")}
            </Button>
          </div>
        }
      />
      <UploadRightsDialog open={rightsOpen} onOpenChange={setRightsOpen} onConfirmed={() => void beginUpload()} />
    </div>
  );
}

// Título da etapa: recebe o foco (tabIndex -1) quando a etapa muda, para o leitor de tela anunciar.
function StepHeading({ ref, className, children }: { ref: Ref<HTMLHeadingElement>; className?: string; children: ReactNode }) {
  return (
    <h2 ref={ref} tabIndex={-1} className={cn("focus:outline-none", className)} data-testid="post-step-heading">
      {children}
    </h2>
  );
}

function BigChoice({ icon, label, hint, disabled, onClick }: { icon: ReactNode; label: string; hint: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-20 w-full items-center gap-4 rounded-2xl border border-border-strong bg-surface-elevated px-5 py-4 text-left transition-colors",
        "hover:border-fg-subtle hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        "disabled:pointer-events-none disabled:opacity-55",
      )}
    >
      <span aria-hidden="true" className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg [&>svg]:size-6">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-lg font-semibold text-fg">{label}</span>
        <span className="type-caption text-fg-muted">{hint}</span>
      </span>
    </button>
  );
}

function Steps({ current }: { current: Step }) {
  const t = useTranslations("creator.post.steps");
  const order: Step[] = ["pick", "compose", "done"];
  const index = order.indexOf(current);
  return (
    <ol aria-label={t("label")} className="grid grid-cols-3 gap-2">
      {order.map((s, i) => (
        <li key={s} aria-current={s === current ? "step" : undefined} className="flex flex-col gap-1.5">
          <span className={cn("h-1.5 rounded-full", i <= index ? "bg-accent" : "bg-surface-hover")} aria-hidden="true" />
          <span className={cn("type-caption", s === current ? "font-semibold text-fg" : "text-fg-muted")}>
            {i + 1}. {t(s)}
          </span>
        </li>
      ))}
    </ol>
  );
}
