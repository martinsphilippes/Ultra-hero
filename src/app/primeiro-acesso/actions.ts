"use server";

import { heroChannelBlocked } from "@/lib/access/server";
import { z } from "zod";
import { agencyFail } from "@/lib/agency/errors";
import { requireUser } from "@/lib/auth/session";
import { createMyHero, type HeroExists } from "@/lib/casting-open/create-hero";
import { BR_UFS, PROFESSIONAL_SPECIALTIES, WIZARD_KINDS, cnpjDigits, isValidCnpj } from "@/lib/invitations/rules";
import { createClient } from "@/lib/supabase/server";

// Primeiro acesso (0091): quem aceitou convite de agência, marca, fornecedor ou profissional sem empresa cria a
// empresa/perfil aqui. A RPC confere o passo em aberto da própria pessoa e dá o papel certo (Adm, Dono, owner).

/** exists (0157, só Hero): o nome já é de um perfil; a tela pergunta "É você?" em vez de criar o segundo. */
export type OnboardingResult = { ok: true; home: string } | { ok: false; error: string; exists?: HeroExists };

const name = (max: number) => z.string().trim().min(2).max(max);
const optionalCnpj = z
  .string()
  .trim()
  .max(20)
  .optional()
  .refine((v) => !v || isValidCnpj(v), { message: "invalid_cnpj" });

// Sem revalidatePath (Fase 8, A10): com ele, a resposta da action redesenhava /primeiro-acesso, já sem passo em aberto, e
// a tela de "pronto" sumia, trocada por "Nada para criar". O botão dessa tela (e o "Agora não") faz uma navegação
// completa, que carrega tudo de novo, inclusive o cache do roteador.
function done(home: string): OnboardingResult {
  return { ok: true, home };
}

export async function createAgencyAction(input: { name: string; cnpj?: string; contactEmail?: string }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  const parsed = z.object({ name: name(80), cnpj: optionalCnpj, contactEmail: z.union([z.literal(""), z.email().max(254)]).optional() }).safeParse(input);
  if (!parsed.success) return agencyFail(parsed.error.issues.some((i) => i.message === "invalid_cnpj") ? "invalid_cnpj" : "invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("onboarding_create_agency", {
      p_name: parsed.data.name,
      p_cnpj: parsed.data.cnpj ? cnpjDigits(parsed.data.cnpj) : null,
      p_contact_email: parsed.data.contactEmail ? parsed.data.contactEmail.toLowerCase() : null,
    });
    if (error) return agencyFail(error);
    return done("/agencia");
  } catch (error) {
    return agencyFail(error);
  }
}

export async function createBrandAction(input: { name: string; cnpj?: string; segment?: string; siteUrl: string }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  const parsed = z
    .object({ name: name(60), cnpj: optionalCnpj, segment: z.string().trim().max(60).optional(), siteUrl: z.string().trim().max(500) })
    .safeParse(input);
  if (!parsed.success) return agencyFail(parsed.error.issues.some((i) => i.message === "invalid_cnpj") ? "invalid_cnpj" : "invalid_input");
  // site sem protocolo vira https://
  const site = /^https?:\/\//i.test(parsed.data.siteUrl) ? parsed.data.siteUrl.replace(/^http:\/\//i, "https://") : `https://${parsed.data.siteUrl}`;
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("onboarding_create_brand", {
      p_name: parsed.data.name,
      p_cnpj: parsed.data.cnpj ? cnpjDigits(parsed.data.cnpj) : null,
      p_segment: parsed.data.segment || null,
      p_site_url: site,
    });
    if (error) return agencyFail(error);
    return done("/marca");
  } catch (error) {
    return agencyFail(error);
  }
}

export async function createSellerAction(input: { name: string }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  const parsed = z.object({ name: name(80) }).safeParse(input);
  if (!parsed.success) return agencyFail("name_required");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("onboarding_create_seller", { p_name: parsed.data.name });
    if (error) return agencyFail(error);
    return done("/seller");
  } catch (error) {
    return agencyFail(error);
  }
}

export async function createProfessionalAction(input: { name: string; specialty: string; registryNumber: string; registryUf: string }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  const parsed = z
    .object({
      name: name(80),
      specialty: z.enum(PROFESSIONAL_SPECIALTIES),
      registryNumber: z.string().trim().regex(/^[0-9A-Za-z./-]{2,20}$/),
      registryUf: z.enum(BR_UFS),
    })
    .safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("onboarding_create_professional", {
      p_name: parsed.data.name,
      p_specialty: parsed.data.specialty,
      p_registry_number: parsed.data.registryNumber,
      p_registry_uf: parsed.data.registryUf,
    });
    if (error) return agencyFail(error);
    return done("/profissional");
  } catch (error) {
    return agencyFail(error);
  }
}

// Hero (0103, cadastro por perfil): nasce pendente de aprovação do admin; a pessoa vira titular e já pode preparar
// posts no Portal do Hero. A RPC aceita o passo 'hero' em aberto no lugar do papel creator.
// 0157: com o nome de um perfil que já existe, não cria (exists); confirmed = "sou outra pessoa: criar mesmo assim".
export async function createHeroAction(input: { name: string; confirmed?: boolean }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  // 0141: Hero/Creator só pelo aplicativo
  if (await heroChannelBlocked()) return agencyFail("creator_app_only");
  const parsed = z.object({ name: name(80), confirmed: z.boolean().optional() }).safeParse(input);
  if (!parsed.success) return agencyFail("name_required");
  try {
    const result = await createMyHero(await createClient(), parsed.data.name, parsed.data.confirmed === true);
    if (!result.ok) return result.exists ? { ok: false, error: "", exists: result.exists } : agencyFail(result.error);
    return done("/heroi");
  } catch (error) {
    return agencyFail(error);
  }
}

// "Agora não": encerra o passo do cadastro por perfil (o de convite não é afetado). Recomeça por Configurações.
export async function cancelSelfOnboardingAction(input: { kind: string }): Promise<OnboardingResult> {
  await requireUser("/primeiro-acesso");
  const parsed = z.object({ kind: z.enum(WIZARD_KINDS) }).safeParse(input);
  if (!parsed.success) return agencyFail("invalid_input");
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("self_onboarding_cancel", { p_kind: parsed.data.kind });
    if (error) return agencyFail(error);
    return done("/");
  } catch (error) {
    return agencyFail(error);
  }
}
