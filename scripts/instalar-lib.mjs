// Partes "puras" do instalador (sem rede, sem disco): fáceis de testar e de ler.

/** Os passos da instalação, na ordem. O estado guarda quais já foram feitos. */
export const PASSOS = [
  { id: 'ferramentas', titulo: 'Conferir Node e pnpm e instalar as dependências' },
  { id: 'dominio', titulo: 'Escolher o domínio' },
  { id: 'supabase', titulo: 'Preparar o banco de dados (Supabase)' },
  { id: 'cloudflare', titulo: 'Entrar na Cloudflare' },
  { id: 'publicar', titulo: 'Criar as tabelas e publicar o motor e o painel' },
  { id: 'acesso', titulo: 'Criar o seu acesso ao painel' },
  { id: 'conferir', titulo: 'Conferir se está tudo no ar' },
];

/**
 * "https://www.Meusite.com.br/contato" -> "meusite.com.br". Devolve null se não parecer um domínio.
 * Domínio com acento: use a forma em punycode (xn--...), como aparece na Cloudflare.
 */
export function normalizarDominio(entrada) {
  return validarHost(limparHost(entrada).replace(/^www\./, ''));
}

/** Tira https://, caminho, porta, ponto final e maiúsculas. */
function limparHost(entrada) {
  const d = String(entrada ?? '').trim().toLowerCase();
  return d.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
}

function validarHost(d) {
  if (d.length > 253) return null;
  const partes = d.split('.');
  if (partes.length < 2) return null;
  const rotulo = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
  if (!partes.every((p) => rotulo.test(p))) return null;
  if (!/^[a-z]{2,63}$|^xn--[a-z0-9-]+$/.test(partes.at(-1))) return null;
  return d;
}

/**
 * Endereço de traqueamento de um site: "https://T.ClienteUm.com.br/" -> "t.clienteum.com.br".
 * Tem de ser um subendereço (nunca o site puro nem "www."): devolve null no resto.
 */
export function normalizarEndereco(entrada) {
  const d = validarHost(limparHost(entrada));
  if (!d) return null;
  const partes = d.split('.');
  if (partes.length < 3 || partes[0] === 'www') return null;
  return d;
}

/** Qualquer nome de host válido ("T.Site.com" -> "t.site.com"); null se não for. Não exige subendereço. */
export function normalizarHost(entrada) {
  return validarHost(limparHost(entrada));
}

/** "t.a.com.br, t.b.com t.a.com.br" -> ['t.a.com.br', 't.b.com'] (sem repetidos; o que não é endereço é ignorado). */
export function lerDominios(texto) {
  return juntarDominios(String(texto ?? '').split(/[\s,;]+/).map(normalizarHost).filter(Boolean));
}

/** Junta listas de endereços sem repetir, mantendo a ordem em que aparecem. */
export function juntarDominios(...listas) {
  return [...new Set(listas.flat().filter((d) => typeof d === 'string' && d))];
}

/** Opções do `wrangler deploy` para ligar TODOS os endereços (o deploy troca a lista inteira do Worker). */
export function argumentosDominios(lista) {
  return lista.flatMap((d) => ['--domain', d]);
}

/**
 * Opções do `wrangler deploy` do motor: todos os endereços e o MOTOR_HOST (o endereço da instalação, t.<domínio>).
 * Nele, a linha do endereço automático (`/s.js?c=<chave>`) funciona sem DNS. O valor não fica no wrangler.toml.
 */
export function argumentosMotor(lista, motorHost) {
  return ['deploy', ...argumentosDominios(lista), '--var', `MOTOR_HOST:${motorHost}`];
}

/**
 * Nomes de domínio (zonas) onde o endereço pode estar, do mais específico ao mais geral:
 * "t.loja.site.com.br" -> ['t.loja.site.com.br', 'loja.site.com.br', 'site.com.br', 'com.br'].
 */
export function zonasPossiveis(endereco) {
  const partes = endereco.split('.');
  return partes.slice(0, -1).map((_, i) => partes.slice(i).join('.'));
}

