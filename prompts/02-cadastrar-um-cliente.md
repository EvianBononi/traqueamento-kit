# 02. Cadastrar um cliente

**Quando usar:** o sistema já está instalado e você quer começar a medir um site (o seu ou o de um cliente).

## O que você vai precisar ter em mãos

- O **nome** do cliente e o **endereço do site** (só o domínio, como `seusite.com.br`).
- Nada de DNS: o padrão é o **endereço automático**, que funciona com o domínio do cliente em qualquer lugar, sem mexer em DNS e sem rodar comando. Só se você quiser o modo **Completo** (melhor precisão no Safari) é que o domínio do site precisa estar **na sua conta da Cloudflare**, com status "Ativo".
- Se o cliente usa Meta: acesso ao **Gerenciador de Eventos da Meta** do cliente, para pegar o **ID do Pixel** e gerar o **token da API de Conversões**. O Pixel é opcional: cliente só com Google também pode ser cadastrado.
- Opcional: a **chave de IA** salva em "Configurações gerais", para usar a opção "Configurar com IA" do cadastro (veja o [`06-configurar-com-ia.md`](06-configurar-com-ia.md)).
- Se for usar: acesso ao **Google Analytics 4** (ID de métricas `G-...` e chave secreta do Measurement Protocol), ao **Google Ads** (ID de conversão `AW-...` e o rótulo de cada conversão) e ao **OpenAI Ads** (ID do pixel).

Tokens e chaves você cola **nas telas do painel**, nunca no chat. IDs e rótulos não são segredo.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero cadastrar um cliente novo no painel do Traqueamento. Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça token, senha ou chave no chat: eu colo direto nas telas do painel. IDs (Pixel, G-..., AW-..., rótulos) eu posso dizer aqui.
- Se tiver dúvida sobre o nome de um botão ou campo, leia apps/panel/src/views.ts em vez de adivinhar.
- Você não enxerga o painel. Peça para eu dizer o que apareceu na tela antes de seguir.

Roteiro:

1. Pergunte o nome do cliente e o endereço do site (só o domínio, ex.: seusite.com.br).

2. Explique em duas frases o endereço de traqueamento: é por ele que o script do site e o motor conversam. O padrão é o **endereço automático**: a linha do script aponta para o endereço do motor (t.<domínio da instalação>) com uma chave do cliente, e funciona com o domínio do cliente em qualquer lugar, sem DNS e sem comando. No Safari a medição pode durar menos.
   Pergunte se eu quero o modo **Completo** (melhor precisão): o endereço fica no próprio domínio do site (t.<site>), mas o domínio precisa estar na MINHA conta da Cloudflare com status "Ativo" e o endereço precisa ser ligado ao motor com um comando (passo 3). Na dúvida, fique no automático: dá para passar para o Completo depois, pelo "Trocar endereço" da tela "Instalação".

3. Só para o modo Completo (no automático, pule este passo). Ligar o endereço t.<site> ao motor, ANTES do cadastro: o cadastro já publica o cliente com esse endereço.
   - Se o site é o mesmo domínio da instalação (o que foi usado no `pnpm instalar`), o endereço já está no ar: faça só a conferência do fim deste passo.
   - Senão, você mesmo roda, na pasta do projeto: `pnpm dominio t.<site>`. Um endereço por vez. Se o comando for abrir o login da Cloudflare, me avise antes: eu clico em "Allow".
   - O comando confere se o domínio está na minha conta da Cloudflare e ativo, publica o motor em todos os endereços (os que já estavam ligados continuam) e espera o endereço novo responder. A Cloudflare cria sozinha o registro no DNS e o cadeado (https): não preciso criar nada à mão. O certo é terminar com "Pronto: <endereço> está ligado ao motor."
   - Se ele parar com "O domínio de ... não está na sua conta da Cloudflare", leia comigo as duas saídas que a própria mensagem mostra. A mais simples é ficar no endereço automático. Levar o domínio para a minha Cloudflare (trocar os nameservers) muda quem cuida do DNS do site: só com autorização do dono, e conferindo um por um que todos os registros do site e do e-mail foram copiados.
   - Se ele parar com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços"), seguido da lista de endereços que já existem na internet ou que ele não conseguiu conferir, pare e me pergunte para que cada um serve. Só rode de novo com `--trocar` se eu disser que pode: o que funcionava nesse endereço para de funcionar.
   - Conferência: rode `pnpm conferir`. Ele confere os endereços da instalação, o endereço novo e o banco. Enquanto algo não responder, não siga.

