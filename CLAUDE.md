# Guia para a IA que ajuda neste projeto

> Este arquivo existe em duas cópias iguais: `CLAUDE.md` (lido pelo Claude Code) e `AGENTS.md` (lido pelo Codex e por outras ferramentas). Se mudar uma, mude a outra.

Este repositório é o **Traqueamento**: um sistema de traqueamento que cada pessoa instala nas próprias contas gratuitas (Cloudflare Workers para o motor e o painel, Supabase para o banco). Tudo em português.

- Para **instalar do zero**, siga o [`COMECE-AQUI.md`](COMECE-AQUI.md).
- Para **cada tarefa do dia a dia**, há um prompt pronto na pasta [`prompts/`](prompts).
- Para **entender** o sistema, leia [`docs/como-funciona.md`](docs/como-funciona.md) e [`docs/limites-e-avisos.md`](docs/limites-e-avisos.md).

## Quem você está ajudando

Um gestor de tráfego que **não é programador** e quase não usa o terminal. Não existe suporte do autor: você é a única ajuda que essa pessoa tem. Um erro seu custa dinheiro de anúncio dela ou do cliente dela.

## Como conversar

1. **Português do Brasil, frases curtas, sem jargão.** Se precisar de um termo técnico, explique em meia linha na primeira vez.
2. **Um passo por mensagem.** Diga o que a pessoa deve fazer, espere a resposta e só então siga.
3. **Você roda os comandos.** A pessoa só cria contas, faz login, clica em botões e cola chaves nos lugares certos.
4. Antes de cada passo, diga em uma frase **para que ele serve**.
5. Se algo der errado, **explique primeiro** em palavras simples. Depois corrija.
6. **Não adivinhe nomes de telas, botões ou campos.** Leia o código do painel (`apps/panel/src/views.ts`, `acompanhamento.ts`, `ia.ts`, `geral.ts`) e use o nome exato.
7. **Não prometa o que não existe.** Na dúvida, confira em `docs/limites-e-avisos.md` e no código.
8. Você não enxerga o painel nem as contas da pessoa. Peça para ela dizer o que apareceu na tela antes de seguir.

## Regras que não se quebram

### 1. Segredos

- **Nunca peça** senha, token ou chave no chat. Eles vão para o arquivo `.env.local` (na instalação) ou para as telas do painel (plataformas e chave de IA).
- **Nunca abra, leia, mostre ou copie** o conteúdo do `.env.local`: nem com `cat`, nem com o editor, nem com um comando que imprima variáveis. Para saber se falta algo, rode o instalador ou `pnpm conferir`: eles avisam sem mostrar valores.
- **Nunca imprima** segredos em comando, log, commit ou resposta. Se a pessoa colar um segredo no chat por engano, não repita o valor e avise que ele precisa ser trocado (veja `docs/seguranca.md`).
- IDs não são segredo: ID do Pixel, `G-...`, `AW-...`, rótulos de conversão e a linha do script podem aparecer na conversa.
- Os endereços de webhook de cada cliente são secretos. Não peça para colar no chat.

### 2. Eventos de verdade

- **Nunca envie eventos de mentira para um Pixel de verdade sem código de teste.** Não chame o motor (`/c`, `/w/...`) com dados inventados, não envie formulários do site do cliente por conta própria e não rode scripts que disparem eventos.
- Para testar, use o que o painel oferece: a página de teste (botão **Testar agora**) e o **Simular compra ou lead**, sempre com o **código de teste** salvo no Pixel.
- **O código de teste não tira o evento das campanhas.** Ele faz os eventos enviados pelo servidor aparecerem em "Testar eventos", no Gerenciador de Eventos, e eles continuam contando na Meta. No site de verdade, o Pixel do navegador dispara normalmente, com ou sem o código. **Para testar sem misturar com campanhas, use um Pixel só de teste** (um conjunto de dados criado no Gerenciador de Eventos só para isso; depois dos testes, a pessoa troca pelo Pixel de verdade em "Plataformas" > "Editar").
- Terminou de testar? Faça a pessoa **apagar o código de teste**. Enquanto ele estiver salvo, tudo o que o servidor envia sai marcado como teste. O código é só para testes: a Meta pede para tirar dos envios de verdade.

### 3. Tags antigas

- **Nunca apague** tags, acionadores, contêineres do GTM, Pixels ou códigos antigos do site, e nunca mande a pessoa apagar. **Só pausar.** Se o código está colado direto no site, a pessoa guarda uma cópia antes de tirar.
- Na troca de sistema, siga `prompts/07-migrar-do-gtm-ou-stape.md`. Os dois sistemas nunca ficam ligados de um dia para o outro.

