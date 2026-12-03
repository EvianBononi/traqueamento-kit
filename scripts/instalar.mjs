#!/usr/bin/env node
// Instalador do Traqueamento.
//
//   pnpm instalar   instala tudo (banco, motor e painel) nas suas contas
//   pnpm atualizar  envia migrações novas e publica de novo o motor e o painel
//   pnpm conferir   abre os endereços do motor e do painel e faz uma leitura no banco (não envia evento)
//   pnpm dominio    liga ao motor o endereço de traqueamento de mais um site: pnpm dominio t.cliente.com.br
//                   (sem endereço, mostra a lista dos que já estão ligados)
//   pnpm senha      troca a senha do usuário do painel (a senha nova é digitada sem aparecer na tela)
//
// - Pode rodar quantas vezes quiser: continua de onde parou (o progresso fica em .instalacao.json).
// - Segredos ficam só em .env.local (ignorado pelo git) e NUNCA aparecem na tela.
// - Com `--simular` (ex.: `pnpm instalar --simular`) mostra os passos sem chamar nenhum serviço e sem gravar nada.
// - Sem terminal interativo (ex.: rodando pelo Claude Code ou Codex), passe as respostas por opção:
//     pnpm instalar --dominio=meusite.com.br --ref=<project-ref> --email=voce@exemplo.com

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  PASSOS, PASSOS_ATUALIZAR, argumentosDominios, classificarEndereco, derivarEnderecos, enderecosConferir,
  extrairRefSupabase, juntarDominios, lerChavesSupabase, lerDominios, lerEnv, lerEstado, lerRespostaBanco,
  lerRespostaDns, mesclarEnv, normalizarDominio, normalizarEndereco, proximoPasso, salvarEstado, sugerirEndereco,
  zonasPossiveis,
} from './instalar-lib.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARQ_ENV = join(RAIZ, '.env.local');
const ARQ_ENV_EXEMPLO = join(RAIZ, '.env.example');
const ARQ_ESTADO = join(RAIZ, '.instalacao.json');
const SUPABASE_CLI = 'supabase@2.122.0';
const LOGIN_SUPABASE = `npx -y ${SUPABASE_CLI} login`;

// Segredos de cada Worker (os mesmos nomes de apps/*/.dev.vars.example). Saem do .env.local.
const SEGREDOS_MOTOR = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'PII_KEY'];
const SEGREDOS_PAINEL = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_KEY'];
// Só usados se a pessoa preencher no .env.local (o normal é o login do Supabase bastar).
const OPCIONAIS = ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD'];
// Nomes dos Workers (os mesmos de apps/*/wrangler.toml).
const WORKER_MOTOR = 'tk-motor';
const WORKER_PAINEL = 'tk-painel';

const ARGS = process.argv.slice(2);
const opcoes = Object.fromEntries(
  ARGS.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]),
);
/** Argumentos sem "--" (ex.: o endereço em `pnpm dominio t.cliente.com.br`). */
const SOLTOS = ARGS.filter((a) => !a.startsWith('--'));
const SIMULAR = Boolean(opcoes.simular);
const ATUALIZAR = Boolean(opcoes.publicar);
const INTERATIVO = process.stdin.isTTY && !SIMULAR;
/** Como repetir o comando que a pessoa rodou. */
const DE_NOVO = opcoes.enderecos
  ? ['pnpm dominio', ...SOLTOS].join(' ')
  : opcoes.senha ? 'pnpm senha' : opcoes.conferir ? 'pnpm conferir' : ATUALIZAR ? 'pnpm atualizar' : 'pnpm instalar';

// ---------- tela ----------
const titulo = (t) => console.log(`\n\x1b[1m== ${t}\x1b[0m`);
const ok = (t) => console.log(`  \x1b[32m✔\x1b[0m ${t}`);
const falhou = (t) => console.log(`  \x1b[31m✘\x1b[0m ${t}`);
const info = (t) => console.log(`  ${t}`);
class Parar extends Error {}
/** Para com uma explicação simples (o progresso já feito fica salvo). `rodape: false` = o texto já diz o que fazer. */
function parar(texto, { rodape = true } = {}) {
  throw Object.assign(new Parar(texto), { rodape });
}

// ---------- arquivos ----------
let envSimulado = {};
function lerEnvLocal() {
  if (SIMULAR) return envSimulado;
  return existsSync(ARQ_ENV) ? lerEnv(readFileSync(ARQ_ENV, 'utf8')) : {};
}
/** Lê o .env.local de verdade mesmo na simulação (só leitura; usado para a lista de endereços, que não é segredo). */
function lerEnvReal() {
  return existsSync(ARQ_ENV) ? lerEnv(readFileSync(ARQ_ENV, 'utf8')) : {};
}
function gravarEnvLocal(novos) {
  if (SIMULAR) {
    envSimulado = { ...envSimulado, ...novos };
    return info(`[simulação] gravaria em .env.local: ${Object.keys(novos).join(', ')}`);
  }
  // Na primeira vez o .env.local nasce do .env.example (que só tem os nomes e a explicação de cada linha).
  const modelo = existsSync(ARQ_ENV_EXEMPLO) ? readFileSync(ARQ_ENV_EXEMPLO, 'utf8') : '';
  const atual = existsSync(ARQ_ENV) ? readFileSync(ARQ_ENV, 'utf8') : modelo;
  writeFileSync(ARQ_ENV, mesclarEnv(atual, novos), { mode: 0o600 });
}
const estado = SIMULAR || !existsSync(ARQ_ESTADO) ? lerEstado('{}') : lerEstado(readFileSync(ARQ_ESTADO, 'utf8'));
/** Esta pasta já tinha terminado uma instalação quando o comando começou? */
const JA_INSTALADA = Boolean(estado.feito.acesso);
function marcarFeito(id) {
  estado.feito[id] = true;
  if (!SIMULAR) writeFileSync(ARQ_ESTADO, salvarEstado(estado));
}
function guardar(campos) {
  Object.assign(estado, campos);
  if (!SIMULAR) writeFileSync(ARQ_ESTADO, salvarEstado(estado));
}

// ---------- perguntas ----------
/** Resposta da pessoa: a opção da linha de comando, a que já está salva, ou a pergunta no terminal. */
async function perguntar(texto, { opcao, exemplo, salva }) {
  if (typeof opcoes[opcao] === 'string') return opcoes[opcao];
  if (salva) return salva;
  if (SIMULAR) return exemplo;
  if (!INTERATIVO) parar(`Falta a resposta: ${texto}\n  Rode de novo com: pnpm instalar --${opcao}=<resposta>`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(`  ${texto}\n  > `);
  } finally {
    rl.close();
  }
}