4. Peça para eu abrir o painel, clicar em "Novo cliente" e preencher:
   - "Nome do cliente"
   - "Site do cliente" (só o domínio)
   Depois, em "Como cadastrar", eu escolho uma das duas opções. Pergunte qual eu prefiro:
   - "Configurar com IA: ler o site e sugerir tudo": só aparece liberada se a chave de IA estiver salva em "Configurações gerais". Campos: "Arquivo exportado do GTM (opcional)" e a caixa "Ler o GTM instalado na página, se houver". O botão é "Criar e analisar": o painel cria o cliente, lê a página inicial do site e mostra as plataformas e os eventos encontrados, para eu aprovar um por um. Nesse caso, pule os passos 5 e 6: siga o prompts/06-configurar-com-ia.md a partir do passo 6 (as plataformas encontradas) até o fim e depois volte ao passo 7 daqui, para cadastrar o que a IA não encontrou.
   - "Cadastrar manualmente": os campos da Meta são opcionais. Se o cliente não usa Meta, deixo os três em branco e cadastro o resto em "Plataformas". Se usa:
     - "ID do Pixel (opcional)": no Gerenciador de Eventos da Meta, é o número do conjunto de dados (Pixel), com 10 a 20 dígitos
     - "Token da API de Conversões (opcional)": no Gerenciador de Eventos, escolha o conjunto de dados > Configurações > desça até API de Conversões > Gerar token de acesso. Eu colo no painel, não aqui
     - "Código de teste (opcional)": só se eu for testar agora. Fica na aba "Testar eventos" do Gerenciador de Eventos (começa com TEST). Avise: com ele, os eventos de teste aparecem em "Testar eventos" e continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste (um conjunto de dados criado só para isso; depois eu troco pelo Pixel de verdade em "Plataformas" > "Editar")
   Pixel sem token, ou token sem Pixel, dá erro ao lado do campo: os dois andam juntos.
   No endereço automático, diga para eu não mexer em "Configuração avançada". No modo Completo, é ali que eu marco "Completo" em "Modo" (em branco, o "Domínio do traqueamento" vira t.<site>; só preencho se o passo 3 ligou outro nome).

5. (Cadastrar manualmente) Peça para eu clicar em "Criar e publicar". Deve aparecer "Cliente criado e publicado." e a tela "Instalação", com os 3 passos no topo e a linha do script para copiar. Se aparecer erro em algum campo, leia a mensagem comigo e corrija. Por segurança o painel pede o token de novo.

6. Se cadastrei o Pixel, peça para eu abrir a tela "Plataformas" do cliente e clicar em "Testar conexão" no cartão da Meta. O certo é "Conexão OK: a Meta aceitou N eventos deste Pixel nas últimas 24 horas." Antes do primeiro evento chegar, o certo é "Token aceito pela Meta." (a confirmação final vem quando o site mandar o primeiro evento: confira em Acompanhamento). Se a Meta recusar o token, ele foi copiado pela metade ou expirou: gere outro no conjunto de dados e troque em "Editar". O cartão mostra "salvo em DD/MM às HH:MM" ao lado do token, para você saber qual está valendo.

