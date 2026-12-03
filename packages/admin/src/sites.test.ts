import { describe, expect, it } from 'vitest';
import { addSite, listSiteHostnames, MAX_SITES, removeSite, siteMode } from './index';
import { memDb, type Row } from './memdb.testutil';

const A = 'cli-a';
const B = 'cli-b';
const tables = (): Record<string, Row[]> => ({
  client_hostnames: [
    // Inseridos fora de ordem: o principal é o mais antigo.
    { hostname: 't.segundo.com.br', client_id: A, mode: 'completo', allowed_origins: ['https://segundo.com.br'], created_at: '2026-12-02T20:00:00Z' },
    { hostname: 'motor.exemplo.com.br', client_id: A, mode: 'completo', allowed_origins: ['https://exemplo.com.br'], created_at: '2026-11-18T10:00:00Z' },
    { hostname: 't.outro.com', client_id: B, mode: 'completo', allowed_origins: ['https://outro.com'], created_at: '2026-11-18T09:00:00Z' },
  ],
});

describe('sites do cliente', () => {
  it('modo: mesmo domínio do site = completo; outro domínio = sem_dns', () => {
    expect(siteMode('segundo.com.br', 't.segundo.com.br')).toBe('completo');
    expect(siteMode('cliente.com.br', 'track.cliente.com.br')).toBe('completo');
    expect(siteMode('segundo.com.br', 'motor.exemplo.com.br')).toBe('sem_dns');
  });

  it('principal primeiro (mais antigo), só os do cliente', async () => {
    const { db } = memDb(tables());
    expect(await listSiteHostnames(db, A)).toEqual(['motor.exemplo.com.br', 't.segundo.com.br']);
  });

  it('adicionar: grava a linha com modo e origens; hostname de qualquer cliente já em uso é recusado', async () => {
    const { db, tables: t } = memDb(tables());
    const ok = await addSite(db, { clientId: A, hostname: 't.terceiro.com', mode: 'completo', allowedOrigins: ['https://terceiro.com'] });
    expect(ok).toEqual({ ok: true });
    expect(t.client_hostnames?.find((r) => r.hostname === 't.terceiro.com')).toMatchObject({ client_id: A, mode: 'completo', allowed_origins: ['https://terceiro.com'] });
    for (const hostname of ['t.outro.com', 't.segundo.com.br']) {
      const r = await addSite(db, { clientId: A, hostname, mode: 'completo', allowedOrigins: [] });
      expect(r).toEqual({ ok: false, message: `O domínio ${hostname} já está em uso.` });
    }
    expect(t.client_hostnames?.filter((r) => r.hostname === 't.outro.com')).toEqual([expect.objectContaining({ client_id: B })]);
  });

  it(`no máximo ${MAX_SITES} sites por cliente`, async () => {
    const rows: Row[] = Array.from({ length: MAX_SITES }, (_, i) => ({ hostname: `t.s${i}.com`, client_id: A, mode: 'completo', allowed_origins: [] }));
    const { db } = memDb({ client_hostnames: rows });
    expect(await addSite(db, { clientId: A, hostname: 't.novo.com', mode: 'completo', allowedOrigins: [] })).toEqual({ ok: false, message: 'No máximo 10 sites por cliente.' });
  });

  it('remover: só site do próprio cliente e nunca o principal', async () => {
    const { db, tables: t, calls } = memDb(tables());
    expect(await removeSite(db, A, 'motor.exemplo.com.br')).toEqual({ ok: false, message: 'O site principal não pode ser removido.' });
    expect(await removeSite(db, A, 't.outro.com')).toEqual({ ok: false, message: 'Site não encontrado.' });
    expect(t.client_hostnames).toHaveLength(3);
    expect(await removeSite(db, A, 't.segundo.com.br')).toEqual({ ok: true });
    expect(t.client_hostnames?.map((r) => r.hostname).sort()).toEqual(['motor.exemplo.com.br', 't.outro.com']);
    expect(calls.find((c) => c.op === 'delete')?.filters).toEqual([['hostname', 't.segundo.com.br'], ['client_id', A]]);
  });

  it('falha do banco: mensagem genérica, nada gravado', async () => {
    const { db, tables: t } = memDb(tables(), 'insert:client_hostnames');
    const r = await addSite(db, { clientId: A, hostname: 't.novo.com', mode: 'completo', allowedOrigins: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain('SEGREDO');
    expect(t.client_hostnames).toHaveLength(3);
  });
});
