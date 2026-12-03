/**
 * "Configurações gerais" (/geral): o que vale para a instalação inteira, não para um cliente.
 * Hoje só a chave de IA (Anthropic), colada uma vez: vai ao cofre pela RPC e aqui aparece só a dica
 * mascarada ("sk-…abcd"). A chave nunca volta no HTML, em log, URL ou mensagem de erro.
 */
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html } from 'hono/html';
import type { CheckResult } from '@tk/admin';
import type { Deps, Env } from './deps';
import { testAiKey, validateAiKey, VAULT_READ_FAIL, type AiPort } from './ia';
import { banner, shell, whereToFind, type Flash, type NavCtx } from './views';

type H = ReturnType<typeof html>;
type AppEnv = { Bindings: Env; Variables: { deps: Deps; accessToken: string; email: string } };
type C = Context<AppEnv>;

const MAX_KEY_FIELD = 4096;
/** Corpo dos POST desta página (a chave tem ~110 caracteres): contado no fluxo. */
const MAX_BODY = 8 * 1024;
const SAVE_FAIL = 'Não foi possível guardar a chave no cofre. Nada foi alterado.';
const OK: Record<string, string> = {
  salva: 'Chave salva. O botão "Configurar com IA" da tela Eventos já pode ser usado.',
  removida: 'Chave removida.',
  'salva-dica': 'A chave foi salva, mas a tela pode mostrar a dica antiga.',
  'removida-dica': 'A chave foi removida, mas a tela pode mostrar a dica antiga.',
};

export function geralPage(nav: NavCtx, o: { hint: string | null; flash?: Flash; error?: string; result?: CheckResult }): H {
  return shell(
    'Configurações gerais',
    nav,
    html`<h1 class="h-page">Configurações gerais</h1>
<p class="lead" style="margin-top:6px">Valem para todos os clientes.</p>
${banner(o.flash ?? null)}
<section class="pcard geral" aria-labelledby="chave-ia">
  <h2 id="chave-ia">Chave de IA</h2>
  <p class="ajuda" style="margin-top:4px">Usada pelo botão "Configurar com IA" da tela Eventos para ler uma página e sugerir os eventos. O uso é cobrado na sua conta da Anthropic.</p>
  ${o.result ? html`<div class="presult">${banner({ kind: o.result.ok ? 'ok' : 'error', text: o.result.message })}</div>` : ''}
  ${o.hint
    ? html`<p class="chave-salva">Chave salva: <code>${o.hint}</code></p>
<div class="actions" style="margin-top:10px">
  <form method="post" action="/geral/chave/testar"><button class="btn-mini">Testar chave</button></form>
  <form method="post" action="/geral/chave/remover"><button class="btn-mini bad-text">Remover chave</button></form>
</div>`
    : ''}
  <form method="post" action="/geral/chave" class="pform">
    ${banner(o.error ? { kind: 'error', text: o.error } : null)}
    <label class="field"><span class="lbl">Chave de API da Anthropic</span>
      <input class="input mono" type="password" name="key" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="400" required placeholder="${o.hint ? 'Cole uma chave nova para trocar' : 'sk-ant-...'}">
      <span class="help">Fica guardada no cofre. Depois de salva, só aparecem o início e os 4 últimos caracteres.</span>
    </label>
    ${whereToFind([
      html`Entre no <b>console da Anthropic</b> (console.anthropic.com) e abra <b>API Keys</b>.`,
      html`Clique em <b>Create Key</b>, dê um nome (ex.: Painel) e copie a chave (começa com <code>sk-ant-</code>).`,
      html`Em <b>Billing</b>, adicione crédito: sem crédito a chave não funciona.`,
    ])}
    <div class="actions"><button class="btn">Salvar</button></div>
  </form>
</section>`,
  );
}

export type GeralHelpers = { loadNav: (c: C, at: NavCtx['at']) => Promise<{ nav: NavCtx }> };

export function mountGeral(app: Hono<AppEnv>, h: GeralHelpers): void {
  const port = (c: C): AiPort => {
    const ai = c.var.deps.ai;
    if (!ai) throw new Error('ai_port_missing');
    return ai;
  };
  const show = async (c: C, o: { flash?: Flash; error?: string; result?: CheckResult }, status: 200 | 413 | 422 = 200) => {
    const [{ nav }, hint] = await Promise.all([h.loadNav(c, { page: 'geral' }), port(c).keyHint()]);
    return c.html(geralPage(nav, { hint, ...o }), status);
  };

  const limit = bodyLimit({ maxSize: MAX_BODY, onError: (c) => show(c as C, { error: 'A chave é longa demais. Copie de novo.' }, 413) });

  app.get('/geral', (c) => {
    const key = c.req.query('ok') ?? '';
    const msg = OK[key];
    return show(c, msg ? { flash: { kind: key.endsWith('-dica') ? 'warn' : 'ok', text: msg } } : {});
  });

  app.post('/geral/chave', limit, async (c) => {
    const body = await c.req.parseBody();
    const raw = typeof body.key === 'string' ? body.key : '';
    const key = raw.length > MAX_KEY_FIELD ? '' : raw.trim();
    const err = raw.length > MAX_KEY_FIELD ? 'A chave é longa demais. Copie de novo.' : validateAiKey(key);
    if (err) return show(c, { error: err }, 422);
    const saved = await port(c).saveKey(key);
    if (saved === 'falhou') return show(c, { error: SAVE_FAIL }, 422);
    return c.redirect(saved === 'ok' ? '/geral?ok=salva' : '/geral?ok=salva-dica', 302);
  });

  app.post('/geral/chave/testar', limit, async (c) => {
    const ai = port(c);
    let key: string | null;
    try {
      key = await ai.readKey();
    } catch {
      return show(c, { result: { ok: false, message: VAULT_READ_FAIL } });
    }
    const result: CheckResult = key ? await testAiKey(ai.fetch, key) : { ok: false, message: 'Salve a chave antes de testar.' };
    return show(c, { result });
  });

  app.post('/geral/chave/remover', limit, async (c) => {
    const removed = await port(c).removeKey();
    if (removed === 'falhou') return show(c, { error: 'Não foi possível remover a chave agora. Tente de novo em instantes.' }, 422);
    return c.redirect(removed === 'ok' ? '/geral?ok=removida' : '/geral?ok=removida-dica', 302);
  });
}

