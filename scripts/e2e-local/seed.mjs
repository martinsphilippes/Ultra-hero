// Contas dos E2E no Supabase local (scripts/e2e-local/up.sh): cria pelo Auth (API de administração, como o painel do
// admin) e completa no banco o que o fluxo normal faria por convite e aprovação: cadastro aprovado e, para a conta
// da Groscove, vínculo de Adm na Indústria com o cadastro PJ e o termo do parceiro já aceitos.
// Só para o banco local: as senhas vêm de .e2e-stack/secrets e não valem em nenhum outro lugar.
import postgres from "postgres";

const { E2E_GATEWAY_URL, E2E_SERVICE_KEY, E2E_DB_URL, E2E_PASSWORD, E2E_PARTNER_TERMS_VERSION } = process.env;
if (!E2E_GATEWAY_URL || !E2E_SERVICE_KEY || !E2E_DB_URL || !E2E_PASSWORD || !E2E_PARTNER_TERMS_VERSION) {
  console.error("seed: faltam variáveis do up.sh");
  process.exit(1);
}

export const ACCOUNTS = [
  { key: "GROSCOVE", email: "groscove.e2e@groscove.test", name: "Gestora Groscove E2E", agencyRole: "admin" },
  { key: "GROSCOVE_STAFF", email: "equipe.e2e@groscove.test", name: "Equipe Groscove E2E", agencyRole: "staff" },
  { key: "BELGOS", email: "belgos.e2e@belgos.test", name: "Parceira Belgos E2E", agencyRole: null },
  // 0148: a Presidência (quem decide a aprovação prévia; também aprova cadastros, 0141)
  { key: "PRESIDENCY", email: "presidencia.e2e@groscove.test", name: "Presidência E2E", agencyRole: "admin", presidency: true },
  { key: "OUTSIDER", email: "fora.e2e@example.test", name: "Pessoa de Fora E2E", agencyRole: null },
  // 0150: a dona de uma marca e um Hero do casting da Groscove (o spec da negociação monta a marca, o Hero e o negócio)
  { key: "BRAND", email: "marca.e2e@marca.test", name: "Dona Marca E2E", agencyRole: null },
  { key: "HERO", email: "hero.e2e@hero.test", name: "Hero Casting E2E", agencyRole: null },
];

async function createUser(account) {
  const res = await fetch(`${E2E_GATEWAY_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: E2E_SERVICE_KEY, authorization: `Bearer ${E2E_SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      email: account.email,
      password: E2E_PASSWORD,
      email_confirm: true,
      // boas-vindas de cada área já vistas (src/lib/welcome/areas.ts), como nas contas de demonstração
      user_metadata: {
        display_name: account.name,
        full_name: account.name,
        ...Object.fromEntries(["app", "heroi", "marca", "agencia"].map((area) => [`uh_welcome_seen_${area}`, true])),
      },
    }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.id) throw new Error(`seed: ${account.email}: ${res.status} ${JSON.stringify(body)}`);
  return body.id;
}

const sql = postgres(E2E_DB_URL, { max: 1, onnotice: () => {} });
try {
  const lines = [];
  for (const account of ACCOUNTS) {
    const id = await createUser(account);
    await sql.begin(async (tx) => {
      await tx`select set_config('app.trusted', 'on', true)`;
      await tx`update public.profiles set display_name = ${account.name} where id = ${id} and coalesce(btrim(display_name), '') = ''`;
      await tx`update public.account_approvals set status = 'approved', decided_at = now(), updated_at = now() where user_id = ${id}`;
      if (account.agencyRole) {
        const [{ agency }] = await tx`select public.groscove_agency_id() as agency`;
        if (!agency) throw new Error("seed: Indústria Groscove não encontrada (0064)");
        await tx`insert into public.agency_members (agency_id, user_id, role, display_name, cnpj, level, terms_version)
                 values (${agency}, ${id}, ${account.agencyRole}, ${account.name}, '11222333000181', 'senior', ${E2E_PARTNER_TERMS_VERSION})
                 on conflict (agency_id, user_id) do update set role = excluded.role, revoked_at = null`;
        await tx`insert into public.role_assignments (user_id, role, scope_type, scope_id)
                 values (${id}, 'agency', 'agency', ${agency}) on conflict (user_id, role, scope_id) do update set revoked_at = null`;
      }
      if (account.presidency) await tx`insert into public.access_approvers (user_id) values (${id}) on conflict do nothing`;
      await tx`select public.account_claims_sync(${id})`;
    });
    lines.push(`E2E_${account.key}_EMAIL=${account.email}`);
  }
  // uma linha por conta para o .e2e-stack/env (lido pelos specs)
  console.log(lines.join("\n"));
} finally {
  await sql.end();
}
