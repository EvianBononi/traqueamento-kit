import { describe, expect, it } from 'vitest';
import { addSite, cancelSwap, finishSwap, listSiteHostnames, MAX_SITES, removeSite, siteMode, startSwap, SWAP_GONE } from './index';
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

  it('remover: conferência e delete juntos no banco (tk_remove_site), pelo par (cliente, hostname)', async () => {
    for (const [answer, expected] of [
      ['ok', { ok: true }],
      ['principal', { ok: false, message: 'O site principal não pode ser removido.' }],
      ['nao_encontrado', { ok: false, message: 'Site não encontrado.' }],
      [null, { ok: false, message: 'Não foi possível salvar agora. Tente de novo em instantes.' }],
    ] as const) {
      const { db, calls } = memDb(tables(), undefined, { tk_remove_site: answer });
      expect(await removeSite(db, A, 't.segundo.com.br')).toEqual(expected);
      expect(calls).toEqual([{ op: 'rpc', fn: 'tk_remove_site', args: { p_client_id: A, p_hostname: 't.segundo.com.br' } }]);
    }
  });

  it('falha do banco: mensagem genérica, nada gravado', async () => {
    const { db, tables: t } = memDb(tables(), 'insert:client_hostnames');
    const r = await addSite(db, { clientId: A, hostname: 't.novo.com', mode: 'completo', allowedOrigins: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain('SEGREDO');
    expect(t.client_hostnames).toHaveLength(3);
  });

});