// ---------- comandos ----------
/**
 * Roda um programa. Por padrão a saída aparece na tela; com `capturar` ela volta como texto
 * (usado quando a saída tem segredo). `entrada` vai pelo stdin (nunca na linha de comando).
 */
function rodar(cmd, args, { cwd = RAIZ, env = {}, capturar = false, entrada, mostrar } = {}) {
  if (SIMULAR) {
    info(`[simulação] ${mostrar ?? [cmd, ...args].join(' ')}`);
    return Promise.resolve({ codigo: 0, saida: '[]' });
  }
  return new Promise((resolve) => {
    const filho = spawn(cmd, args, {
      cwd,
      shell: process.platform === 'win32', // no Windows, pnpm e npx são arquivos .cmd
      env: { ...process.env, ...env },
      stdio: [entrada === undefined ? 'inherit' : 'pipe', capturar ? 'pipe' : 'inherit', capturar ? 'pipe' : 'inherit'],
    });
    let saida = '';
    if (capturar) {
      filho.stdout.on('data', (d) => (saida += d));
      filho.stderr.resume(); // descarta: nada do que foi capturado vai para a tela
    }
    if (entrada !== undefined) {
      filho.stdin.on('error', () => {}); // o programa pode fechar a entrada antes de ler
      filho.stdin.end(entrada);
    }
    filho.on('error', () => resolve({ codigo: 127, saida: '' }));
    filho.on('close', (codigo) => resolve({ codigo, saida }));
  });
}
async function exigir(resultado, explicacao) {
  const r = await resultado;
  if (r.codigo !== 0) parar(explicacao);
  return r;
}
const wrangler = (pasta, args, extra = {}) =>
  rodar('pnpm', ['exec', 'wrangler', ...args], {
    cwd: join(RAIZ, 'apps', pasta),
    ...extra,
    env: { ...(estado.accountId ? { CLOUDFLARE_ACCOUNT_ID: estado.accountId } : {}), ...extra.env },
  });
/** CLI do Supabase, sempre sem perguntas no terminal. O token e a senha do banco só entram se estiverem no .env.local. */
function supabase(args, extra = {}) {
  const local = lerEnvLocal();
  const env = Object.fromEntries(OPCIONAIS.filter((k) => local[k]).map((k) => [k, local[k]]));
  return rodar('npx', ['-y', SUPABASE_CLI, ...args], { entrada: '', ...extra, mostrar: `supabase ${args.join(' ')}`, env });
}

/** Garante que o computador está conectado à conta do Supabase (pelo login ou pelo token do .env.local). */
async function garantirLoginSupabase() {
  const conectado = async () => (await supabase(['projects', 'list', '-o', 'json'], { capturar: true })).codigo === 0;
  if (SIMULAR) info(`[simulação] sem login no Supabase, pediria: ${LOGIN_SUPABASE}`);
  if (await conectado()) return ok('Conectado ao Supabase');
  if (lerEnvLocal().SUPABASE_ACCESS_TOKEN) {
    parar('O SUPABASE_ACCESS_TOKEN que está no .env.local não foi aceito pelo Supabase.\n  Confira o token ou apague o valor dessa linha para usar o login.');
  }
  if (!INTERATIVO) {
    parar(
      'Falta entrar na sua conta do Supabase neste computador.\n' +
        '  Abra um terminal nesta pasta (no editor: menu Terminal > Novo terminal), cole o comando abaixo e aperte Enter:\n\n' +
        `      ${LOGIN_SUPABASE}\n\n` +
        '  Aperte Enter de novo para abrir o navegador, entre na sua conta e copie o código que aparecer na página.\n' +
        '  Cole esse código no terminal e aperte Enter. Deve aparecer "You are now logged in".',
    );
  }
  info('Vou abrir o login do Supabase. Aperte Enter para abrir o navegador, entre na sua conta,');
  info('copie o código que aparecer na página e cole aqui no terminal.');
  await rodar('npx', ['-y', SUPABASE_CLI, 'login']);
  if (!(await conectado())) parar('O login no Supabase não terminou.');
  ok('Conectado ao Supabase');
}

// ---------- passos ----------
async function passoFerramentas() {
  const [maior] = process.versions.node.split('.').map(Number);
  if (maior < 22) parar(`Seu Node é a versão ${process.versions.node}. Instale o Node 22 ou mais novo (nodejs.org) e rode de novo.`);
  ok(`Node ${process.versions.node}`);
  await exigir(rodar('pnpm', ['--version'], { capturar: true }), 'O pnpm não foi encontrado. Rode "npm install -g pnpm" e tente de novo.');
  ok('pnpm encontrado');
  await exigir(rodar('pnpm', ['install']), 'O "pnpm install" falhou. Veja a mensagem acima (geralmente é internet).');
  ok('Dependências instaladas');
}

async function passoDominio() {
  info('O domínio precisa estar na sua conta da Cloudflare. Para conferir: entre em dash.cloudflare.com;');
  info('ele deve aparecer na lista com o status "Ativo". Se não estiver lá: clique em "Adicionar um domínio",');
  info('escolha o plano Free, e a Cloudflare mostra 2 "nameservers". Troque os nameservers no site onde você');
  info('comprou o domínio (Registro.br, GoDaddy, Hostinger...) pelos 2 da Cloudflare. Leva de minutos a algumas horas.');
  const resposta = await perguntar('Qual é o seu domínio? (ex.: meusite.com.br)', { opcao: 'dominio', exemplo: 'exemplo.com.br', salva: estado.dominio });
  const dominio = normalizarDominio(resposta);
  if (!dominio) parar(`"${resposta}" não parece um domínio. Use algo como meusite.com.br.`);
  const e = derivarEnderecos(dominio);
  guardar({ dominio });
  ok(`Motor: ${e.motor} | Painel: ${e.painel} | Página de teste: ${e.teste}`);
}

async function passoSupabase() {
  info('Em supabase.com crie um projeto (plano Free). Na criação o Supabase pede uma senha para o banco:');
  info('guarde essa senha com você (o instalador normalmente não precisa dela).');
  const resposta = await perguntar('Cole o endereço do projeto (a URL da página do projeto) ou o "Project ref":', {
    opcao: 'ref', exemplo: 'abcdefghijklmnopqrst', salva: estado.projectRef,
  });
  const projectRef = extrairRefSupabase(resposta);
  if (!projectRef) parar('Não achei o "Project ref" (20 letras e números). Ele aparece na URL: supabase.com/dashboard/project/<ref>.');
  guardar({ projectRef });

  await garantirLoginSupabase();
  await ligarProjetoSupabase();
  await guardarChavesSupabase();
}

