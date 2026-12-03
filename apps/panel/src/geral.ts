/**
 * "Configurações gerais" (/geral): o que vale para a instalação inteira, não para um cliente.
 * - Chave de IA (Anthropic), colada uma vez: vai ao cofre pela RPC e aqui aparece só a dica
 *   mascarada ("sk-…abcd"). A chave nunca volta no HTML, em log, URL ou mensagem de erro.
 * - Minha senha e Equipe (equipe.ts): pelo servidor com a service key. Senhas nunca voltam no HTML,
 *   na URL, em log ou em mensagem; os campos de senha sempre voltam vazios.
 */
import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { html, raw } from 'hono/html';
import type { CheckResult } from '@tk/admin';
import type { Deps, Env } from './deps';
import type { Member, TeamPort } from './equipe';
import { RateLimiter } from './ratelimit';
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

// ---------- Minha senha e Equipe ----------

export const MIN_PASSWORD = 8;
/** O Supabase Auth não aceita senha com mais de 72 caracteres. */
export const MAX_NEW_PASSWORD = 72;
const MAX_PASSWORD_FIELD = 1024;
const MAX_EMAIL = 254;
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MSG = {
  senhaOk: 'Senha trocada.',
  senhaAtual: 'A senha atual não confere.',
  senhaDiferentes: 'As duas senhas novas não são iguais.',
  senhaCurta: `A senha nova precisa ter pelo menos ${MIN_PASSWORD} caracteres.`,
  senhaLonga: `Use no máximo ${MAX_NEW_PASSWORD} caracteres na senha.`,
  senhaMesma: 'A senha nova precisa ser diferente da atual.',
  senhaFraca: 'A senha foi recusada por ser fraca. Use uma senha mais longa, com letras, números e símbolos.',
  senhaFalhou: 'Não foi possível trocar a senha agora. Nada foi alterado. Tente de novo em instantes.',
  muitas: 'Muitas tentativas, aguarde alguns minutos.',
  membroCriado: 'Membro adicionado. Passe a senha para a pessoa por um canal seguro; ela pode trocar em Minha senha.',
  membroExistia: 'Esse e-mail já tinha conta. Ele virou membro e continua com a senha que já usava (a senha digitada não foi usada).',
  membroJa: 'Esse e-mail já é membro.',
  membroRemovido: 'Membro removido. Ele perde o acesso ao painel.',
  emailInvalido: 'Digite um e-mail válido.',
  senhaInicialCurta: `A senha inicial precisa ter pelo menos ${MIN_PASSWORD} caracteres.`,
  addFalhou: 'Não foi possível adicionar agora. Tente de novo em instantes.',
  siMesmo: 'Você não pode remover a si mesmo.',
  ultimo: 'Não dá para remover o último membro: o painel ficaria sem ninguém.',
  naoMembro: 'Essa pessoa não é mais membro.',
  removerFalhou: 'Não foi possível remover agora. Tente de novo em instantes.',
  grandeDemais: 'O formulário veio grande demais. Confira os campos.',
} as const;

/** Mensagens de sucesso pela URL (?ok=...): nunca levam e-mail nem senha. */
const TEAM_OK: Record<string, { block: 'senha' | 'equipe'; flash: Flash }> = {
  senha: { block: 'senha', flash: { kind: 'ok', text: MSG.senhaOk } },
  'membro-criado': { block: 'equipe', flash: { kind: 'ok', text: MSG.membroCriado } },
  'membro-existia': { block: 'equipe', flash: { kind: 'ok', text: MSG.membroExistia } },
  'membro-ja': { block: 'equipe', flash: { kind: 'warn', text: MSG.membroJa } },
  'membro-removido': { block: 'equipe', flash: { kind: 'ok', text: MSG.membroRemovido } },
};

export const CLOUDFLARE_NOTE = 'A conta da Cloudflare é ligada na instalação (pnpm instalar). O painel não precisa da senha nem de chave da Cloudflare para funcionar.';

export type TeamView = {
  members: Member[];
  me: string;
  senha?: Flash;
  equipe?: Flash;
  /** E-mail digitado no "Adicionar membro" (volta escapado quando há erro; a senha nunca volta). */
  addEmail?: string;
  addOpen?: boolean;
};

function senhaBlock(t: TeamView): H {
  return html`<section class="pcard geral" id="minha-senha" aria-labelledby="minha-senha-h">
  <h2 id="minha-senha-h">Minha senha</h2>
  <form method="post" action="/geral/senha" class="pform">
    ${banner(t.senha ?? null)}
    <label class="field"><span class="lbl">Senha atual</span>
      <input class="input" type="password" name="current" autocomplete="current-password" maxlength="${MAX_PASSWORD_FIELD}" required>
    </label>
    <label class="field"><span class="lbl">Senha nova</span>
      <input class="input" type="password" name="new" autocomplete="new-password" minlength="${MIN_PASSWORD}" maxlength="${MAX_NEW_PASSWORD}" required>
      <span class="help">Pelo menos ${MIN_PASSWORD} caracteres. Ao trocar, as suas outras sessões (outros computadores e celulares) são encerradas.</span>
    </label>
    <label class="field"><span class="lbl">Repita a senha nova</span>
      <input class="input" type="password" name="confirm" autocomplete="new-password" minlength="${MIN_PASSWORD}" maxlength="${MAX_NEW_PASSWORD}" required>
    </label>
    <div class="actions"><button class="btn">Trocar senha</button></div>
  </form>
</section>`;
}

