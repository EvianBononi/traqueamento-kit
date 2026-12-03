/**
 * "Testar conexão" do painel: consultas simples às plataformas com o segredo guardado.
 * O `fetch` é injetado (testes sem rede). As mensagens nunca carregam o segredo nem o corpo da resposta.
 */
export type CheckResult = { ok: boolean; message: string };

/** Mesma versão do Graph usada pelo conector da Meta. */
const META_GRAPH_VERSION = 'v24.0';
const TIMEOUT_MS = 8000;

async function get(fetchFn: typeof fetch, url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return null;
  }
}

async function json(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const v: unknown = await res.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** GET /<pixel_id>?fields=id,name com o token da API de Conversões (Authorization: Bearer). */
export async function testMetaConnection(fetchFn: typeof fetch, input: { pixelId: string; token: string }): Promise<CheckResult> {
  const url = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(input.pixelId)}`);
  url.searchParams.set('fields', 'id,name');
  // Token no cabeçalho, nunca na URL (URLs vão parar em logs).
  const res = await get(fetchFn, url.toString(), { headers: { authorization: `Bearer ${input.token}` } });
  if (!res) return { ok: false, message: 'Não foi possível falar com a Meta agora. Tente de novo em instantes.' };
  const body = await json(res);
  if (res.ok && body && String(body.id) === input.pixelId) {
    const name = typeof body.name === 'string' && body.name !== '' ? `“${body.name.slice(0, 80)}”` : input.pixelId;
    return { ok: true, message: `Conexão com a Meta OK: Pixel ${name} encontrado.` };
  }
  const code = body && typeof body.error === 'object' && body.error ? (body.error as Record<string, unknown>).code : undefined;
  if (code === 190) return { ok: false, message: 'A Meta recusou o token. Gere um novo token e salve de novo.' };
  return {
    ok: false,
    message: 'A Meta não encontrou este Pixel com este token. Confira o ID do Pixel e se o token foi gerado nesse mesmo conjunto de dados.',
  };
}

/**
 * Valida no servidor de debug do Measurement Protocol (não grava nada no GA4).
 * O Google só confere o formato do envio e o ID; um segredo errado não dá erro aqui.
 */
export async function testGa4Connection(fetchFn: typeof fetch, input: { measurementId: string; apiSecret: string }): Promise<CheckResult> {
  const url = new URL('https://www.google-analytics.com/debug/mp/collect');
  url.searchParams.set('measurement_id', input.measurementId);
  url.searchParams.set('api_secret', input.apiSecret);
  const body = JSON.stringify({
    client_id: '1234567890.1234567890',
    events: [{ name: 'tk_teste_conexao', params: { engagement_time_msec: 1, debug_mode: true } }],
  });
  const res = await get(fetchFn, url.toString(), { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  if (!res) return { ok: false, message: 'Não foi possível falar com o Google agora. Tente de novo em instantes.' };
  const out = res.ok ? await json(res) : null;
  if (!out) return { ok: false, message: 'O Google não respondeu como esperado. Tente de novo em instantes.' };
  const msgs = Array.isArray(out.validationMessages) ? out.validationMessages : [];
  if (msgs.length > 0) return { ok: false, message: 'O Google recusou o envio de teste. Confira o ID de métricas (G-…) e o segredo.' };
  return {
    ok: true,
    message: 'Formato aceito pelo Google. A chave secreta só é conferida no envio real: confira a compra no DebugView/Tempo real.',
  };
}
