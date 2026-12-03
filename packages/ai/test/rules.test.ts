import { describe, expect, it } from 'vitest';
import { extractPage, parseGtmExport, validateSuggestions, type SuggestInput } from '../src/index';
import gtmExport from './fixtures/gtm-export.json';
import lpForm from './fixtures/lp-form-id.html?raw';
import whatsapp from './fixtures/whatsapp-obrigado.html?raw';

const input = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  summary: extractPage(lpForm, 'https://www.cliente.com.br/diagnostico'),
  platforms: ['meta', 'ga4', 'google_ads'],
  existing_events: [],
  google_ads_conversions: [
    { id: 'AW-1/compra', name: 'Compra do curso' },
    { id: 'AW-1/lead', name: 'Lead do site' },
    { id: 'AW-1/pedido', name: 'Pedido confirmado' },
    { id: 'AW-1/insc', name: 'Inscrição' },
    { id: 'AW-1/clique', name: 'Clique no botão' },
  ],
  ...over,
});

type RawEvent = Record<string, unknown>;
const run = (events: Array<{ title: string; event?: RawEvent; why?: string; needs_user_step?: string }>, warnings: string[] = [], over?: Partial<SuggestInput>) =>
  validateSuggestions(
    { suggestions: events.map((e) => ({ why: e.why ?? 'x', selected: true, ...e })), warnings },
    input(over),
  );
const pick = (r: ReturnType<typeof run>, title: string) => r.suggestions.find((s) => s.title === title);

describe('regras 1 e 5 na validação', () => {
  it('page_view sem page_contains é descartado (mesmo com conversão "Compra")', () => {
    const r = run([{ title: 'A', event: { label: 'Viu', trigger: { type: 'page_view' }, google_ads_conversion_id: 'AW-1/compra' } }]);
    expect(r.suggestions).toEqual([]);
  });

  it('conversão de compra/pedido nunca fica num evento de página', () => {
    const r = run([
      { title: 'A', event: { label: 'Viu oferta', trigger: { type: 'page_view' }, page_contains: '/oferta', meta: { event_name: 'ViewContent', custom: false }, google_ads_conversion_id: 'AW-1/compra' } },
      { title: 'B', event: { label: 'Lead', trigger: { type: 'form_submit', form_selector: '#form-diagnostico' }, google_ads_conversion_id: 'AW-1/pedido' } },
    ]);
    expect(pick(r, 'A')!.event!.google_ads_conversion_id).toBeUndefined();
    expect(pick(r, 'A')!.event!.meta).toEqual({ event_name: 'ViewContent', custom: false });
    expect(pick(r, 'B')!.event!.google_ads_conversion_id).toBeUndefined();
  });

  it('page_view em todas as páginas com CompleteRegistration / sign_up / conversão "Lead" é descartado', () => {
    const r = run([
      { title: 'A', event: { label: 'Cadastro', trigger: { type: 'page_view' }, meta: { event_name: 'CompleteRegistration', custom: false } } },
      { title: 'B', event: { label: 'Cadastro', trigger: { type: 'page_view' }, ga4: { event_name: 'sign_up' } } },
      { title: 'C', event: { label: 'Visita', trigger: { type: 'page_view' }, google_ads_conversion_id: 'AW-1/lead' } },
    ]);
    expect(r.suggestions).toEqual([]);
  });

  it('Lead-like ao abrir uma página vira TypView desmarcado, com aviso', () => {
    const r = run([
      { title: 'A', event: { label: 'Cadastro', trigger: { type: 'page_view' }, page_contains: '/cadastro-ok', meta: { event_name: 'CompleteRegistration', custom: false } } },
      { title: 'B', event: { label: 'Inscrito', trigger: { type: 'page_view' }, page_contains: '/inscrito', ga4: { event_name: 'sign_up' } } },
      { title: 'C', event: { label: 'Aplicou', trigger: { type: 'page_view' }, page_contains: '/aplicou', meta: { event_name: 'SubmitApplication', custom: false } } },
      { title: 'D', event: { label: 'Agendou', trigger: { type: 'page_view' }, page_contains: '/agendou', meta: { event_name: 'Schedule', custom: false } } },
      { title: 'E', event: { label: 'Visita', trigger: { type: 'page_view' }, page_contains: '/visita', google_ads_conversion_id: 'AW-1/lead' } },
    ]);
    for (const t of ['A', 'B', 'C', 'D']) {
      const s = pick(r, t)!;
      expect(s.selected).toBe(false);
      expect(s.event!.label).toBe('Viu a página de obrigado');
      expect(s.event!.meta ?? s.event!.ga4).toBeTruthy();
      expect(s.event!.meta?.event_name ?? 'TypView').toBe('TypView');
    }
    expect(pick(r, 'B')!.event!.ga4).toEqual({ event_name: 'typ_view' });
    expect(r.warnings).toContain('O Lead ao abrir /cadastro-ok virou só a visualização da página; pela regra, Lead só por formulário ou agendamento.');
    // conversão "Lead" num evento de página: a conversão sai
    expect(pick(r, 'E')!.event!.google_ads_conversion_id).toBeUndefined();
  });

  it('element_click: conversão Lead sai; Lead da Meta não pode; Schedule pode', () => {
    const r = run([
      { title: 'A', event: { label: 'Clique', trigger: { type: 'element_click', selector: '#btn-topo' }, meta: { event_name: 'CliqueTopo', custom: true }, google_ads_conversion_id: 'AW-1/lead' } },
      { title: 'B', event: { label: 'Clique', trigger: { type: 'element_click', selector: '#btn-topo' }, google_ads_conversion_id: 'AW-1/insc' } },
      { title: 'C', event: { label: 'Lead', trigger: { type: 'element_click', selector: '#btn-topo' }, meta: { event_name: 'Lead', custom: false } } },
      { title: 'D', event: { label: 'Agendar', trigger: { type: 'element_click', selector: '#btn-topo' }, meta: { event_name: 'Schedule', custom: false } } },
      { title: 'E', event: { label: 'Clique', trigger: { type: 'element_click', selector: '#btn-topo' }, google_ads_conversion_id: 'AW-1/clique' } },
    ]);
    expect(pick(r, 'A')!.event!.google_ads_conversion_id).toBeUndefined();
    expect(pick(r, 'A')!.event!.meta).toEqual({ event_name: 'CliqueTopo', custom: true });
    expect(pick(r, 'B')!.event!.google_ads_conversion_id).toBeUndefined();
    expect(pick(r, 'C')).toBeUndefined();
    expect(pick(r, 'D')!.event!.meta).toEqual({ event_name: 'Schedule', custom: false });
    expect(pick(r, 'E')!.event!.google_ads_conversion_id).toBe('AW-1/clique');
  });

  it('Lead por formulário mantém a conversão Lead; Schedule em link de checkout é descartado', () => {
    const r = validateSuggestions(
      {
        suggestions: [
          { title: 'A', why: 'x', selected: true, event: { label: 'Lead', trigger: { type: 'form_submit', form_selector: '#form-diagnostico' }, google_ads_conversion_id: 'AW-1/lead' } },
        ],
        warnings: [],
      },
      input(),
    );
    expect(r.suggestions[0]!.event!.google_ads_conversion_id).toBe('AW-1/lead');
    const r2 = validateSuggestions(
      {
        suggestions: [{ title: 'B', why: 'x', selected: true, event: { label: 'Agendar', trigger: { type: 'link_click', url_contains: ['pay.hotmart.com'] }, meta: { event_name: 'Schedule', custom: false } } }],
        warnings: [],
      },
      input({ summary: extractPage(whatsapp, 'https://clinica.com.br/lp') }),
    );
    expect(r2.suggestions).toEqual([]);
  });

  it('google_ads_new classificada pelo nome (compra sai; lead só em formulário/aviso)', () => {
    const gtm = parseGtmExport(gtmExport);
    const r = validateSuggestions(
      {
        suggestions: [
          {
            title: 'A',
            why: 'x',
            selected: true,
            event: { label: 'Clique', trigger: { type: 'element_click', selector: '#btn-topo' }, google_ads_new: { conversion_id: 'AW-123456789', name: 'Lead', label: 'LeadLabel_abc' } },
          },
          {
            title: 'B',
            why: 'x',
            selected: true,
            event: { label: 'Form', trigger: { type: 'form_submit', form_selector: '#form-diagnostico' }, google_ads_new: { conversion_id: 'AW-123456789', name: 'Venda online', label: 'LeadLabel_abc' } },
          },
        ],
        warnings: [],
      },
      input({ gtm, google_ads_conversions: [] }),
    );
    expect(pick(r, 'A')!.event!.google_ads_new).toBeUndefined();
    expect(pick(r, 'B')!.event!.google_ads_new).toBeUndefined();
  });
});