function memberRow(m: Member, me: string, alone: boolean): H {
  const mine = m.userId === me;
  const email = m.email || '(sem e-mail)';
  return html`<li class="membro">
  <span class="membro-email">${email}${mine ? html` <span class="ia-tag cinza">você</span>` : ''}</span>
  ${mine || alone
    ? ''
    : html`<details class="remover"><summary>Remover</summary><p>Remover ${email}? A pessoa perde o acesso ao painel. A conta dela não é apagada.</p>
    <form method="post" action="/geral/equipe/remover"><input type="hidden" name="id" value="${m.userId}"><button class="btn btn-danger">Sim, remover</button></form></details>`}
</li>`;
}

function equipeBlock(t: TeamView): H {
  return html`<section class="pcard geral" id="equipe" aria-labelledby="equipe-h">
  <h2 id="equipe-h">Equipe</h2>
  <p class="ajuda" style="margin-top:4px">Todo membro vê e edita todos os clientes.</p>
  ${t.equipe ? html`<div class="presult">${banner(t.equipe)}</div>` : ''}
  <ul class="membros">${t.members.map((m) => memberRow(m, t.me, t.members.length <= 1))}</ul>
  <details class="add-membro"${t.addOpen ? raw(' open') : ''}>
    <summary class="btn btn-quiet">+ Adicionar membro</summary>
    <form method="post" action="/geral/equipe" class="pform">
      <label class="field"><span class="lbl">E-mail</span>
        <input class="input" type="email" name="email" autocomplete="off" maxlength="${MAX_EMAIL}" required value="${t.addEmail ?? ''}">
      </label>
      <label class="field"><span class="lbl">Senha inicial</span>
        <input class="input" type="password" name="password" autocomplete="new-password" minlength="${MIN_PASSWORD}" maxlength="${MAX_NEW_PASSWORD}" required>
        <span class="help">Pelo menos ${MIN_PASSWORD} caracteres. Passe a senha para a pessoa por um canal seguro; ela pode trocar em Minha senha.</span>
      </label>
      <p class="ajuda">Se o e-mail já tiver conta, ele só vira membro e continua com a senha que já usa.</p>
      <div class="actions"><button class="btn">Adicionar</button></div>
    </form>
  </details>
</section>`;
}