/**
 * Liga ESTA pasta ao projeto do Supabase (a CLI guarda o vínculo em supabase/.temp, que não vai junto quando a
 * pasta é baixada de novo ou copiada para outro computador). O envio das tabelas (db push) depende desse vínculo,
 * então ele é refeito antes de toda publicação, não só na primeira instalação.
 */
let projetoLigado = false;
async function ligarProjetoSupabase() {
  if (projetoLigado) return;
  const projectRef = estado.projectRef ?? extrairRefSupabase(typeof opcoes.ref === 'string' ? opcoes.ref : '');
  if (!projectRef) {
    parar(
      'Não sei qual é o projeto do Supabase desta instalação: o arquivo .instalacao.json desta pasta não tem essa informação.\n' +
        `  Informe o endereço da página do projeto no Supabase (ou o "Project ref"): ${DE_NOVO} --ref=<endereço do projeto>`,
      { rodape: false },
    );
  }
  if (projectRef !== estado.projectRef) guardar({ projectRef });
  await exigir(
    supabase(['link', '--project-ref', projectRef]),
    'Não consegui ligar esta pasta ao projeto do Supabase. Confira o Project ref e se você entrou na conta em que o projeto foi criado.',
  );
  projetoLigado = true;
  ok('Projeto do Supabase ligado');
}

/** Lê as chaves do projeto pela CLI (a saída é capturada, nunca vai para a tela) e guarda no .env.local. */
async function guardarChavesSupabase() {
  const { projectRef } = estado;
  const r = await exigir(
    supabase(['projects', 'api-keys', '--project-ref', projectRef, '--reveal', '-o', 'json'], { capturar: true }),
    'Não consegui ler as chaves do projeto. Confira se o projeto está ativo (não pausado) e tente de novo.',
  );
  const chaves = SIMULAR ? { anon: 'x', servico: 'x' } : lerChavesSupabase(r.saida);
  if (!chaves) parar('O Supabase não devolveu as chaves do projeto. Tente de novo em 1 minuto.');
  gravarEnvLocal({ SUPABASE_URL: `https://${projectRef}.supabase.co`, SUPABASE_ANON_KEY: chaves.anon, SUPABASE_SERVICE_KEY: chaves.servico });
  ok('Chaves do projeto guardadas no .env.local');
}

/**
 * A PII_KEY protege os dados pessoais guardados e só existe no .env.local e no segredo do motor.
 * Criar outra deixa ilegível o que já foi guardado. Por isso, sem a chave no .env.local, só cria uma nova
 * se não houver sinal de instalação anterior (o motor já com a chave, o banco já com clientes, ou esta pasta
 * já ter terminado a instalação). Com sinal, para e explica; `--chave-nova` é a confirmação de quem quer recomeçar.
 */
async function garantirPiiKey() {
  if (lerEnvLocal().PII_KEY) return;
  if (!opcoes['chave-nova']) {
    const sinais = [];
    if (JA_INSTALADA || estado.feito.acesso) sinais.push('esta pasta já terminou uma instalação');
    if (await motorTemPiiKey()) sinais.push('o motor publicado já tem uma PII_KEY');
    if (await bancoTemClientes()) sinais.push('o banco já tem clientes cadastrados');
    if (sinais.length) {
      parar(
        `Já existe uma instalação (${sinais.join('; ')}), mas a PII_KEY não está no .env.local desta pasta.\n` +
          '  A PII_KEY é a chave que protege os dados pessoais guardados. Se eu criar outra, os dados pessoais que já estão\n' +
          '  no banco ficam ilegíveis para sempre. Por isso parei.\n' +
          '  - O certo: copie para esta pasta o .env.local da instalação antiga (ou a sua cópia de segurança) e rode de novo.\n' +
          `  - Se esse arquivo se perdeu de vez e você aceita perder esses dados, confirme com: ${DE_NOVO} --chave-nova`,
        { rodape: false },
      );
    }
  }
  gravarEnvLocal({ PII_KEY: randomBytes(32).toString('base64') });
  info('Criei a PII_KEY (chave que protege os dados pessoais) no .env.local.');
  info('Guarde uma cópia do .env.local num lugar seguro: sem a PII_KEY os dados guardados não podem ser lidos.');
}

/** O Worker do motor já existe nesta conta e já tem o segredo PII_KEY? (Só os nomes dos segredos são lidos.) */
async function motorTemPiiKey() {
  const r = await wrangler('edge', ['secret', 'list', '--format', 'json'], { capturar: true });
  if (SIMULAR || r.codigo !== 0) return false; // sem motor publicado, o comando falha
  try {
    return JSON.parse(r.saida).some((x) => x?.name === 'PII_KEY');
  } catch {
    return false;
  }
}

/** O banco deste projeto já tem algum cliente cadastrado? (Banco novo, sem tabelas, responde que não.) */
async function bancoTemClientes() {
  if (SIMULAR) return info('[simulação] conferiria se o banco já tem clientes cadastrados'), false;
  if (!lerEnvLocal().SUPABASE_URL || !lerEnvLocal().SUPABASE_SERVICE_KEY) return false;
  const r = await apiSupabase('/rest/v1/clients?select=id&limit=1');
  return r.status === 200 && Array.isArray(r.dados) && r.dados.length > 0;
}

// ---------- Cloudflare ----------
async function garantirLoginCloudflare() {
  const logado = await wrangler('edge', ['whoami', '--json'], { capturar: true });
  if (SIMULAR || logado.codigo !== 0) {
    info('Vai abrir uma janela do navegador da Cloudflare. Entre na sua conta e clique em "Allow" (Permitir).');
    info('Você tem 2 minutos. Se demorar, não tem problema: eu tento de novo.');
    let entrou = false;
    for (let tentativa = 1; tentativa <= 3 && !entrou; tentativa++) {
      entrou = (await wrangler('edge', ['login'])).codigo === 0;
      if (!entrou && tentativa < 3) info('Não deu certo (talvez o tempo acabou). Vou abrir de novo.');
    }
    if (!entrou) parar('O login na Cloudflare não terminou. Rode de novo e clique em "Allow" no navegador.');
  }
  ok('Conectado à Cloudflare');
}

/** Token do login da Cloudflare (o do wrangler). Fica só na memória: nunca vai para a tela nem para arquivo. */
async function tokenCloudflare() {
  if (SIMULAR) return 'simulado';
  const t = await wrangler('edge', ['auth', 'token', '--json'], { capturar: true });
  let token = null;
  try {
    token = JSON.parse(t.saida).token ?? null;
  } catch {}
  if (!token) parar('Não consegui ler o login da Cloudflare. Rode de novo.');
  return token;
}

/** Leitura na API da Cloudflare. Devolve a lista `result` ou null (sem resposta, sem permissão ou formato estranho). */
async function apiCloudflare(caminho, token) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${caminho}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!r?.ok) return null;
  const corpo = await r.json().catch(() => null);
  return Array.isArray(corpo?.result) ? corpo.result : null;
}

