# 02. Cadastrar um cliente

**Quando usar:** o sistema já está instalado e você quer começar a medir um site (o seu ou o de um cliente).

## O que você vai precisar ter em mãos

- O **nome** do cliente e o **endereço do site** (só o domínio, como `seusite.com.br`).
- O domínio do site **na sua conta da Cloudflare**, com status "Ativo". É isso que permite criar o endereço de traqueamento `t.seusite.com.br`. Se o site é o mesmo domínio que você usou na instalação, esse endereço já existe.
- Acesso ao **Gerenciador de Eventos da Meta** do cliente, para pegar o **ID do Pixel** e gerar o **token da API de Conversões**.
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

2. Explique em duas frases o endereço de traqueamento: ele é t.<site> (ex.: t.seusite.com.br), um pedaço do próprio domínio do site, e é por ele que o script e o motor conversam. Descubra comigo em qual caso estamos:
   a. O site é o mesmo domínio da instalação (o que foi usado no `pnpm instalar`): o endereço t.<site> já está no ar. Nada a fazer no passo 3.
   b. O site é outro domínio, e ele está na MINHA conta da Cloudflare com status "Ativo": vamos ligar o endereço t.<site> ao motor no passo 3, antes do cadastro.
   c. O domínio do site NÃO está na minha Cloudflare. Explique as duas saídas e pergunte qual eu prefiro:
      - Levar o domínio para a minha Cloudflare (trocar os nameservers, que são os servidores que dizem à internet onde ficam o site e o e-mail do domínio). Isso muda quem cuida do DNS do site: só com autorização do dono, e conferindo um por um que todos os registros do site e do e-mail foram copiados. Depois, é o caso b.
      - Usar um endereço de traqueamento em um domínio meu (ex.: t-cliente.seudominio.com.br). Esse endereço também é ligado ao motor no passo 3. No cadastro, abro "Configuração avançada", preencho "Domínio do traqueamento" com esse endereço e escolho o modo "Sem DNS". Nesse modo só valem os cookies criados pelo navegador, o que mede pior, principalmente no Safari.
   O modo "CNAME" que aparece na tela precisa de uma configuração extra na Cloudflare que o instalador deste projeto não faz. Não use.

3. Ligar o endereço de traqueamento ao motor, ANTES do cadastro (casos b e c; no caso a, faça só a conferência do fim deste passo). Depois de criado, o cliente não tem tela para trocar o endereço de traqueamento do site principal: por isso o endereço vem primeiro.
   - Você mesmo roda, na pasta do projeto: `pnpm dominio t.<site>` (caso b) ou `pnpm dominio t-cliente.<meu domínio>` (caso c). Um endereço por vez. Se o comando for abrir o login da Cloudflare, me avise antes: eu clico em "Allow".
   - O comando confere se o domínio está na minha conta da Cloudflare e ativo, publica o motor em todos os endereços (os que já estavam ligados continuam) e espera o endereço novo responder. A Cloudflare cria sozinha o registro no DNS e o cadeado (https). É esse o registro "t" com proxy que a tela "Instalação" do painel menciona: não preciso criar nada à mão. O certo é terminar com "Pronto: <endereço> está ligado ao motor."
   - Se ele parar com "O domínio de ... não está na sua conta da Cloudflare", estamos no caso c: leia comigo as duas saídas que a própria mensagem mostra e pergunte qual eu prefiro.
   - Se ele parar com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços"), seguido da lista de endereços que já existem na internet ou que ele não conseguiu conferir, pare e me pergunte para que cada um serve. Só rode de novo com `--trocar` se eu disser que pode: o que funcionava nesse endereço para de funcionar.
   - Conferência (em todos os casos): rode `pnpm conferir`. Ele confere os endereços da instalação, o endereço novo e o banco. Enquanto algo não responder, não siga.

4. Peça para eu abrir o painel, clicar em "Novo cliente" e preencher os cinco campos:
   - "Nome do cliente"
   - "Site do cliente" (só o domínio)
   - "ID do Pixel": no Gerenciador de Eventos da Meta, é o número do conjunto de dados (Pixel), com 10 a 20 dígitos
   - "Token da API de Conversões": no Gerenciador de Eventos, escolha o conjunto de dados > Configurações > desça até API de Conversões > Gerar token de acesso. Eu colo no painel, não aqui
   - "Código de teste (opcional)": só se eu for testar agora. Fica na aba "Testar eventos" do Gerenciador de Eventos (começa com TEST). Avise: com ele, os eventos de teste aparecem em "Testar eventos" e continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste (um conjunto de dados criado só para isso; depois eu troco pelo Pixel de verdade em "Plataformas" > "Editar")
   Nos casos a e b, diga para eu não mexer em "Configuração avançada". No caso c, é ali que eu preencho "Domínio do traqueamento" e marco "Sem DNS".

5. Peça para eu clicar em "Criar e publicar". Deve aparecer "Cliente criado e publicado. Agora cole a linha abaixo no site do cliente." e a tela "Instalação". Se aparecer erro em algum campo, leia a mensagem comigo e corrija. Por segurança o painel pede o token de novo.

6. Peça para eu abrir a tela "Plataformas" do cliente e clicar em "Testar conexão" no cartão da Meta. O certo é "Conexão com a Meta OK: Pixel <nome> encontrado." Se a Meta recusar, o token foi gerado em outro conjunto de dados ou foi copiado pela metade: gere outro e troque em "Editar".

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

## Depois disso

Siga para [`03-instalar-o-script-no-site.md`](03-instalar-o-script-no-site.md).