export function geralPage(
  nav: NavCtx,
  o: { hint: string | null; flash?: Flash; error?: string; result?: CheckResult; team?: TeamView | null },
): H {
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
</section>
${o.team ? senhaBlock(o.team) : ''}
${o.team ? equipeBlock(o.team) : ''}
<p class="ajuda cloudflare-nota">${CLOUDFLARE_NOTE}</p>`,
  );
}

export type GeralHelpers = {
  loadNav: (c: C, at: NavCtx['at']) => Promise<{ nav: NavCtx }>;
  now: () => number;
  /** Id do membro logado nesta requisição. */
  userId: (c: C) => string;
  tokenKey: (token: string) => Promise<string>;
  /** Tira do cache de sessão as entradas do usuário (menos a chave `exceptKey`). */
  forgetUser: (userId: string, exceptKey?: string) => void;
};

type TeamExtra = Omit<TeamView, 'members' | 'me'>;

export function mountGeral(app: Hono<AppEnv>, h: GeralHelpers): void {
  const port = (c: C): AiPort => {
    const ai = c.var.deps.ai;
    if (!ai) throw new Error('ai_port_missing');
    return ai;
  };
  const team = (c: C): TeamPort | undefined => c.var.deps.team;
  const show = async (
    c: C,
    o: { flash?: Flash; error?: string; result?: CheckResult; team?: TeamExtra },
    status: 200 | 403 | 413 | 422 | 429 = 200,
  ) => {
    const t = team(c);
    const [{ nav }, hint, members] = await Promise.all([h.loadNav(c, { page: 'geral' }), port(c).keyHint(), t ? t.listMembers() : null]);
    const view: TeamView | null = members ? { members, me: h.userId(c), ...o.team } : null;
    return c.html(geralPage(nav, { hint, flash: o.flash, error: o.error, result: o.result, team: view }), status);
  };

  const limit = bodyLimit({ maxSize: MAX_BODY, onError: (c) => show(c as C, { error: 'A chave é longa demais. Copie de novo.' }, 413) });

  app.get('/geral', (c) => {
    const key = c.req.query('ok') ?? '';
    const msg = OK[key];
    const tm = TEAM_OK[key];
    if (tm) return show(c, { team: { [tm.block]: tm.flash } });
    return show(c, msg ? { flash: { kind: key.endsWith('-dica') ? 'warn' : 'ok', text: msg } } : {});
  });

  // ---------- Minha senha ----------

  const passwordLimiter = new RateLimiter(5, 10 * 60_000, 10_000); // igual ao do login, por isolate
  const teamLimit = (block: 'senha' | 'equipe') =>
    bodyLimit({
      maxSize: MAX_BODY,
      onError: (c) => show(c as C, { team: block === 'senha' ? { senha: { kind: 'error', text: MSG.grandeDemais } } : { equipe: { kind: 'error', text: MSG.grandeDemais }, addOpen: true } }, 413),
    });
  const field = (body: Record<string, unknown>, k: string) => (typeof body[k] === 'string' ? (body[k] as string) : '');
  const senhaErr = (c: C, text: string, status: 422 | 429 = 422) => show(c, { team: { senha: { kind: 'error', text } } }, status);

  app.post('/geral/senha', teamLimit('senha'), async (c) => {
    const t = team(c);
    if (!t) return c.notFound();
    const userId = h.userId(c);
    const body = await c.req.parseBody();
    const current = field(body, 'current');
    const next = field(body, 'new');
    const confirm = field(body, 'confirm');
    const ip = c.req.header('cf-connecting-ip') ?? 'sem-ip';
    if (!passwordLimiter.hit([`ip:${ip}`, `senha:${userId}`], h.now())) return senhaErr(c, MSG.muitas, 429);
    if (current === '' || current.length > MAX_PASSWORD_FIELD) return senhaErr(c, MSG.senhaAtual);
    if (next.length < MIN_PASSWORD) return senhaErr(c, MSG.senhaCurta);
    if (next.length > MAX_NEW_PASSWORD) return senhaErr(c, MSG.senhaLonga);
    if (next !== confirm) return senhaErr(c, MSG.senhaDiferentes);
    if (!(await t.checkPassword(c.var.email, current))) return senhaErr(c, MSG.senhaAtual);
    if (next === current) return senhaErr(c, MSG.senhaMesma);
    const r = await t.setPassword(userId, next, c.var.accessToken);
    if (r === 'senha-fraca') return senhaErr(c, MSG.senhaFraca);
    if (r === 'mesma') return senhaErr(c, MSG.senhaMesma);
    if (r !== 'ok') return senhaErr(c, MSG.senhaFalhou);
    passwordLimiter.reset(`senha:${userId}`);
    // As outras sessões já foram encerradas no Supabase; as que estão no cache deste isolate saem agora.
    h.forgetUser(userId, await h.tokenKey(c.var.accessToken));
    return c.redirect('/geral?ok=senha#minha-senha', 302);
  });

  // ---------- Equipe ----------

  app.post('/geral/equipe', teamLimit('equipe'), async (c) => {
    const t = team(c);
    if (!t) return c.notFound();
    const body = await c.req.parseBody();
    const rawEmail = field(body, 'email');
    const email = rawEmail.length > MAX_EMAIL ? '' : rawEmail.trim().toLowerCase();
    const password = field(body, 'password');
    const err = (text: string, status: 422 = 422) =>
      show(c, { team: { equipe: { kind: 'error', text }, addOpen: true, addEmail: email.slice(0, MAX_EMAIL) } }, status);
    if (!EMAIL_RE.test(email)) return err(MSG.emailInvalido);
    if (password.length < MIN_PASSWORD) return err(MSG.senhaInicialCurta);
    if (password.length > MAX_NEW_PASSWORD) return err(MSG.senhaLonga);
    const r = await t.addMember(email, password);
    if (r === 'senha-fraca') return err(MSG.senhaFraca);
    if (r === 'falhou') return err(MSG.addFalhou);
    const ok = r === 'criado' ? 'membro-criado' : r === 'ja-existia' ? 'membro-existia' : 'membro-ja';
    return c.redirect(`/geral?ok=${ok}#equipe`, 302);
  });

  app.post('/geral/equipe/remover', teamLimit('equipe'), async (c) => {
    const t = team(c);
    if (!t) return c.notFound();
    const body = await c.req.parseBody();
    const id = field(body, 'id');
    const err = (text: string, status: 403 | 422 = 422) => show(c, { team: { equipe: { kind: 'error', text } } }, status);
    if (!UUID_RE.test(id)) return err(MSG.naoMembro);
    if (id.toLowerCase() === h.userId(c).toLowerCase()) return err(MSG.siMesmo, 403);
    const r = await t.removeMember(id.toLowerCase());
    if (r === 'nao-membro') return err(MSG.naoMembro);
    if (r === 'ultimo') return err(MSG.ultimo);
    if (r !== 'ok') return err(MSG.removerFalhou);
    // Fora do app_members: a próxima validação (até 30 s, o tempo do cache) já recusa e encerra a sessão.
    h.forgetUser(id.toLowerCase());
    return c.redirect('/geral?ok=membro-removido#equipe', 302);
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

