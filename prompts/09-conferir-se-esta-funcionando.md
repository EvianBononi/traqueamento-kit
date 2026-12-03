# 09. Conferir se está funcionando

**Quando usar:** logo depois de instalar, depois de criar ou mudar um evento, depois da virada do GTM, ou quando os números das campanhas parecerem estranhos.

## O que você vai precisar ter em mãos

- O **painel** aberto no cliente.
- O **site** do cliente e um navegador **sem bloqueador de anúncio** (uma aba anônima costuma servir).
- Acesso ao **Gerenciador de Eventos da Meta** e, se usar, ao **GA4**.
- Para ver os testes na aba "Testar eventos": um **código de teste** da Meta (Gerenciador de Eventos > Testar eventos). Os eventos de teste continuam contando na Meta: para testar sem misturar com campanhas, use um Pixel só de teste.

## Como ler a tela Acompanhamento

No topo da tela de cada cliente fica o **Sinal**: os últimos 20 eventos em bolinhas e uma frase, como "Recebendo eventos, o último há 2 min."

Na tabela **Últimos eventos** há uma coluna por plataforma. O que cada palavra quer dizer:

| Na tela | O que significa |
|---|---|
| **aceito** | A plataforma respondeu que recebeu. Na **Meta**, é a resposta da própria Meta ao envio pelo servidor. No GA4 aparece só nas compras e nos leads que chegam por webhook. |
| **disparou** | O script confirmou que disparou a plataforma no navegador da pessoa. É o normal para GA4, Google Ads e OpenAI. |
| **pelo navegador** | Enviado pelo navegador, sem confirmação. Acontece na primeira página de cada visita. Também é normal. |
| **automático** | O GA4 registra a visita sozinho. |
| **remarketing** | A visita vai para o Google Ads só como remarketing. Conversão é nos outros eventos. |
| **na fila** | Vai ser enviado em instantes. O motor tenta de novo a cada minuto. |
| **falhou** | A plataforma recusou. O motivo aparece em **Erros de disparo**. |
| **pulado (teste)** | Era um teste e o Pixel não tinha código de teste. Não foi enviado. |
| **não envia** | Este evento não está configurado para ir a esta plataforma. |

No quadro **Para onde foi**, escolha o evento na aba e veja quantos foram **recebidos do site** e, para cada plataforma, quantos foram aceitos, quantos falharam e quantos estão na fila.

No GA4, no Google Ads e na OpenAI o painel **não recebe confirmação da plataforma**: ele mostra o que saiu do navegador. A prova final é dentro da própria plataforma.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero conferir se o traqueamento de um cliente está funcionando no Traqueamento desta pasta. Siga as regras do AGENTS.md (ou CLAUDE.md).

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça token, senha ou chave no chat.
- Você mesmo NÃO dispara eventos: não envie formulários, não chame o endereço /c do motor nem os webhooks com dados inventados. Quem faz as ações no site sou eu. Se for preciso testar com dado de mentira, só com código de teste salvo no Pixel.
- Só diga "está funcionando" depois de eu confirmar o que vi no painel E na plataforma.
- Para os nomes da tela, leia apps/panel/src/acompanhamento.ts em vez de adivinhar.

Roteiro:

1. O básico, que você confere sozinho:
   - Rode `pnpm conferir` e me diga o resultado em palavras simples. Ele confere se os endereços do motor e do painel respondem (os da instalação e os ligados com `pnpm dominio`) e faz uma leitura no banco. Ele não confere o site do cliente nem envia evento.
   - Pergunte o endereço do site. Confira `curl -s https://t.<site>/health` (tem de responder "ok") e `curl -sI https://t.<site>/s.js` (tem de dar 200). No endereço automático (o padrão), use no lugar de t.<site> o endereço do motor (t.<domínio da instalação>), que está na linha do script.
   - Baixe a página inicial e mais duas páginas importantes e conte a linha do script: uma vez por página. Veja também se há Pixel, GA4, Google Ads ou GTM antigos no código e me avise (risco de contar em dobro).

2. Peça para eu abrir o painel no cliente e ler o Sinal no topo e os totais de "Acompanhamento" no período "Hoje". Se aparecer o aviso "Este cliente ainda não recebeu nenhum evento", o script não está no site ou não está carregando: vá para o prompts/03-instalar-o-script-no-site.md.

