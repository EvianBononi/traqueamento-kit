# 10. Atualizar e resolver problemas

**Quando usar:** saiu uma versão nova do projeto, o painel não abre, os eventos pararam de chegar ou apareceu algo em "Erros de disparo".

## O que você vai precisar ter em mãos

- A **pasta do projeto** no computador onde você instalou, com os arquivos `.env.local` e `.instalacao.json` dentro dela.
- Acesso às suas contas da **Cloudflare** e do **Supabase**.
- Para token expirado: acesso ao **Gerenciador de Eventos da Meta** (ou ao GA4) do cliente.
- **O que você viu**: a mensagem de erro, a tela onde apareceu e desde quando.

## Os problemas mais comuns, em uma olhada

| O que você vê | Causa provável | Onde resolver |
|---|---|---|
| O painel mostra "Algo deu errado" ou não aceita a senha certa, e os eventos pararam. O `pnpm conferir` mostra "✘ Banco de dados (Supabase): não respondeu" | Projeto do Supabase pausado | No site do Supabase, abra o projeto e clique em "Restore project" |
| O painel e o motor pararam no meio do dia e voltam à noite | Limite diário gratuito da Cloudflare (100 mil requisições) | Espere zerar às 21h de Brasília, ou assine o plano pago da Cloudflare |
| "Erros de disparo" diz "token expirado ou inválido" | O token da Meta venceu ou foi trocado | Gere um token novo e clique em "Atualizar token"; depois "Reenviar as falhas" |
| Eu testo no meu navegador e nada aparece | Bloqueador de anúncio ou navegador com proteção | Teste em uma aba anônima, sem extensões |
| O painel mostra o aviso amarelo "Código de teste ativo" | Código de teste esquecido no Pixel | Plataformas > Meta > "Editar" > limpar "Código de teste" |
| Os números dobraram | Tags antigas ainda ligadas, ou a linha do script repetida | [`07-migrar-do-gtm-ou-stape.md`](07-migrar-do-gtm-ou-stape.md) e [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md) |

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta. Na última linha, escreva o que está acontecendo.