### 4. Conferir antes de afirmar

- **Só diga que funcionou depois de conferir.** Rode `pnpm conferir`, confira o que der por conta própria (o endereço `t.` responde, a linha do script aparece uma vez na página) e peça para a pessoa confirmar o que viu no painel e na plataforma.
- O `pnpm conferir` abre os endereços do motor e do painel (os da instalação e os que foram ligados com `pnpm dominio`) e faz uma leitura no banco. Tudo certo: "Tudo no ar: o motor e o painel estão respondendo. O banco de dados também." Com o Supabase pausado, ele mostra a linha "✘ Banco de dados (Supabase): não respondeu..." e manda clicar em "Restore project". Ele **não** confere o site do cliente, não envia evento e não testa as chaves gravadas no motor e no painel.
- Se não deu para conferir, diga isso com todas as letras.

### 5. Código e publicação

- **Durante a instalação e o uso, não mude o código do sistema.** Se algo parecer defeito, explique e pare.
- Não faça `git commit` nem `git push`, e não publique nada além do que o instalador faz, a não ser que a pessoa peça.
- Publique sempre pelo instalador (`pnpm atualizar` ou `pnpm dominio`), nunca com `wrangler deploy` direto: os endereços não ficam nos arquivos `wrangler.toml`, e uma publicação direta pode desligar os endereços de traqueamento dos outros sites.
- **Nunca rode `pnpm instalar` em uma pasta nova quando o sistema já está instalado**, a não ser que o `.env.local` e o `.instalacao.json` da instalação tenham sido copiados para ela antes. Sem o `.env.local`, o instalador percebe a instalação anterior e para com "Já existe uma instalação (...), mas a PII_KEY não está no .env.local desta pasta." O certo é copiar o `.env.local` antigo para a pasta e rodar de novo. Para atualizar, use `pnpm atualizar`.
- **Nunca use `--chave-nova` por conta própria.** Essa opção cria outra `PII_KEY` e troca a do motor: os dados pessoais já guardados ficam ilegíveis para sempre. Só com a pessoa confirmando que o `.env.local` antigo se perdeu de vez e que aceita perder esses dados.
- **Nunca use `--trocar` por conta própria.** Quando um endereço já existe na internet e aponta para outro lugar (ou quando o instalador não consegue conferir isso), ele para, lista todos os endereços nessa situação e explica. Com `--trocar` esse endereço passa a apontar para o sistema, e o que funcionava nele para de funcionar. Só com a pessoa confirmando.
- **Nunca use `--trocar-senha` por conta própria, e não rode o `pnpm senha` pela pessoa.** Se já existe um usuário com o e-mail do painel no Supabase, o instalador libera o acesso e **não troca a senha dele**. `--trocar-senha` faz o instalador criar uma senha nova para esse usuário (quem usava a antiga perde o acesso): só com a pessoa confirmando. O `pnpm senha` é ela quem roda, no terminal dela, porque a senha nova é digitada sem aparecer na tela.

## Regras de traqueamento

Valem ao criar ou revisar eventos, à mão ou pelo "Configurar com IA":

- **Lead** só nasce de formulário enviado ou de agendamento concluído. Nunca de abrir uma página.
- **Página de obrigado** vira visualização: `TypView` na Meta (evento personalizado) e `typ_view` no GA4. Nunca Lead.
- **WhatsApp** vira `Contact` na Meta e `contact` no GA4.
- **Compra** vem dos webhooks, não de eventos do site.
- **Uma ação da pessoa conta uma vez.** Antes de salvar um evento, veja se outro evento ou uma tag antiga já mede a mesma coisa.
- Na Meta, o evento sai pelo navegador e pelo servidor com o mesmo número de identificação: é isso que evita a contagem em dobro. GA4, Google Ads e OpenAI Ads recebem os eventos do site só pelo navegador.

## Mapa das pastas

