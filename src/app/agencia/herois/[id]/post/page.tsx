import { redirect } from "next/navigation";
import { requireAgency } from "@/lib/agency/server";

// O Novo post pela Indústria mudou para "Publicar" (0156), aberto a toda a equipe; o endereço antigo leva para lá.
export default async function AgencyHeroPostPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAgency("manager");
  redirect(`/agencia/publicar/${(await params).id}`);
}
