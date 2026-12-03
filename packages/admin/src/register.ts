import { publishedConfigSchema } from '@tk/core';
import { buildInitialConfig, maskToken, slugify, type SeedInput } from './validate';

export type DbResult = PromiseLike<{ data?: unknown; error: { message: string } | null }>;

/** Subconjunto do cliente do Supabase usado aqui; permite um banco falso nos testes. */
export interface SeedDb {
  from(table: string): {
    insert(row: Record<string, unknown>): DbResult;
    update(row: Record<string, unknown>): { eq(column: string, value: unknown): DbResult };
    delete(): { eq(column: string, value: unknown): DbResult };
  };
  rpc(fn: string, args: Record<string, unknown>): DbResult;
}

export type RegisterResult = { ok: true; clientId: string } | { ok: false; message: string };

/**
 * Grava cliente, hostname, destino Meta e segredo (Vault via RPC; só se vier o Pixel) e a versão 1 publicada.
 * Se qualquer passo falhar, apaga o cliente (a cascata limpa o resto e o gatilho de `destinations`
 * remove o segredo do Vault). A mensagem de erro nunca carrega o token nem o texto do banco.
 */
export async function registerClient(
  db: SeedDb,
  input: SeedInput,
  newId: () => string = () => crypto.randomUUID(),
  now: () => Date = () => new Date(),
): Promise<RegisterResult> {
  const clientId = newId();
  const destinationId = newId();
  const config = buildInitialConfig({
    clientId,
    pixelId: input.pixelId || undefined,
    ddi: input.ddi,
    leadFormSelector: input.leadFormSelector,
    leadPageContains: input.leadPageContains,
  });
  publishedConfigSchema.parse(config);

  // Meta é opcional, mas sempre em par: Pixel sem token (ou o contrário) não é gravado.
  const pixelId = input.pixelId ?? '';
  const token = input.token ?? '';
  if (!pixelId !== !token || (!pixelId && input.testEventCode)) {
    return { ok: false, message: 'Preencha o ID do Pixel e o token juntos, ou deixe os dois em branco.' };
  }

  const steps: Array<[string, () => DbResult]> = [
    ['cadastrar o cliente', () => db.from('clients').insert({ id: clientId, name: input.name, slug: slugify(input.name), default_ddi: input.ddi })],
    ['cadastrar o hostname', () => db.from('client_hostnames').insert({ hostname: input.hostname, client_id: clientId, mode: input.mode, allowed_origins: input.allowedOrigins })],
  ];
  if (pixelId) {
    const publicConfig: Record<string, unknown> = { pixel_id: pixelId, token_hint: maskToken(token), token_saved_at: now().toISOString() };
    if (input.testEventCode) publicConfig.test_event_code = input.testEventCode;
    steps.push(
      ['cadastrar o destino Meta', () => db.from('destinations').insert({ id: destinationId, client_id: clientId, kind: 'meta', label: 'Meta', public_config: publicConfig, enabled: true })],
      ['guardar o token no Vault', () => db.rpc('tk_set_destination_secret', { p_destination_id: destinationId, p_secret: token })],
    );
  }
  steps.push(
    ['gravar a configuração versão 1', () => db.from('config_versions').insert({ client_id: clientId, version: 1, config })],
    ['publicar a versão 1', () => db.from('clients').update({ published_version: 1 }).eq('id', clientId)],
  );

  for (const [i, [label, run]] of steps.entries()) {
    let failed = false;
    try {
      failed = (await run()).error !== null;
    } catch {
      failed = true;
    }
    if (!failed) continue;
    let cleaned = i === 0; // se o próprio cliente não foi criado, não há o que desfazer
    if (i > 0) {
      try {
        cleaned = (await db.from('clients').delete().eq('id', clientId)).error === null;
      } catch {
        cleaned = false;
      }
    }
    return {
      ok: false,
      message:
        `Falha ao ${label} do traqueamento. ` +
        (cleaned
          ? 'Nada foi mantido: o cadastro foi desfeito.'
          : `Atenção: não foi possível desfazer o cadastro; apague o cliente ${clientId} manualmente.`),
    };
  }
  return { ok: true, clientId };
}
