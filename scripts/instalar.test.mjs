import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PASSOS, PASSOS_ATUALIZAR, argumentosDominios, argumentosMotor, classificarEndereco, derivarEnderecos, enderecosConferir,
  escolherChavesSupabase, extrairRefSupabase, juntarDominios, lerChavesSupabase, lerDominios, lerEnv, lerEstado,
  lerRespostaBanco, lerRespostaDns, mesclarEnv, normalizarDominio, normalizarEndereco, proximoPasso, salvarEstado,
  sugerirEndereco, zonasPossiveis,
} from './instalar-lib.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ler = (caminho) => readFileSync(join(RAIZ, caminho), 'utf8');

describe('normalizarDominio', () => {
  it('limpa https, www, caminho, porta e maiúsculas', () => {
    for (const v of ['meusite.com.br', 'https://www.MeuSite.com.br/contato?x=1', ' http://meusite.com.br:443/ ', 'meusite.com.br.']) {
      expect(normalizarDominio(v)).toBe('meusite.com.br');
    }
  });
  it('recusa o que não é domínio', () => {
    for (const v of ['', 'localhost', 'meu site.com', 'site.c', '-a.com', 'a..com', undefined]) {
      expect(normalizarDominio(v)).toBeNull();
    }
  });
  it('aceita punycode', () => {
    expect(normalizarDominio('xn--aa-4iaz.com.br')).toBe('xn--aa-4iaz.com.br');
  });
});

describe('derivarEnderecos', () => {
  it('monta motor, painel e página de teste no domínio da pessoa', () => {
    expect(derivarEnderecos('meusite.com.br')).toEqual({
      motor: 't.meusite.com.br',
      painel: 'painel.meusite.com.br',
      teste: 'teste.meusite.com.br',
      painelOrigem: 'https://painel.meusite.com.br',
    });
  });
});

describe('enderecosConferir', () => {
  it('confere motor, script do site, painel e página de teste, sempre por https no domínio da pessoa', () => {
    expect(enderecosConferir('meusite.com.br').map((e) => e.url)).toEqual([
      'https://t.meusite.com.br/health',
      'https://t.meusite.com.br/s.js',
      'https://painel.meusite.com.br/entrar',
      'https://teste.meusite.com.br/teste.js',
    ]);
  });
});

describe('endereços de traqueamento (pnpm dominio)', () => {
  it('normalizarEndereco: aceita subendereço e limpa https, caminho e maiúsculas', () => {
    for (const v of ['t.clienteum.com.br', 'https://T.ClienteUm.com.br/', ' t.clienteum.com.br. ']) {
      expect(normalizarEndereco(v)).toBe('t.clienteum.com.br');
    }
    expect(normalizarEndereco('t-cliente.meusite.com')).toBe('t-cliente.meusite.com');
  });
  it('normalizarEndereco: recusa o site puro, o www e o que não é endereço', () => {
    for (const v of ['clienteum.com', 'www.clienteum.com.br', 'meu site.com.br', '', 't', '--trocar', undefined]) {
      expect(normalizarEndereco(v)).toBeNull();
    }
  });
  it('lerDominios: lê a lista do .env.local sem repetir e ignora lixo', () => {
    expect(lerDominios('t.a.com.br, t.b.com;t.a.com.br  T.C.com.br\nlixo')).toEqual(['t.a.com.br', 't.b.com', 't.c.com.br']);
    expect(lerDominios('')).toEqual([]);
    expect(lerDominios(undefined)).toEqual([]);
  });
  it('juntarDominios: os antigos continuam, o novo entra no fim, sem repetir', () => {
    expect(juntarDominios(['t.a.com.br'], ['t.b.com', 't.a.com.br'], ['t.novo.com.br'])).toEqual(['t.a.com.br', 't.b.com', 't.novo.com.br']);
    expect(juntarDominios(['t.a.com.br'], [], [undefined, ''])).toEqual(['t.a.com.br']);
  });
  it('argumentosDominios: o deploy do motor leva TODOS os endereços', () => {
    expect(argumentosDominios(['t.a.com.br', 't.b.com'])).toEqual(['--domain', 't.a.com.br', '--domain', 't.b.com']);
    expect(argumentosDominios([])).toEqual([]);
  });
  it('argumentosMotor: o deploy do motor leva todos os endereços e o MOTOR_HOST da instalação', () => {
    expect(argumentosMotor(['t.meusite.com.br', 't.b.com'], 't.meusite.com.br')).toEqual([
      'deploy', '--domain', 't.meusite.com.br', '--domain', 't.b.com', '--var', 'MOTOR_HOST:t.meusite.com.br',
    ]);
  });
  it('zonasPossiveis: do mais específico ao mais geral', () => {
    expect(zonasPossiveis('t.loja.site.com.br')).toEqual(['t.loja.site.com.br', 'loja.site.com.br', 'site.com.br', 'com.br']);
    expect(zonasPossiveis('t.site.com')).toEqual(['t.site.com', 'site.com']);
  });
  it('sugerirEndereco: um endereço dentro do domínio da instalação', () => {
    expect(sugerirEndereco('t.clienteum.com.br', 'meusite.com.br')).toBe('t-clienteum.meusite.com.br');
    expect(sugerirEndereco('track.loja.com', 'meusite.com.br')).toBe('t-loja.meusite.com.br');
  });
  it('enderecosConferir: confere também o s.js de cada endereço extra, sem repetir o da instalação', () => {
    const urls = enderecosConferir('meusite.com.br', ['t.meusite.com.br', 't.clienteum.com.br']).map((e) => e.url);
    expect(urls).toHaveLength(5);
    expect(urls.at(-1)).toBe('https://t.clienteum.com.br/s.js');
  });
});