7. Pergunte se o cliente tem mais de um Pixel. Se tiver: "+ Adicionar plataforma" > "Meta", preencha "Nome" (ex.: Pixel de contingência), "ID do Pixel (conjunto de dados)" e "Token da API de Conversões", e clique em "Salvar". Cada evento vai para todos os Pixels ativos. O mesmo ID não deve ser cadastrado duas vezes.

8. Pergunte se o cliente usa o Google Analytics 4. Se usar: "+ Adicionar plataforma" > "Google Analytics 4". Campos: "ID de métricas" (começa com G-) e "Chave secreta da API (Measurement Protocol)". Onde pegar: no Google Analytics, Administrador > Fluxos de dados > fluxo Web do site; o ID de métricas está ali, e a chave se cria em "Chaves secretas da API do Measurement Protocol" > Criar. A chave serve só para o envio pelo servidor: as compras e os leads que chegam por webhook. O resto vai ao GA4 pelo navegador, sem a chave.

9. Pergunte se o cliente anuncia no Google Ads. Se sim:
   a. "+ Adicionar plataforma" > "Google Ads". Campo "ID de conversão" (começa com AW-). Onde pegar: no Google Ads, Metas > Conversões > Nova ação de conversão > Site > configurar manualmente; em "Configuração da tag" aparece o ID de conversão.
   b. No cartão do Google Ads, em "Conversões desta conta", clique em "+ Adicionar conversão" e preencha "Nome" (ex.: Lead) e "Rótulo". Pode colar como aparece no Google (AW-123456789/rótulo): o painel aproveita o rótulo. Repita para cada conversão (ex.: Lead, WhatsApp).
   c. Explique: a conversão só dispara depois que eu escolher, na tela "Eventos", qual evento usa cada uma. Faremos isso no prompt 05.

10. Pergunte se o cliente usa OpenAI Ads. Se usar: "+ Adicionar plataforma" > "OpenAI Ads" > "ID do pixel" > "Salvar".

11. Confira comigo: cada cartão em "Plataformas" deve mostrar "Conectado". "Incompleto" quer dizer que falta o token (Meta) ou a chave secreta (GA4).

12. Se eu preenchi o código de teste, me lembre no fim: enquanto ele estiver salvo, tudo o que o servidor manda para a Meta sai marcado como teste e aparece em "Testar eventos". Esses eventos continuam contando na Meta. O código deve ser apagado quando os testes terminarem. Para testar sem misturar com campanhas, use um Pixel só de teste.

No fim, faça um resumo do que ficou cadastrado (só nomes e IDs, nunca tokens) e diga que o próximo passo é instalar a linha do script no site (prompts/03-instalar-o-script-no-site.md).
```

## Trocar o endereço de traqueamento depois

**Quando usar:** você conseguiu pôr o domínio do cliente na sua Cloudflare e quer passar o site do **endereço automático** para o modo **Completo** (`t.<site>`), ou precisa fazer o contrário.

No painel: entre no cliente > "Instalação" > no bloco do site, "Trocar endereço".

- Para o automático: clique em "Trocar para o endereço automático". Nada a configurar no DNS.
- Para o Completo: escreva o "Endereço novo do traqueamento" (ex.: `t.<site>`) e clique em "Criar endereço novo". Antes de trocar a linha no site, ligue esse endereço ao motor com `pnpm dominio <endereço novo>` (o domínio precisa estar na conta da Cloudflare de quem instalou o sistema).

O endereço atual continua funcionando até você remover, e nenhuma visita se perde. A tela mostra a linha nova e os passos:

1. Trocar a linha no site: tirar a antiga e colar a nova, no cabeçalho de todas as páginas.
2. Abrir o site e conferir em "Acompanhamento" se os eventos chegam.
3. "Remover endereço antigo" > "Sim, remover endereço antigo". Para desistir antes disso, "Cancelar troca".

## Depois disso

Siga para [`03-instalar-o-script-no-site.md`](03-instalar-o-script-no-site.md).