/** Em qual domínio da Cloudflare (zona) o endereço está. { zona } | { zona: null } (não achou) | { falhou: true }. */
async function zonaDoEndereco(endereco, token) {
  for (const nome of zonasPossiveis(endereco)) {
    const zonas = await apiCloudflare(`/zones?name=${encodeURIComponent(nome)}`, token);
    if (zonas === null) return { falhou: true };
    if (zonas[0]) return { zona: zonas[0] };
  }
  return { zona: null };
}

/**
 * Endereços (Custom Domains) que a Cloudflare diz que já estão ligados a um Worker desta conta.
 * null = não deu para ler (aí o instalador não sabe o que já é deste sistema e pede confirmação antes de publicar).
 */
async function ligadosNaCloudflare(worker, token) {
  if (SIMULAR) return info(`[simulação] leria na Cloudflare os endereços já ligados ao ${worker}`), [];
  const conta = `/accounts/${estado.accountId}/workers/domains`;
  // Primeiro o endereço documentado da API; se falhar, o que o próprio wrangler usa.
  const lista =
    (await apiCloudflare(`${conta}?service=${worker}`, token)) ??
    (await apiCloudflare(`${conta}/records?page=0&per_page=100&service=${worker}&environment=production`, token));
  if (lista === null) return null;
  return lerDominios(lista.filter((d) => d?.service === undefined || d.service === worker).map((d) => d?.hostname).join(','));
}

/** O nome já existe na internet? true = existe, false = não existe, null = a consulta falhou (aí não dá para saber). */
async function existeNoDns(endereco) {
  let falhou = false;
  for (const tipo of ['A', 'AAAA']) {
    const corpo = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(endereco)}&type=${tipo}`, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(10_000),
    }).then((x) => (x.ok ? x.json() : null), () => null);
    const resposta = lerRespostaDns(corpo);
    if (resposta === true) return true;
    if (resposta === null) falhou = true;
  }
  return falhou ? null : false;
}

/**
 * Rodando sem terminal (pela IA), o wrangler troca sem perguntar um Custom Domain ou um registro de DNS que já
 * exista com o mesmo nome. Por isso, antes de publicar, cada endereço é conferido: se ele ainda não é deste
 * Worker e já existe na internet, ou se não deu para conferir (a Cloudflare ou o DNS não responderam), o
 * instalador para, mostra TODOS os endereços nessa situação e só segue com a confirmação `--trocar`.
 * `grupos`: [{ enderecos, ligados (lista da Cloudflare, ou null se não deu para ler), oQue }].
 */
async function exigirLivres(grupos, saida) {
  if (opcoes.trocar) return;
  if (SIMULAR) return info(`[simulação] conferiria se já existem na internet: ${grupos.flatMap((g) => g.enderecos).join(', ')}`);
  const pendentes = [];
  for (const { enderecos, ligados, oQue } of grupos) {
    for (const endereco of enderecos) {
      const ligado = ligados === null ? null : ligados.includes(endereco);
      const dns = ligado === true ? null : await existeNoDns(endereco);
      const situacao = classificarEndereco({ ligado, dns });
      if (situacao === 'em_uso') pendentes.push(`${endereco}: já existe na internet e hoje aponta para outro lugar (não para ${oQue} deste sistema)`);
      else if (situacao === 'sem_conferir' && dns === true) pendentes.push(`${endereco}: já existe na internet, e não consegui ler na Cloudflare se ele já é deste sistema`);
      else if (situacao === 'sem_conferir') pendentes.push(`${endereco}: não consegui conferir se ele já existe na internet (a consulta não respondeu)`);
    }
  }
  if (pendentes.length === 0) return;
  const varios = pendentes.length > 1;
  parar(
    `Antes de publicar, preciso da sua confirmação sobre ${varios ? `estes ${pendentes.length} endereços` : 'este endereço'}:\n` +
      pendentes.map((p) => `    - ${p}\n`).join('') +
      `  Se eu continuar, ${varios ? 'cada um deles' : 'ele'} passa a apontar para este sistema, e o que funcionava ali para de funcionar\n` +
      '  (rodando assim, a publicação troca sem perguntar).\n' +
      `  - Se ${varios ? 'algum deles' : 'ele'} é usado por outra coisa: não continue. ${saida}\n` +
      `  - Se ${varios ? 'todos podem ser trocados (ou já são' : 'pode ser trocado (ou já é'} deste sistema), confirme com: ${DE_NOVO} --trocar`,
    { rodape: false },
  );
}

/**
 * Todos os endereços do motor: o da instalação, os da lista MOTOR_DOMINIOS do .env.local e os que a Cloudflare
 * diz que já estão ligados. O `wrangler deploy` troca a lista inteira, então publicar com só uma parte
 * desligaria os outros sites. A lista completa volta para o .env.local.
 */
async function dominiosDoMotor(token) {
  const ligados = await ligadosNaCloudflare(WORKER_MOTOR, token);
  if (ligados === null) info('Não consegui ler na Cloudflare os endereços já ligados ao motor: vou usar só a lista do .env.local.');
  const salvos = lerEnvLocal().MOTOR_DOMINIOS ?? '';
  const todos = juntarDominios([derivarEnderecos(estado.dominio).motor], lerDominios(salvos), ligados ?? []);
  if (todos.join(',') !== salvos) gravarEnvLocal({ MOTOR_DOMINIOS: todos.join(',') });
  return { todos, ligados };
}

/** Monta o s.js e publica o motor em TODOS os endereços. */
async function publicarMotor(dominios) {
  await exigir(rodar('pnpm', ['--filter', '@tk/sdk', 'build']), 'A montagem do script do site (s.js) falhou.');
  ok('Script do site montado');
  await exigir(
    wrangler('edge', ['deploy', ...argumentosDominios(dominios)]),
    'A publicação do motor falhou. Veja a mensagem acima. Se ela citar um dos endereços, o domínio dele pode ter saído da sua\n' +
      '  conta da Cloudflare: tire esse endereço da linha MOTOR_DOMINIOS do .env.local e rode de novo.',
  );
}

async function passoCloudflare() {
  await garantirLoginCloudflare();

  // Acha a conta dona do domínio pela API da Cloudflare (o token não aparece na tela).
  if (SIMULAR) {
    info(`[simulação] procuraria na API da Cloudflare a conta dona de ${estado.dominio}`);
    guardar({ accountId: 'simulacao' });
  } else {
    const zona = (await apiCloudflare(`/zones?name=${encodeURIComponent(estado.dominio)}`, await tokenCloudflare()))?.[0];
    if (!zona) parar(`O domínio ${estado.dominio} não está nesta conta da Cloudflare. Adicione-o (passo do domínio) ou entre com a conta certa.`);
    if (zona.status !== 'active') parar(`O domínio ${estado.dominio} ainda não está ativo na Cloudflare (status: ${zona.status}). Confira os nameservers e espere ativar.`);
    guardar({ accountId: zona.account.id });
  }
  ok(`Domínio ${estado.dominio} encontrado e ativo`);

  await garantirPiiKey();
  ok('Chave de proteção dos dados pronta');
}

async function passoPublicar() {
  const e = derivarEnderecos(estado.dominio);
  await garantirPiiKey();
  await garantirLoginSupabase();
  await ligarProjetoSupabase(); // pasta nova (ZIP, outro computador) chega aqui sem o vínculo do passo 3
  // As chaves do Supabase sumiram do .env.local? Dá para buscar de novo (a PII_KEY, não).
  if (['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_KEY'].some((k) => !lerEnvLocal()[k])) await guardarChavesSupabase();
  const env = lerEnvLocal();
  const faltando = [...new Set([...SEGREDOS_MOTOR, ...SEGREDOS_PAINEL])].filter((k) => !env[k]);
  if (faltando.length) parar(`Faltam no .env.local: ${faltando.join(', ')}.`);
  // Antes de publicar qualquer coisa: a lista completa de endereços do motor e nenhum endereço alheio no caminho.
  const token = await tokenCloudflare();
  const motor = await dominiosDoMotor(token);
  await exigirLivres(
    [
      { enderecos: motor.todos, ligados: motor.ligados, oQue: 'o motor' },
      { enderecos: [e.painel, e.teste], ligados: await ligadosNaCloudflare(WORKER_PAINEL, token), oQue: 'o painel' },
    ],
    'Os nomes t, painel e teste são fixos (libere o nome ou instale em outro domínio). O endereço de outro site sai da lista apagando-o da linha MOTOR_DOMINIOS do .env.local.',
  );
  // Ordem: banco (migrações) -> script do site -> motor -> painel (o painel usa o motor).
  await exigir(
    supabase(['db', 'push', '--yes']),
    'O envio das tabelas (db push) falhou. Veja a mensagem acima. O mais comum é o projeto do Supabase estar pausado\n' +
      '  (entre em supabase.com e clique em "Restore project"). Se a mensagem falar da senha do banco, escreva a senha\n' +
      '  no .env.local, na linha SUPABASE_DB_PASSWORD, salve e rode de novo.',
  );
  ok('Tabelas do banco em dia');
  await publicarMotor(motor.todos);
  for (const nome of SEGREDOS_MOTOR) {
    await exigir(wrangler('edge', ['secret', 'put', nome], { entrada: env[nome] ?? '' }), `Não consegui gravar o segredo ${nome} no motor.`);
  }
  ok(`Motor publicado em https://${e.motor}${motor.todos.length > 1 ? ` e em mais ${motor.todos.length - 1} endereço(s) de traqueamento` : ''}`);

  const vars = [`PANEL_ORIGIN:${e.painelOrigem}`, `TEST_HOST:${e.teste}`, `MOTOR_HOST:${e.motor}`].flatMap((v) => ['--var', v]);
  await exigir(
    wrangler('panel', ['deploy', '--domain', e.painel, '--domain', e.teste, ...vars]),
    'A publicação do painel falhou. Veja a mensagem acima.',
  );
  for (const nome of SEGREDOS_PAINEL) {
    await exigir(wrangler('panel', ['secret', 'put', nome], { entrada: env[nome] ?? '' }), `Não consegui gravar o segredo ${nome} no painel.`);
  }
  ok(`Painel publicado em https://${e.painel}`);
}