/**
 * Um endereço que vai ser ligado a um Worker: dá para publicar sem perguntar?
 * Rodando sem terminal (pela IA), o wrangler troca sem avisar o que já existir com o mesmo nome.
 * - `ligado`: a Cloudflare diz que o endereço já é deste Worker (true/false); null = não deu para ler a lista.
 * - `dns`: o nome já existe na internet (true/false); null = a consulta falhou.
 * Devolve 'nosso' (já é deste Worker), 'livre' (não existe: nada a sobrescrever), 'em_uso' (existe e é de outra
 * coisa) ou 'sem_conferir' (faltou resposta: na dúvida, o instalador para e pede confirmação).
 */
export function classificarEndereco({ ligado, dns }) {
  if (ligado === true) return 'nosso';
  if (dns === false) return 'livre';
  if (ligado === false && dns === true) return 'em_uso';
  return 'sem_conferir';
}

/** Lê a resposta de uma consulta DNS por HTTPS (formato JSON): true = o nome existe, false = não existe, null = sem resposta útil. */
export function lerRespostaDns(corpo) {
  if (!corpo || typeof corpo !== 'object') return null;
  if (Array.isArray(corpo.Answer) && corpo.Answer.length > 0) return true;
  // 0 = respondeu sem registros; 3 = o nome não existe. Qualquer outro código é falha do servidor de DNS.
  return corpo.Status === 0 || corpo.Status === 3 ? false : null;
}

/** Sugestão de endereço dentro do domínio da instalação: ("t.clienteum.com.br", "meusite.com.br") -> "t-clienteum.meusite.com.br". */
export function sugerirEndereco(endereco, dominio) {
  const partes = endereco.split('.');
  const nome = (partes.length > 2 ? partes[1] : partes[0]).replace(/[^a-z0-9-]/g, '') || 'cliente';
  return `t-${nome}.${dominio}`;
}

/** Os três endereços que o sistema usa, todos no domínio da pessoa. */
export function derivarEnderecos(dominio) {
  return {
    motor: `t.${dominio}`,
    painel: `painel.${dominio}`,
    teste: `teste.${dominio}`,
    painelOrigem: `https://painel.${dominio}`,
  };
}

/**
 * O que o `pnpm conferir` (e o último passo da instalação) abre para saber se está tudo no ar.
 * São só leituras (GET): nenhuma delas envia evento nem mexe no banco.
 */
export function enderecosConferir(dominio, outros = []) {
  const e = derivarEnderecos(dominio);
  return [
    { nome: 'Motor', url: `https://${e.motor}/health` },
    { nome: 'Script do site (s.js)', url: `https://${e.motor}/s.js` },
    { nome: 'Painel', url: `https://${e.painel}/entrar` },
    { nome: 'Página de teste', url: `https://${e.teste}/teste.js` },
    // Os endereços de traqueamento dos outros sites (pnpm dominio) têm de entregar o mesmo script.
    ...outros.filter((d) => d !== e.motor).map((d) => ({ nome: 'Endereço de traqueamento', url: `https://${d}/s.js` })),
  ];
}

/**
 * Lê a resposta do banco (código HTTP de uma leitura simples no Supabase; 0 = não respondeu).
 * 540 é o código que o Supabase devolve para projeto pausado.
 */
export function lerRespostaBanco(status) {
  if (status === 200) return { ok: true, texto: 'respondeu' };
  if (status === 540 || status === 0 || status >= 500) {
    return {
      ok: false,
      texto:
        'não respondeu. O mais comum é o projeto do Supabase estar pausado: entre em supabase.com, abra o projeto e clique em "Restore project". Leva alguns minutos; depois rode "pnpm conferir" de novo.',
    };
  }
  if (status === 401 || status === 403) {
    return { ok: false, texto: 'recusou a chave do .env.local. Apague os valores das linhas SUPABASE_URL, SUPABASE_ANON_KEY e SUPABASE_SERVICE_KEY e rode "pnpm atualizar": ele busca as chaves de novo.' };
  }
  if (status === 404) return { ok: false, texto: 'respondeu, mas as tabelas do sistema não estão lá. Rode "pnpm atualizar".' };
  return { ok: false, texto: `respondeu com o código ${status}.` };
}

/**
 * Passos que o `pnpm atualizar` refaz: dependências, login da Cloudflare, publicação e conferência.
 * Nunca refaz o domínio, o projeto do Supabase nem o acesso ao painel.
 */
export const PASSOS_ATUALIZAR = ['ferramentas', 'cloudflare', 'publicar', 'conferir'];