```text
Preciso de ajuda com o Traqueamento desta pasta: quero atualizar ou resolver um problema. Siga as regras do AGENTS.md (ou CLAUDE.md).

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça senha, token ou chave no chat. Nunca abra nem mostre o conteúdo do .env.local.
- Primeiro descubra a causa, depois conserte. Antes de cada correção, diga em uma frase o que vai fazer e por quê.
- Não mude o código do sistema para "consertar" um problema de conta, de chave ou de configuração.
- Não dispare eventos de mentira para um Pixel sem código de teste.
- Só diga que resolveu depois de conferir (com `pnpm conferir` e comigo olhando o painel).

Comece sempre assim:
1. Pergunte o que está acontecendo, onde eu vi e desde quando (se eu já não disse no fim desta mensagem).
2. Rode `pnpm conferir` e me explique o resultado em palavras simples. Esse comando abre os endereços do motor e do painel e faz uma leitura no banco. O certo é "Tudo no ar: o motor e o painel estão respondendo. O banco de dados também." Ele NÃO envia evento, não olha o site do cliente e não testa as chaves gravadas no motor e no painel.
3. Com isso, escolha um dos casos abaixo.

CASO A: ATUALIZAR PARA A VERSÃO NOVA
- Antes de qualquer comando, confirme que os arquivos .env.local e .instalacao.json existem nesta pasta (só verifique se existem; não leia o .env.local). Sem os dois, pare e me avise.
- Se esta pasta é um repositório git, rode `git pull`.
- Se eu baixei o projeto em ZIP: peça para eu baixar o ZIP novo, descompactar em outra pasta e COPIAR para lá o .env.local e o .instalacao.json desta pasta, ANTES de rodar qualquer comando na pasta nova. Depois abrimos a pasta nova.
- NUNCA rode `pnpm instalar` em uma pasta nova sem esses dois arquivos quando já existe uma instalação. Sem o .env.local, o instalador percebe a instalação anterior e para com "Já existe uma instalação (...), mas a PII_KEY não está no .env.local desta pasta." O certo é copiar o .env.local antigo para a pasta e rodar de novo. NUNCA use a opção `--chave-nova` sem eu confirmar que o arquivo antigo se perdeu de vez e que aceito perder os dados pessoais já guardados: ela cria outra chave de proteção (PII_KEY) e esses dados ficam ilegíveis para sempre.
- Se só o .instalacao.json se perdeu e o .env.local está na pasta: rode `pnpm instalar` com o mesmo domínio, o mesmo projeto do Supabase e o mesmo e-mail. Ele refaz os passos sem criar outra chave.
- Rode `pnpm atualizar`. Ele instala as dependências, envia as mudanças do banco e publica de novo o motor (em todos os endereços de traqueamento já ligados) e o painel. Se ele pedir login na Cloudflare, me avise antes: abre uma janela do navegador e eu clico em "Allow". Se ele parar (código de saída 2), a última mensagem diz o que falta.
- Se ele parar com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços"), seguido da lista de endereços que já existem na internet ou que ele não conseguiu conferir, pare e me pergunte para que cada um serve. Só rode de novo com `--trocar` se eu disser que pode.
- O certo é terminar com a caixa "Atualização publicada.". Depois rode `pnpm conferir`.
- Peça para eu abrir o painel e confirmar que os clientes, as plataformas e os eventos continuam lá.
- Se algum cliente usa o modo Completo em outro domínio (t.<site do cliente>), o `pnpm conferir` já confere cada um (linhas "Endereço de traqueamento"). Se algum não responder, rode `pnpm dominio <endereço>` de novo (veja o prompts/02-cadastrar-um-cliente.md). Depois de baixar uma versão nova, rode sempre `pnpm atualizar` antes de usar `pnpm dominio`.
- Os dados não são apagados na atualização. A linha do script no site não muda.

CASO B: PROJETO DO SUPABASE PAUSADO
- Sinais: o painel abre a tela de entrada, mas mostra "Algo deu errado" ou diz "E-mail ou senha incorretos." mesmo com a senha certa; e os eventos pararam de chegar. O `pnpm conferir` acusa esse problema: mostra a linha "✘ Banco de dados (Supabase): não respondeu..." e termina com "O motor e o painel respondem, mas o banco de dados não está bom".
- Peça para eu entrar em supabase.com e olhar o projeto. Se ele estiver pausado, aparece o botão "Restore project".
- Explique: no plano grátis, o Supabase pausa o projeto depois de uma semana sem uso. O motor acessa o banco a cada minuto justamente para isso não acontecer; se pausou, o motor ficou parado por algum motivo (por exemplo, o limite da Cloudflare do caso C).
- Peça para eu clicar em "Restore project". Leva alguns minutos.
- Quando voltar, rode `pnpm conferir` de novo e peça para eu entrar no painel e abrir o "Acompanhamento" de um cliente. Só diga que voltou depois de eu ver um evento novo chegando.
- Seja honesto: o que aconteceu no site enquanto o projeto estava pausado não foi gravado e não volta.

CASO C: LIMITE DIÁRIO DA CLOUDFLARE
- Sinais: o painel e o endereço t.<site> respondem com erro da Cloudflare (erro 1027) e voltam sozinhos mais tarde.
- Explique: o plano grátis atende 100 mil requisições por dia, somando todos os clientes. A contagem zera às 21h de Brasília.
- Peça para eu abrir o painel da Cloudflare > Workers & Pages e ver o uso do dia.
- Opções: esperar zerar; assinar o plano pago de Workers na Cloudflare; ou tirar o script de um site que não precisa mais ser medido. Não há ajuste no sistema que aumente esse limite.
- O que aconteceu durante o bloqueio não foi gravado. O site do cliente continuou abrindo normalmente.

CASO D: TOKEN EXPIRADO (OU OUTRO ERRO EM "ERROS DE DISPARO")
- Peça para eu abrir o cliente > "Acompanhamento" > "Erros de disparo" e ler cada item: qual evento, qual plataforma, quantas vezes, e a frase "A Meta respondeu ..." ou "O Google respondeu ...".
- "token expirado ou inválido": gero um token novo no Gerenciador de Eventos (conjunto de dados > Configurações > API de Conversões > Gerar token de acesso). No painel, clico em "Atualizar token" no próprio erro, colo o token no campo e clico em "Salvar". Depois "Testar conexão".
- "o token não tem permissão para este pixel": o token foi gerado em outro conjunto de dados. Gero no conjunto certo.
- "o ID do Pixel não existe ou foi digitado errado": confiro o ID em "Plataformas".
- "a chave secreta do GA4 foi recusada": crio uma chave secreta nova no GA4 (Administrador > Fluxos de dados > fluxo Web > Chaves secretas da API do Measurement Protocol) e clico em "Atualizar chave". Essa frase só aparece quando o Google recusa a chave. Em outros erros do GA4, o painel mostra a resposta do Google como veio: leia comigo antes de trocar qualquer chave.
- Depois de corrigir, volto a "Erros de disparo" e clico em "Reenviar as falhas". O botão reenvia todas as falhas daquela plataforma no período escolhido no topo da tela ("Hoje", "7 dias" ou "30 dias"), não só as daquela linha. Deve aparecer "N eventos voltaram para a fila." Em um ou dois minutos eles saem da lista de erros.
- Explique: quando a plataforma está fora do ar, o motor tenta de novo sozinho por cerca de um dia. Quando o erro é de token ou de chave, ele não insiste: o evento fica em "Erros de disparo" esperando o "Reenviar as falhas". Não demore para corrigir: a Meta só aceita eventos de até 7 dias e o GA4 de até 3 dias.

CASO E: "TESTEI E NÃO APARECEU NADA"
- Pergunte se meu navegador tem bloqueador de anúncio ou proteção contra rastreamento. Peça para eu repetir em uma aba anônima, sem extensões, ou no celular pela rede móvel.
- Confira você mesmo: `curl -sI https://t.<site>/s.js` (200) e a linha do script na página (uma vez).
- Peça para eu olhar "Eventos": o evento está ligado? O gatilho bate com a página?
- Para investigar: abrir a página com ?tk_debug=1 no fim do endereço, apertar F12, abrir "Console" e ler as linhas que começam com [tk].
- Explique: visitantes com bloqueador sempre vão existir. Na Meta eles ainda contam pelo servidor quando o script carrega; no GA4, no Google Ads e na OpenAI não.

