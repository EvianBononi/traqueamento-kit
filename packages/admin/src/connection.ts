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

/**
 * Só o token, com GET /me?fields=id (Authorization: Bearer). O token gerado no Gerenciador de Eventos
 * (API de Conversões) costuma não ter permissão de LER o objeto do Pixel, então ler o Pixel daria erro
 * mesmo com tudo funcionando; a confirmação do Pixel vem das entregas (`checkPlatform`).
 */
export async function testMetaConnection(fetchFn: typeof fetch, input: { token: string }): Promise<CheckResult> {
  const url = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/me`);
  url.searchParams.set('fields', 'id');
  // Token no cabeçalho, nunca na URL (URLs vão parar em logs).
  const res = await get(fetchFn, url.toString(), { headers: { authorization: `Bearer ${input.token}` } });
  const body = res ? await json(res) : null;
  if (res?.ok && body && (typeof body.id === 'string' || typeof body.id === 'number')) {
    return { ok: true, message: 'Token aceito pela Meta. A confirmação final vem quando chegar o primeiro evento: abra o site e confira em Acompanhamento.' };
  }
  const code = body && typeof body.error === 'object' && body.error ? (body.error as Record<string, unknown>).code : undefined;
  if (res && (code === 190 || res.status === 401)) return { ok: false, message: 'A Meta recusou o token. Gere um novo token e salve de novo.' };
  return { ok: false, message: 'Não foi possível confirmar agora. Abra o site e confira em Acompanhamento.' };
}

/**
 * Erro de entrega guardado (`deliveries.error_body`) em português: o que a plataforma disse e o que fazer.
 * Usado pelo Acompanhamento e pelo "Testar conexão". Mensagem original: até 200 caracteres.
 */
export function explainFailure(f: { kind: string; message: string; lastStatus: number | null }): { said: string; todo: string } {
  let msg = f.message;
  let code: number | null = null;
  try {
    const j = JSON.parse(f.message) as { error?: { message?: unknown; code?: unknown } };
    if (typeof j.error?.message === 'string') msg = j.error.message;
    if (typeof j.error?.code === 'number') code = j.error.code;
  } catch {
    const m = /"code"\s*:\s*(\d+)/.exec(f.message);
    if (m) code = Number(m[1]);
  }
  const low = f.message.toLowerCase();
  if (f.kind === 'meta') {
    if (code === 190 || low.includes('expired') || low.includes('invalid oauth')) {
      return { said: 'token expirado ou inválido', todo: 'Gere um token novo no Gerenciador de Eventos e atualize em Plataformas.' };
    }
    if (code === 200 || code === 10 || low.includes('permission')) {
      return { said: 'o token não tem permissão para este pixel', todo: 'Gere um token com acesso a este pixel e atualize em Plataformas.' };
    }
    if (low.includes('does not exist') || low.includes('invalid pixel')) {
      return { said: 'o ID do Pixel não existe ou foi digitado errado', todo: 'Confira o ID do Pixel em Plataformas.' };
    }
  }
  // GA4: só é problema de chave quando o Google recusa a credencial; o resto mostra a mensagem original.
  if (f.kind === 'ga4' && (f.lastStatus === 401 || f.lastStatus === 403 || /api[_ ]secret|unauthorized|unauthenticated|forbidden|permission/.test(low))) {
    return { said: 'a chave secreta do GA4 foi recusada', todo: 'Crie uma chave secreta nova no GA4 e atualize em Plataformas.' };
  }
  const original = msg.trim().slice(0, 200) || (f.lastStatus ? `erro ${f.lastStatus}` : 'erro sem detalhes');
  return { said: original, todo: '' };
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