describe('trava dos endereços (--trocar)', () => {
  it('já é deste Worker: segue sem perguntar, com ou sem DNS', () => {
    for (const dns of [true, false, null]) expect(classificarEndereco({ ligado: true, dns })).toBe('nosso');
  });
  it('não existe na internet: livre, mesmo sem a lista da Cloudflare', () => {
    for (const ligado of [false, null]) expect(classificarEndereco({ ligado, dns: false })).toBe('livre');
  });
  it('existe e não é deste Worker: em uso', () => {
    expect(classificarEndereco({ ligado: false, dns: true })).toBe('em_uso');
  });
  it('faltou resposta da Cloudflare ou do DNS: nunca segue sozinho', () => {
    expect(classificarEndereco({ ligado: null, dns: true })).toBe('sem_conferir');
    expect(classificarEndereco({ ligado: null, dns: null })).toBe('sem_conferir');
    expect(classificarEndereco({ ligado: false, dns: null })).toBe('sem_conferir');
  });
  it('lerRespostaDns: existe, não existe e sem resposta útil', () => {
    expect(lerRespostaDns({ Status: 0, Answer: [{ type: 1, data: '203.0.113.9' }] })).toBe(true);
    expect(lerRespostaDns({ Status: 3 })).toBe(false);
    expect(lerRespostaDns({ Status: 0 })).toBe(false);
    for (const v of [{ Status: 2 }, {}, null, undefined, 'erro']) expect(lerRespostaDns(v)).toBeNull();
  });
});

describe('lerRespostaBanco (pnpm conferir)', () => {
  it('200 é banco no ar', () => {
    expect(lerRespostaBanco(200).ok).toBe(true);
  });
  it('projeto pausado (540), sem resposta (0) ou erro do servidor: manda restaurar o projeto', () => {
    for (const status of [540, 0, 503]) {
      const r = lerRespostaBanco(status);
      expect(r.ok).toBe(false);
      expect(r.texto).toContain('Restore project');
    }
  });
  it('chave recusada e tabelas faltando têm orientação própria', () => {
    expect(lerRespostaBanco(401)).toMatchObject({ ok: false });
    expect(lerRespostaBanco(401).texto).toContain('SUPABASE_SERVICE_KEY');
    expect(lerRespostaBanco(404).texto).toContain('pnpm atualizar');
    expect(lerRespostaBanco(418).texto).toContain('418');
  });
});

describe('atualizar', () => {
  it('refaz só passos que existem e nunca o domínio, o projeto do Supabase ou o acesso', () => {
    const ids = PASSOS.map((p) => p.id);
    for (const id of PASSOS_ATUALIZAR) expect(ids).toContain(id);
    for (const id of ['dominio', 'supabase', 'acesso']) expect(PASSOS_ATUALIZAR).not.toContain(id);
    expect(PASSOS_ATUALIZAR).toContain('publicar');
  });
});

describe('extrairRefSupabase', () => {
  const ref = 'abcdefghij0123456789';
  it('aceita o ref puro ou as URLs do projeto', () => {
    for (const v of [ref, `https://supabase.com/dashboard/project/${ref}`, `https://supabase.com/dashboard/project/${ref}/settings`, `https://${ref}.supabase.co`]) {
      expect(extrairRefSupabase(v)).toBe(ref);
    }
  });
  it('recusa o resto', () => {
    expect(extrairRefSupabase('abc')).toBeNull();
    expect(extrairRefSupabase('https://supabase.com/dashboard')).toBeNull();
  });
});