3. Peça para eu abrir o site em uma aba anônima, sem bloqueador, e fazer uma ação de cada vez: abrir uma página, enviar o formulário (com um e-mail meu), clicar no WhatsApp, abrir a página de obrigado. Atenção: essas ações são eventos de verdade e contam nas plataformas, com ou sem código de teste. Para testar sem misturar com campanhas, use um Pixel só de teste.

4. Depois de cada ação, peça para eu olhar "Acompanhamento" (a tela se atualiza sozinha a cada 15 segundos; para ver na hora, clicar em "Atualizar", ao lado do Sinal no topo) e ler a linha nova em "Últimos eventos": Hora, Evento, Página e a palavra em cada coluna de plataforma. Interprete para mim:
   - Meta "aceito": certo. É a resposta da própria Meta.
   - GA4, Google Ads, OpenAI "disparou" ou "pelo navegador": certo. Essas plataformas recebem pelo navegador.
   - GA4 "automático" e Google Ads "remarketing" na Visita: certo.
   - "na fila": peça para eu esperar um minuto e atualizar.
   - "falhou": vá para "Erros de disparo" (passo 8).
   - "não envia" onde eu esperava envio: o evento não tem essa plataforma em "Enviar para", ou a conversão do Google Ads não foi escolhida. Corrija em "Eventos".
   - A ação não apareceu: o evento está desligado, o gatilho não bate (seletor ou trecho de página errado) ou há bloqueador. Para investigar, peça para eu abrir a página com ?tk_debug=1 no fim do endereço, apertar F12, abrir a aba "Console" e ler as linhas que começam com [tk].
   - A ação apareceu duas vezes: há dois eventos com o mesmo gatilho, ou a linha do script está repetida na página.

5. Peça para eu abrir "Para onde foi", clicar na aba de cada evento e ler os números. "Recebidos do site" e "aceitos" na Meta devem ser parecidos.

6. Meta, com código de teste. Avise antes: o código faz os eventos aparecerem em "Testar eventos", mas eles continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.
   a. No Gerenciador de Eventos, abro o conjunto de dados > aba "Testar eventos" e copio o código (começa com TEST).
   b. No painel: "Plataformas" > cartão da Meta > "Editar" > "Código de teste" > "Salvar". Aparece o aviso amarelo de código de teste ativo.
   c. "Instalação" > "Testar agora". Abre a página de teste. Preencho e envio o formulário.
   d. Na aba "Testar eventos" da Meta devem aparecer o PageView e o Lead vindos do servidor.
   e. Para testar um evento no site de verdade: "Eventos" > "Editar" > "Testar este evento". O botão abre a página inicial do site principal com o modo de depuração ligado; eu vou até a página do evento e faço a ação. É um evento de verdade.
   f. Ao terminar, APAGO o código de teste (limpar o campo e "Salvar"). Enquanto ele estiver salvo, tudo o que o servidor manda sai marcado como teste. Não encerre a conversa sem confirmar comigo que foi apagado.

7. Nas plataformas, com o site real:
   - Meta: Gerenciador de Eventos > conjunto de dados. Cada evento aparece com as origens navegador e servidor. Se a mesma ação aparece duas vezes separadas, há contagem em dobro.
   - GA4: Relatórios > Tempo real. Em poucos segundos aparece a minha visita e os eventos (page_view, generate_lead, contact, typ_view...).
   - Google Ads: a conversão pode levar algumas horas para aparecer em Metas > Conversões. Não dá para conferir na hora.

8. "Erros de disparo": se houver itens, leia comigo o que a plataforma respondeu e o que fazer. Depois de corrigir (por exemplo, "Atualizar token"), volte e clique em "Reenviar as falhas". Detalhes no prompts/10-atualizar-e-resolver-problemas.md.

9. Se medi compras: confira se a "Compra" aparece em "Últimos eventos" depois de uma venda real ou do "Simular compra" (prompts/08-webhooks-de-compra-e-crm.md).

No fim, me dê um quadro simples: cada evento, se chegou ao painel, se a Meta aceitou, se apareceu no GA4, e o que ficou pendente.
```

## Depois disso

Algo falhou? Vá para o [`10-atualizar-e-resolver-problemas.md`](10-atualizar-e-resolver-problemas.md).
