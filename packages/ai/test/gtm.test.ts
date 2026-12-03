import { describe, expect, it } from 'vitest';
import {
  AiError,
  extractPage,
  adsName,
  fetchPublicGtm,
  gtmIdsFromSummary,
  gtmSummarySchema,
  parseGtmExport,
  parsePublicGtm,
} from '../src/index';
import exportJson from './fixtures/gtm-export.json';
import publicJs from './fixtures/gtm-public.js.txt?raw';
import pixelGtm from './fixtures/pixel-gtm.html?raw';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    expect(e).toBeInstanceOf(AiError);
    return (e as AiError).code;
  }
}

describe('parseGtmExport', () => {
  const g = parseGtmExport(exportJson);
  const byName = (n: string) => g.tags.find((t) => t.name === n)!;

  it('ids e conversões com variáveis constantes resolvidas (inclusive encadeadas)', () => {
    expect(g.container_id).toBe('GTM-TESTE12');
    expect(g.source).toBe('export');
    expect(g.platforms.meta_pixel_ids).toEqual(['111222333444555']);
    expect(g.platforms.ga4_ids).toEqual(['G-TESTE12345']);
    expect(g.platforms.openai_pixel_ids).toEqual(['oaiPixelTeste1']);
    expect(g.platforms.google_ads).toEqual([
      {
        conversion_id: 'AW-123456789',
        conversions: [
          // Nome da tag sem "01 | " e "Google Ads - "; pista de quando dispara tirada do gatilho da tag.
          { name: 'Lead', label: 'LeadLabel_abc', hint: { kind: 'form' } },
          { name: 'Contato', label: 'ContatoLabel_xyz', hint: { kind: 'link', value: 'api.whatsapp' } },
          { name: 'Agendamento', label: 'LiteralLabel9', hint: { kind: 'datalayer', value: 'schedule' } },
        ],
      },
    ]);
    expect(g.platforms.other).toEqual([
      { name: 'TikTok', hint: '00 | TikTok - PageView' },
      { name: 'Modelo personalizado', hint: '0 | Cookie Creator' },
    ]);
    expect(g.server_side_hint).toContain('https://sgtm.exemplo.com.br');
  });

  it('tags da Meta (padrão e personalizado), gatilhos e exceções', () => {
    expect(byName('00 | Meta - PageView')).toMatchObject({ platform: 'meta', event_name: 'PageView', custom: false, triggers: [{ kind: 'all_pages', conditions: [] }] });
    expect(byName('01 | Meta - Lead')).toEqual({
      name: '01 | Meta - Lead',
      platform: 'meta',
      event_name: 'Lead',
      custom: false,
      triggers: [
        { kind: 'form_submit', conditions: [] },
        { kind: 'custom_event', event: 'lead_site', conditions: [] },
      ],
      exceptions: [{ kind: 'custom_event', event: 'lead_site', conditions: [{ variable: 'Page Path', op: 'contains', value: '/lp-antiga' }] }],
    });
    expect(byName('02 | Meta - Form View')).toMatchObject({ event_name: 'FormView', custom: true });
    expect(byName('01 | Meta - Contact WhatsApp').paused).toBe(true);
    expect(byName('01 | Meta - Lead obrigado').triggers).toEqual([
      {
        kind: 'page_view',
        conditions: [
          { variable: 'Page Path', op: 'equals', value: '/obrigado' },
          { variable: 'Page Hostname', op: 'not_contains', value: 'staging' },
        ],
      },
    ]);
    expect(byName('02 | Meta - Agendamento').triggers).toEqual([
      { kind: 'custom_event', event: 'schedule', conditions: [{ variable: 'Page Path', op: 'starts_with', value: '/form-' }] },
    ]);
  });

  it('GA4, Google Ads, OpenAI e HTML desconhecido', () => {
    expect(byName('01 | GA4 - Lead')).toMatchObject({ platform: 'ga4', event_name: 'generate_lead' });
    expect(byName('01 | Google Ads - Contato')).toMatchObject({
      platform: 'google_ads',
      conversion_label: 'ContatoLabel_xyz',
      triggers: [{ kind: 'link_click', conditions: [{ variable: 'Click URL', op: 'regex', value: 'api.whatsapp|wa.me' }] }],
    });
    expect(byName('01 | OpenAI - Contato WhatsApp')).toMatchObject({ platform: 'openai', event_name: 'contactwpp', custom: true });
    expect(byName('00 | OpenAI - Base')).toMatchObject({ platform: 'openai', event_name: 'page_viewed', custom: false });
    expect(byName('00 | TikTok - PageView').platform).toBe('other');
    expect(g.tags.some((t) => t.name === '0 | Vinculador de conversões')).toBe(false);
    expect(gtmSummarySchema.safeParse(g).success).toBe(true);
  });

  it('arquivo que não é do GTM', () => {
    expect(() => parseGtmExport({})).toThrowError(AiError);
    expect(() => parseGtmExport('texto')).toThrowError(AiError);
    expect(() => parseGtmExport(null)).toThrowError(AiError);
  });

  it('campos estranhos não quebram', () => {
    const r = parseGtmExport({ containerVersion: { tag: [null, 1, { type: 'html' }, { type: 'awct', parameter: 'x' }], trigger: [{}], variable: 'x' } });
    expect(r.container_id).toBe('');
    expect(gtmSummarySchema.safeParse(r).success).toBe(true);
  });
});

