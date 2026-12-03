/**
 * Vários sites no mesmo cliente: cada site é uma linha de `client_hostnames` (endereço do traqueamento,
 * modo e origens). O mais antigo é o principal (página de teste, "Testar agora") e não pode ser removido.
 * A config publicada é por cliente e não tem hostnames nem origens: adicionar ou remover site não republica.
 */
import { rootDomain } from '@tk/core';
import type { AdminDb, Result } from './manage';
import type { Mode } from './validate';

export const MAX_SITES = 10;
const GENERIC = 'Não foi possível salvar agora. Tente de novo em instantes.';

type Row = Record<string, unknown>;

/**
 * Modo do site novo: `completo` quando o endereço do traqueamento está no mesmo domínio do site (os cookies
 * do servidor valem para o site); senão `sem_dns` (o motor não grava cookies num domínio que não é o do site).
 */
export function siteMode(site: string, hostname: string): Mode {
  return rootDomain(hostname) === rootDomain(site) ? 'completo' : 'sem_dns';
}

/** Domínio raiz do site (ex.: loja.cliente.com.br → cliente.com.br): endereços nele ficam em modo Completo. */
export function siteRootDomain(site: string): string {
  return rootDomain(site);
}

/** Uma linha de client_hostnames do cliente. `replaces` = endereço antigo que esta linha vai substituir (troca pendente). */
type SiteRow = { hostname: string; mode: string; allowedOrigins: string[]; replaces: string | null };

/** Linhas do cliente, o principal (mais antigo; empate pelo nome) primeiro. null = falha de leitura. */
async function listSiteRows(db: AdminDb, clientId: string): Promise<SiteRow[] | null> {
  try {
    const { data, error } = await db.from('client_hostnames').select('hostname, mode, allowed_origins, replaces, created_at').eq('client_id', clientId);
    if (error) return null;
    return ((data ?? []) as Row[])
      .map((r) => ({
        row: {
          hostname: String(r.hostname),
          mode: String(r.mode),
          allowedOrigins: Array.isArray(r.allowed_origins) ? r.allowed_origins.map(String) : [],
          replaces: typeof r.replaces === 'string' && r.replaces !== '' ? r.replaces : null,
        },
        t: typeof r.created_at === 'string' ? Date.parse(r.created_at) : 0,
      }))
      .sort((a, b) => a.t - b.t || (a.row.hostname < b.row.hostname ? -1 : a.row.hostname > b.row.hostname ? 1 : 0))
      .map((r) => r.row);
  } catch {
    return null;
  }
}

/** Hostnames do cliente, o principal (mais antigo; empate pelo nome) primeiro. null = falha de leitura. */
export async function listSiteHostnames(db: AdminDb, clientId: string): Promise<string[] | null> {
  const rows = await listSiteRows(db, clientId);
  return rows ? rows.map((r) => r.hostname) : null;
}

/** Hostname já usado por qualquer cliente? null = falha de leitura. */
async function hostnameInUse(db: AdminDb, hostname: string): Promise<boolean | null> {
  const taken = await db.from('client_hostnames').select('hostname').eq('hostname', hostname).limit(1);
  if (taken.error) return null;
  return (taken.data ?? []).length > 0;
}