/** Chamada à API do Supabase com a chave de serviço (só daqui do computador, nunca no navegador). */
async function apiSupabase(caminho, { method = 'GET', body, prefer } = {}) {
  const env = lerEnvLocal();
  const chave = env.SUPABASE_SERVICE_KEY;
  const headers = { apikey: chave, 'Content-Type': 'application/json' };
  if (chave.startsWith('eyJ')) headers.Authorization = `Bearer ${chave}`;
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${env.SUPABASE_URL}${caminho}`, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!r) return { status: 0, dados: null }; // não respondeu
  return { status: r.status, dados: await r.json().catch(() => null) };
}

/** Usuário do Supabase Auth com este e-mail: { id } | { id: null } (não existe) | { falhou: true } (o Supabase não respondeu). */
async function acharUsuario(email) {
  const lista = await apiSupabase('/auth/v1/admin/users?page=1&per_page=1000');
  if (lista.status !== 200 || !Array.isArray(lista.dados?.users)) return { falhou: true };
  return { id: lista.dados.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null };
}

/** Libera o usuário no painel (tabela app_members). Repetir não faz mal. */
async function liberarNoPainel(id) {
  const m = await apiSupabase('/rest/v1/app_members', {
    method: 'POST', body: { user_id: id }, prefer: 'resolution=ignore-duplicates,return=minimal',
  });
  if (m.status >= 300) parar('Não consegui liberar o acesso ao painel (app_members). Confira se o "db push" rodou.');
}

const novaSenha = () => randomBytes(12).toString('base64url');

async function passoAcesso() {
  const resposta = await perguntar('Qual e-mail você vai usar para entrar no painel?', { opcao: 'email', exemplo: 'voce@exemplo.com.br', salva: estado.email });
  const email = resposta.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) parar(`"${resposta}" não parece um e-mail.`);
  guardar({ email });
  if (SIMULAR) {
    info(`[simulação] criaria o usuário ${email} no Supabase Auth (e-mail já confirmado) e o colocaria em app_members`);
    info('[simulação] se já existisse um usuário com esse e-mail, não trocaria a senha dele (só com --trocar-senha)');
    gravarEnvLocal({ PAINEL_EMAIL: email, PAINEL_SENHA: '(simulado)' });
    return ok(`Acesso criado para ${email}. A senha está no .env.local, na linha PAINEL_SENHA.`);
  }
  // Senha que o instalador já tinha criado para ESTE e-mail (se houver).
  const local = lerEnvLocal();
  const guardada = local.PAINEL_SENHA && (local.PAINEL_EMAIL ?? email).toLowerCase() === email ? local.PAINEL_SENHA : '';

  const achado = await acharUsuario(email);
  if (achado.falhou) parar('Não consegui consultar os usuários no Supabase. Confira se o projeto está ativo (não pausado) e rode de novo.');
  if (!achado.id) {
    const senha = guardada || novaSenha();
    // Guarda antes de criar: se algo falhar no meio, a senha usada na criação não se perde.
    gravarEnvLocal({ PAINEL_EMAIL: email, PAINEL_SENHA: senha });
    const r = await apiSupabase('/auth/v1/admin/users', { method: 'POST', body: { email, password: senha, email_confirm: true } });
    if (!r.dados?.id) parar('Não consegui criar o usuário do painel no Supabase. Confira se o projeto está ativo.');
    await liberarNoPainel(r.dados.id);
    return ok(`Acesso criado para ${email}. A senha está no .env.local, na linha PAINEL_SENHA.`);
  }

  // Já existe um usuário com esse e-mail. A senha dele só muda com confirmação: --trocar-senha (ou o `pnpm senha`).
  await liberarNoPainel(achado.id);
  if (opcoes['trocar-senha']) {
    const senha = guardada || novaSenha();
    const r = await apiSupabase(`/auth/v1/admin/users/${achado.id}`, { method: 'PUT', body: { password: senha, email_confirm: true } });
    if (r.status >= 300) parar('Não consegui trocar a senha do usuário do painel.');
    gravarEnvLocal({ PAINEL_EMAIL: email, PAINEL_SENHA: senha });
    return ok(`A senha de ${email} foi trocada, como você confirmou. A nova está no .env.local, na linha PAINEL_SENHA.`);
  }
  if (guardada) {
    gravarEnvLocal({ PAINEL_EMAIL: email });
    return ok(`O acesso de ${email} já existia. Não mexi na senha (a que o instalador criou está no .env.local, linha PAINEL_SENHA).`);
  }
  gravarEnvLocal({ PAINEL_EMAIL: email, PAINEL_SENHA: '' });
  info(`Atenção: já existe um usuário com o e-mail ${email} neste projeto do Supabase.`);
  info('Liberei o acesso dele ao painel, mas NÃO troquei a senha: eu não sei qual é, e trocar sem você pedir');
  info('tiraria o acesso de quem usa essa senha hoje.');
  info('- Se você sabe a senha desse usuário, é com ela que se entra no painel.');
  info('- Para escolher uma senha nova, rode você mesmo, num terminal: pnpm senha');
  info(`- Para eu criar uma senha nova e guardar no .env.local, confirme com: ${DE_NOVO} --trocar-senha`);
  ok(`Acesso liberado para ${email} (senha não alterada)`);
}

/** Lê uma linha do teclado sem mostrar o que é digitado (só em terminal de verdade). */
function lerEscondido(texto) {
  return new Promise((resolve, reject) => {
    const teclado = process.stdin;
    let valor = '';
    const fim = () => {
      teclado.off('data', aoDigitar);
      teclado.setRawMode(false);
      teclado.pause();
      process.stdout.write('\n');
    };
    const aoDigitar = (pedaco) => {
      for (const c of pedaco) {
        if (c === '\r' || c === '\n' || c === '\u0004') return fim(), resolve(valor);
        if (c === '\u0003') return fim(), reject(new Parar('Cancelado. Nada foi alterado.')); // Ctrl+C
        if (c === '\u007f' || c === '\b') valor = valor.slice(0, -1);
        else if (c >= ' ') valor += c;
      }
    };
    process.stdout.write(texto);
    teclado.setRawMode(true);
    teclado.setEncoding('utf8');
    teclado.resume();
    teclado.on('data', aoDigitar);
  });
}

/** `pnpm senha`: troca a senha do usuário do painel. A senha nova não aparece na tela, no histórico nem em arquivo. */
async function modoSenha() {
  const env = lerEnvLocal();
  const email = String(typeof opcoes.email === 'string' ? opcoes.email : estado.email ?? env.PAINEL_EMAIL ?? '').trim().toLowerCase();
  if (SIMULAR) {
    info('[simulação] pediria a senha nova duas vezes (sem mostrar na tela) e trocaria a senha do usuário do painel no Supabase');
    return info('[simulação] apagaria o valor da linha PAINEL_SENHA do .env.local (a senha escolhida não fica guardada em arquivo)');
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY || !email) {
    parar('Ainda não há instalação terminada nesta pasta (faltam o e-mail do painel ou as chaves do Supabase). Rode "pnpm instalar" primeiro.', { rodape: false });
  }
  titulo(`Trocar a senha do painel (${email})`);
  if (!process.stdin.isTTY) {
    parar(
      'Este comando pede a senha nova no teclado, sem mostrar na tela. Por isso é a própria pessoa que roda, num terminal dela:\n' +
        '  abra um terminal nesta pasta (no editor: menu Terminal > Novo terminal), digite  pnpm senha  e aperte Enter.',
      { rodape: false },
    );
  }
  const achado = await acharUsuario(email);
  if (achado.falhou) parar('Não consegui consultar o Supabase. Rode "pnpm conferir" para ver se o banco está no ar.', { rodape: false });
  if (!achado.id) parar(`Não achei o usuário ${email} no Supabase. Rode "pnpm instalar" para criar o acesso ao painel.`, { rodape: false });

  info('Digite a senha nova e aperte Enter. Ela não aparece na tela enquanto você digita. Mínimo de 8 caracteres.');
  const senha = await lerEscondido('  Senha nova: ');
  if (senha.length < 8) parar('A senha precisa ter pelo menos 8 caracteres. Nada foi alterado. Rode "pnpm senha" de novo.', { rodape: false });
  if ((await lerEscondido('  Repita a senha: ')) !== senha) parar('As duas senhas não são iguais. Nada foi alterado. Rode "pnpm senha" de novo.', { rodape: false });
  const r = await apiSupabase(`/auth/v1/admin/users/${achado.id}`, { method: 'PUT', body: { password: senha } });
  if (r.status >= 300) parar('O Supabase não aceitou a senha nova (pode ser fraca demais). Nada foi alterado. Rode "pnpm senha" de novo.', { rodape: false });
  await liberarNoPainel(achado.id);
  // A senha escolhida não é guardada em arquivo; a linha antiga é esvaziada para não sobrar uma senha que não vale mais.
  gravarEnvLocal({ PAINEL_EMAIL: email, PAINEL_SENHA: '' });
  ok(`Senha do painel trocada para ${email}.`);
  info('A senha nova não fica guardada em nenhum arquivo. Se esquecer, é só rodar "pnpm senha" de novo.');
}

/** Abre o endereço (só leitura) e devolve o código da resposta; 0 = não respondeu. */
function abrir(url) {
  return fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000) }).then((r) => r.status, () => 0);
}

/** Espera o endereço responder. Num endereço novo a Cloudflare leva alguns minutos para criar o certificado (cadeado). */
async function esperarNoAr(nome, url) {
  for (let i = 1; i <= 20; i++) {
    if ((await abrir(url)) === 200) return ok(`${nome}: ${url} respondeu`);
    if (i === 1) info(`Esperando ${url} ficar no ar (pode levar até 5 minutos)...`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  parar(`${nome}: ${url} ainda não respondeu. Espere alguns minutos e rode "pnpm conferir".`, { rodape: false });
}

async function passoConferir() {
  for (const { nome, url } of enderecosConferir(estado.dominio)) {
    if (SIMULAR) info(`[simulação] conferiria ${url}`);
    else await esperarNoAr(nome, url);
  }
}

/** `pnpm conferir`: uma tentativa em cada endereço e uma leitura no banco, sem instalar nem publicar nada. */
async function modoConferir() {
  const dominio = normalizarDominio(typeof opcoes.dominio === 'string' ? opcoes.dominio : SIMULAR ? 'exemplo.com.br' : estado.dominio);
  if (!dominio) parar('Ainda não há instalação nesta pasta: rode "pnpm instalar" (ou informe o domínio: pnpm conferir --dominio=meusite.com.br).', { rodape: false });
  titulo(`Conferindo ${dominio}`);
  let falhas = 0;
  for (const { nome, url } of enderecosConferir(dominio, lerDominios(lerEnvReal().MOTOR_DOMINIOS))) {
    if (SIMULAR) {
      info(`[simulação] abriria ${url}`);
      continue;
    }
    const status = await abrir(url);
    if (status === 200) ok(`${nome}: ${url}`);
    else {
      falhas++;
      falhou(`${nome}: ${url} ${status === 0 ? 'não respondeu' : `respondeu com o código ${status}`}`);
    }
  }
  const banco = await conferirBanco();
  if (falhas) {
    parar('Nem tudo respondeu. Se você acabou de instalar, espere alguns minutos (o cadeado https leva um tempo) e rode "pnpm conferir" de novo.\n  Se continuar, rode "pnpm atualizar" para publicar de novo.', { rodape: false });
  }
  if (banco.ok === false) {
    parar('O motor e o painel respondem, mas o banco de dados não está bom: siga a orientação da linha do banco, logo acima.', { rodape: false });
  }
  if (!SIMULAR) console.log(`\n  Tudo no ar: o motor e o painel estão respondendo.${banco.ok ? ' O banco de dados também.' : ''}\n`);
}

/**
 * Uma leitura simples no banco (Supabase) com a chave do .env.local: pega projeto pausado, chave trocada e
 * tabelas faltando. Nada do que volta vai para a tela. `ok: null` = não deu para conferir nesta pasta.
 */
async function conferirBanco() {
  if (SIMULAR) return info('[simulação] faria uma leitura no banco de dados (Supabase) com a chave do .env.local'), { ok: null };
  const env = lerEnvLocal();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
    info('Banco de dados (Supabase): não conferi, porque o .env.local desta pasta não tem as chaves do projeto.');
    return { ok: null };
  }
  const resposta = lerRespostaBanco((await apiSupabase('/rest/v1/app_members?select=user_id&limit=1')).status);
  (resposta.ok ? ok : falhou)(`Banco de dados (Supabase): ${resposta.texto}`);
  return resposta;
}

/** `pnpm dominio`: mostra os endereços de traqueamento ligados ao motor; com um endereço, liga mais um. */
async function modoDominio() {
  if (SIMULAR) {
    // Simula em cima da instalação desta pasta, se houver (só leitura), para mostrar a lista de verdade.
    const real = existsSync(ARQ_ESTADO) ? lerEstado(readFileSync(ARQ_ESTADO, 'utf8')) : null;
    Object.assign(estado, real?.dominio ? real : { dominio: 'exemplo.com.br' }, { accountId: 'simulacao', feito: { acesso: true } });
    envSimulado = { MOTOR_DOMINIOS: lerEnvReal().MOTOR_DOMINIOS ?? '' };
  }
  if (!estado.dominio || !estado.accountId || !estado.feito.acesso) {
    parar('Ainda não há instalação terminada nesta pasta. Rode "pnpm instalar" primeiro.', { rodape: false });
  }
  const daInstalacao = derivarEnderecos(estado.dominio).motor;
  const salvos = juntarDominios([daInstalacao], lerDominios(lerEnvReal().MOTOR_DOMINIOS));

  if (SOLTOS.length === 0) {
    titulo('Endereços de traqueamento ligados ao motor');
    for (const d of salvos) info(`${d}${d === daInstalacao ? '  (o da instalação)' : ''}`);
    info('');
    info('Para ligar o endereço de mais um site: pnpm dominio t.<site do cliente>   (ex.: pnpm dominio t.clienteum.com.br)');
    return;
  }

  const endereco = normalizarEndereco(SOLTOS[0]);
  if (!endereco) {
    parar(
      `"${SOLTOS[0]}" não serve como endereço de traqueamento. Use um subendereço do site, como t.clienteum.com.br\n` +
        '  (nunca o endereço do próprio site nem o "www").',
      { rodape: false },
    );
  }
  titulo(`Ligando ${endereco} ao motor`);
  await garantirLoginCloudflare();
  const token = await tokenCloudflare();

  // O Custom Domain só funciona para domínio que está na MESMA conta da Cloudflare em que o motor foi instalado.
  if (SIMULAR) info(`[simulação] conferiria na Cloudflare se o domínio de ${endereco} está na sua conta e ativo`);
  else {
    const { zona, falhou: semResposta } = await zonaDoEndereco(endereco, token);
    if (semResposta) parar('Não consegui consultar a Cloudflare agora. Tente de novo em instantes.');
    if (!zona || zona.account?.id !== estado.accountId) {
      const sugestao = sugerirEndereco(endereco, estado.dominio);
      parar(
        `O domínio de ${endereco} não está na sua conta da Cloudflare${zona ? ' (ele está em outra conta)' : ''}.\n` +
          '  O motor só consegue usar endereços de domínios que estão na MESMA conta da Cloudflare em que ele foi instalado.\n' +
          '  Duas saídas:\n' +
          '  1. Colocar o domínio do site na sua conta da Cloudflare (trocar os nameservers dele; só com autorização do dono\n' +
          '     do site e conferindo que os registros do site e do e-mail foram copiados). Depois rode este comando de novo.\n' +
          `  2. Usar um endereço dentro de um domínio seu que já está na conta. Exemplo: pnpm dominio ${sugestao}\n` +
          '     No painel, escreva esse endereço no campo do endereço de traqueamento. Como ele não fica no domínio do site,\n' +
          '     o modo do site é "Sem DNS": o motor não grava cookies no site do cliente e só valem os cookies que o\n' +
          '     navegador cria (mede pior, principalmente no Safari).',
        { rodape: false },
      );
    }
    if (zona.name === endereco) {
      parar(`${endereco} é o endereço do próprio site. O endereço de traqueamento é um subendereço dele, como t.${endereco}.`, { rodape: false });
    }
    if (zona.status !== 'active') {
      parar(`O domínio ${zona.name} ainda não está ativo na Cloudflare (status: ${zona.status}). Confira os nameservers, espere ativar e rode de novo.`);
    }
    ok(`O domínio ${zona.name} está na sua conta da Cloudflare e ativo`);
  }

  const motor = await dominiosDoMotor(token);
  const todos = juntarDominios(motor.todos, [endereco]);
  await exigirLivres(
    [{ enderecos: todos, ligados: motor.ligados, oQue: 'o motor' }],
    'Escolha outro nome para o endereço de traqueamento do site (um endereço antigo sai da lista apagando-o da linha MOTOR_DOMINIOS do .env.local).',
  );
  // Daqui em diante o endereço faz parte da lista: toda publicação (esta, pnpm atualizar, pnpm instalar) leva todos.
  gravarEnvLocal({ MOTOR_DOMINIOS: todos.join(',') });
  info(`O motor vai ser publicado em ${todos.length} endereço(s): os que já estavam ligados e o novo.`);
  await publicarMotor(todos);
  ok(`Motor publicado em: ${todos.join(', ')}`);

  if (SIMULAR) return info(`[simulação] esperaria https://${endereco}/s.js responder`);
  await esperarNoAr('Endereço de traqueamento', `https://${endereco}/s.js`);
  caixa([
    `Pronto: ${endereco} está ligado ao motor.`,
    '',
    'No painel, use este endereço no site do cliente:',
    '- cliente novo ou "+ Adicionar site": o padrão já é t.(site). Se você usou',
    '  outro nome, escreva-o no campo do endereço de traqueamento.',
    '- endereço no mesmo domínio do site: modo "Completo".',
    '- endereço em outro domínio (ex.: um domínio seu): modo "Sem DNS". Em',
    '  "+ Adicionar site" o painel escolhe sozinho; em "Novo cliente", marque',
    '  "Sem DNS" em "Configuração avançada".',
  ]);
}