describe('parsePublicGtm', () => {
  const g = parsePublicGtm(publicJs, 'GTM-PUB1234');

  it('lê data.resource: macros, tags, predicates e rules', () => {
    expect(g.source).toBe('public');
    expect(g.container_id).toBe('GTM-PUB1234');
    expect(g.platforms.meta_pixel_ids).toEqual(['222333444555666']);
    expect(g.platforms.ga4_ids).toEqual(['G-PUBTESTE01']);
    expect(g.platforms.google_ads).toEqual([
      // GTM público não tem nomes: o nome fica vazio (o rótulo nunca vira nome).
      {
        conversion_id: 'AW-555666777',
        conversions: [
          { name: '', label: 'PubLeadLabel', hint: { kind: 'form' } },
          { name: '', label: 'PubWppLabel', hint: { kind: 'link', value: 'wa.me' } },
        ],
      },
    ]);
    expect(g.server_side_hint).toContain('sgtm.exemplo.com.br');
  });

  it('gatilhos: formulário (sem a checagem interna de gatilho), clique de link com regex, página, evento com "unless"', () => {
    const [leadAds, wppAds, , ga4Lead, metaLead, metaObrigado] = g.tags;
    expect(leadAds).toMatchObject({ platform: 'google_ads', conversion_label: 'PubLeadLabel', triggers: [{ kind: 'form_submit', conditions: [] }] });
    expect(wppAds!.triggers).toEqual([{ kind: 'link_click', conditions: [{ variable: 'Click URL', op: 'regex', value: 'wa\\.me|api\\.whatsapp' }] }]);
    expect(ga4Lead!.triggers[1]).toEqual({ kind: 'custom_event', event: 'agendou', conditions: [{ variable: 'Page Path', op: 'not_starts_with', value: '/teste' }] });
    expect(metaLead).toMatchObject({ platform: 'meta', event_name: 'Lead', custom: false });
    expect(metaLead!.exceptions).toEqual([{ kind: 'page_view', conditions: [{ variable: 'Page Path', op: 'starts_with', value: '/teste' }] }]);
    expect(metaObrigado).toMatchObject({ platform: 'meta', event_name: 'ViuObrigado', custom: true });
    expect(metaObrigado!.triggers).toEqual([{ kind: 'page_view', conditions: [{ variable: 'Page Path', op: 'contains', value: '/obrigado' }] }]);
  });

  it('o que não entende vira other, nunca erro', () => {
    expect(g.tags.at(-1)).toEqual({ platform: 'other', triggers: [], exceptions: [] });
    expect(g.platforms.other.map((o) => o.name)).toEqual(['TikTok', 'Modelo personalizado']);
    for (const junk of ['', 'var data = {', 'var data = {"resource": {"tags": 5, "rules": [[["add", 99]]]}};', 'x'.repeat(1000)]) {
      const r = parsePublicGtm(junk, 'GTM-JUNK1');
      expect(gtmSummarySchema.safeParse(r).success).toBe(true);
    }
    expect(parsePublicGtm('lixo', 'GTM-JUNK1').platforms.other[0]!.name).toBe('GTM');
  });
});

describe('adsName', () => {
  it('tira a numeração e o prefixo "Google Ads - "', () => {
    expect(adsName('Google Ads - Contact')).toBe('Contact');
    expect(adsName('01 | Google Ads - Lead')).toBe('Lead');
    expect(adsName('google ads: Compra')).toBe('Compra');
    expect(adsName('Conversão de agendamento')).toBe('Conversão de agendamento');
    expect(adsName(undefined)).toBe('');
  });
});

describe('fetchPublicGtm', () => {
  it('valida o id e não chama fetch com id inválido', async () => {
    let called = 0;
    const f = (async () => {
      called++;
      return new Response('');
    }) as typeof fetch;
    for (const id of ['GTM-1', 'gtm-abc1234; x', 'GTM-ABC1234&id=GTM-X', 'https://evil.com', 'GTM-ABCDEFGHIJKLM']) {
      expect(await code(fetchPublicGtm(id, { fetch: f }))).toBe('gtm_id_invalido');
    }
    expect(called).toBe(0);
  });

  it('busca no host fixo do Google e resume', async () => {
    const urls: string[] = [];
    const f = (async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return new Response(publicJs, { headers: { 'content-type': 'application/javascript' } });
    }) as typeof fetch;
    const g = await fetchPublicGtm('GTM-PUB1234', { fetch: f });
    expect(urls).toEqual(['https://www.googletagmanager.com/gtm.js?id=GTM-PUB1234']);
    expect(g.platforms.ga4_ids).toEqual(['G-PUBTESTE01']);
  });

  it('404, redirecionamento, tamanho e tempo', async () => {
    expect(await code(fetchPublicGtm('GTM-NAO1234', { fetch: (async () => new Response('', { status: 404 })) as typeof fetch }))).toBe('gtm_nao_encontrado');
    expect(
      await code(fetchPublicGtm('GTM-RED1234', { fetch: (async () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/' } })) as typeof fetch })),
    ).toBe('falha_acesso');
    expect(
      await code(
        fetchPublicGtm('GTM-BIG1234', {
          fetch: (async () => new Response('x', { headers: { 'content-length': String(3 * 1024 * 1024 + 1) } })) as typeof fetch,
        }),
      ),
    ).toBe('pagina_grande');
    const slow = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('abort'))))) as typeof fetch;
    expect(await code(fetchPublicGtm('GTM-SLO1234', { fetch: slow, timeoutMs: 20 }))).toBe('tempo_esgotado');
  });
});

describe('gtmIdsFromSummary', () => {
  it('ids de GTM achados na página', () => {
    expect(gtmIdsFromSummary(extractPage(pixelGtm, 'https://cliente.com.br/'))).toEqual(['GTM-ABC1234']);
    expect(gtmIdsFromSummary(extractPage('<p>nada</p>', 'https://cliente.com.br/'))).toEqual([]);
  });
});