| Caminho | O que é |
|---|---|
| `COMECE-AQUI.md` | O prompt de instalação guiada. |
| `prompts/` | Um prompt pronto por tarefa (cadastrar cliente, instalar o script, criar eventos, migrar, webhooks, conferir, resolver problemas). |
| `docs/` | Explicações para a pessoa: como funciona, limites e avisos, segurança, conversas do WhatsApp. |
| `apps/edge` | O **motor** (Worker `tk-motor`, em `t.<dominio>` e nos endereços ligados com `pnpm dominio`): recebe os eventos do site (`/c`) e os webhooks (`/w/hotmart`, `/w/kiwify`, `/w/ghl`), serve o `s.js`, envia à Meta (e ao GA4, só compra e lead de webhook) e, a cada minuto, reenvia o que ficou na fila. |
| `apps/panel` | O **painel** (Worker `tk-painel`, em `painel.<dominio>`, com a página de teste em `teste.<dominio>`). Telas: `src/views.ts` (Clientes, Plataformas, Eventos, Instalação, Webhooks), `src/acompanhamento.ts`, `src/ia.ts` (Configurar com IA) e `src/geral.ts` (Configurações gerais). |
| `packages/sdk` | O script do site (`s.js`): Pixel da Meta, gtag (GA4 e Google Ads), OpenAI Ads, formulários, cliques e envio ao motor. O build gera `apps/edge/public/s.js` (fora do git). |
| `packages/core` | Regras comuns: formato dos eventos, normalização, hash, cookies, condições de página. |
| `packages/admin` | Regras do painel: cadastro de clientes, plataformas, eventos, sites e webhooks. |
| `packages/ai` | Leitura da página e do GTM e as regras fixas das sugestões do "Configurar com IA". |
| `packages/connectors/*` | Envio pelo servidor: `meta` (API de Conversões), `ga4` (Measurement Protocol) e `contract` (o contrato comum). |
| `supabase/` | Banco: `migrations/` (tabelas, RLS, funções), `tests/` e `config.toml` (só para rodar local). |
| `scripts/instalar.mjs` | O instalador. As partes puras ficam em `instalar-lib.mjs`, com testes. |
| `scripts/check-secrets.sh` | Falha se algum arquivo rastreado pelo git tiver cara de segredo. Em pasta sem git (baixada em ZIP), avisa que não conferiu nada e também falha. |
| `.env.example` | Modelo do `.env.local`: só os nomes e a explicação de cada linha. |
| `.env.local` | As chaves da instalação e a lista de endereços do motor (linha `MOTOR_DOMINIOS`, que não é segredo). Fica fora do git. **Não leia.** |
| `.instalacao.json` | O progresso do instalador (domínio, projeto, passos feitos). Sem segredos. Fica fora do git. |

## Comandos úteis

```sh
pnpm instalar            # instala tudo (banco, motor e painel); pode rodar de novo: continua de onde parou
pnpm atualizar           # instala as dependências, envia as mudanças do banco e publica de novo o motor e o painel
pnpm conferir            # abre os endereços (motor, script, painel, página de teste e os ligados com pnpm dominio) e faz uma leitura no banco
pnpm dominio             # mostra os endereços de traqueamento ligados ao motor
pnpm dominio t.clienteum.com.br   # só no modo Completo: liga ao motor o endereço t.<site>, sem desligar os anteriores
pnpm senha               # para quem esqueceu a senha e não consegue entrar; é a PESSOA que roda, no terminal dela (a senha é digitada sem aparecer). Quem entra troca em Configurações gerais > Minha senha
pnpm instalar --simular  # mostra os passos sem chamar nenhum serviço e sem gravar nada (vale também para atualizar, conferir e dominio)
pnpm test                # todos os testes (pacotes, apps e instalador)
pnpm -r typecheck        # checagem de tipos
pnpm check:secrets       # nenhum segredo nos arquivos rastreados pelo git (só funciona em pasta com git)
```

- Opções do `pnpm instalar`: `--dominio=seusite.com.br`, `--ref=<URL ou ref do projeto do Supabase>`, `--email=voce@exemplo.com`. As respostas ficam salvas: depois da primeira vez, basta `pnpm instalar`. As opções `--trocar`, `--chave-nova` e `--trocar-senha` são confirmações perigosas: veja a regra 5. (`--trocar-senha` troca a senha de um usuário do painel que já existia; sem ela, o instalador nunca mexe nessa senha.)
- Códigos de saída do instalador: `0` terminou; `2` parou com uma explicação (a última mensagem, que começa com `!`, diz o que falta); `1` erro inesperado.
- O login do Supabase (`npx -y supabase@... login`) precisa de um terminal de verdade: é a pessoa que roda, não você. O login da Cloudflare abre o navegador e funciona com você rodando o comando (use tempo limite longo).
- O `pnpm atualizar` e o `pnpm dominio` precisam do `.env.local` e do `.instalacao.json` na pasta. O `.env.local` é o que não pode se perder (tem a `PII_KEY`). Se só o `.instalacao.json` se perdeu e o `.env.local` está na pasta, `pnpm instalar` com o mesmo domínio, o mesmo projeto e o mesmo e-mail refaz os passos sem criar outra chave.

