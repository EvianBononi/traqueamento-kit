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

/** Hostnames do cliente, o principal (mais antigo; empate pelo nome) primeiro. null = falha de leitura. */
export async function listSiteHostnames(db: AdminDb, clientId: string): Promise<string[] | null> {
  try {
    const { data, error } = await db.from('client_hostnames').select('hostname, created_at').eq('client_id', clientId);
    if (error) return null;
    return ((data ?? []) as Row[])
      .map((r) => ({ h: String(r.hostname), t: typeof r.created_at === 'string' ? Date.parse(r.created_at) : 0 }))
      .sort((a, b) => a.t - b.t || (a.h < b.h ? -1 : a.h > b.h ? 1 : 0))
      .map((r) => r.h);
  } catch {
    return null;
  }
}

/** Grava o site (hostname único entre todos os clientes; no máximo MAX_SITES por cliente). */
export async function addSite(db: AdminDb, input: { clientId: string; hostname: string; mode: Mode; allowedOrigins: string[] }): Promise<Result> {
  const mine = await listSiteHostnames(db, input.clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  if (mine.length >= MAX_SITES) return { ok: false, message: `No máximo ${MAX_SITES} sites por cliente.` };
  try {
    const taken = await db.from('client_hostnames').select('hostname').eq('hostname', input.hostname).limit(1);
    if (taken.error) return { ok: false, message: GENERIC };
    if ((taken.data ?? []).length > 0) return { ok: false, message: `O domínio ${input.hostname} já está em uso.` };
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

/** Remove um site do cliente; o principal não sai. Sempre pelo par (cliente, hostname). */
export async function removeSite(db: AdminDb, clientId: string, hostname: string): Promise<Result> {
  const mine = await listSiteHostnames(db, clientId);
  if (mine === null) return { ok: false, message: GENERIC };
  if (!mine.includes(hostname)) return { ok: false, message: 'Site não encontrado.' };
  if (mine[0] === hostname) return { ok: false, message: 'O site principal não pode ser removido.' };
  try {
    const res = await db.from('client_hostnames').delete().eq('hostname', hostname).eq('client_id', clientId);
    if (res.error) return { ok: false, message: GENERIC };
  } catch {
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}
