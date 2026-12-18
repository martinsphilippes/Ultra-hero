// Tipos e tamanho aceitos no bucket agency-docs (iguais à 0064: bucket e check de documents).
export const DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type DocumentMime = (typeof DOCUMENT_MIME_TYPES)[number];
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;

// Telas que mostram documentos: o cliente só escolhe entre estes caminhos para revalidar (revisão de
// segurança da etapa B: revalidatePath com qualquer caminho esvaziava o cache de outras rotas).
// 0082: ganhos do influenciador (nota fiscal enviada pelo armazenamento de documentos)
// 0090: pagamentos da marca (comprovante enviado pelo armazenamento de documentos)
const REVALIDATE_PATHS = [
  /^\/agencia\/casting\/[0-9a-f-]{36}\/documentos$/,
  /^\/agencia\/negocios\/[0-9a-f-]{36}\/documentos$/,
  // 0150: arquivos anexados na aba Negociação do negócio
  /^\/agencia\/negocios\/[0-9a-f-]{36}\/negociacao$/,
  /^\/marca\/campanhas\/[0-9a-f-]{36}$/,
  /^\/heroi\/financeiro$/,
  /^\/marca\/pagamentos$/,
];

/** Escopos que a tela de documentos aceita (a RPC document_reserve confere o vínculo e o papel). */
export const DOCUMENT_SCOPES = ["agency", "brand", "talent", "request", "deal"] as const;
export type DocumentScope = (typeof DOCUMENT_SCOPES)[number];

export function isDocumentsRevalidatePath(path: string): boolean {
  return path.length <= 200 && REVALIDATE_PATHS.some((re) => re.test(path));
}