CASO F: ESQUECI A SENHA DO PAINEL
- A senha que o instalador criou está no arquivo .env.local, na linha PAINEL_SENHA. Abra o arquivo para mim no editor (não leia nem mostre o conteúdo). Eu copio de lá.
- Se eu consigo entrar no painel e só quero outra senha: é em Configurações gerais > Minha senha, no próprio painel (você não precisa rodar nada).
- Se essa linha está vazia e eu não consigo entrar: o comando é `pnpm senha`. Ele usa as chaves do Supabase que ficam no .env.local. Se esse arquivo se perdeu, o comando avisa e para: primeiro me ajude a refazer o arquivo com `pnpm instalar`, que busca as chaves do Supabase de novo com o meu login. Se o instalador parar pedindo confirmação sobre a chave de criptografia (PII_KEY), não confirme antes de me explicar o que se perde. Quem roda o `pnpm senha` sou EU, em um terminal meu (no editor: menu Terminal > Novo terminal), porque ele pede a senha nova no teclado, duas vezes, sem mostrar na tela. Você não roda esse comando por mim e eu não digo a senha no chat. No fim deve aparecer "Senha do painel trocada para <meu e-mail>." A senha escolhida não fica guardada em arquivo: se eu esquecer, rodo `pnpm senha` de novo.

CASO G: UMA CHAVE VAZOU (foi colada no chat, apareceu em um print ou foi para o GitHub)
- Não repita o valor da chave em nenhuma resposta.
- Token da Meta, chave secreta do GA4 ou chave de IA: eu gero uma nova na plataforma de origem e colo no painel ("Plataformas" > "Editar", ou "Configurações gerais"). A antiga deve ser apagada na origem. O passo a passo está em docs/seguranca.md.
- Arquivo .env.local: as chaves do projeto são trocadas no site do Supabase, nas configurações de API do projeto. Depois eu abro o .env.local, apago o que vem depois do "=" nas linhas SUPABASE_ANON_KEY e SUPABASE_SERVICE_KEY e salvo. Você roda `pnpm atualizar`: ele busca as chaves novas sozinho e grava no motor e no painel. Depois, `pnpm conferir` e eu entro no painel para confirmar.
- A PII_KEY não se troca: trocar deixaria ilegíveis os dados pessoais já guardados.

CASO H: OUTRA COISA
- Leia docs/limites-e-avisos.md: pode ser algo que o sistema não faz.
- Se parecer defeito do código, explique para mim em palavras simples o que encontrou e pare. Este projeto não tem suporte: não invente uma correção no escuro.

O que está acontecendo:
```

## Depois disso

Resolvido? Faça a conferência completa com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
