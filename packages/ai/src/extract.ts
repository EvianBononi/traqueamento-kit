import { THANK_YOU_RE, type IframeKind, type PageSummary } from './summary';

/*
 * Leitura determinística do HTML num passe só (roda igual no Worker e nos testes).
 * Não executa JavaScript: o que a página monta no navegador não aparece aqui.
 */

const LIMITS = { forms: 10, fields: 25, iframes: 10, clickables: 15, texts: 10, checkoutTexts: 5, thankYou: 10, siteEvents: 20, ids: 5 };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith('#x')) return safeCodePoint(parseInt(lower.slice(2), 16)) ?? m;
    if (lower.startsWith('#')) return safeCodePoint(parseInt(lower.slice(1), 10)) ?? m;
    return ENTITIES[lower] ?? m;
  });
}

function safeCodePoint(n: number): string | null {
  if (!Number.isFinite(n) || n <= 0 || n > 0x10ffff) return null;
  return String.fromCodePoint(n);
}

/** Texto visível curto, sem e-mails nem números longos (telefones, documentos). */
function cleanText(raw: string, max = 80): string {
  // Corta antes de qualquer regex: o custo fica limitado mesmo com textos enormes.
  let t = decodeEntities(raw.slice(0, 1000).replace(/<[^>]{0,1000}>/g, ' '));
  if (t.includes('@')) t = t.replace(/[\w.+-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,5}/g, '…');
  t = t
    .replace(/\+?\(?\d[\d\s().-]{6,30}\d/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}

// Classes de caracteres dos atributos (mesmas regras de antes, agora por posição, sem regex).
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13 || c === 11 || c === 160 || c === 0xfeff || (c >= 0x2000 && c <= 0x200a) || c === 0x1680 || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
/** Caractere de nome: qualquer um menos espaço e " ' > / = */
const isNameChar = (c: number) => !isSpace(c) && c !== 34 && c !== 39 && c !== 62 && c !== 47 && c !== 61;
/** Caractere de valor sem aspas: qualquer um menos espaço e " ' = < > ` */
const isBareChar = (c: number) => !isSpace(c) && c !== 34 && c !== 39 && c !== 61 && c !== 60 && c !== 62 && c !== 96;

/** Atributos de uma tag numa varredura só (linear; aspas sem fechamento não voltam atrás). */
function parseAttrs(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const n = src.length;
  let i = 0;
  let noDq = false;
  let noSq = false;
  while (i < n) {
    if (!isNameChar(src.charCodeAt(i))) {
      i++;
      continue;
    }
    const ns = i;
    while (i < n && isNameChar(src.charCodeAt(i))) i++;
    const name = src.slice(ns, i).toLowerCase();
    let value = '';
    let j = i;
    while (j < n && isSpace(src.charCodeAt(j))) j++;
    if (j < n && src.charCodeAt(j) === 61) {
      j++;
      while (j < n && isSpace(src.charCodeAt(j))) j++;
      const q = src.charCodeAt(j);
      if (q === 34 || q === 39) {
        // Aspa sem par: depois da primeira busca que falha, as outras falham sem varrer de novo.
        const end = (q === 34 ? noDq : noSq) ? -1 : src.indexOf(q === 34 ? '"' : "'", j + 1);
        if (end < 0) {
          if (q === 34) noDq = true;
          else noSq = true;
        }
        if (end >= 0) {
          value = src.slice(j + 1, end);
          i = end + 1;
        }
      } else if (j < n && isBareChar(q)) {
        const vs = j;
        while (j < n && isBareChar(src.charCodeAt(j))) j++;
        value = src.slice(vs, j);
        i = j;
      }
    }
    if (!out.has(name)) out.set(name, decodeEntities(value));
  }
  return out;
}

const IDENT_RE = /^-?[A-Za-z_][\w-]*$/;

function idSelector(id: string): string | null {
  return IDENT_RE.test(id) && id.length <= 100 ? `#${id}` : null;
}

/** Classe que não parece gerada automaticamente (hash, CSS-in-JS, utilitário de estado). */
function stableClass(cls: string): string | null {
  for (const c of cls.split(/\s+/)) {
    if (!c || c.length > 40 || !IDENT_RE.test(c)) continue;
    if (/^(css|sc|jsx|svelte|emotion|chakra|mui|tw)-/i.test(c)) continue;
    if (c.startsWith('_') || /\d{3,}/.test(c) || (/[A-Z]/.test(c) && /\d/.test(c))) continue;
    if (/^(is|has)-|^(active|show|hidden|visible|open|loading|ng-|v-)/i.test(c)) continue;
    return c;
  }
  return null;
}

function hostOf(href: string, base: URL): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function iframeKind(host: string): IframeKind {
  if (host === 'link.msgsndr.com' || hostMatches(host, 'leadconnectorhq.com') || hostMatches(host, 'msgsndr.com')) return 'ghl';
  if (hostMatches(host, 'typeform.com')) return 'typeform';
  if (hostMatches(host, 'calendly.com')) return 'calendly';
  if (
    ['youtube.com', 'youtube-nocookie.com', 'youtu.be', 'vimeo.com', 'wistia.com', 'wistia.net', 'loom.com', 'pandavideo.com.br', 'converteai.net', 'vturb.com.br'].some(
      (d) => hostMatches(host, d),
    )
  )
    return 'video';
  return 'outro';
}

const CHECKOUTS: Array<{ provider: string; domains: string[] }> = [
  { provider: 'Hotmart', domains: ['hotmart.com', 'hotmart.com.br'] },
  { provider: 'Kiwify', domains: ['kiwify.com.br', 'kiwify.com', 'kiwify.app'] },
  { provider: 'Eduzz', domains: ['eduzz.com', 'eduzz.com.br'] },
  { provider: 'Cakto', domains: ['cakto.com.br', 'cakto.com'] },
  { provider: 'Kirvano', domains: ['kirvano.com', 'kirvano.com.br'] },
  { provider: 'Ticto', domains: ['ticto.app', 'ticto.com.br'] },
  { provider: 'Braip', domains: ['braip.com', 'braip.com.br'] },
  { provider: 'Perfect Pay', domains: ['perfectpay.com.br'] },
  { provider: 'Stripe', domains: ['buy.stripe.com', 'checkout.stripe.com'] },
  { provider: 'Mercado Pago', domains: ['mercadopago.com.br', 'mercadopago.com', 'mpago.la', 'mpago.li'] },
];

function whatsappPattern(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'whatsapp:') return 'whatsapp://send';
  if (host === 'wa.me' || host === 'www.wa.me') return 'wa.me';
  if (host === 'api.whatsapp.com') return 'api.whatsapp.com';
  if (host === 'web.whatsapp.com') return 'web.whatsapp.com';
  if ((host === 'whatsapp.com' || host === 'www.whatsapp.com') && u.pathname.startsWith('/send')) return 'whatsapp.com/send';
  if (host === 'chat.whatsapp.com') return 'chat.whatsapp.com';
  return null;
}

function pushUnique(list: string[], value: string, max: number): void {
  if (value && !list.includes(value) && list.length < max) list.push(value);
}

function emptySummary(url: URL): PageSummary {
  return {
    url: clip(url.origin + url.pathname, 600),
    path: clip(url.pathname, 400),
    title: '',
    forms: [],
    iframes: [],
    clickables: [],
    links: {
      whatsapp: { count: 0, texts: [], patterns: [] },
      tel: { count: 0, texts: [] },
      mailto: { count: 0, texts: [] },
      checkout: [],
      thank_you: [],
    },
    site_events: [],
    installed: { gtm: [], meta_pixels: [], ga4: [], google_ads: [], our_script: false },
  };
}

/**
 * Tamanho máximo lido de uma página (caracteres), contado DEPOIS de tirar `<style>`, `<svg>` e comentários
 * (`slimHtml`). O resto é ignorado (limite de CPU do Worker).
 */
export const EXTRACT_MAX_CHARS = 300_000;
/** Teto do texto bruto antes de enxugar (o mesmo do download em `fetchPage`). */
export const SLIM_MAX_INPUT = 2 * 1024 * 1024;
export const TRUNCATED_WARNING = 'Página muito grande: só a primeira parte foi lida.';

/** Janelas para achar o fechamento de uma tag (sem fechamento na janela → a tag é ignorada). */
const WINDOW = { text: 20_000, form: 200_000, raw: EXTRACT_MAX_CHARS };
/** Teto de tags de interesse lidas por página (páginas reais ficam bem abaixo). */
const MAX_OPENINGS = 20_000;
/** Nomes de interesse por tamanho (a busca não cria string para as tags comuns: div, span, img…). */
const OPEN_BY_LEN: Record<number, readonly string[]> = { 1: ['a'], 4: ['form'], 5: ['title', 'style'], 6: ['button', 'script', 'iframe'], 8: ['template', 'noscript'] };

/** Nome em `src[from, from + name.length)` igual a `name` (minúsculo), sem diferenciar maiúsculas. */
function sameName(src: string, from: number, name: string): boolean {
  for (let k = 0; k < name.length; k++) if ((src.charCodeAt(from + k) | 32) !== name.charCodeAt(k)) return false;
  return true;
}
const MAX_ATTRS = 4000;
const FIELD_BY_LEN: Record<number, readonly string[]> = { 5: ['input'], 6: ['select'], 8: ['textarea'] };
const BUTTON_BY_LEN: Record<number, readonly string[]> = { 6: ['button'] };

type Opening = { tag: string; attrs: string; start: number; end: number };

/**
 * Aberturas `<nome …>` por posição (mesma regra do antigo `/<(nomes)\b([^>]{0,4000})>/gi`): nome de interesse,
 * sem diferenciar maiúsculas, e atributos até o primeiro `>` em até 4000 caracteres. O próximo `>` fica
 * guardado e, sem nenhum `>` até o fim, a busca para: aberturas sem `>` repetidas não custam mais que linear.
 */
class Openings {
  private gt = -2;
  private readonly first = new Set<number>();
  constructor(
    private readonly src: string,
    private readonly byLen: Record<number, readonly string[]>,
    firstLetters: string,
  ) {
    for (const ch of firstLetters) this.first.add(ch.charCodeAt(0));
  }
  /** Próxima abertura a partir de `from`, ou null. */
  next(from: number): Opening | null {
    const src = this.src;
    const n = src.length;
    for (let pos = from; pos < n; ) {
      const at = src.indexOf('<', pos);
      if (at < 0) return null;
      if (!this.first.has(src.charCodeAt(at + 1) | 32)) {
        pos = at + 1;
        continue;
      }
      let e = at + 1;
      while (e < n && e - at <= 9 && isWordChar(src.charCodeAt(e))) e++;
      let tag = '';
      for (const t of this.byLen[e - at - 1] ?? []) if (sameName(src, at + 1, t)) tag = t;
      if (tag) {
        if (this.gt !== -1 && this.gt < e) this.gt = src.indexOf('>', e);
        if (this.gt === -1) return null; // nenhum `>` até o fim: não há mais aberturas
        if (this.gt - e <= MAX_ATTRS) return { tag, attrs: src.slice(e, this.gt), start: at, end: this.gt + 1 };
      }
      pos = at + 1;
    }
    return null;
  }
}

const isWordChar = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

/** `<nome` em `pos` (sem diferenciar maiúsculas), seguido de algo que não é letra/número/_. */
function tagAt(src: string, pos: number, name: string): boolean {
  const n = name.length;
  for (let k = 0; k < n; k++) if ((src.charCodeAt(pos + 1 + k) | 32) !== name.charCodeAt(k)) return false;
  return !isWordChar(src.charCodeAt(pos + 1 + n));
}

/**
 * Procura `</nome` seguido de espaço ou `>` a partir de `from` (indexOf + comparação sem maiúsculas).
 * `gone` guarda as tags que já não têm fechamento até o fim: entrada hostil com milhares de aberturas sem
 * fechamento não refaz a busca (custo linear).
 */
function findClose(src: string, from: number, name: string, gone: Set<string>): number {
  if (gone.has(name)) return -1;
  const n = name.length;
  for (let p = src.indexOf('</', from); p >= 0; p = src.indexOf('</', p + 2)) {
    let k = 0;
    while (k < n && (src.charCodeAt(p + 2 + k) | 32) === name.charCodeAt(k)) k++;
    if (k < n) continue;
    const next = src.charCodeAt(p + 2 + n);
    if (Number.isNaN(next) || next === 62 || isSpace(next)) return p;
  }
  gone.add(name);
  return -1;
}

/**
 * Tira da página o que não serve para o resumo e só pesa: blocos `<style>…</style>`, `<svg>…</svg>` e
 * comentários. `<script>` fica inteiro (dataLayer, gtag, fbq, GTM, /s.js), e o que há dentro dele não é
 * mexido. Uma passada com indexOf, linear também em entrada hostil:
 * - comentário sem `-->` e `<style>` sem `</style>` descartam o resto (é o que o navegador faz);
 * - `<svg>` sem `</svg>` descarta só a própria tag de abertura.
 */
export function slimHtml(raw: string): string {
  const src = raw.length > SLIM_MAX_INPUT ? raw.slice(0, SLIM_MAX_INPUT) : raw;
  const out: string[] = [];
  const gone = new Set<string>();
  let keep = 0; // início do trecho ainda não copiado
  // Só `<!`, `<s` e `<S` interessam aqui.
  const next = (from: number) => {
    for (let q = src.indexOf('<', from); q >= 0; q = src.indexOf('<', q + 1)) {
      const c = src.charCodeAt(q + 1);
      if (c === 33 || (c | 32) === 115) return q;
    }
    return -1;
  };
  let p = next(0);
  while (p >= 0) {
    const c = src.charCodeAt(p + 1);
    let skipTo = -1; // fim do bloco descartado
    let resume = p + 1; // de onde continuar procurando
    if (c === 33 && src.startsWith('!--', p + 1)) {
      const end = gone.has('-->') ? -1 : src.indexOf('-->', p + 4);
      if (end < 0) gone.add('-->');
      skipTo = end < 0 ? src.length : end + 3;
    } else if ((c | 32) === 115) {
      if (tagAt(src, p, 'style')) {
        const close = findClose(src, p + 6, 'style', gone);
        skipTo = close < 0 ? src.length : closeEnd(src, close);
      } else if (tagAt(src, p, 'svg')) {
        const close = findClose(src, p + 4, 'svg', gone);
        if (close >= 0) skipTo = closeEnd(src, close);
        else {
          const gt = src.indexOf('>', p);
          skipTo = gt < 0 ? src.length : gt + 1;
        }
      } else if (tagAt(src, p, 'script')) {
        // Conteúdo do script fica como está (pode conter "<svg" ou "<!--" em texto de JS).
        const close = findClose(src, p + 7, 'script', gone);
        resume = close < 0 ? p + 1 : closeEnd(src, close); // sem fechamento: segue como texto comum
      }
    }
    if (skipTo >= 0) {
      // Blocos descartados em sequência viram um espaço só.
      if (p > keep || out.length === 0) out.push(src.slice(keep, p), ' ');
      keep = skipTo;
      resume = skipTo;
    }
    p = resume >= src.length ? -1 : next(resume);
  }
  if (keep === 0) return src;
  out.push(src.slice(keep));
  return out.join('');
}

function closeEnd(src: string, close: number): number {
  const gt = src.indexOf('>', close);
  return gt < 0 ? src.length : gt + 1;
}

const CLOSE_TAGS = new Set(['a', 'form', 'button', 'title', 'script', 'style', 'template', 'noscript', 'iframe']);

/**
 * Fechamentos `</tag` (seguidos de espaço ou `>`) indexados numa passada só com indexOf; cada busca anda
 * para a frente na lista da tag (as buscas de uma tag chegam em ordem crescente). Custo total linear.
 */
class Closer {
  private readonly at = new Map<string, number[]>();
  private readonly ptr = new Map<string, number>();
  constructor(private readonly text: string) {
    const n = text.length;
    for (let p = text.indexOf('</'); p >= 0; p = text.indexOf('</', p + 2)) {
      const f = text.charCodeAt(p + 2) | 32;
      if (f !== 97 && f !== 98 && f !== 102 && f !== 105 && f !== 110 && f !== 115 && f !== 116) continue;
      let e = p + 2;
      while (e < n && e - p < 12) {
        const c = text.charCodeAt(e) | 32;
        if (c < 97 || c > 122) break;
        e++;
      }
      if (e === p + 2) continue;
      const next = e < n ? text.charCodeAt(e) : 62;
      if (next !== 62 && !isSpace(next)) continue;
      const tag = text.slice(p + 2, e).toLowerCase();
      if (!CLOSE_TAGS.has(tag)) continue;
      let list = this.at.get(tag);
      if (!list) this.at.set(tag, (list = []));
      list.push(p);
    }
  }
  /** Índice de `</tag` a partir de `from`, ou -1 se não houver dentro da janela. */
  find(tag: string, from: number, window: number): number {
    const list = this.at.get(tag);
    if (!list) return -1;
    let k = this.ptr.get(tag) ?? 0;
    if (k > 0 && list[k - 1]! >= from) k = 0; // busca para trás (não acontece no passe principal)
    while (k < list.length && list[k]! < from) k++;
    this.ptr.set(tag, k);
    const c = k < list.length ? list[k]! : -1;
    return c >= 0 && c - from <= window ? c : -1;
  }
  /** Fim (depois do `>`) da tag de fechamento que começa em `close`. */
  end(close: number): number {
    const gt = this.text.indexOf('>', close);
    return gt < 0 ? this.text.length : gt + 1;
  }
}

function formSummary(attrsSrc: string, inner: string): Omit<PageSummary['forms'][number], 'selector'> & { selector: string | null } {
  const attrs = parseAttrs(attrsSrc);
  let selector: string | null = null;
  const id = attrs.get('id');
  const name = attrs.get('name');
  if (id) selector = idSelector(id);
  if (!selector && name && /^[\w-]{1,80}$/.test(name)) selector = `form[name="${name}"]`;
  if (!selector) {
    const cls = stableClass(attrs.get('class') ?? '');
    if (cls) selector = `form.${cls}`;
  }

  const fields: PageSummary['forms'][number]['fields'] = [];
  let submit = '';
  const fieldScan = new Openings(inner, FIELD_BY_LEN, 'ist');
  for (let f = fieldScan.next(0); f; f = fieldScan.next(f.end)) {
    const tag = f.tag;
    const fa = parseAttrs(f.attrs);
    const type = tag === 'input' ? (fa.get('type') ?? 'text').toLowerCase() : tag;
    if (type === 'submit' || type === 'image') {
      if (!submit) submit = cleanText(fa.get('value') ?? fa.get('alt') ?? '');
      continue;
    }
    if (['hidden', 'button', 'reset'].includes(type)) continue;
    if (fields.length >= LIMITS.fields) continue;
    fields.push({
      name: clip(fa.get('name') ?? '', 80),
      id: clip(fa.get('id') ?? '', 80),
      type: clip(type, 30),
      placeholder: cleanText(fa.get('placeholder') ?? fa.get('aria-label') ?? ''),
    });
  }
  const closer = new Closer(inner);
  const buttonScan = new Openings(inner, BUTTON_BY_LEN, 'b');
  let checked = 0;
  for (let b = buttonScan.next(0); b && checked < 20; b = buttonScan.next(b.end), checked++) {
    const type = (parseAttrs(b.attrs).get('type') ?? 'submit').toLowerCase();
    if (type !== 'submit') continue;
    const close = closer.find('button', b.end, WINDOW.text);
    if (close < 0) continue;
    submit = cleanText(inner.slice(b.end, close)) || submit;
    break;
  }
  return { selector, fields, submit_text: submit };
}

/** Resume a página para a IA (ver `readPage`). */
export function extractPage(html: string, url: string): PageSummary {
  return readPage(html, url).summary;
}

/**
 * Resume a página em dados compactos para a IA. Determinístico: mesma entrada, mesma saída.
 * Primeiro enxuga (`slimHtml`), depois corta em `EXTRACT_MAX_CHARS` (`truncated` = cortou), depois um passe
 * só por posição: aberturas com indexOf('<'), fechamentos indexados uma vez. Custo linear.
 */
export function readPage(html: string, url: string): { summary: PageSummary; truncated: boolean } {
  const base = new URL(url);
  const sum = emptySummary(base);
  const slim = slimHtml(html);
  const truncated = slim.length > EXTRACT_MAX_CHARS || html.length > SLIM_MAX_INPUT;
  const body = slim.length > EXTRACT_MAX_CHARS ? slim.slice(0, EXTRACT_MAX_CHARS) : slim;
  const closer = new Closer(body);

  const inlineScripts: string[] = [];
  const scriptSrcs: string[] = [];
  const noscripts: string[] = [];
  const rawForms: Array<{ attrs: string; inner: string }> = [];
  let closedForms = 0;
  let formEnd = -1;
  let linkEnd = -1;
  let buttonEnd = -1;
  const baseHost = base.hostname.toLowerCase();
  // Página http(s) comum (não é WhatsApp nem checkout): link relativo fica no próprio site sem precisar de URL.
  const plainBase = /^https?:$/.test(base.protocol) && !whatsappPattern(base) && !CHECKOUTS.some((c) => c.domains.some((d) => hostMatches(baseHost, d)));

  // Aberturas por posição (ver `Openings`); o conteúdo de <script>, <style> e <template> é pulado.
  const scan = new Openings(body, OPEN_BY_LEN, 'abfinst');
  let openings = 0;
  const re = { lastIndex: 0 };
  for (let m = scan.next(0); m && openings < MAX_OPENINGS; m = scan.next(re.lastIndex), openings++) {
    const { tag, attrs: attrsSrc, start } = m;
    const openEnd = m.end;
    re.lastIndex = openEnd;

    switch (tag) {
      case 'iframe': {
        if (sum.iframes.length >= LIMITS.iframes) break;
        const attrs = parseAttrs(attrsSrc);
        const src = attrs.get('src') || attrs.get('data-src') || attrs.get('data-lazy-src') || '';
        const u = src ? hostOf(src, base) : null;
        if (!u || !/^https?:$/.test(u.protocol)) break;
        const host = u.hostname.toLowerCase();
        if (!sum.iframes.some((f) => f.host === host)) sum.iframes.push({ host: clip(host, 253), kind: iframeKind(host) });
        break;
      }
      case 'script': {
        const src = parseAttrs(attrsSrc).get('src');
        if (src) scriptSrcs.push(src);
        const close = closer.find('script', openEnd, WINDOW.raw);
        if (close < 0) break;
        if (!src && close > openEnd) inlineScripts.push(body.slice(openEnd, close));
        re.lastIndex = closer.end(close); // conteúdo do script não é HTML
        break;
      }
      case 'style':
      case 'template': {
        const close = closer.find(tag, openEnd, WINDOW.raw);
        if (close >= 0) re.lastIndex = closer.end(close);
        break;
      }
      case 'noscript': {
        const close = closer.find('noscript', openEnd, WINDOW.text);
        if (close >= 0) noscripts.push(body.slice(openEnd, close));
        break;
      }
      case 'title': {
        if (sum.title) break;
        const close = closer.find('title', openEnd, WINDOW.text);
        if (close >= 0) sum.title = cleanText(body.slice(openEnd, close), 200);
        break;
      }
      case 'form': {
        if (start < formEnd) break; // formulário dentro de formulário não existe em HTML
        const close = closer.find('form', openEnd, WINDOW.form);
        if (close < 0) break;
        closedForms++;
        formEnd = closer.end(close);
        if (rawForms.length < LIMITS.forms) rawForms.push({ attrs: attrsSrc, inner: body.slice(openEnd, close) });
        break;
      }
      case 'button': {
        if (start < formEnd || start < buttonEnd) break;
        const close = closer.find('button', openEnd, WINDOW.text);
        if (close < 0) break;
        buttonEnd = closer.end(close);
        const id = parseAttrs(attrsSrc).get('id');
        if (id) addClickable(sum, id, () => cleanText(body.slice(openEnd, close)));
        break;
      }
      case 'a': {
        if (start < linkEnd) break; // link dentro de link não existe em HTML
        const close = closer.find('a', openEnd, WINDOW.text);
        if (close < 0) break;
        linkEnd = closer.end(close);
        handleLink(sum, base, baseHost, parseAttrs(attrsSrc), body.slice(openEnd, close), start < formEnd, plainBase);
        break;
      }
    }
  }

  for (const f of rawForms) {
    const form = formSummary(f.attrs, f.inner);
    if (!form.selector && closedForms === 1) form.selector = 'form';
    sum.forms.push(form);
  }

  // Avisos do site (dataLayer / gtag) nos scripts inline
  const scripts = inlineScripts.join('\n;\n');
  for (const m of scripts.matchAll(/dataLayer\.push\(\s*\{([\s\S]{0,400}?)\}\s*\)/g)) {
    const ev = /['"]?event['"]?\s*:\s*['"]([^'"\n]{1,80})['"]/.exec(m[1] ?? '');
    if (ev && !ev[1]!.startsWith('gtm.')) pushUnique(sum.site_events, ev[1]!, LIMITS.siteEvents);
  }
  for (const m of scripts.matchAll(/gtag\(\s*['"]event['"]\s*,\s*['"]([^'"\n]{1,80})['"]/g)) {
    pushUnique(sum.site_events, m[1]!, LIMITS.siteEvents);
  }

  // O que já está instalado
  const tagText = `${scripts}\n${scriptSrcs.join('\n')}\n${noscripts.join('\n')}`;
  for (const m of tagText.matchAll(/\bGTM-[A-Z0-9]{4,10}\b/g)) pushUnique(sum.installed.gtm, m[0], LIMITS.ids);
  for (const m of scripts.matchAll(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{5,20})['"]/g)) pushUnique(sum.installed.meta_pixels, m[1]!, LIMITS.ids);
  for (const m of tagText.matchAll(/facebook\.com\/tr\?id=(\d{5,20})/g)) pushUnique(sum.installed.meta_pixels, m[1]!, LIMITS.ids);
  for (const m of tagText.matchAll(/\bG-[A-Z0-9]{6,12}\b/g)) pushUnique(sum.installed.ga4, m[0], LIMITS.ids);
  for (const m of tagText.matchAll(/\bAW-\d{6,12}\b/g)) pushUnique(sum.installed.google_ads, m[0], LIMITS.ids);
  sum.installed.our_script = scriptSrcs.some((src) => {
    const u = hostOf(src, base);
    return !!u && u.pathname === '/s.js';
  });

  return { summary: sum, truncated };
}

/** Trecho que pode ser de página de obrigado (pré-filtro barato antes de montar a URL). */
const THANK_HINT_RE = /obrigad|thank|gracias|sucesso|%/i;

function handleLink(sum: PageSummary, base: URL, baseHost: string, attrs: Map<string, string>, inner: string, inForm: boolean, plainBase: boolean): void {
  const href = (attrs.get('href') ?? '').trim();
  // O texto só é lido quando vai ser guardado (listas cheias não pedem texto).
  let memo: string | undefined;
  const text = () => (memo ??= cleanText(inner) || cleanText(attrs.get('aria-label') ?? attrs.get('title') ?? ''));
  const keep = (list: string[], max: number) => {
    if (list.length < max) pushUnique(list, text(), max);
  };
  const id = attrs.get('id');
  if (/^tel:/i.test(href)) {
    sum.links.tel.count++;
    keep(sum.links.tel.texts, LIMITS.texts);
    return;
  }
  if (/^mailto:/i.test(href)) {
    sum.links.mailto.count++;
    keep(sum.links.mailto.texts, LIMITS.texts);
    return;
  }
  // Link relativo no próprio site (o caso comum): sem montar URL, a menos que pareça página de obrigado.
  const c0 = href.charCodeAt(0);
  const relative = plainBase && href !== '' && ((c0 === 47 && href.charCodeAt(1) !== 47 && href.charCodeAt(1) !== 92) || c0 === 35 || c0 === 63) && !/[\t\n\r\\]/.test(href); // o parser de URL tira tab/quebra e troca \ por /
  if (relative && !THANK_HINT_RE.test(c0 === 47 ? href : base.pathname)) {
    if (id && !inForm) addClickable(sum, id, text());
    return;
  }
  const u = href ? hostOf(href, base) : null;
  if (u) {
    const wa = whatsappPattern(u);
    if (wa) {
      sum.links.whatsapp.count++;
      keep(sum.links.whatsapp.texts, LIMITS.texts);
      pushUnique(sum.links.whatsapp.patterns, wa, 5);
      return;
    }
    const host = u.hostname.toLowerCase();
    const co = /^https?:$/.test(u.protocol) ? CHECKOUTS.find((c) => c.domains.some((d) => hostMatches(host, d))) : undefined;
    if (co) {
      let entry = sum.links.checkout.find((c) => c.host === host);
      if (!entry && sum.links.checkout.length < 10) {
        entry = { provider: co.provider, host: clip(host, 253), count: 0, texts: [] };
        sum.links.checkout.push(entry);
      }
      if (entry) {
        entry.count++;
        keep(entry.texts, LIMITS.checkoutTexts);
      }
      return;
    }
    if (host === baseHost && THANK_YOU_RE.test(u.pathname)) {
      if (!sum.links.thank_you.some((t) => t.path === u.pathname) && sum.links.thank_you.length < LIMITS.thankYou)
        sum.links.thank_you.push({ path: clip(u.pathname, 200), text: text() });
      return;
    }
  }
  if (id && !inForm) addClickable(sum, id, text());
}

function addClickable(sum: PageSummary, id: string, text: string | (() => string)): void {
  if (sum.clickables.length >= LIMITS.clickables) return;
  const selector = idSelector(id);
  if (!selector || sum.clickables.some((c) => c.selector === selector)) return;
  sum.clickables.push({ selector, text: typeof text === 'string' ? text : text() });
}
