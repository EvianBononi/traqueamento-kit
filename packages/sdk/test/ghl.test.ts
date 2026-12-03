import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isGhlFrameUrl } from '../src/ghl';
import { VID, flush, loadScript, motorFetch, usePage } from './page';

usePage();

// Cada teste recarrega o script: desliga os observadores do teste anterior (senão decorariam os iframes deste).
const observers: MutationObserver[] = [];
beforeEach(() => {
  const Real = MutationObserver;
  vi.stubGlobal(
    'MutationObserver',
    class extends Real {
      constructor(cb: MutationCallback) {
        super(cb);
        observers.push(this);
      }
    },
  );
});
afterEach(() => {
  for (const o of observers.splice(0)) o.disconnect();
});

const frame = (src: string, id = 'f'): HTMLIFrameElement => {
  const f = document.createElement('iframe');
  f.id = id;
  f.setAttribute('src', src);
  return f;
};
const params = (id = 'f') => new URL((document.getElementById(id) as HTMLIFrameElement).src).searchParams;

/** Conta quantas vezes o `src` do iframe mudou (cada mudança recarrega o formulário). */
function srcChanges(f: HTMLIFrameElement): { count: () => number } {
  let n = 0;
  new MutationObserver((records) => {
    n += records.filter((r) => r.attributeName === 'src').length;
  }).observe(f, { attributes: true });
  return { count: () => n };
}

describe('isGhlFrameUrl', () => {
  it('casa os hosts do GoHighLevel / LeadConnector', () => {
    expect(isGhlFrameUrl('https://link.msgsndr.com/widget/form/abc')).toBe(true);
    expect(isGhlFrameUrl('https://api.leadconnectorhq.com/widget/form/abc')).toBe(true);
    expect(isGhlFrameUrl('https://forms.leadconnectorhq.com/x')).toBe(true);
    expect(isGhlFrameUrl('https://www.youtube.com/embed/x')).toBe(false);
    expect(isGhlFrameUrl('https://msgsndr.com.evil.com/widget/form/x')).toBe(false);
    expect(isGhlFrameUrl('javascript:alert(1)')).toBe(false);
    expect(isGhlFrameUrl('')).toBe(false);
  });
});

describe('iframe do formulário do GHL', () => {
  it('iframe já na página: recebe tk_vid (depois que o motor devolve o vid), UTMs, fbclid e gclid', async () => {
    window.history.replaceState({}, '', '/inscricao?utm_source=facebook&utm_campaign=dez&fbclid=IwAR1&gclid=Cj0&outro=1');
    document.body.innerHTML = '';
    const f = frame('https://link.msgsndr.com/widget/form/Fm8Lk3?notrack=true');
    document.body.appendChild(f);
    const changes = srcChanges(f);
    await loadScript({ fetch: motorFetch() });
    await flush();
    const q = params();
    expect(q.get('tk_vid')).toBe(VID);
    expect(q.get('utm_source')).toBe('facebook');
    expect(q.get('utm_campaign')).toBe('dez');
    expect(q.get('fbclid')).toBe('IwAR1');
    expect(q.get('gclid')).toBe('Cj0');
    expect(q.get('notrack')).toBe('true');
    expect(q.has('outro')).toBe(false);
    expect(changes.count()).toBe(1);
  });

  it('iframe injetado depois (MutationObserver) também é decorado, uma vez só', async () => {
    await loadScript({ fetch: motorFetch() });
    const f = frame('https://api.leadconnectorhq.com/widget/form/abc');
    document.body.appendChild(f);
    await flush();
    expect(params().get('tk_vid')).toBe(VID);
    const changes = srcChanges(f);
    document.body.appendChild(document.createElement('div'));
    f.setAttribute('title', 'Formulário');
    await flush();
    expect(changes.count()).toBe(0);
  });

  it('src definido depois de inserido (carregamento tardio) é decorado', async () => {
    await loadScript({ fetch: motorFetch() });
    const f = document.createElement('iframe');
    f.id = 'f';
    document.body.appendChild(f);
    await flush();
    f.setAttribute('src', 'https://link.msgsndr.com/widget/form/late');
    await flush();
    expect(params().get('tk_vid')).toBe(VID);
  });

  it('não troca parâmetros que já existem; iframe com UTM própria não recebe as da página', async () => {
    window.history.replaceState({}, '', '/?utm_source=facebook');
    document.body.appendChild(frame(`https://link.msgsndr.com/widget/form/x?tk_vid=11111111-1111-4111-8111-111111111111&utm_source=email`));
    const changes = srcChanges(document.getElementById('f') as HTMLIFrameElement);
    await loadScript({ fetch: motorFetch() });
    await flush();
    expect(params().get('tk_vid')).toBe('11111111-1111-4111-8111-111111111111');
    expect(params().get('utm_source')).toBe('email');
    expect(changes.count()).toBe(0); // nada a acrescentar: não recarrega
  });

  it('outros iframes ficam intactos; src estranho não quebra nada', async () => {
    document.body.innerHTML = '<iframe id="yt" src="https://www.youtube.com/embed/x"></iframe><iframe id="bad" src="http://[::1"></iframe>';
    await loadScript({ fetch: motorFetch() });
    await flush();
    expect((document.getElementById('yt') as HTMLIFrameElement).src).toBe('https://www.youtube.com/embed/x');
    expect((window as { tk?: unknown }).tk).toBeTypeOf('function');
  });

  it('sem vid (motor fora e nada guardado): não mexe no iframe', async () => {
    document.body.appendChild(frame('https://link.msgsndr.com/widget/form/x'));
    const down = motorFetch();
    down.mockImplementation(async () => ({ ok: false, json: async () => null }));
    await loadScript({ fetch: down });
    await flush();
    expect(params().has('tk_vid')).toBe(false);
  });
});
