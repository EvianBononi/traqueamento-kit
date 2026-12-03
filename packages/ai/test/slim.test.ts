import { describe, expect, it } from 'vitest';
import { slimHtml } from '../src/index';

describe('slimHtml', () => {
  it('tira <style>, <svg> e comentários (sem diferenciar maiúsculas) e mantém o resto', () => {
    const html = '<p>a</p><STYLE type="x">.a{}</style ><svg viewBox="0"><path d="M1"/><title>t</title></SVG><!-- c --><a href="/x">b</a>';
    expect(slimHtml(html)).toBe('<p>a</p> <a href="/x">b</a>');
  });

  it('<script> fica inteiro, inclusive "<svg" e "<!--" dentro do JS', () => {
    const js = '<script>var s="<svg>"; dataLayer.push({event:"x"}); // <!-- não é comentário de HTML</script>';
    expect(slimHtml(`${js}<svg></svg><p>ok</p>`)).toBe(`${js} <p>ok</p>`);
  });

  it('sem fechamento: comentário e <style> descartam o resto; <svg> descarta só a própria tag', () => {
    expect(slimHtml('<p>a</p><!-- sem fim <a href="/x">b</a>')).toBe('<p>a</p> ');
    expect(slimHtml('<p>a</p><style>.a{} <a href="/x">b</a>')).toBe('<p>a</p> ');
    expect(slimHtml('<p>a</p><svg viewBox="0"><a href="/x">b</a>')).toBe('<p>a</p> <a href="/x">b</a>');
    expect(slimHtml('<script>sem fim <style>x</style>')).toBe('<script>sem fim  ');
  });

  it('nomes parecidos não contam', () => {
    const html = '<svgx>a</svgx><styles>b</styles><s>c</s>';
    expect(slimHtml(html)).toBe(html);
  });
});