describe('lerEnv e mesclarEnv', () => {
  it('lê NOME=valor, com aspas, ignorando comentários', () => {
    expect(lerEnv('# comentário\nA=1\nB="dois"\n\nexport C=três\nlixo')).toEqual({ A: '1', B: 'dois', C: 'três' });
  });
  it('troca quem existe, acrescenta quem é novo e preserva comentários', () => {
    const antes = '# minhas chaves\nA=1\nB=2\n';
    expect(mesclarEnv(antes, { B: 'novo', C: '3' })).toBe('# minhas chaves\nA=1\nB=novo\nC=3\n');
  });
  it('arquivo vazio vira só as linhas novas; undefined é ignorado', () => {
    expect(mesclarEnv('', { A: 'x', B: undefined })).toBe('A=x\n');
  });
  it('é idempotente', () => {
    const uma = mesclarEnv('A=1\n', { A: '2' });
    expect(mesclarEnv(uma, { A: '2' })).toBe(uma);
  });
});

describe('estado da instalação', () => {
  it('arquivo vazio ou estragado começa do primeiro passo', () => {
    expect(proximoPasso(lerEstado(''))).toBe(PASSOS[0]);
    expect(proximoPasso(lerEstado('{não é json'))).toBe(PASSOS[0]);
  });
  it('continua de onde parou', () => {
    const estado = lerEstado(JSON.stringify({ feito: { ferramentas: true, dominio: true }, dominio: 'meusite.com.br' }));
    expect(proximoPasso(estado).id).toBe('supabase');
    expect(estado.dominio).toBe('meusite.com.br');
  });
  it('tudo feito: não há próximo passo', () => {
    const feito = Object.fromEntries(PASSOS.map((p) => [p.id, true]));
    expect(proximoPasso(lerEstado(JSON.stringify({ feito })))).toBeNull();
  });
  it('nunca grava segredos nem campos desconhecidos', () => {
    const texto = salvarEstado({
      feito: { dominio: true, inventado: true },
      dominio: 'meusite.com.br',
      SUPABASE_SERVICE_KEY: 'segredo',
      senha: 'segredo',
    });
    expect(texto).not.toContain('segredo');
    expect(JSON.parse(texto)).toEqual({ feito: { dominio: true }, dominio: 'meusite.com.br' });
  });
});

describe('escolherChavesSupabase', () => {
  it('prefere anon e service_role', () => {
    const lista = [
      { name: 'anon', api_key: 'a' },
      { name: 'service_role', api_key: 's' },
      { name: 'default', type: 'publishable', api_key: 'p' },
    ];
    expect(escolherChavesSupabase(lista)).toEqual({ anon: 'a', servico: 's' });
  });
  it('usa publishable e secret quando são as únicas', () => {
    const lista = [
      { name: 'default', type: 'publishable', api_key: 'p' },
      { name: 'default', type: 'secret', api_key: 'x' },
    ];
    expect(escolherChavesSupabase(lista)).toEqual({ anon: 'p', servico: 'x' });
  });
  it('sem as duas chaves: null', () => {
    expect(escolherChavesSupabase([{ name: 'anon', api_key: 'a' }])).toBeNull();
    expect(escolherChavesSupabase(null)).toBeNull();
  });
});

describe('lerChavesSupabase', () => {
  const lista = [{ name: 'anon', type: 'legacy', api_key: 'a' }, { name: 'service_role', type: 'legacy', api_key: 's' }];
  it('lê a lista que a CLI devolve com -o json', () => {
    expect(lerChavesSupabase(JSON.stringify(lista))).toEqual({ anon: 'a', servico: 's' });
  });
  it('aceita { keys: [...] } e texto sobrando em volta do JSON', () => {
    expect(lerChavesSupabase(JSON.stringify({ keys: lista }))).toEqual({ anon: 'a', servico: 's' });
    expect(lerChavesSupabase(`Fetching API keys...\n${JSON.stringify(lista, null, 2)}\n`)).toEqual({ anon: 'a', servico: 's' });
  });
  it('sem chaves, vazio ou texto que não é JSON: null', () => {
    for (const v of ['', '[]', 'erro qualquer', '{"message":"Invalid access token"}', undefined]) expect(lerChavesSupabase(v)).toBeNull();
  });
});

