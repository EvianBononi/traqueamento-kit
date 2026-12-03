/**
 * CSS do painel, servido em /painel.css (style-src 'self'). Tudo sob `.app` para vencer o preflight
 * que o Tailwind injeta depois (mesma especificidade, mas vem depois no documento).
 *
 * Paleta: ink (barra lateral, títulos), canvas (fundo), surface (painéis), line (bordas),
 * signal (ação, item ativo). `signal-deep` é o mesmo verde-azulado mais escuro, para texto branco
 * sobre botão e links passarem no contraste AA.
 */
export const PANEL_CSS_PATH = '/painel.css';

const font = (w: number) => `@font-face {
  font-family: 'Albert Sans';
  font-style: normal;
  font-weight: ${w};
  font-display: swap;
  src: url(/vendor/fonts/albert-sans-${w}.woff2) format('woff2');
}`;

export const PANEL_CSS = `${[400, 500, 600, 700].map(font).join('\n')}

:root {
  --ink: #14213D;
  --ink-2: #1D2D4F;
  --canvas: #F5F7FB;
  --surface: #FFFFFF;
  --line: #E3E8F0;
  --signal: #0E8F7E;
  --signal-deep: #0B7568;
  --signal-soft: #E6F4F1;
  --signal-bright: #5ED1BE;
  --text: #253048;
  --muted: #5B6478;
  --sent: #15803D;
  --queued: #B45309;
  --failed: #B91C1C;
  --idle: #8A93A6;
}

.app { margin: 0; min-height: 100vh; background: var(--canvas); color: var(--text);
  font-family: 'Albert Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 15px; line-height: 1.55;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
.app *, .app *::before, .app *::after { box-sizing: border-box; }
.app h1, .app h2, .app h3 { margin: 0; color: var(--ink); font-weight: 600; letter-spacing: -0.01em; }
.app h1 { font-size: 28px; line-height: 1.2; }
.app h1.h-page { font-size: 22px; }
.app h2 { font-size: 17px; line-height: 1.35; }
.app p { margin: 0; }
.app a { color: var(--signal-deep); text-decoration: underline; text-decoration-color: rgba(11,117,104,.35); text-underline-offset: 3px; }
.app a:hover { text-decoration-color: currentColor; }
.app .code-line code, .app .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; }
.app .num { font-variant-numeric: tabular-nums; }
.app .muted { color: var(--muted); }
.app .small { font-size: 13px; }
.app .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.app :focus-visible { outline: 2px solid var(--signal); outline-offset: 2px; border-radius: 4px; }
.app svg.i { width: 18px; height: 18px; flex: none; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.app svg.i-sm { width: 16px; height: 16px; }

/* ---------- Estrutura ---------- */
.app .shell { display: grid; grid-template-columns: 248px minmax(0, 1fr); min-height: 100vh; }
/* A coluna da barra lateral é escura até o fim da página (a barra em si fica presa no topo: sticky + 100vh). */
.app .shell { background: linear-gradient(90deg, var(--ink) 248px, var(--canvas) 248px); }
.app .side { position: sticky; top: 0; height: 100vh; overflow-y: auto; background: var(--ink); color: rgba(255,255,255,.78);
  display: flex; flex-direction: column; padding: 22px 14px 18px; }
.app .main { padding: 36px 48px 72px; min-width: 0; }
.app .content { max-width: 760px; }
.app .topbar { display: none; }

.app .brand { display: block; padding: 0 10px 22px; color: #fff; text-decoration: none; line-height: 1.25; }
.app .brand b { display: block; font-size: 17px; font-weight: 700; letter-spacing: .01em; }
.app .brand span { font-size: 13px; color: rgba(255,255,255,.62); }
.app .nav-label { display: block; margin: 0 0 4px; padding: 6px 10px; border-radius: 8px; font-size: 13px; font-weight: 600;
  color: rgba(255,255,255,.62); text-decoration: none; }
.app .nav-label:hover, .app .nav-label[aria-current] { color: #fff; }
.app .nav ul { list-style: none; margin: 0; padding: 0; }
.app .nav-client { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; color: rgba(255,255,255,.86);
  text-decoration: none; font-weight: 500; }
.app .nav-client:hover { background: rgba(255,255,255,.06); color: #fff; }
.app .nav-client[aria-current] { background: rgba(255,255,255,.09); color: #fff; }
.app .nav-client .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.app .nav .sub-nav { margin: 2px 0 8px 15px; padding-left: 10px; border-left: 1px solid rgba(255,255,255,.12); }
.app .sub-nav a { position: relative; display: flex; align-items: center; gap: 9px; padding: 6px 10px; border-radius: 7px;
  color: rgba(255,255,255,.7); text-decoration: none; font-size: 14px; }
.app .sub-nav a:hover { color: #fff; background: rgba(255,255,255,.05); }
.app .sub-nav a[aria-current] { color: #fff; background: rgba(94,209,190,.12); }
.app .sub-nav a[aria-current]::before { content: ''; position: absolute; left: -11px; top: 7px; bottom: 7px; width: 2px; border-radius: 2px; background: var(--signal-bright); }
.app .sub-nav svg.i { width: 16px; height: 16px; opacity: .85; }
.app .nav-new { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 14px 2px 0; padding: 9px 12px;
  border: 1px solid rgba(255,255,255,.2); border-radius: 9px; color: #fff; text-decoration: none; font-weight: 600; }
.app .nav-new:hover, .app .nav-new[aria-current] { border-color: var(--signal-bright); background: rgba(94,209,190,.1); }
.app .nav-foot { margin-top: auto; padding: 18px 10px 0; border-top: 1px solid rgba(255,255,255,.1); font-size: 13px; }
.app .nav-foot .who { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: rgba(255,255,255,.7); }
.app .nav-foot button { margin-top: 6px; padding: 0; border: 0; background: none; color: #fff; font: inherit; font-weight: 600; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px; }
.app .nav-foot button:hover { color: var(--signal-bright); }
.app .nav-sep { height: 14px; }
.app .nav-foot .nav-geral { display: block; margin-bottom: 10px; color: rgba(255,255,255,.86); font-weight: 600; text-decoration: none; }
.app .nav-foot .nav-geral:hover, .app .nav-foot .nav-geral[aria-current] { color: var(--signal-bright); }

/* Ponto de status do cliente na lista. */
.app .hdot { width: 9px; height: 9px; flex: none; border-radius: 50%; background: var(--idle); }
.app .hdot.live { background: #22A35A; }
.app .hdot.failed { background: #E5484D; }

/* ---------- Cabeçalho do cliente + Sinal ---------- */
.app .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; }
.app .page-head .where { margin-top: 6px; color: var(--muted); }
.app .page-head .where span + span::before { content: ''; display: inline-block; width: 18px; }
.app .signal { margin-top: 22px; padding: 16px 0 0; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: center; gap: 10px 22px; }
.app .dots { display: flex; align-items: center; gap: 7px; list-style: none; margin: 0; padding: 0; }
.app .dots li { width: 12px; height: 12px; display: grid; place-items: center; }
.app .dots li::before { content: ''; display: block; border-radius: 50%; }
.app .d-sent::before { width: 10px; height: 10px; background: var(--sent); }
.app .d-pending::before { width: 10px; height: 10px; border: 2px solid var(--queued); }
.app .d-other::before { width: 8px; height: 8px; background: var(--idle); }
.app .d-empty::before { width: 6px; height: 6px; background: #D5DBE5; }
.app .d-failed::before { display: none !important; }
.app .d-failed svg { width: 12px; height: 12px; stroke: var(--failed); stroke-width: 3.2; fill: none; stroke-linecap: round; }
.app .d-new { animation: tk-in .7s ease-out both; }
@keyframes tk-in { from { opacity: 0; transform: scale(.4); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .app .d-new { animation: none; } }
.app .signal-text { display: flex; align-items: center; gap: 8px; font-weight: 500; color: var(--ink); }
.app .signal-text.is-failed { color: var(--failed); }
.app .signal-text.is-idle { color: var(--muted); font-weight: 400; }
.app .signal-live { display: contents; }
.app .ao-vivo { margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; font-size: 13px; color: var(--muted); }
.app .ao-vivo [hidden] { display: none !important; }
.app .ao-vivo-sozinho { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.app .ao-vivo-sozinho input { margin: 0; accent-color: var(--signal-deep); }
.app .ao-vivo-erro { color: var(--failed); font-weight: 500; }

/* ---------- Superfície e seções ---------- */
.app .surface { margin-top: 28px; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 4px 28px; }
.app .section { padding: 24px 0; }
.app .section + .section { border-top: 1px solid var(--line); }
.app .section > h2 + * { margin-top: 6px; }
.app .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.app .lead { color: var(--muted); max-width: 60ch; }
.app .stack > * + * { margin-top: 14px; }

/* Fatos da visão geral */
.app .facts { list-style: none; margin: 14px 0 0; padding: 0; }
.app .facts li { display: grid; grid-template-columns: 22px 1fr; gap: 10px; padding: 10px 0; }
.app .facts li + li { border-top: 1px dashed var(--line); }
.app .facts b { display: block; font-weight: 600; color: var(--ink); }
.app .facts .why { color: var(--muted); font-size: 14px; }
.app .ok { color: var(--sent); }
.app .warn { color: var(--queued); }
.app .bad { color: var(--failed); }

/* Tabela de eventos */
.app table.events { width: 100%; margin-top: 12px; border-collapse: collapse; font-size: 14px; }
.app table.events th { text-align: left; font-weight: 500; color: var(--muted); font-size: 13px; padding: 0 10px 8px 0; }
.app table.events td { padding: 9px 10px 9px 0; border-top: 1px solid var(--line); vertical-align: middle; }
.app table.events td:first-child { color: var(--muted); white-space: nowrap; }
.app .st { display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
.app .st-sent { color: var(--sent); }
.app .st-pending { color: var(--queued); }
.app .st-failed { color: var(--failed); }
.app .st-other { color: var(--muted); }

/* Lista de clientes */
.app .client-list { list-style: none; margin: 0; padding: 0; }
.app .client-list li + li { border-top: 1px solid var(--line); }
.app .client-row { display: grid; grid-template-columns: 14px minmax(0,1fr) auto; align-items: center; gap: 4px 14px; padding: 16px 0; text-decoration: none !important; color: inherit !important; }
.app .client-row b { color: var(--ink); font-weight: 600; font-size: 17px; }
.app .client-row .host { color: var(--muted); font-size: 14px; overflow-wrap: anywhere; }
.app .client-row .state { font-size: 14px; color: var(--muted); text-align: right; }
.app .client-row .state.bad { color: var(--failed); }
.app .client-row:hover b { color: var(--signal-deep); }

/* ---------- Formulários ---------- */
.app label.field, .app .field { display: block; }
.app .field + .field { margin-top: 18px; }
.app .field > .lbl { display: block; font-weight: 600; color: var(--ink); margin-bottom: 6px; }
.app .field > .lbl .opt { font-weight: 400; color: var(--muted); }
.app .help { display: block; margin-top: 6px; font-size: 13px; color: var(--muted); }
.app .help.warn { color: var(--queued); }
.app .err { display: block; margin-top: 6px; font-size: 13px; font-weight: 500; color: var(--failed); }
.app .input { display: block; width: 100%; padding: 10px 12px; border: 1px solid #CBD3E0; border-radius: 9px; background: #fff; color: var(--ink);
  font: inherit; line-height: 1.4; }
.app .input.mono { font-size: 14px; }
.app .input::placeholder { color: #98A1B3; }
.app .input:hover { border-color: #AEB8C9; }
.app .input:focus { outline: 2px solid var(--signal); outline-offset: 0; border-color: var(--signal); }
.app .input[aria-invalid="true"] { border-color: var(--failed); }
.app .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 22px; }
.app .modes { display: grid; gap: 8px; margin-top: 4px; }
.app .mode { display: grid; grid-template-columns: 18px 1fr; gap: 10px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; cursor: pointer; }
.app .mode:hover { border-color: #AEB8C9; }
.app .mode:has(input:checked) { border-color: var(--signal); background: var(--signal-soft); }
.app .mode input { margin: 3px 0 0; accent-color: var(--signal-deep); }
.app .mode b { display: block; font-weight: 600; color: var(--ink); }
.app .mode span { font-size: 14px; color: var(--muted); }
.app fieldset { border: 0; margin: 18px 0 0; padding: 0; min-width: 0; }
.app legend { padding: 0; font-weight: 600; color: var(--ink); }

/* Botões */
.app .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 18px; border: 1px solid transparent;
  border-radius: 9px; background: var(--signal-deep); color: #fff; font: inherit; font-weight: 600; line-height: 1.3; text-decoration: none;
  cursor: pointer; white-space: nowrap; }
.app .btn:hover { background: #09655A; color: #fff; }
.app .btn-lg { padding: 12px 22px; font-size: 15px; }
.app .btn[disabled] { background: #AEB8C9; cursor: not-allowed; }
.app .btn-quiet { background: #fff; border-color: #CBD3E0; color: var(--ink); }
.app .btn-quiet:hover { background: var(--canvas); color: var(--ink); }
.app .btn-danger { background: var(--failed); }
.app .btn-danger:hover { background: #991B1B; }
.app .btn-block { width: 100%; }
.app .linkish { padding: 0; border: 0; background: none; color: var(--signal-deep); font: inherit; font-weight: 500; cursor: pointer;
  text-decoration: underline; text-decoration-color: rgba(11,117,104,.35); text-underline-offset: 3px; }

/* Avisos */
.app .banner { display: flex; gap: 10px; align-items: flex-start; margin-top: 20px; padding: 12px 14px; border-radius: 10px; font-weight: 500; }
.app .banner svg.i { margin-top: 2px; }
.app .banner.is-ok { background: #ECF7F0; color: #14532D; border: 1px solid #C4E6D0; }
.app .banner.is-warn { background: #FFF7E6; color: #7A3E00; border: 1px solid #F3D29B; }
.app .banner.is-error { background: #FDF0F0; color: #7F1D1D; border: 1px solid #F2C9C9; }
.app .surface .banner { margin: 0 0 18px; }

/* Código de instalação */
.app .code-line { display: flex; align-items: stretch; gap: 10px; margin-top: 16px; }
.app .code-line code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; padding: 12px 14px; border-radius: 9px;
  background: var(--ink); color: #E8EEF8; font-size: 13.5px; line-height: 1.5; }
.app details.more { margin-top: 18px; }
.app details > summary { cursor: pointer; font-weight: 600; color: var(--ink); }
.app details > summary::marker { color: var(--muted); }
.app .lead code { font: inherit; font-weight: 600; color: var(--ink); }
.app .head-link { font-weight: 500; padding-top: 10px; }
.app .note { margin-top: 10px; color: var(--muted); }

/* Zona de perigo */
.app details.danger { margin-top: 28px; padding: 14px 18px; border: 1px solid #F2C9C9; border-radius: 12px; background: #fff; }
.app details.danger > summary { color: var(--failed); }
.app details.danger[open] > summary { margin-bottom: 10px; }

/* Passos (Teste) */
.app ol.steps { margin: 14px 0 0; padding: 0; list-style: none; counter-reset: s; }
.app ol.steps li { counter-increment: s; display: grid; grid-template-columns: 28px 1fr; gap: 10px; padding: 8px 0; }
.app ol.steps li::before { content: counter(s); display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%;
  background: var(--signal-soft); color: var(--signal-deep); font-weight: 700; font-size: 13px; }

.app .note.warn { color: var(--queued); font-size: 14px; }
.app .note.warn svg.i { display: inline-block; vertical-align: -3px; margin-right: 4px; }

/* "Onde pegar" (formulários das plataformas) */
.app details.where { margin-top: 18px; padding: 10px 14px; border-radius: 10px; background: var(--signal-soft); border: 1px solid #CDE7E2; }
.app details.where > summary { color: var(--signal-deep); }
.app details.where ol.steps { margin-top: 6px; }
.app details.where ol.steps li { padding: 5px 0; font-size: 14px; }
.app details.where ol.steps li::before { background: #fff; color: var(--signal-deep); border: 1px solid #CDE7E2; }

/* ---------- Plataformas (desenho aprovado) ---------- */
/* Mais larga só nesta tela, como no desenho (os cartões têm detalhes e botões na mesma linha). */
.app .content:has(.plat-top) { max-width: 1000px; }
.app .plat-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin: 28px 0 8px; }
.app .plat-top h2 { font-size: 22px; }
.app .plat-top .lead { margin-top: 4px; }
.app .pcard { margin-top: 14px; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 18px 20px; scroll-margin-top: 20px; }
.app .plat { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; gap: 14px; align-items: center; }
.app .logo { width: 44px; height: 44px; border: 1px solid var(--line); border-radius: 10px; display: grid; place-items: center; background: #fff; }
.app .logo img { width: 24px; height: 24px; object-fit: contain; }
.app .logo.sm { display: inline-grid; width: 32px; height: 32px; border-radius: 8px; margin-right: 10px; vertical-align: middle; }
.app .logo.sm img { width: 20px; height: 20px; }
.app .plat .nome { font-weight: 600; color: var(--ink); }
.app .plat .det { color: var(--muted); font-size: 13px; font-weight: 400; overflow-wrap: anywhere; }
.app .plat .nome .det { font-weight: 600; }
.app .pacts { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; }
.app .pacts form { margin: 0; }
.app .conectado { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: var(--text); }
.app .okdot { width: 16px; height: 16px; flex: none; }
.app .btn-mini { display: inline-flex; align-items: center; padding: 5px 10px; border: 1px solid var(--line); border-radius: 10px; background: #fff;
  color: var(--text); font: inherit; font-size: 13px; font-weight: 500; line-height: 1.4; text-decoration: none; cursor: pointer; white-space: nowrap; }
.app .btn-mini:hover { border-color: #AEB8C9; background: var(--canvas); color: var(--text); }
.app .pcard code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; background: #F1F4F9; padding: 2px 6px; border-radius: 6px; color: var(--text); }
.app .conv { margin: 14px 0 0 58px; border-top: 1px solid var(--line); padding-top: 12px; }
.app .conv > b { color: var(--ink); font-weight: 600; }
.app .conv .lin { display: grid; grid-template-columns: 1fr 1fr auto; gap: 10px; align-items: center; padding: 6px 0; font-size: 14px; }
.app .conv .uso { display: block; font-size: 12px; color: var(--muted); }
.app .ajuda { color: var(--muted); font-size: 13px; margin: 8px 0 0; }
.app .mais { display: inline-block; margin-top: 8px; padding: 7px 12px; border: 1px dashed #B9C4D6; border-radius: 10px; background: none;
  color: var(--signal-deep); font-weight: 600; text-decoration: none; }
.app .mais:hover { border-color: var(--signal); }
.app .pform { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 16px; scroll-margin-top: 20px; }
.app .pform h3 { font-size: 15px; margin-bottom: 12px; }
.app .pform .banner, .app .painel .banner, .app .presult .banner { margin: 0 0 16px; }
.app .presult { margin-top: 14px; }
.app .bad-text { color: var(--failed); }
.app details.remover { margin-top: 16px; }
.app details.remover > summary { color: var(--failed); font-weight: 500; font-size: 14px; }
.app details.remover p { margin: 8px 0 10px; }
.app .painel { border: 2px solid var(--signal); background: var(--surface); border-radius: 14px; padding: 18px 20px; margin: 18px 0; scroll-margin-top: 20px; }
.app .painel header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 4px; }
/* "Configurar com IA" (ia.ts) e Configurações gerais (geral.ts) */
.app .btn-ia { background: #F3EEFF; border-color: #D9CCFB; color: #4B2FA8; }
.app .btn-ia:hover { background: #E9E0FF; color: #3B2287; }
.app .ev-acoes { display: flex; flex-wrap: wrap; gap: 10px; }
.app .painel.ia { border-color: #B9A4F5; }
.app .ia-form { margin-top: 14px; }
.app .ia-linha { display: flex; flex-wrap: wrap; gap: 10px; }
.app .ia-linha .input { flex: 1 1 280px; width: auto; min-width: 0; }
.app .ia-gtm { margin-top: 12px; }
.app .ia-gtm > summary { font-weight: 500; font-size: 14px; color: var(--signal-deep); }
.app .ia-gtm .field { margin-top: 12px; }
.app .ia-gtm input[type=file] { padding: 7px 10px; font-size: 14px; }
.app .ia-check { display: inline-flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 14px; cursor: pointer; }
.app .ia-check input, .app .sug input { accent-color: var(--signal-deep); width: 16px; height: 16px; }
.app .ia-resultado { margin-top: 18px; border-top: 1px solid var(--line); padding-top: 4px; }
.app .ia-h { font-size: 15px; margin: 18px 0 6px; }
.app .ia-lista { list-style: none; margin: 0; padding: 0; }
.app .ia-plat { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14px; }
.app .ia-plat .logo.sm { margin: 0; }
.app .ia-plat .det { display: block; color: var(--muted); font-size: 12.5px; overflow-wrap: anywhere; }
.app .ia-plat code, .app .ia-resultado code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background: #F1F4F9; padding: 1px 5px; border-radius: 6px; overflow-wrap: anywhere; }
.app .sug { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 10px; padding: 10px 0; border-top: 1px solid var(--line); align-items: start; cursor: pointer; }
.app .sug input { margin: 3px 0 0; }
.app .sug b { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
.app .sug .quando { display: block; color: var(--muted); font-size: 13.5px; overflow-wrap: anywhere; }
.app .ia-sem { color: var(--muted); text-align: center; }
.app .ia-tags { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.app .ia-tag { font-size: 12px; font-weight: 500; border-radius: 999px; padding: 1px 8px; background: #FFF3D1; border: 1px solid #F1DFA3; color: #6B4E00; white-space: nowrap; }
.app .ia-tag.cinza { background: #EEF1F6; border-color: var(--line); color: var(--muted); }
.app .ia-avisos { margin: 0; padding-left: 18px; color: var(--text); font-size: 14px; }
.app .ia-avisos li + li { margin-top: 4px; }
.app .ia-resultado ol.steps { margin-top: 4px; }
.app .ia-resultado ol.steps li { font-size: 14px; }
/* Novo cliente: "Cadastrar manualmente" ou "Configurar com IA" (sem :has, os dois blocos aparecem; o servidor usa a escolha) */
.app form:has(input[name=modo][value=ia]:checked) .so-manual, .app form:has(input[name=modo][value=manual]:checked) .so-ia { display: none; }
.app .mode.off { cursor: default; background: #F6F7FA; }
.app .so-ia { margin: 16px 0 14px; }
.app .ia-ordem { margin: 4px 0 14px; padding: 10px 12px; border-radius: 10px; background: #F3EEFF; border: 1px solid #D9CCFB; color: #3B2287; font-size: 14px; }
.app .painel.ia .ajuda.warn { color: var(--queued); }
.app .ia-resultado details.where { margin-top: 8px; }
.app .ia-cab { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; margin-top: 8px; }
.app .ia-url { display: block; overflow-wrap: anywhere; font-weight: 600; color: var(--ink); }
.app .ia-denovo { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.app .ia-salva { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14px; }
.app .ia-salva .det { display: block; color: var(--muted); font-size: 12.5px; }
.app .ia-acoes { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: flex-end; }
.app .ia-acoes form { display: inline; }
.app .ia-convs { padding: 0 0 8px 42px; }
.app .ia-convs ul { list-style: none; margin: 0; padding: 0; }
.app .ia-conv { padding: 8px 0; border-top: 1px dashed var(--line); font-size: 14px; display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; }
.app .ia-cform { display: flex; flex-wrap: wrap; gap: 6px 12px; align-items: center; width: 100%; }
.app .ia-cform .input { padding: 6px 9px; font-size: 14px; width: auto; }
.app .ia-cnome input { max-width: 180px; margin-left: 6px; display: inline-block; }
.app .ia-csel select { max-width: 240px; margin-left: 6px; display: inline-block; }
.app .ia-cform .err { flex-basis: 100%; margin-top: 0; }
.app .geral h2 { margin-bottom: 0; }
.app .chave-salva { margin-top: 12px; }
.app .membros { list-style: none; margin: 12px 0 0; padding: 0; }
.app .membro { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 12px; padding: 10px 0; border-top: 1px solid var(--line); }
.app .membro-email { overflow-wrap: anywhere; font-weight: 500; color: var(--ink); }
.app .membro details.remover { margin-top: 0; }
.app .membro details.remover[open] { flex-basis: 100%; }
.app details.add-membro { margin-top: 14px; }
.app details.add-membro > summary { display: inline-flex; list-style: none; }
.app details.add-membro > summary::-webkit-details-marker { display: none; }
.app details.add-membro .pform { margin-top: 12px; }
.app .cloudflare-nota { margin-top: 18px; }
@media (max-width: 600px) {
  .app .sug { grid-template-columns: 22px minmax(0, 1fr); }
  .app .sug .ia-tags { grid-column: 2; justify-content: flex-start; }
  .app .ia-plat { grid-template-columns: 32px minmax(0, 1fr); }
  .app .ia-plat > :last-child { grid-column: 2; justify-self: start; }
  .app .ia-linha .btn { width: 100%; }
  .app .ia-convs { padding-left: 0; }
  .app .ia-cnome input, .app .ia-csel select { max-width: 100%; margin: 4px 0 0; display: block; }
  .app .ia-cform > label { flex-basis: 100%; }
}
.app .fechar { font-size: 24px; line-height: 1; color: var(--muted); text-decoration: none; padding: 0 4px; }
.app .fechar:hover { color: var(--ink); }
.app .galeria { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin: 14px 0 0; padding: 0; list-style: none; }
.app .galeria li { display: flex; }
.app .tile { position: relative; width: 100%; display: block; border: 1px solid var(--line); border-radius: 12px; padding: 14px 10px; text-align: center; background: #fff;
  color: inherit; text-decoration: none; }
.app a.tile:hover { border-color: var(--signal); }
.app .tile .lg { height: 34px; display: grid; place-items: center; }
.app .tile img { max-height: 28px; max-width: 84px; }
.app .tile .plus { font-size: 22px; color: var(--muted); }
.app .tile b { display: block; font-size: 13px; margin-top: 8px; color: var(--ink); font-weight: 600; }
.app .tile .how { display: block; font-size: 11.5px; color: var(--muted); }
.app .tile.soon { background: #FAFBFD; }
.app .tile.soon .lg, .app .tile.soon b, .app .tile.soon .how { opacity: .5; }
.app .breve { display: inline-block; margin-top: 6px; font-size: 11.5px; border-radius: 999px; padding: 1px 8px; background: #FFF3D1; border: 1px solid #F1DFA3; color: #6B4E00; }
.app .choice { display: flex; flex-wrap: wrap; gap: 10px 22px; margin-top: 8px; }
.app .choice label { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; cursor: pointer; }
.app .choice input { accent-color: var(--signal-deep); }
.app .table-wrap { overflow-x: auto; }
.app .section ol.steps + .actions { margin-top: 14px; }

/* ---------- Eventos (desenho aprovado): cartões da tela Plataformas + chips, interruptor e editor ---------- */
.app .ev { padding: 14px 20px; }
.app .ev .cab { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; }
.app .ev .nome { font-weight: 600; color: var(--ink); }
.app .ev .quando { color: var(--muted); font-size: 13.5px; overflow-wrap: anywhere; }
.app .ev code, .app .editor code { font: 12.5px ui-monospace, SFMono-Regular, Menlo, monospace; background: #F1F4F9; padding: 1px 5px; border-radius: 6px; color: var(--text); }
.app .ev.aberto { border-color: var(--signal); }
.app .ev.desligado .nome, .app .ev.desligado .quando, .app .ev.desligado .chips { opacity: .6; }
.app .ev.fixo { background: #FAFBFD; }
.app .tag-off { font-size: 12px; font-weight: 500; border-radius: 999px; padding: 1px 8px; background: #EEF1F6; color: var(--muted); }
.app .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.app .chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--line); border-radius: 999px; padding: 3px 10px 3px 6px; font-size: 13px; background: #fff; overflow-wrap: anywhere; }
.app .chip img { width: 14px; height: 14px; flex: none; }
.app .chips-vazio { margin-top: 8px; font-size: 13px; color: var(--muted); }
.app .sw { width: 36px; height: 20px; border-radius: 999px; background: #C3CBD8; position: relative; display: inline-block; vertical-align: middle; border: 0; padding: 0; cursor: pointer; }
.app .sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .15s; }
.app .sw.on { background: var(--signal-deep); }
.app .sw.on::after { left: 18px; }
@media (prefers-reduced-motion: reduce) { .app .sw::after { transition: none; } }
.app .editor { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 16px; display: grid; gap: 18px; scroll-margin-top: 20px; }
.app .editor .banner { margin: 0; }
.app .editor .actions { margin-top: 0; }
.app .passo { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; }
.app .passo h3 { font-size: 17px; margin: 2px 0 10px; }
.app .passo-num { width: 28px; height: 28px; border-radius: 50%; background: var(--signal-soft); color: var(--signal-deep); font-weight: 700; display: grid; place-items: center; font-size: 13px; }
.app .campo { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 10px; align-items: start; margin-bottom: 10px; font-size: 14px; }
.app .campo > label, .app .campo > .clbl { padding-top: 8px; color: var(--text); }
.app .editor > .campo { margin: 0; }
.app .editor > .campo > label { font-weight: 600; color: var(--ink); }
.app .editor .input { padding: 7px 10px; font-size: 14px; max-width: 420px; }
.app .editor select.input { width: auto; min-width: 220px; max-width: 100%; }
.app .editor .help { font-size: 12.5px; }
.app .lado { display: flex; flex-wrap: wrap; gap: 8px; }
.app .lado .input { width: auto; flex: 1 1 180px; }
.app .lado select.input { flex: 0 0 auto; }
.app .dest { display: grid; grid-template-columns: 28px 150px minmax(0, 1fr) 28px; gap: 10px; align-items: center; padding: 6px 0; font-size: 14px; }
.app .dest[hidden] { display: none; }
.app .dest > img { width: 20px; height: 20px; }
.app .dest .dname { display: inline-flex; align-items: center; gap: 8px; }
.app .dest .dname small { color: var(--muted); font-size: 12.5px; }
.app .dest .dest-on { accent-color: var(--signal-deep); width: 16px; height: 16px; }
.app .editor.js .dest-on { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
.app .dctl { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.app .dctl .err { flex-basis: 100%; margin-top: 0; }
.app .dctl .input.mono { width: auto; flex: 0 1 300px; min-width: 0; }
.app .x { border: 0; background: none; font-size: 20px; line-height: 1; color: var(--muted); cursor: pointer; padding: 4px; border-radius: 6px; }
.app .x:hover { color: var(--ink); background: var(--canvas); }
.app .x[hidden], .app .mais[hidden], .app .add-menu[hidden], .app [data-test-hint][hidden] { display: none; }
.app button.mais { cursor: pointer; font: inherit; font-weight: 600; }
.app .add-menu { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.app .add-menu .btn-mini { gap: 6px; }
.app .add-menu [hidden] { display: none; }
.app .add-menu [data-none] { align-self: center; }
.app .add-menu img { width: 16px; height: 16px; }
.app details.excluir { display: inline-block; }
.app details.excluir > summary { list-style: none; cursor: pointer; }
.app details.excluir > summary::-webkit-details-marker { display: none; }
.app details.excluir[open] > summary { display: none; }
.app details.excluir .confirma { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 14px; color: var(--failed); }
/* Campos conforme "Disparar quando" e as outras escolhas, só com CSS (sem :has, tudo aparece e funciona). */
.app .editor:has(#ev-trigger option[value=page]:checked) [data-when],
.app .editor:has(#ev-trigger option[value=""]:checked) [data-when],
.app .editor:has(#ev-trigger option[value=page]:checked) [data-sub=pages-select],
.app .editor:has(#ev-trigger option[value=form]:checked) [data-when]:not([data-when~=form]),
.app .editor:has(#ev-trigger option[value=link]:checked) [data-when]:not([data-when~=link]),
.app .editor:has(#ev-trigger option[value=element]:checked) [data-when]:not([data-when~=element]),
.app .editor:has(#ev-trigger option[value=datalayer]:checked) [data-when]:not([data-when~=datalayer]),
.app .editor:has(#ev-form_which option[value=any]:checked) [data-sub=form-specific],
.app .editor:not(:has(#ev-trigger option[value=page]:checked)):has(#ev-pages option[value=all]:checked) [data-sub=pages-some] { display: none; }
.app .editor .help.warn, .app .editor .ajuda.warn { color: var(--queued); }
.app .editor [data-advanced] { margin: 0 0 10px; }
.app .editor .err[hidden] { display: none; }
.app .dest:not(:has(option[value=custom]:checked)) [data-sub=meta-custom] { display: none; }
/* Ajuda do editor de eventos (para quem nunca configurou traqueamento). */
.app .ev-guia { padding: 12px 14px; border-radius: 10px; background: var(--signal-soft); border: 1px solid #CDE7E2; font-size: 14px; color: var(--text); }
.app .ev-guia p { margin: 0; }
.app .ev-guia p + p { margin-top: 6px; }
.app .ev-guia .regra { color: #7A3E00; background: #FFF7E6; border: 1px solid #F3D29B; border-radius: 8px; padding: 6px 10px; margin-top: 10px; }
.app .editor .gatilho-ajuda p { margin: 0 0 4px; }
.app .editor .gatilho-ajuda ul { margin: 0; padding-left: 18px; }
.app .editor .gatilho-ajuda li { margin: 4px 0; }
.app .editor .gatilho-ajuda.uma ul { list-style: none; padding-left: 0; }
.app .editor .gatilho-ajuda [hidden] { display: none; }
.app .editor .gatilho-ajuda .gl { font-weight: 600; color: var(--text); }
.app .editor .gatilho-ajuda .warn { color: var(--queued); }
.app .editor .dctl > .help { flex-basis: 100%; margin-top: 0; }
.app .editor .passo-ajuda { margin: 0 0 8px; }
.app .editor:not(.js) .so-js, .app .editor.js .sem-js { display: none; }

/* Vazio */
.app .empty { padding: 36px 0; }
.app .empty p { margin-top: 8px; color: var(--muted); max-width: 52ch; }
.app .empty .btn { margin-top: 18px; }

/* ---------- Telas sem barra lateral ---------- */
.app.center { display: grid; place-items: center; padding: 24px 16px; }
.app .narrow { width: 100%; max-width: 380px; }
.app .narrow .brand-dark { display: block; text-align: center; color: var(--ink); text-decoration: none; margin-bottom: 18px; line-height: 1.25; }
.app .narrow .brand-dark b { display: block; font-size: 22px; font-weight: 700; }
.app .narrow .brand-dark span { color: var(--muted); font-size: 13px; }
.app .card { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 26px; }
.app .card h1 { font-size: 22px; }
.app .card .banner { margin: 16px 0 0; }
.app .card form { margin-top: 18px; }

/* ---------- Celular: a barra lateral vira barra no topo com menu ---------- */
@media (max-width: 899px) {
  .app .shell { display: block; background: none; }
  .app .side { display: none; }
  .app .main { padding: 22px 16px 56px; }
  .app .topbar { display: block; position: sticky; top: 0; z-index: 10; background: var(--ink); color: #fff; }
  .app .topbar-row { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; }
  .app .topbar .brand { padding: 0; }
  .app .topbar .brand b { display: inline; font-size: 16px; }
  .app .topbar .brand span { margin-left: 6px; }
  .app details.menu > summary { list-style: none; display: inline-flex; align-items: center; gap: 8px; padding: 7px 12px; border: 1px solid rgba(255,255,255,.22);
    border-radius: 9px; color: #fff; font-weight: 600; }
  .app details.menu > summary::-webkit-details-marker { display: none; }
  .app details.menu[open] > summary { background: rgba(255,255,255,.1); }
  .app .menu-panel { position: absolute; left: 0; right: 0; top: 100%; max-height: calc(100vh - 56px); overflow-y: auto; background: var(--ink);
    padding: 8px 12px 18px; border-top: 1px solid rgba(255,255,255,.1); box-shadow: 0 16px 30px rgba(20,33,61,.3); color: rgba(255,255,255,.78); }
  .app .surface { padding: 4px 18px; border-radius: 12px; }
  .app h1 { font-size: 22px; }
  .app .code-line { flex-direction: column; }
  .app .code-line code { white-space: normal; word-break: break-all; }
  .app .dots { gap: 4px; }
  .app .dots li { width: 11px; }
  .app .signal { gap: 10px; }
  .app .client-row { grid-template-columns: 14px minmax(0,1fr); }
  .app .client-row .state { grid-column: 2; text-align: left; }
  .app table.events td:first-child { white-space: normal; }
  .app .galeria { grid-template-columns: repeat(2, 1fr); }
}
@media (max-width: 600px) {
  .app .plat-top { flex-direction: column; }
  .app .pcard, .app .painel { padding: 16px; }
  .app .plat { grid-template-columns: 44px minmax(0, 1fr); }
  .app .pacts { grid-column: 1 / -1; justify-content: flex-start; }
  .app .conv { margin-left: 0; }
  .app .conv .lin { grid-template-columns: minmax(0, 1fr) auto; }
  .app .conv .lin > :nth-child(2) { grid-column: 1; grid-row: 2; }
  .app .conv .lin > .btn-mini { grid-column: 2; grid-row: 1 / span 2; }
  .app .ev { padding: 14px 16px; }
  .app .campo { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .app .campo > label, .app .campo > .clbl { padding-top: 0; }
  .app .passo { grid-template-columns: minmax(0, 1fr); }
  .app .passo > .passo-num { display: none; }
  .app .dest { grid-template-columns: 24px minmax(0, 1fr) 28px; row-gap: 6px; }
  .app .dest > .dctl { grid-column: 1 / -1; grid-row: 2; }
  .app .editor select.input { min-width: 0; width: 100%; }
  .app .dctl .input.mono { flex: 1 1 100%; }
}

/* ---------- Instalação: sites deste cliente ---------- */
.app .sites-h { margin-top: 18px; font-size: 15px; }
.app ul.sites { list-style: none; margin: 10px 0 0; padding: 0; border: 1px solid var(--line); border-radius: 12px; }
.app ul.sites > li.site { padding: 14px 16px; }
.app ul.sites > li.site + li.site { border-top: 1px solid var(--line); }
.app .site-cab { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; overflow-wrap: anywhere; }
.app .site-cab b { color: var(--ink); font-weight: 600; }
.app .site .code-line { margin-top: 10px; }
.app .site details.remover { margin-top: 10px; }
.app details.troca-form { margin-top: 10px; }
.app details.troca-form form + form { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line, #E3E8F0); }
.app .pronto { margin: 14px 0 6px; padding: 12px 14px; border-radius: 10px; background: var(--signal-soft); border: 1px solid #CDE7E2; overflow-wrap: anywhere; }
.app .pronto ol.steps { margin-top: 0; }
.app .pronto .code-line { margin-top: 8px; }
.app details.troca-form > summary { color: var(--signal-deep); font-weight: 500; font-size: 14px; cursor: pointer; }
.app details.troca-form form { margin-top: 10px; max-width: 520px; }
.app details.troca-form ul.modos { margin: 4px 0 0; padding-left: 18px; color: var(--muted); }
.app .site .troca { margin-top: 12px; padding: 12px 14px; border-radius: 10px; background: var(--signal-soft); border: 1px solid #CDE7E2; overflow-wrap: anywhere; }
.app .site .troca ol.steps li { padding: 5px 0; font-size: 14px; }
.app .site .troca ol.steps li::before { background: #fff; color: var(--signal-deep); border: 1px solid #CDE7E2; }
.app .site .troca form.cancelar { margin-top: 10px; }
.app details.add-site { margin-top: 14px; }
.app details.add-site > summary { list-style: none; cursor: pointer; }
.app details.add-site > summary::-webkit-details-marker { display: none; }
.app details.add-site form { margin-top: 12px; max-width: 460px; }
.app details.add-site .banner { margin: 12px 0 0; }

/* ---------- Acompanhamento (desenho aprovado; HTML em acompanhamento.ts) ---------- */
.app .acomp .plat-top { margin-bottom: 14px; }
.app .acomp .comecar a { font-weight: 600; }
.app .acomp .filtros { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 14px; }
.app .acomp .filtro { border: 1px solid var(--line); background: #fff; border-radius: 999px; padding: 5px 14px; font-size: 13.5px; color: var(--text); text-decoration: none; }
.app .acomp .filtro:hover { border-color: #AEB8C9; }
.app .acomp .filtro[aria-current] { background: var(--ink); border-color: var(--ink); color: #fff; }
.app .acomp .tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.app .acomp .stat { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; min-width: 0; }
.app .acomp .stat .v { font-size: 26px; font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; line-height: 1.3; }
.app .acomp .stat .r { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.app .acomp .vazio { color: var(--muted); margin: 0 0 14px; }
.app .acomp .pcard { margin: 0 0 14px; }
.app .acomp .pcard > h2 { margin-bottom: 6px; }
.app .acomp .viz svg { display: block; width: 100%; height: auto; }
.app .acomp .viz text { font: 12px 'Albert Sans', system-ui, sans-serif; fill: var(--muted); }
.app .acomp .viz text.val { fill: var(--text); font-weight: 600; }
.app .acomp .viz .bar { fill: #257de0; }
.app .acomp .viz .hit { fill: transparent; }
.app .acomp .pcard details > summary { cursor: pointer; color: var(--signal-deep); font-size: 13.5px; margin-top: 8px; }
.app .acomp details table { max-width: 320px; }
.app .acomp .ic { display: inline-block; width: 16px; height: 16px; flex: none; }
.app .acomp .ok2 { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; white-space: nowrap; }
.app .acomp .mudo { color: var(--muted); font-size: 13px; white-space: nowrap; }
.app .acomp .abas { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 6px; }
.app .acomp .aba { border: 1px solid var(--line); background: #fff; border-radius: 9px; padding: 5px 12px; font-size: 13.5px; color: var(--text); text-decoration: none; }
.app .acomp .aba:hover { border-color: #AEB8C9; }
.app .acomp .aba[aria-current] { border-color: var(--signal); color: var(--signal-deep); font-weight: 600; background: var(--signal-soft); }
.app .acomp .fluxo { display: grid; grid-template-columns: 220px 120px minmax(0, 1fr); align-items: center; margin-top: 8px; }
.app .acomp .origem { border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; background: #FAFBFD; min-width: 0; }
.app .acomp .origem .r { color: var(--muted); font-size: 13px; }
.app .acomp .origem .v { font-size: 24px; font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; }
.app .acomp .origem .n { font-weight: 600; color: var(--ink); overflow-wrap: anywhere; }
.app .acomp .linhas { display: block; }
.app .acomp .dests { display: grid; gap: 10px; min-width: 0; }
.app .acomp .dests .ajuda { margin: 0; }
.app .acomp .dnode { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 10px; align-items: center; height: 44px; padding: 0 14px;
  border: 1px solid var(--line); border-radius: 12px; background: #fff; }
.app .acomp .dnode img { width: 20px; height: 20px; }
.app .acomp .dnode .dn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.app .acomp .dnode.erro { border-color: #dc3c3d; background: #FFF6F6; }
.app .acomp .st2 { display: inline-flex; align-items: center; gap: 5px; margin-left: 10px; font-size: 13.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.app .acomp .erro-l { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 10px; align-items: start; padding: 10px 0; border-top: 1px solid var(--line); }
.app .acomp .erro-l > .ic { margin-top: 3px; }
.app .acomp .erro-l b { color: var(--ink); font-weight: 600; }
.app .acomp .erro-l .quando { color: var(--muted); font-size: 13.5px; overflow-wrap: anywhere; }
.app .acomp .acoes { display: flex; flex-wrap: wrap; gap: 10px; }
.app .acomp .acoes form { margin: 0; }
.app .acomp table.ultimos { min-width: 600px; }
.app .acomp table.ultimos td.pag { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 899px) {
  .app .acomp .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .app .acomp .fluxo { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .app .acomp .linhas { display: none; }
  .app .acomp .dnode { height: auto; min-height: 44px; padding: 8px 12px; }
}
@media (max-width: 600px) {
  /* O SVG encolhe junto com a tela: letras maiores no viewBox para continuarem legíveis. */
  .app .acomp .viz svg { overflow: visible; }
  .app .acomp .viz text { font-size: 20px; }
  .app .acomp .dnode { grid-template-columns: 24px minmax(0, 1fr); }
  .app .acomp .dnode .sts { grid-column: 2; }
  .app .acomp .st2 { margin: 0 10px 0 0; }
  .app .acomp .erro-l { grid-template-columns: 20px minmax(0, 1fr); }
  .app .acomp .erro-l .acoes { grid-column: 2; }
}
`;
