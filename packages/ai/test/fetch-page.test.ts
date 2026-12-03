import { describe, expect, it } from 'vitest';
import { AiError, FETCH_MAX_BYTES, fetchPage, validatePublicUrl } from '../src/index';

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function fakeFetch(handler: Handler) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    return handler(url, init);
  }) as typeof fetch;
  return { f, calls };
}

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    expect(e).toBeInstanceOf(AiError);
    return (e as AiError).code;
  }
}

describe('validatePublicUrl (SSRF)', () => {
  const blocked = [
    'https://localhost/',
    'https://app.localhost/',
    'https://intranet/',
    'https://127.0.0.1/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://10.0.0.5/',
    'https://172.16.3.4/',
    'https://192.168.0.1/',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/',
    'https://0.0.0.0/',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://servidor.local/',
    'https://site.com.br:8080/',
    'https://user:senha@site.com.br/',
  ];
  for (const u of blocked) {
    it(`recusa ${u}`, () => {
      expect(() => validatePublicUrl(u)).toThrowError(AiError);
    });
  }

  it('só https e endereço válido', () => {
    expect(() => validatePublicUrl('http://site.com.br/')).toThrowError(/https/);
    expect(() => validatePublicUrl('ftp://site.com.br/')).toThrowError(AiError);
    expect(() => validatePublicUrl('não é url')).toThrowError(AiError);
  });

  it('aceita página pública', () => {
    expect(validatePublicUrl('https://www.cliente.com.br/lp?utm=1').hostname).toBe('www.cliente.com.br');
    expect(validatePublicUrl('https://8.8.8.8/').hostname).toBe('8.8.8.8');
  });
});

describe('fetchPage', () => {
  it('baixa html e decodifica', async () => {
    const { f } = fakeFetch(() => html('<title>Olá</title>'));
    const page = await fetchPage('https://www.cliente.com.br/', { fetch: f });
    expect(page).toEqual({ url: 'https://www.cliente.com.br/', html: '<title>Olá</title>' });
  });

  it('não chama fetch para endereço bloqueado', async () => {
    const { f, calls } = fakeFetch(() => html('x'));
    expect(await code(fetchPage('https://192.168.1.1/', { fetch: f }))).toBe('endereco_bloqueado');
    expect(calls).toHaveLength(0);
  });

  it('segue até 3 redirecionamentos revalidando cada destino', async () => {
    const { f, calls } = fakeFetch((url) => {
      if (url === 'https://a.com.br/') return new Response(null, { status: 301, headers: { location: 'https://b.com.br/x' } });
      if (url === 'https://b.com.br/x') return new Response(null, { status: 302, headers: { location: '/y' } });
      if (url === 'https://b.com.br/y') return new Response(null, { status: 307, headers: { location: 'https://c.com.br/final' } });
      return html('<p>fim</p>');
    });
    const page = await fetchPage('https://a.com.br/', { fetch: f });
    expect(page.url).toBe('https://c.com.br/final');
    expect(calls).toEqual(['https://a.com.br/', 'https://b.com.br/x', 'https://b.com.br/y', 'https://c.com.br/final']);
  });

  it('recusa o 4º redirecionamento', async () => {
    let n = 0;
    const { f } = fakeFetch(() => new Response(null, { status: 302, headers: { location: `https://r${++n}.com.br/` } }));
    expect(await code(fetchPage('https://r0.com.br/', { fetch: f }))).toBe('muitos_redirecionamentos');
  });

  it('recusa redirecionamento para endereço interno', async () => {
    const { f, calls } = fakeFetch((url) =>
      url.startsWith('https://pub')
        ? new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data' } })
        : html('segredo'),
    );
    expect(await code(fetchPage('https://pub.com.br/', { fetch: f }))).toBe('endereco_bloqueado');
    expect(calls).toEqual(['https://pub.com.br/']);
  });

  it('recusa redirecionamento para http', async () => {
    const { f } = fakeFetch(() => new Response(null, { status: 301, headers: { location: 'http://pub.com.br/' } }));
    expect(await code(fetchPage('https://pub.com.br/', { fetch: f }))).toBe('url_invalida');
  });

  it('recusa página maior que 2 MB (content-length)', async () => {
    const { f } = fakeFetch(() => html('x', { 'content-length': String(FETCH_MAX_BYTES + 1) }));
    expect(await code(fetchPage('https://grande.com.br/', { fetch: f }))).toBe('pagina_grande');
  });

  it('recusa página maior que 2 MB (sem content-length, em pedaços)', async () => {
    const chunk = new Uint8Array(512 * 1024).fill(97);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent++ < 6) c.enqueue(chunk);
        else c.close();
      },
    });
    const { f } = fakeFetch(() => new Response(stream, { headers: { 'content-type': 'text/html' } }));
    expect(await code(fetchPage('https://grande.com.br/', { fetch: f }))).toBe('pagina_grande');
    expect(sent).toBeLessThanOrEqual(6);
  });

  it('aceita página de até 2 MB', async () => {
    const body = 'a'.repeat(FETCH_MAX_BYTES);
    const { f } = fakeFetch(() => html(body));
    expect((await fetchPage('https://ok.com.br/', { fetch: f })).html.length).toBe(FETCH_MAX_BYTES);
  });

  it('só text/html', async () => {
    const { f } = fakeFetch(() => new Response('{}', { headers: { 'content-type': 'application/json' } }));
    expect(await code(fetchPage('https://api.com.br/', { fetch: f }))).toBe('nao_html');
  });

  it('erro HTTP vira mensagem fixa sem detalhes', async () => {
    const { f } = fakeFetch(() => new Response('stack trace interno', { status: 500 }));
    try {
      await fetchPage('https://quebrado.com.br/', { fetch: f });
      expect.unreachable();
    } catch (e) {
      expect((e as AiError).code).toBe('falha_acesso');
      expect((e as AiError).message).toBe('Não foi possível abrir a página.');
    }
  });

  it('tempo esgotado', async () => {
    const f = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      })) as typeof fetch;
    expect(await code(fetchPage('https://lento.com.br/', { fetch: f, timeoutMs: 20 }))).toBe('tempo_esgotado');
  });
});