/**
 * Aceita o "Project ref" puro ou a URL do projeto:
 * https://supabase.com/dashboard/project/<ref> ou https://<ref>.supabase.co
 */
export function extrairRefSupabase(entrada) {
  const s = String(entrada ?? '').trim().toLowerCase();
  const m =
    s.match(/\/project\/([a-z0-9]{20})(?:[/?#]|$)/) ??
    s.match(/^(?:https?:\/\/)?([a-z0-9]{20})\.supabase\.co/) ??
    s.match(/^([a-z0-9]{20})$/);
  return m ? m[1] : null;
}

/** Lê um arquivo .env (NOME=valor). Ignora comentários e linhas vazias. */
export function lerEnv(texto) {
  const env = {};
  for (const linha of String(texto ?? '').split(/\r?\n/)) {
    const m = linha.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[m[1]] = v;
  }
  return env;
}

/**
 * Junta valores novos num .env sem apagar nada: troca a linha de quem já existe e
 * acrescenta no fim quem é novo. Comentários e a ordem das linhas ficam como estavam.
 */
export function mesclarEnv(texto, novos) {
  const linhas = String(texto ?? '').split(/\r?\n/);
  if (linhas.at(-1) === '') linhas.pop();
  const pendentes = new Map(Object.entries(novos).filter(([, v]) => v !== undefined && v !== null));
  const saida = linhas.map((linha) => {
    const m = linha.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!m || !pendentes.has(m[1])) return linha;
    const v = pendentes.get(m[1]);
    pendentes.delete(m[1]);
    return `${m[1]}=${v}`;
  });
  for (const [k, v] of pendentes) saida.push(`${k}=${v}`);
  return saida.join('\n') + '\n';
}

/** Estado salvo em .instalacao.json (nunca guarda segredos). Arquivo vazio ou estragado = começar do zero. */
export function lerEstado(texto) {
  let bruto = {};
  try {
    bruto = JSON.parse(texto || '{}') ?? {};
  } catch {
    bruto = {};
  }
  const feito = {};
  for (const p of PASSOS) if (bruto.feito?.[p.id] === true) feito[p.id] = true;
  const estado = { feito };
  for (const k of ['dominio', 'projectRef', 'accountId', 'email']) {
    if (typeof bruto[k] === 'string' && bruto[k]) estado[k] = bruto[k];
  }
  return estado;
}

/** Só os campos permitidos vão para o disco: mesmo se alguém colocar um segredo no objeto, ele não é salvo. */
export function salvarEstado(estado) {
  const limpo = lerEstado(JSON.stringify(estado));
  return JSON.stringify(limpo, null, 2) + '\n';
}

/** Primeiro passo ainda não feito (ou null quando terminou). */
export function proximoPasso(estado) {
  return PASSOS.find((p) => !estado.feito?.[p.id]) ?? null;
}

/**
 * Escolhe as chaves do Supabase na saída de `supabase projects api-keys -o json`.
 * Prefere as chaves "anon" e "service_role"; se o projeto só tiver as novas, usa publishable e secret.
 */
export function escolherChavesSupabase(lista) {
  const chaves = Array.isArray(lista) ? lista : [];
  const valor = (k) => k?.api_key ?? k?.apiKey ?? null;
  const porNome = (n) => valor(chaves.find((k) => k?.name === n));
  const porTipo = (t) => valor(chaves.find((k) => k?.type === t));
  const anon = porNome('anon') ?? porTipo('publishable');
  const servico = porNome('service_role') ?? porTipo('secret');
  if (!anon || !servico) return null;
  return { anon, servico };
}

/**
 * Lê o texto que `supabase projects api-keys -o json` devolve e escolhe as chaves (null se não der).
 * Aceita a lista pura, o formato { keys: [...] } e texto sobrando antes ou depois do JSON.
 */
export function lerChavesSupabase(texto) {
  const s = String(texto ?? '');
  const tentativas = [s];
  const inicio = s.indexOf('[');
  const fim = s.lastIndexOf(']');
  if (inicio >= 0 && fim > inicio) tentativas.push(s.slice(inicio, fim + 1));
  for (const t of tentativas) {
    try {
      const dados = JSON.parse(t);
      const chaves = escolherChavesSupabase(Array.isArray(dados) ? dados : dados?.keys);
      if (chaves) return chaves;
    } catch {}
  }
  return null;
}