describe('trocar endereço de traqueamento', () => {
  const swapTables = (): Record<string, Row[]> => ({
    client_hostnames: [
      { hostname: 't-cli.gestor.com.br', client_id: A, mode: 'sem_dns', allowed_origins: ['https://cli.com.br', 'https://www.cli.com.br'], replaces: null, created_at: '2026-11-18T10:00:00Z' },
      { hostname: 't.segundo.com', client_id: A, mode: 'completo', allowed_origins: ['https://segundo.com'], replaces: null, created_at: '2026-11-20T10:00:00Z' },
      { hostname: 't.outro.com', client_id: B, mode: 'completo', allowed_origins: ['https://outro.com'], replaces: null, created_at: '2026-11-18T09:00:00Z' },
    ],
  });

  it('cria a linha nova com o modo dado, as MESMAS origens e a ligação com a antiga; a antiga fica', async () => {
    const { db, tables: t } = memDb(swapTables());
    expect(await startSwap(db, { clientId: A, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' })).toEqual({ ok: true });
    expect(t.client_hostnames?.find((r) => r.hostname === 't.cli.com.br')).toEqual({
      hostname: 't.cli.com.br',
      client_id: A,
      mode: 'completo',
      allowed_origins: ['https://cli.com.br', 'https://www.cli.com.br'],
      replaces: 't-cli.gestor.com.br',
    });
    expect(t.client_hostnames?.some((r) => r.hostname === 't-cli.gestor.com.br')).toBe(true);
  });

  it('recusa: site de outro cliente, troca já pendente, a partir do endereço novo, endereço igual, em uso, limite', async () => {
    const { db, tables: t } = memDb(swapTables());
    const swap = (from: string, hostname: string) => startSwap(db, { clientId: A, from, hostname, mode: 'completo' });
    expect(await swap('t.outro.com', 't.novo.com')).toEqual({ ok: false, message: 'Site não encontrado.' });
    expect(await swap('t.segundo.com', 't.segundo.com')).toEqual({ ok: false, message: 'O endereço novo é igual ao atual.' });
    expect(await swap('t.segundo.com', 't.outro.com')).toEqual({ ok: false, message: 'O domínio t.outro.com já está em uso.' });
    expect(await swap('t-cli.gestor.com.br', 't.cli.com.br')).toEqual({ ok: true });
    expect(await swap('t-cli.gestor.com.br', 't2.cli.com.br')).toEqual({ ok: false, message: 'Este site já tem uma troca de endereço pendente.' });
    expect(await swap('t.cli.com.br', 't3.cli.com.br')).toEqual({
      ok: false,
      message: 'Este endereço já é o novo de uma troca. Conclua ou cancele essa troca antes.',
    });
    expect(t.client_hostnames).toHaveLength(4);
    const full: Row[] = Array.from({ length: MAX_SITES }, (_, i) => ({ hostname: `t.s${i}.com`, client_id: A, mode: 'completo', allowed_origins: [] }));
    const { db: db2 } = memDb({ client_hostnames: full });
    expect((await startSwap(db2, { clientId: A, from: 't.s1.com', hostname: 't.novo.com', mode: 'completo' })).ok).toBe(false);
  });

  it('cancelar: apaga só a linha nova, pelo cliente e pela ligação', async () => {
    const { db, tables: t, calls } = memDb(swapTables());
    await startSwap(db, { clientId: A, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' });
    expect(await cancelSwap(db, B, 't-cli.gestor.com.br')).toEqual({ ok: false, message: SWAP_GONE });
    expect(await cancelSwap(db, A, 't.segundo.com')).toEqual({ ok: false, message: SWAP_GONE });
    expect(await cancelSwap(db, A, 't-cli.gestor.com.br')).toEqual({ ok: true });
    expect(calls.filter((c) => c.op === 'delete').map((c) => c.filters)).toEqual([
      [['hostname', 't.cli.com.br'], ['client_id', A], ['replaces', 't-cli.gestor.com.br']],
    ]);
    expect(t.client_hostnames?.map((r) => r.hostname).sort()).toEqual(['t-cli.gestor.com.br', 't.outro.com', 't.segundo.com']);
  });

  it('remover endereço antigo: só com a troca criada; o delete é atômico no banco (tk_finish_site_swap)', async () => {
    const { db, calls } = memDb(swapTables(), undefined, { tk_finish_site_swap: true });
    expect(await finishSwap(db, A, 't-cli.gestor.com.br')).toEqual({ ok: false, message: SWAP_GONE });
    expect(await finishSwap(db, A, 't.outro.com')).toEqual({ ok: false, message: 'Site não encontrado.' });
    await startSwap(db, { clientId: A, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' });
    expect(await finishSwap(db, B, 't-cli.gestor.com.br')).toEqual({ ok: false, message: 'Site não encontrado.' });
    expect(calls.filter((c) => c.op === 'rpc')).toEqual([]);
    expect(await finishSwap(db, A, 't-cli.gestor.com.br')).toEqual({ ok: true });
    expect(calls.filter((c) => c.op === 'rpc')).toEqual([{ op: 'rpc', fn: 'tk_finish_site_swap', args: { p_client_id: A, p_hostname: 't-cli.gestor.com.br' } }]);
    expect(calls.some((c) => c.op === 'delete')).toBe(false); // nada de delete fora da função
  });

  it('duas abas: a troca foi cancelada na outra antes de concluir: o banco não apaga e a tela pede para recarregar', async () => {
    const { db, tables: t } = memDb(swapTables(), undefined, { tk_finish_site_swap: false });
    await startSwap(db, { clientId: A, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' });
    expect(await finishSwap(db, A, 't-cli.gestor.com.br')).toEqual({ ok: false, message: SWAP_GONE });
    expect(t.client_hostnames?.some((r) => r.hostname === 't-cli.gestor.com.br')).toBe(true);
  });

  it('duas abas: a troca foi concluída na outra antes de cancelar: a linha nova fica e a tela pede para recarregar', async () => {
    const { db, tables: t } = memDb(swapTables());
    await startSwap(db, { clientId: A, from: 't-cli.gestor.com.br', hostname: 't.cli.com.br', mode: 'completo' });
    const ticket = await cancelSwap(db, A, 'nada'); // sem troca: nada
    expect(ticket).toEqual({ ok: false, message: SWAP_GONE });
    // Simula a outra aba: conclui (apaga o antigo e limpa replaces) entre a leitura e o delete do cancelar.
    const row = t.client_hostnames?.find((r) => r.hostname === 't.cli.com.br');
    const realFrom = db.from.bind(db);
    let raced = false;
    db.from = (table) => {
      const q = realFrom(table);
      const del = q.delete.bind(q);
      q.delete = () => {
        if (!raced && row) {
          raced = true;
          row.replaces = null;
          t.client_hostnames = (t.client_hostnames ?? []).filter((r) => r.hostname !== 't-cli.gestor.com.br');
        }
        return del();
      };
      return q;
    };
    expect(await cancelSwap(db, A, 't-cli.gestor.com.br')).toEqual({ ok: false, message: SWAP_GONE });
    expect(t.client_hostnames?.filter((r) => r.client_id === A).map((r) => r.hostname).sort()).toEqual(['t.cli.com.br', 't.segundo.com']);
  });

  it('falha do banco: mensagem genérica', async () => {
    const { db } = memDb(swapTables(), 'insert:client_hostnames');
    const r = await startSwap(db, { clientId: A, from: 't.segundo.com', hostname: 't2.segundo.com', mode: 'completo' });
    expect(r).toEqual({ ok: false, message: 'Não foi possível salvar agora. Tente de novo em instantes.' });
  });

  it('endereço automático: adicionar e trocar nos dois sentidos (automático ↔ Completo)', async () => {
    const { db, tables: t } = memDb(tables());
    expect(await addSite(db, { clientId: A, hostname: 'abc123def456@auto', mode: 'sem_dns', allowedOrigins: ['https://auto.com'] })).toEqual({ ok: true });
    expect(await addSite(db, { clientId: A, hostname: 'zzz999yyy888@auto', mode: 'sem_dns', allowedOrigins: ['https://auto2.com'] })).toEqual({ ok: true });
    // automático -> Completo
    expect(await startSwap(db, { clientId: A, from: 'abc123def456@auto', hostname: 't.auto.com', mode: 'completo' })).toEqual({ ok: true });
    expect(t.client_hostnames?.find((r) => r.hostname === 't.auto.com')).toMatchObject({ mode: 'completo', allowed_origins: ['https://auto.com'], replaces: 'abc123def456@auto' });
    // Completo -> automático
    expect(await startSwap(db, { clientId: A, from: 't.segundo.com.br', hostname: 'kkk111kkk222@auto', mode: 'sem_dns' })).toEqual({ ok: true });
    expect(t.client_hostnames?.find((r) => r.hostname === 'kkk111kkk222@auto')).toMatchObject({ mode: 'sem_dns', allowed_origins: ['https://segundo.com.br'], replaces: 't.segundo.com.br' });
  });
});