const EXECUTAR = {
  ferramentas: passoFerramentas, dominio: passoDominio, supabase: passoSupabase, cloudflare: passoCloudflare,
  publicar: passoPublicar, acesso: passoAcesso, conferir: passoConferir,
};

function caixa(linhas) {
  const largura = Math.max(...linhas.map((l) => l.length));
  console.log(`\n+${'-'.repeat(largura + 2)}+`);
  for (const l of linhas) console.log(`| ${l.padEnd(largura)} |`);
  console.log(`+${'-'.repeat(largura + 2)}+\n`);
}

function pronto() {
  const e = derivarEnderecos(estado.dominio);
  if (ATUALIZAR) return caixa(['Atualização publicada.', '', `Painel: https://${e.painel}`]);
  caixa([
    'Pronto! O seu traqueamento está no ar.',
    '',
    `Painel: https://${e.painel}`,
    `Login:  ${estado.email}`,
    lerEnvLocal().PAINEL_SENHA ? 'Senha:  no arquivo .env.local, linha PAINEL_SENHA' : 'Senha:  a que esse usuário já tinha (para trocar: pnpm senha)',
    '',
    'Próximos passos, no painel:',
    '1. Entre e cadastre o primeiro cliente (o site).',
    '2. Plataformas: cadastre a Meta (Pixel e token); as outras são opcionais.',
    '3. Instalação: cole a linha do script no <head> do site.',
    '4. Acompanhamento: veja os eventos chegando.',
    '5. Webhooks: cole a URL na Hotmart ou na Kiwify.',
    '',
    'Guarde uma cópia dos arquivos .env.local e .instalacao.json num lugar seguro.',
    'O .env.local não pode se perder: sem a PII_KEY que está nele, os dados',
    'pessoais guardados não podem mais ser lidos.',
  ]);
}