/** Grava o site (hostname único entre todos os clientes; no máximo MAX_SITES por cliente). */
export async function addSite(db: AdminDb, input: { clientId: string; hostname: string; mode: Mode; allowedOrigins: string[] }): Promise<Result> {
  const mine = await listSiteHostnames(db, input.clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  if (mine.length >= MAX_SITES) return { ok: false, message: `No máximo ${MAX_SITES} sites por cliente.` };
  try {
    const taken = await hostnameInUse(db, input.hostname);
    if (taken === null) return { ok: false, message: GENERIC };
    if (taken) return { ok: false, message: `O domínio ${input.hostname} já está em uso.` };
    const res = await db
      .from('client_hostnames')
      .insert({ hostname: input.hostname, client_id: input.clientId, mode: input.mode, allowed_origins: input.allowedOrigins });
    // Corrida com outro cadastro do mesmo hostname: a chave primária recusa.
    if (res.error) return { ok: false, message: GENERIC };
  } catch {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}

/**
 * Remove um site do cliente; o principal não sai. Sempre pelo par (cliente, hostname). A conferência e o
 * delete acontecem juntos no banco (`tk_remove_site`, trava as linhas do cliente): duas abas não deixam o
 * cliente sem endereço (ex.: remover o endereço novo enquanto outra aba conclui a troca).
 */
export async function removeSite(db: AdminDb, clientId: string, hostname: string): Promise<Result> {
  try {
    const { data, error } = await db.rpc('tk_remove_site', { p_client_id: clientId, p_hostname: hostname });
    if (error) return { ok: false, message: GENERIC };
    if (data === 'ok') return { ok: true };
    if (data === 'principal') return { ok: false, message: 'O site principal não pode ser removido.' };
    if (data === 'nao_encontrado') return { ok: false, message: 'Site não encontrado.' };
    return { ok: false, message: GENERIC };
  } catch {
    return { ok: false, message: GENERIC };
  }
}

/** Troca cancelada ou concluída em outra aba entre a tela e o clique. */
export const SWAP_GONE = 'A troca foi cancelada ou já concluída. Recarregue a página.';

// ---------- Trocar o endereço de traqueamento de um site ----------
// O endereço novo é uma linha nova (mesmas origens, `replaces` = antigo); as duas funcionam juntas até o dono
// remover a antiga. No banco: no máximo uma troca por site, sempre do mesmo cliente, e a nova entra logo depois
// da antiga na ordem (ao remover a antiga, a nova assume o lugar dela, inclusive como principal).

/** Cria o endereço novo de `from` (do próprio cliente). `mode` vem de siteMode (site, endereço novo). */
export async function startSwap(db: AdminDb, input: { clientId: string; from: string; hostname: string; mode: Mode }): Promise<Result> {
  const mine = await listSiteRows(db, input.clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  const from = mine.find((r) => r.hostname === input.from);
  if (!from) return { ok: false, message: 'Site não encontrado.' };
  if (from.replaces) return { ok: false, message: 'Este endereço já é o novo de uma troca. Conclua ou cancele essa troca antes.' };
  if (mine.some((r) => r.replaces === from.hostname)) return { ok: false, message: 'Este site já tem uma troca de endereço pendente.' };
  if (input.hostname === from.hostname) return { ok: false, message: 'O endereço novo é igual ao atual.' };
  if (mine.length >= MAX_SITES) return { ok: false, message: `No máximo ${MAX_SITES} endereços por cliente. Remova um site antes.` };
  try {
    const taken = await hostnameInUse(db, input.hostname);
    if (taken === null) return { ok: false, message: GENERIC };
    if (taken) return { ok: false, message: `O domínio ${input.hostname} já está em uso.` };
    const res = await db.from('client_hostnames').insert({
      hostname: input.hostname,
      client_id: input.clientId,
      mode: input.mode,
      allowed_origins: from.allowedOrigins,
      replaces: from.hostname,
    });
    // Corrida (outra troca do mesmo site ou o mesmo hostname): as restrições do banco recusam.
    if (res.error) return { ok: false, message: GENERIC };
  } catch {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}

/** Linha nova pendente de `from` no cliente (ou undefined). */
function pendingOf(mine: SiteRow[], from: string): SiteRow | undefined {
  return mine.find((r) => r.replaces === from);
}

/** "Cancelar troca": apaga o endereço novo; o antigo continua como estava. */
export async function cancelSwap(db: AdminDb, clientId: string, from: string): Promise<Result> {
  const mine = await listSiteRows(db, clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  const next = pendingOf(mine, from);
  if (!next) return { ok: false, message: SWAP_GONE };
  try {
    // Só apaga se a linha ainda aponta para o antigo: se outra aba concluiu a troca (replaces virou null), nada sai.
    const res = await db.from('client_hostnames').delete().eq('hostname', next.hostname).eq('client_id', clientId).eq('replaces', from);
    if (res.error) return { ok: false, message: GENERIC };
    // A linha continua lá (concluída em outra aba): não diga que cancelou.
    const still = await hostnameInUse(db, next.hostname);
    if (still === null) return { ok: false, message: GENERIC };
    if (still) return { ok: false, message: SWAP_GONE };
  } catch {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}

/** "Remover endereço antigo": só com o endereço novo já criado (o cliente nunca fica sem endereço). */
export async function finishSwap(db: AdminDb, clientId: string, from: string): Promise<Result> {
  const mine = await listSiteRows(db, clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  if (!mine.some((r) => r.hostname === from)) return { ok: false, message: 'Site não encontrado.' };
  if (!pendingOf(mine, from)) return { ok: false, message: SWAP_GONE };
  try {
    // Atômico no banco: apaga o antigo só se o novo ainda existe apontando para ele (ver tk_finish_site_swap).
    const { data, error } = await db.rpc('tk_finish_site_swap', { p_client_id: clientId, p_hostname: from });
    if (error) return { ok: false, message: GENERIC };
    if (data !== true) return { ok: false, message: SWAP_GONE };
  } catch {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}