describe('check-secrets.sh: padrões de segredo', () => {
  // Os exemplos são montados em pedaços para este arquivo não ter nada com cara de segredo.
  const padroes = [...ler('scripts/check-secrets.sh').matchAll(/^  '(.+)'$/gm)].map((m) => new RegExp(m[1]));
  const acusa = (texto) => padroes.some((p) => p.test(texto));
  const letras = (n) => 'aB3dE5gH7jK9mN1pQ'.repeat(10).slice(0, n);

  it('lê a lista de padrões do script', () => {
    expect(padroes.length).toBeGreaterThanOrEqual(10);
  });
  it('acusa as chaves que não podem ir para o GitHub', () => {
    const exemplos = {
      'token da Meta': 'EA' + 'A' + letras(40),
      'JWT do Supabase': 'ey' + 'J' + letras(30) + '.ey' + 'J' + letras(30),
      'pedaço longo de JWT': 'ey' + 'J' + letras(80),
      'chave da Anthropic': 's' + 'k-ant-api03-' + letras(40),
      'chave da OpenAI': 's' + 'k-proj-' + letras(40),
      'chave antiga da OpenAI': 'OPENAI_API_KEY=s' + 'k-' + letras(48),
      'chave secreta do Supabase': 'sb_sec' + 'ret_' + letras(30),
      'token pessoal do Supabase': 'sb' + 'p_' + '0a1b2c3d4e'.repeat(4),
      'token da Cloudflare numa variável': 'CLOUDFLARE_API_' + 'TOKEN="' + letras(40) + '"',
      'token da Cloudflare em JSON': '"CF_API_' + 'TOKEN": "' + letras(40) + '"',
      'token da Cloudflare com prefixo': 'cf' + 'ut_' + letras(40),
      'chave privada': '-----BEGIN ' + 'PRIVATE KEY-----',
    };
    for (const [nome, texto] of Object.entries(exemplos)) expect(acusa(texto), nome).toBe(true);
  });
  it('não acusa textos comuns do projeto', () => {
    for (const texto of [
      'SUPABASE_SERVICE_KEY=',
      'CLOUDFLARE_ACCOUNT_ID=abc123',
      'wrangler secret put SUPABASE_SERVICE_KEY',
      'placeholder: "EAA..."',
      'tokenHint: "EAA…9xQ2"',
      'task-runner-do-projeto-com-nome-comprido',
      'https://exemplo.supabase.co/rest/v1/app_members',
      'sbp_ (token pessoal do Supabase)',
    ]) expect(acusa(texto), texto).toBe(false);
  });
});

