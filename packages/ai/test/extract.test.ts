import { describe, expect, it } from 'vitest';
import { extractPage, pageSummarySchema } from '../src/index';
import lpForm from './fixtures/lp-form-id.html?raw';
import lpGhl from './fixtures/lp-ghl-iframe.html?raw';
import whatsapp from './fixtures/whatsapp-obrigado.html?raw';
import datalayer from './fixtures/datalayer-schedule.html?raw';
import pixelGtm from './fixtures/pixel-gtm.html?raw';

describe('extractPage', () => {
  it('formulário com id: seletor #id, campos sem valores, texto do botão', () => {
    const s = extractPage(lpForm, 'https://www.cliente.com.br/diagnostico?utm_source=fb');
    expect(s.url).toBe('https://www.cliente.com.br/diagnostico');
    expect(s.path).toBe('/diagnostico');
    expect(s.title).toBe('Diagnóstico Gratuito & Consultoria');
    expect(s.forms).toEqual([
      {
        selector: '#form-diagnostico',
        fields: [
          { name: 'nome', id: 'nome', type: 'text', placeholder: 'Seu nome' },
          { name: 'email', id: 'email', type: 'email', placeholder: '…' },
          { name: 'telefone', id: '', type: 'tel', placeholder: '…' },
          { name: 'faturamento', id: '', type: 'select', placeholder: '' },
        ],
        submit_text: 'Quero meu diagnóstico',
      },
    ]);
    expect(s.clickables).toEqual([
      { selector: '#btn-topo', text: 'Começar agora' },
      { selector: '#abrir-video', text: 'Ver vídeo' },
    ]);
    expect(s.installed.our_script).toBe(false);
  });

  it('não vaza valores de campos (PII)', () => {
    const json = JSON.stringify(extractPage(lpForm, 'https://www.cliente.com.br/'));
    expect(json).not.toContain('Maria');
    expect(json).not.toContain('maria@exemplo.com.br');
    expect(json).not.toContain('facebook');
    expect(json).not.toContain('99999');
  });

  it('LP só com quadro do GHL', () => {
    const s = extractPage(lpGhl, 'https://aula.cliente.com.br/');
    expect(s.forms).toEqual([]);
    expect(s.iframes).toEqual([
      { host: 'api.leadconnectorhq.com', kind: 'ghl' },
      { host: 'www.youtube.com', kind: 'video' },
    ]);
  });

  it('3 botões de WhatsApp, tel, mailto, checkout e link para /obrigado', () => {
    const s = extractPage(whatsapp, 'https://clinica.com.br/lp');
    expect(s.links.whatsapp.count).toBe(3);
    expect(s.links.whatsapp.patterns).toEqual(['wa.me', 'api.whatsapp.com']);
    expect(s.links.whatsapp.texts).toEqual(['Fale no WhatsApp', 'Agendar pelo WhatsApp', 'Chamar … agora']);
    expect(s.links.tel).toEqual({ count: 1, texts: ['Ligar'] });
    expect(s.links.mailto).toEqual({ count: 1, texts: ['…'] });
    expect(s.links.checkout).toEqual([{ provider: 'Hotmart', host: 'pay.hotmart.com', count: 1, texts: ['Comprar o curso'] }]);
    expect(s.links.thank_you).toEqual([{ path: '/obrigado', text: 'Já agendei' }]);
    expect(JSON.stringify(s)).not.toContain('5511999998888');
  });

  it('avisos do site: dataLayer.push e gtag event (ignora gtm.*)', () => {
    const s = extractPage(datalayer, 'https://clinica.com.br/agendar');
    expect(s.site_events).toEqual(['schedule', 'clique_cta']);
    expect(s.iframes).toEqual([{ host: 'calendly.com', kind: 'calendly' }]);
  });

  it('Pixel, GTM, GA4, Google Ads e o nosso script já instalados', () => {
    const s = extractPage(pixelGtm, 'https://cliente.com.br/');
    expect(s.installed).toEqual({
      gtm: ['GTM-ABC1234'],
      meta_pixels: ['123456789012345'],
      ga4: ['G-ABCDEF1234'],
      google_ads: ['AW-987654321'],
      our_script: true,
    });
    expect(s.forms[0]!.selector).toBe('form[name="contato"]');
    expect(s.forms[0]!.submit_text).toBe('Enviar');
  });

  it('é determinístico, compacto e passa no próprio esquema', () => {
    for (const h of [lpForm, lpGhl, whatsapp, datalayer, pixelGtm]) {
      const a = extractPage(h, 'https://x.com.br/p');
      expect(extractPage(h, 'https://x.com.br/p')).toEqual(a);
      expect(pageSummarySchema.safeParse(a).success).toBe(true);
      expect(JSON.stringify(a).length).toBeLessThan(4000);
    }
  });

  it('limita o tamanho mesmo com página enorme', () => {
    const many = Array.from({ length: 500 }, (_, i) => `<form id="f${i}"><input name="a${i}"></form><a href="https://wa.me/1" id="w${i}">WhatsApp ${i}</a><button id="b${i}">B</button>`).join('');
    const s = extractPage(`<html><body>${many}</body></html>`, 'https://x.com.br/');
    expect(s.forms.length).toBe(10);
    expect(s.links.whatsapp.texts.length).toBe(10);
    expect(s.clickables.length).toBe(15);
    expect(pageSummarySchema.safeParse(s).success).toBe(true);
    expect(JSON.stringify(s).length).toBeLessThan(12000);
  });

  it('sem id nem nome: classe estável; vários formulários sem seletor estável ficam null', () => {
    const s = extractPage(
      '<form class="css-abc123 lead-form"><input name="e"></form><form class="Xy7Ab9"><input name="f"></form>',
      'https://x.com.br/',
    );
    expect(s.forms.map((f) => f.selector)).toEqual(['form.lead-form', null]);
  });
});