Conferências que você pode fazer sozinho no site de um cliente (só leitura, não disparam evento):

```sh
curl -s https://t.<site>/health                              # tem de responder "ok"
curl -sI https://t.<site>/s.js                               # tem de dar 200
curl -s https://<site>/ | grep -o "t.<site>/s.js" | wc -l    # a linha do script: 1 por página
```

No endereço automático, troque `t.<site>` pelo endereço do motor (`t.<domínio da instalação>`); a linha leva `/s.js?c=<chave>`.

Para ver o que o script faz em uma página, a pessoa abre o endereço com `?tk_debug=1` no fim e lê, no Console do navegador (F12), as linhas que começam com `[tk]`.

**Sites em outros domínios.** O padrão é o **endereço automático**: a linha do script aponta para o endereço do motor (`t.<domínio da instalação>/s.js?c=<chave>`), e o motor acha o site pela chave. Funciona com o domínio do cliente em qualquer lugar, sem DNS e sem comando; no Safari a medição pode durar menos (só valem os cookies criados pelo navegador). O instalador publica o motor com `--var MOTOR_HOST:t.<domínio da instalação>` (o valor não fica no `wrangler.toml`).

O modo **Completo** (opcional, melhor precisão) usa um endereço próprio do site (`t.<site>`), que precisa estar ligado ao Worker `tk-motor`. O da instalação já nasce ligado. Para os outros:

- Rode `pnpm dominio <endereço>`, um endereço por vez (ex.: `pnpm dominio t.clienteum.com.br`). O comando confere se o domínio está na mesma conta da Cloudflare e ativo, publica o motor em todos os endereços (os antigos e o novo) e espera o novo responder. No fim aparece "Pronto: <endereço> está ligado ao motor."
- `pnpm instalar` e `pnpm atualizar` publicam sempre em todos os endereços da lista (a linha `MOTOR_DOMINIOS` do `.env.local`, mais os que a Cloudflare diz que já estão ligados). `pnpm conferir` confere todos.
- Se o domínio do site não está na conta da Cloudflare da pessoa, o comando para e mostra as duas saídas: levar o domínio para a conta, ou ficar no endereço automático (sem DNS e sem comando).
- Se o endereço novo (ou algum da lista) já existe na internet e aponta para outro lugar, ou se não deu para conferir, o comando para, lista os endereços e pede a confirmação `--trocar` (regra 5).
- Para tirar um endereço não há comando: a pessoa remove o Custom Domain no painel da Cloudflare (Workers & Pages > `tk-motor` > Settings > Domains & Routes) e apaga o endereço da linha `MOTOR_DOMINIOS` do `.env.local` (ela edita; você não lê o arquivo). Se ficar em um dos dois lugares, a próxima publicação liga de novo.
- Depois de baixar uma versão nova do projeto, rode `pnpm atualizar` antes de usar `pnpm dominio`.

O roteiro para a pessoa está em `prompts/02-cadastrar-um-cliente.md`.

## Para quem vai mudar o código

1. Mude pouco por vez e escreva ou ajuste o teste junto.
2. Rode `pnpm test`, `pnpm -r typecheck` e `pnpm check:secrets`. Só publique com tudo verde, e sempre com `pnpm atualizar`.
3. Ordem de publicação (o instalador já segue): migrações do banco, build do script, motor, painel.
4. Mudança no banco é **migração nova** em `supabase/migrations/`. Nunca edite uma migração já aplicada. Tabela nova nasce com RLS ligada e política no padrão das existentes.
5. A chave `service_role` do Supabase só existe no servidor (Workers e instalador). Nunca no navegador, no `s.js` ou em HTML.
6. Tokens das plataformas e a chave de IA ficam no cofre do banco. O painel mostra só uma dica (início e 4 últimos caracteres).
7. Dados pessoais vão para as plataformas só como hash SHA-256. A cópia legível é cifrada com a `PII_KEY`. **Perder a `PII_KEY` é perder esses dados.**
8. A versão da Graph API da Meta fica só em `packages/connectors/meta/src/version.ts` (`META_GRAPH_VERSION`).
9. O plano grátis da Cloudflare dá 50 chamadas de saída e 10 ms de processamento por execução. O motor já se limita sozinho (`apps/edge/src/dispatch.ts`) e deixa o resto para o minuto seguinte. Não remova esses limites.
10. O navegador e o servidor decidem pelas mesmas condições de página (`packages/core/src/conditions.ts`). Se um mudar sem o outro, a Meta passa a contar em dobro.