// O instalador e os arquivos do projeto precisam continuar combinando: estes testes falham se alguém
// mudar um lado e esquecer o outro.
describe('instalador e projeto combinam', () => {
  const instalador = ler('scripts/instalar.mjs');
  /** Nomes dentro de `const NOME = ['A', 'B']` no instalador. */
  const lista = (nome) => {
    const m = instalador.match(new RegExp(`const ${nome} = \\[([^\\]]*)\\]`));
    return m ? [...m[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]) : [];
  };
  /** Nomes (NOME=) de um arquivo de exemplo, sem os comentários. */
  const nomes = (caminho) => Object.keys(lerEnv(ler(caminho)));

  it('os segredos que o instalador grava nos Workers são os que cada Worker declara', () => {
    expect(lista('SEGREDOS_MOTOR').sort()).toEqual(nomes('apps/edge/.dev.vars.example').sort());
    expect(lista('SEGREDOS_PAINEL').sort()).toEqual(nomes('apps/panel/.dev.vars.example').sort());
  });

  it('.env.example lista tudo o que o instalador lê ou grava no .env.local, sem nenhum valor', () => {
    const exemplo = lerEnv(ler('.env.example'));
    const usados = new Set([...lista('SEGREDOS_MOTOR'), ...lista('SEGREDOS_PAINEL'), ...lista('OPCIONAIS'), 'MOTOR_DOMINIOS', 'PAINEL_EMAIL', 'PAINEL_SENHA']);
    for (const nome of usados) expect(instalador).toContain(nome);
    expect(Object.keys(exemplo).sort()).toEqual([...usados].sort());
    for (const valor of Object.values(exemplo)) expect(valor).toBe('');
  });

  it('os wrangler.toml não trazem domínio: quem coloca é o instalador, na publicação', () => {
    for (const app of ['edge', 'panel']) {
      const toml = ler(`apps/${app}/wrangler.toml`);
      expect(toml).not.toMatch(/^\s*routes?\s*=/m);
      expect(toml).toMatch(/^workers_dev = false$/m);
    }
    // O motor recebe o MOTOR_HOST só na publicação (pnpm instalar, atualizar e dominio passam por publicarMotor).
    expect(ler('apps/edge/wrangler.toml')).not.toMatch(/^MOTOR_HOST\s*=/m);
    expect(instalador).toContain("wrangler('edge', argumentosMotor(dominios, derivarEnderecos(estado.dominio).motor))");
    expect(instalador.match(/await publicarMotor\(/g)).toHaveLength(2);
    const painel = ler('apps/panel/wrangler.toml');
    for (const v of ['PANEL_ORIGIN', 'TEST_HOST', 'MOTOR_HOST']) {
      expect(painel).toMatch(new RegExp(`^${v} = ".*seudominio\\.com\\.br"$`, 'm'));
      expect(instalador).toContain(`${v}:`);
    }
  });

  it('os nomes dos Workers no instalador são os dos wrangler.toml', () => {
    expect(instalador).toContain(`const WORKER_MOTOR = '${ler('apps/edge/wrangler.toml').match(/^name = "(.+)"$/m)[1]}'`);
    expect(instalador).toContain(`const WORKER_PAINEL = '${ler('apps/panel/wrangler.toml').match(/^name = "(.+)"$/m)[1]}'`);
  });

  it('todo comando do package.json que chama o instalador usa um modo que ele conhece', () => {
    const scripts = JSON.parse(ler('package.json')).scripts;
    for (const nome of ['instalar', 'atualizar', 'conferir', 'dominio', 'senha']) {
      expect(scripts[nome]).toMatch(/^node scripts\/instalar\.mjs( --[a-z]+)?$/);
      const modo = scripts[nome].split(' --')[1];
      if (modo) expect(instalador).toContain(`opcoes.${modo}`);
    }
  });

  /** Texto de uma função do instalador, do `function nome(` até a próxima função de topo. */
  const funcao = (nome) => {
    const inicio = instalador.indexOf(`function ${nome}(`);
    const resto = instalador.slice(inicio + 1);
    const fim = resto.search(/\n(async )?function |\n\/\*\*\n/);
    return inicio < 0 ? '' : resto.slice(0, fim < 0 ? undefined : fim);
  };

  it('toda publicação liga a pasta ao projeto do Supabase antes de enviar as tabelas (pasta nova não tem o vínculo)', () => {
    const publicar = funcao('passoPublicar');
    expect(publicar).toContain('await ligarProjetoSupabase()');
    expect(publicar.indexOf('ligarProjetoSupabase()')).toBeLessThan(publicar.indexOf("'db', 'push'"));
    expect(funcao('ligarProjetoSupabase')).toContain("'link', '--project-ref'");
  });

  it('a publicação confere TODOS os endereços do motor e os do painel antes de publicar', () => {
    const publicar = funcao('passoPublicar');
    expect(publicar).toContain('enderecos: motor.todos');
    expect(publicar).toContain('enderecos: [e.painel, e.teste]');
    expect(publicar.indexOf('exigirLivres(')).toBeLessThan(publicar.indexOf("'db', 'push'"));
    // Sem a lista da Cloudflare ou sem resposta do DNS a trava não é pulada: só --trocar e a simulação saem antes.
    const trava = funcao('exigirLivres');
    expect(trava.match(/\breturn\b/g)).toHaveLength(3);
    expect(trava).not.toContain('ligados === null) return');
  });

  it('a senha de um usuário que já existe só é trocada com --trocar-senha (ou pelo pnpm senha)', () => {
    const acesso = funcao('passoAcesso');
    const trocas = [...acesso.matchAll(/method: 'PUT'/g)];
    expect(trocas).toHaveLength(1);
    expect(acesso.indexOf("opcoes['trocar-senha']")).toBeGreaterThan(0);
    expect(acesso.indexOf("opcoes['trocar-senha']")).toBeLessThan(trocas[0].index);
    expect(acesso.slice(trocas[0].index)).toContain('return ok(');
    expect(funcao('modoSenha')).toContain('lerEscondido(');
    expect(funcao('modoSenha')).toContain("PAINEL_SENHA: ''");
  });

  it('a caixa final e os guias mandam guardar os mesmos dois arquivos', () => {
    expect(instalador).toContain("'Guarde uma cópia dos arquivos .env.local e .instalacao.json num lugar seguro.'");
    for (const guia of ['README.md', 'COMECE-AQUI.md', 'docs/seguranca.md', 'prompts/01-instalar-do-zero.md']) {
      expect(ler(guia)).toMatch(/`\.env\.local` e (do )?`\.instalacao\.json`/);
    }
  });

  it('há migrações para enviar e os nomes seguem o padrão do Supabase', () => {
    const arquivos = readdirSync(join(RAIZ, 'supabase', 'migrations'));
    expect(arquivos.length).toBeGreaterThan(0);
    for (const a of arquivos) expect(a).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    expect(existsSync(join(RAIZ, 'supabase', 'config.toml'))).toBe(true);
  });
});
