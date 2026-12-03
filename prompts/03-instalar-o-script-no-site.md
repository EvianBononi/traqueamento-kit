# 03. Instalar o script no site

**Quando usar:** o cliente já está cadastrado no painel e falta colar a linha do script nas páginas do site.

## O que você vai precisar ter em mãos

- A **linha do script** do cliente: painel > cliente > **Instalação** > **Copiar linha**. No endereço automático (o padrão), ela tem este formato: `<script async src="https://t.<domínio da instalação>/s.js?c=<chave do cliente>"></script>`. No modo Completo, `<script async src="https://t.seusite.com.br/s.js"></script>`. Não é segredo.
- **Acesso para editar o site**: o WordPress (usuário administrador), os arquivos HTML ou o código do Worker que serve o site.
- Saber se o site **já tem** Pixel da Meta, GA4, Google Ads ou Google Tag Manager instalados. Se tiver, leia antes o [`07-migrar-do-gtm-ou-stape.md`](07-migrar-do-gtm-ou-stape.md).

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero instalar a linha do script do Traqueamento no site de um cliente. Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça senha do WordPress, da hospedagem ou de qualquer lugar. Eu faço o login; você me diz onde clicar.
- A linha do script não é segredo: posso colar aqui.

Roteiro:

1. Peça para eu abrir o painel, entrar no cliente, abrir "Instalação" e clicar em "Copiar linha" em "1. Cole o script no site". Peça para eu colar a linha aqui. Ela tem de ser de um destes dois jeitos:
   - Endereço automático (o padrão): <script async src="https://t.<domínio da instalação>/s.js?c=<chave>"></script>. Nada a configurar no DNS.
   - Modo Completo: <script async src="https://t.<site>/s.js"></script>.

2. Antes de mexer no site, confira você mesmo que o endereço da linha responde: `curl -sI` no endereço do s.js da linha (com o ?c=... no automático) tem de dar 200. Se não der, pare. No automático, rode `pnpm conferir`: ele confere o motor da instalação. No modo Completo, se o endereço t.<site> não aparece na lista do `pnpm dominio` (ela mostra os que estão ligados), falta ligar: faça comigo o passo 3 do prompts/02-cadastrar-um-cliente.md (o comando `pnpm dominio`) antes de continuar.

3. Baixe a página inicial do site (curl) e me diga o que já existe nela: Pixel da Meta (fbq), GA4 ou Google Ads (gtag, G-..., AW-...), Google Tag Manager (GTM-...). Se existir algum com o mesmo ID que cadastrei no painel, avise que vai contar em dobro a partir do momento em que a linha entrar, e pergunte se quero fazer a troca completa agora (prompts/07-migrar-do-gtm-ou-stape.md) ou só instalar. Não remova nada sozinho.

4. Pergunte como o site é feito e siga o caminho certo:

   A. WordPress com Elementor Pro: Elementor > Código personalizado (Custom Code) > Adicionar novo. Dê um nome, escolha o local <head>, cole a linha, publique e, na condição de exibição, escolha "Todo o site".

   B. WordPress sem Elementor Pro: use o campo de "scripts do cabeçalho" do tema, se o tema tiver. Se não tiver, instale um plugin de cabeçalho e rodapé (por exemplo o WPCode), abra a área de "Header" dele, cole a linha e salve. Não edite o arquivo header.php do tema: a alteração some quando o tema atualiza.

   C. HTML puro: a linha vai antes do </head> de TODAS as páginas (cada arquivo .html). Se os arquivos estiverem neste computador, pergunte a pasta, mostre a lista de arquivos que serão alterados, faça a alteração e me mostre o que mudou antes de eu publicar. Não toque em mais nada dos arquivos.

   D. Site servido por um Worker da Cloudflare: a linha entra no HTML que o Worker devolve (o modelo do cabeçalho ou os arquivos estáticos dele), antes do </head>. Abra o projeto do site comigo, ache onde o <head> é montado, proponha a alteração e só publique quando eu aprovar. Esse Worker é o do site, não o motor nem o painel do Traqueamento.

   E. Outro construtor (páginas de captura, lojas): procure o campo "código no cabeçalho" ou "scripts do <head>" nas configurações do site e cole lá, para valer em todas as páginas.

5. Se o site tiver cache (plugin de cache, CDN), peça para eu limpar o cache.

6. Confira você mesmo, em pelo menos três páginas (a inicial, uma página de captura e uma página de obrigado, se existirem): baixe cada uma com curl e conte quantas vezes "/s.js" do endereço da linha aparece. Tem de ser exatamente UMA vez por página. Zero = não instalou ou é cache. Duas ou mais = foi colado em dois lugares: me ajude a achar e tirar o repetido. Se o site injeta scripts por JavaScript, o curl pode não mostrar: nesse caso peça para eu abrir a página, clicar com o botão direito > "Exibir código-fonte" e procurar por "s.js".

7. Peça para eu abrir o site em uma aba anônima, sem bloqueador de anúncio, e navegar por duas páginas.

8. Peça para eu voltar ao painel. No topo da tela do cliente, o Sinal deve dizer "Recebendo eventos, o último agora há pouco." Em "Acompanhamento" > "Últimos eventos" deve aparecer "Visita" com a página que abri. Só diga que funcionou depois que eu confirmar que vi isso.

9. Se não apareceu nada: confira se o endereço do site que abri é o mesmo cadastrado (com ou sem www os dois valem; outro domínio não vale), se há bloqueador de anúncio ligado, e se a linha está mesmo no <head>.

No fim, diga o que foi instalado e onde, e me lembre: se o site tinha Pixel ou GTM antigos, o próximo passo é o prompts/07-migrar-do-gtm-ou-stape.md; se não tinha, é o prompts/05-criar-eventos.md.
```

## Depois disso

- Site novo, sem tags antigas: [`05-criar-eventos.md`](05-criar-eventos.md).
- Site que já tinha GTM, Pixel ou Stape: [`07-migrar-do-gtm-ou-stape.md`](07-migrar-do-gtm-ou-stape.md).