async function main() {
  if (SIMULAR) console.log('\nMODO SIMULAÇÃO: nada é instalado, publicado ou gravado.');
  if (opcoes.conferir) return modoConferir();
  if (opcoes.enderecos) return modoDominio();
  if (opcoes.senha) return modoSenha();
  if (ATUALIZAR) {
    if (SIMULAR) {
      // Mostra uma atualização de exemplo, como se a instalação já estivesse feita.
      Object.assign(estado, { dominio: 'exemplo.com.br', projectRef: 'abcdefghijklmnopqrst', email: 'voce@exemplo.com.br' });
      for (const p of PASSOS) estado.feito[p.id] = true;
      envSimulado = Object.fromEntries([...SEGREDOS_MOTOR, ...SEGREDOS_PAINEL].map((k) => [k, '(simulado)']));
    }
    if (!estado.feito.acesso) parar('Ainda não há instalação terminada nesta pasta. Rode "pnpm instalar".', { rodape: false });
    for (const id of PASSOS_ATUALIZAR) delete estado.feito[id];
  }
  // Mudou uma resposta pela opção? Refaz só os passos que dependem dela.
  const depende = {
    dominio: [normalizarDominio, estado.dominio, ['dominio', 'cloudflare', 'publicar', 'conferir']],
    ref: [extrairRefSupabase, estado.projectRef, ['supabase', 'publicar', 'acesso', 'conferir']],
    email: [(v) => v.trim().toLowerCase(), estado.email, ['acesso', 'conferir']],
  };
  for (const [opcao, [normalizar, atual, passos]] of Object.entries(depende)) {
    if (typeof opcoes[opcao] === 'string' && atual && normalizar(opcoes[opcao]) !== atual) {
      for (const id of passos) delete estado.feito[id];
    }
  }
  // Trocar a senha de um usuário que já existe é uma confirmação: o passo do acesso roda de novo com ela.
  if (opcoes['trocar-senha']) delete estado.feito.acesso;
  // O e-mail só é usado no passo 6: guarda já, para não precisar repetir a opção se a instalação parar antes.
  if (typeof opcoes.email === 'string' && !estado.email) guardar({ email: opcoes.email.trim().toLowerCase() });
  for (let passo = proximoPasso(estado); passo; passo = proximoPasso(estado)) {
    titulo(`Passo ${PASSOS.indexOf(passo) + 1} de ${PASSOS.length}: ${passo.titulo}`);
    await EXECUTAR[passo.id]();
    marcarFeito(passo.id);
  }
  pronto();
}

main().catch((erro) => {
  if (erro instanceof Parar) {
    const rodape = erro.rodape ? `\n  (O que já foi feito está salvo. Depois, é só rodar "${DE_NOVO}" de novo.)` : '';
    console.error(`\n  \x1b[33m!\x1b[0m ${erro.message}${rodape}\n`);
    process.exit(2);
  }
  console.error('\nErro inesperado:', erro?.message ?? erro);
  process.exit(1);
});