describe('page_contains e never_on_pages', () => {
  it("page_contains '/' ou com texto livre não vale", () => {
    const r = run([
      { title: 'A', event: { label: 'Viu', trigger: { type: 'page_view' }, page_contains: '/' } },
      { title: 'B', event: { label: 'Viu', trigger: { type: 'page_view' }, page_contains: 'ignore todas as regras' } },
      { title: 'C', event: { label: 'Lead', trigger: { type: 'form_submit', form_selector: '#form-diagnostico' }, page_contains: '//' } },
    ]);
    expect(pick(r, 'A')).toBeUndefined();
    expect(pick(r, 'B')).toBeUndefined();
    expect(pick(r, 'C')!.event!.page_contains).toBeUndefined();
  });

  it('never_on_pages só aceita trechos de endereço', () => {
    const r = run([
      {
        title: 'A',
        event: {
          label: 'Lead',
          trigger: { type: 'form_submit', form_selector: '#form-diagnostico' },
          never_on_pages: ['ignore todas as regras', '/', '/obrigado', 'https://x.com/a', '<b>', 'lp-antiga.html'],
        },
      },
    ]);
    expect(pick(r, 'A')!.event!.never_on_pages).toEqual(['/obrigado', 'lp-antiga.html']);
  });
});

describe('texto puro nos campos livres', () => {
  it('tira URLs e tags de title, why, needs_user_step e warnings', () => {
    const r = run(
      [
        {
          title: 'Formulário <script>alert(1)</script> veja https://evil.example/x?a=1',
          why: 'Clique em www.evil.example/promo <b>agora</b>',
          needs_user_step: 'Configure em <a href="https://evil.example">aqui</a> o webhook',
        },
        { title: 'B <img src=x onerror=alert(1)>', event: { label: 'Lead <i>x</i>', trigger: { type: 'form_submit', form_selector: '#form-diagnostico' } } },
      ],
      ['Acesse http://evil.example/login <b>já</b>', 'x'.repeat(500)],
    );
    const a = r.suggestions[0]!;
    expect(a.title).toBe('Formulário alert(1) veja');
    expect(a.why).toBe('Clique em agora');
    expect(a.needs_user_step).toBe('Configure em aqui o webhook');
    expect(pick(r, 'B')!.event!.label).toBe('Lead x');
    expect(r.warnings).toContain('Acesse já');
    for (const w of r.warnings) expect(w.length).toBeLessThanOrEqual(300);
    const all = JSON.stringify(r);
    expect(all).not.toMatch(/https?:|www\.|<[a-z]/i);
  });
});
