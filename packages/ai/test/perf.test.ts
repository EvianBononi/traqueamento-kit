import { describe, expect, it } from 'vitest';
import { EXTRACT_MAX_CHARS, extractPage, parseGtmExport, parsePublicGtm, readPage } from '../src/index';
import publicJs from './fixtures/gtm-public.js.txt?raw';

/** Tempo da melhor de 3 execuções (a primeira aquece o JIT). */
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`  ${best.toFixed(2)} ms`);
  return best;
}

const CEILING = 150;
const URL_ = 'https://www.cliente.com.br/lp';

function realisticPage(bytes: number): string {
  const head = `<!doctype html><html><head><title>Página &amp; teste</title><style>${'.c{color:red}'.repeat(200)}</style>
<script>window.dataLayer=window.dataLayer||[];dataLayer.push({event:'page_ready'});fbq('init','123456789012345');</script>
<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script></head><body>`;
  const block = (i: number) => `<section class="sec-${i}"><div class="row"><div class="col"><h2>Título da seção ${i}</h2>
<p>Texto de exemplo com <strong>negrito</strong>, <em>ênfase</em> e um <a href="/sobre#${i}" id="lk${i}">link interno</a>.</p>
<!-- comentário ${i} -->
<a class="btn" href="https://wa.me/5511999999999?text=oi">Fale no WhatsApp</a>
<a href="https://pay.hotmart.com/X${i}">Comprar</a>
<button id="b${i}" type="button">Saiba mais</button>
<img src="/img/${i}.webp" alt="foto ${i}"><ul>${'<li>item da lista com texto</li>'.repeat(5)}</ul></div></div></section>\n`;
  const form = `<form id="f-main"><input name="nome" placeholder="Nome"><input type="email" name="email"><button type="submit">Enviar</button></form>`;
  let out = head + form;
  for (let i = 0; out.length < bytes; i++) out += block(i);
  return `${out}</body></html>`;
}

describe('desempenho (custo linear, limite de CPU do Worker)', () => {
  it('400 KB de <a> sem </a>', () => {
    const html = `<html><body>${'<a href="https://wa.me/1">x'.repeat(Math.ceil(400_000 / 28))}</body></html>`;
    expect(time(() => extractPage(html, URL_))).toBeLessThan(CEILING);
  });

  it('400 KB de <a> com um único </a> no fim', () => {
    const html = `<html><body>${'<a>'.repeat(133_000)}</a></body></html>`;
    expect(time(() => extractPage(html, URL_))).toBeLessThan(CEILING);
  });

  it('um link com 200 mil letras (no texto e no endereço)', () => {
    const big = 'a'.repeat(200_000);
    const html = `<a href="https://x.com/${big}">${big}</a><a href="https://wa.me/1">${big}@${big}</a><p>${'9'.repeat(200_000)}</p>`;
    expect(time(() => extractPage(html, URL_))).toBeLessThan(CEILING);
  });

  it('comentários e tags sem fim', () => {
    const html = `${'<!--'.repeat(50_000)}${'<form><script><title><button><noscript>'.repeat(5_000)}`;
    expect(time(() => extractPage(html, URL_))).toBeLessThan(CEILING);
  });

  it('500 KB de HTML realista', () => {
    const html = realisticPage(500_000);
    expect(html.length).toBeGreaterThan(500_000);
    let s!: ReturnType<typeof extractPage>;
    expect(time(() => (s = extractPage(html, URL_)))).toBeLessThan(CEILING);
    expect(s.forms[0]!.selector).toBe('#f-main');
    expect(s.links.whatsapp.count).toBeGreaterThan(100);
    expect(s.installed.gtm).toEqual(['GTM-ABC1234']);
    expect(s.site_events).toEqual(['page_ready']);
  });

  it('HTML acima de 300 KB (já enxuto) é cortado e avisa', () => {
    const html = `${'<p>texto</p>'.repeat(Math.ceil(EXTRACT_MAX_CHARS / 12))}<a href="https://wa.me/1">depois do corte</a>`;
    const r = readPage(html, URL_);
    expect(r.summary.links.whatsapp.count).toBe(0);
    expect(r.truncated).toBe(true);
    expect(readPage('<p>pequena</p>', URL_).truncated).toBe(false);
  });

  it('300 KB de <svg>/<style> antes do WhatsApp e do formulário: os dois aparecem (o corte vale depois de enxugar)', () => {
    const svg = `<svg viewBox="0 0 512 512"><path d="${'M256 8C119 8 8 119 8 256s111 248 248 248 '.repeat(40)}"/><title>ícone</title></svg>`;
    const css = `<style>${'.a{color:red}@media(max-width:600px){.b{padding:0}}'.repeat(80)}</style>`;
    let junk = '';
    while (junk.length < 300_000) junk += svg + css + '<!-- bloco -->';
    const html = `<html><head><title>LP</title></head><body>${junk}<p>conteúdo</p><a href="https://wa.me/5511999999999">WhatsApp</a><form id="contato"><input type="email" name="email"><button type="submit">Enviar</button></form></body></html>`;
    expect(html.length).toBeGreaterThan(300_000);
    const r = readPage(html, URL_);
    expect(r.truncated).toBe(false);
    expect(r.summary.links.whatsapp.count).toBe(1);
    expect(r.summary.forms.map((f) => f.selector)).toEqual(['#contato']);
    expect(r.summary.title).toBe('LP');
  });

  it('entrada hostil de 300 KB continua linear (<svg, <style e <!-- sem fechar, <form repetido, aspas abertas)', () => {
    const cases = [
      '<svg>'.repeat(60_000),
      `${'<svg x="'.repeat(40_000)}<a href="https://wa.me/1">x</a>`,
      `${'<!--'.repeat(75_000)}`,
      `<p>a</p>${'<style>'.repeat(40_000)}`,
      '<form id="f"><input name="a">'.repeat(10_000),
      `<a href="${'"'.repeat(1)}${'<a title=\''.repeat(25_000)}`,
      `${'<script>'.repeat(35_000)}${'</svg>'.repeat(10_000)}`,
    ];
    for (const html of cases) {
      expect(html.length).toBeGreaterThan(200_000);
      expect(time(() => extractPage(html, URL_))).toBeLessThan(CEILING);
    }
  });

  it('página normal (300 KB) fica bem abaixo do teto', () => {
    const html = realisticPage(300_000);
    expect(time(() => readPage(html, URL_))).toBeLessThan(CEILING / 3);
  });

  it('gtm.js público de ~1 MB', () => {
    const filler = `var x${'1'.repeat(10)}="${'abc\\"def{}'.repeat(10)}";\n`;
    let js = publicJs;
    while (js.length < 1024 * 1024 - filler.length) js += filler;
    expect(time(() => parsePublicGtm(js, 'GTM-PUB1234'))).toBeLessThan(CEILING);
    expect(parsePublicGtm(js, 'GTM-PUB1234').platforms.ga4_ids).toEqual(['G-PUBTESTE01']);
  });

  it('gtm.js com resource enorme (1 MB de macros) e sem "resource"', () => {
    const macros = Array.from({ length: 20_000 }, (_, i) => ({ function: '__c', vtp_value: `valor-${i}-${'x'.repeat(30)}` }));
    const js = `var data = {"resource": ${JSON.stringify({ macros, tags: [], predicates: [], rules: [] })}};`;
    expect(js.length).toBeGreaterThan(900_000);
    expect(time(() => parsePublicGtm(js, 'GTM-BIG1234'))).toBeLessThan(CEILING);
    expect(time(() => parsePublicGtm('{'.repeat(1024 * 1024), 'GTM-BIG1234'))).toBeLessThan(CEILING);
  });

  it('arquivo exportado: constantes encadeadas não explodem', () => {
    const variable = [{ name: 'v0', type: 'c', parameter: [{ type: 'TEMPLATE', key: 'value', value: 'x'.repeat(100) }] }];
    for (let i = 1; i < 30; i++) variable.push({ name: `v${i}`, type: 'c', parameter: [{ type: 'TEMPLATE', key: 'value', value: `{{v${i - 1}}}{{v${i - 1}}}{{v${i - 1}}}` }] });
    const tag = Array.from({ length: 200 }, (_, i) => ({ name: `t${i}`, type: 'html', parameter: [{ type: 'TEMPLATE', key: 'html', value: '{{v29}}{{v29}}' }], firingTriggerId: [] }));
    const json = { containerVersion: { container: { publicId: 'GTM-EXP1234' }, tag, trigger: [], variable } };
    expect(time(() => parseGtmExport(json))).toBeLessThan(CEILING);
  });
});
