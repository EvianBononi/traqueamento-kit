# Limites e avisos

Leia antes de colocar um cliente de verdade no sistema. Aqui está o que o Traqueamento **não** faz e onde os planos gratuitos podem apertar.

## Limites dos planos gratuitos

| Serviço | Limite do plano grátis | O que acontece na prática |
|---|---|---|
| Cloudflare Workers (requisições) | 100 mil por dia, somando todos os seus clientes. A contagem zera às 21h de Brasília. | Requisição é cada vez que o motor ou o painel é chamado. Cada página aberta gasta 1. Formulário enviado e clique no WhatsApp gastam mais 1. O relógio interno do motor gasta cerca de 1.440 por dia. O arquivo do script não entra na conta. |
| Cloudflare Workers (processamento) | 10 milissegundos de processamento por chamada | O sistema foi feito para caber nisso. Por causa desse teto, a análise da IA lê só os primeiros 300 KB de cada página. |
| Cloudflare Workers (chamadas de saída) | 50 por execução | O motor já se limita sozinho e deixa o resto para o minuto seguinte. Em um pico, os eventos podem demorar alguns minutos para chegar à Meta. |
| Supabase (tamanho do banco) | 500 MB por projeto | Guarda bastante tempo de eventos para alguns clientes. O sistema não apaga eventos antigos sozinho. |
| Supabase (pausa) | O projeto pausa depois de 1 semana sem uso | O motor acessa o banco a cada minuto, o que mantém o projeto ativo. Se pausar mesmo assim, veja [`prompts/10-atualizar-e-resolver-problemas.md`](../prompts/10-atualizar-e-resolver-problemas.md). |
| Supabase (projetos) | 2 projetos ativos por conta | O Traqueamento usa 1. |
| Supabase (tráfego de saída) | 5 GB por mês | Difícil de atingir com este uso. |

**Se passar das 100 mil requisições no dia**, a Cloudflare para de atender o motor e o painel até a contagem zerar. O site do cliente continua abrindo normalmente, mas o que acontecer nesse intervalo **não é gravado nem enviado pelo servidor**. Se você chegar perto desse número com frequência, o plano pago da Cloudflare (Workers Paid) resolve.

Os limites são das empresas e podem mudar. Confira nos sites da Cloudflare e do Supabase.

## Limites do próprio sistema

- Até **10 sites** por cliente.
- Até **30 eventos** por cliente.
- Até **20 plataformas de cada tipo** por cliente (por exemplo, 20 Pixels da Meta) e até **20 conversões** por conta do Google Ads.
- Configurar com IA: até **10 análises a cada 10 minutos** por cliente, no máximo **8 sugestões** por análise, e as **10 análises mais recentes** de cada cliente ficam salvas.

## Sites em outros domínios

O instalador publica o motor no endereço `t.` do **domínio da instalação**. Para medir um site em outro domínio:

- O padrão é o **endereço automático**: a linha do script aponta para o endereço do motor, com uma chave do cliente. Funciona com o domínio do cliente em qualquer lugar, sem mexer em DNS e sem rodar comando. O motor não grava cookies pelo servidor no site do cliente: no Safari a medição pode durar menos.
- O modo **Completo** (opcional, melhor precisão) usa o endereço `t.` do próprio site. O domínio precisa estar na **sua** conta da Cloudflare, com status "Ativo", e o endereço é ligado ao motor com o comando `pnpm dominio t.outrosite.com.br`, uma vez só (a IA roda para você). O passo a passo está em [`prompts/02-cadastrar-um-cliente.md`](../prompts/02-cadastrar-um-cliente.md).
- Dá para trocar um site de um modo para o outro a qualquer hora, em "Instalação" > "Trocar endereço", sem perder visitas.
- As atualizações (`pnpm atualizar`) publicam o motor em todos os endereços já ligados, e o `pnpm conferir` confere cada um.
- Não há comando para desligar um endereço. Isso é feito no painel da Cloudflare e no arquivo `.env.local` (a IA explica, com as instruções do `AGENTS.md`).

## Google Ads: não há envio pelo servidor

O Traqueamento **não usa a API do Google Ads**. A conversão do Google Ads sai só pelo navegador de quem visita, com conversões otimizadas (o e-mail e o telefone do formulário vão junto, para o Google casar a conversão com o clique).

Duas consequências:

1. Se a pessoa usa bloqueador de anúncio, a conversão do Google Ads dela se perde.
2. A **compra** da Hotmart ou da Kiwify **não vai para o Google Ads**. Ela vai para a Meta e para o GA4. Para o Google Ads enxergar as compras, importe o evento `purchase` do GA4 como conversão, dentro do próprio Google Ads. Isso é feito no Google Ads, não no painel.

Na visita comum, o Google Ads recebe só o sinal de remarketing (lista de público). Conversão é nos outros eventos.

## Bloqueadores de anúncio e Safari

- **Bloqueador de anúncio**: costuma barrar o Pixel, o GA4 e o Google Ads no navegador. Na Meta você ainda recebe o evento, porque o motor envia pelo servidor. No GA4, no Google Ads e na OpenAI essa visita se perde. Alguns bloqueadores barram até o script: nesse caso nada é medido para aquela pessoa.
- **Safari (iPhone e Mac)**: o Safari apaga em poucos dias os cookies criados pelo navegador. No modo **Completo** (o endereço `t.` fica no mesmo domínio do site, com o domínio na Cloudflare), o motor grava os cookies pelo servidor e eles duram mais. No **endereço automático** (o padrão), valem só os cookies criados pelo navegador: no Safari a medição pode durar menos. Sites cadastrados antes nos modos antigos (CNAME ou Sem DNS) continuam funcionando como estavam.
- Nenhum sistema de traqueamento mede 100% das pessoas. Espere números um pouco diferentes entre o painel, a Meta e o Google.

## Configurar com IA: o que ela não enxerga

- A IA lê a página **como ela chega do servidor**. Ela **não executa JavaScript**. Se o site monta o conteúdo no navegador (alguns construtores e aplicativos fazem isso), a IA pode responder "Não encontrei nada para medir nesta página". Nesse caso, envie o arquivo exportado do GTM ou crie os eventos à mão em **+ Novo evento**.
- Só analisa páginas **do site do cliente** e com endereço `https://`.
- Página muito grande: só a primeira parte é lida (o painel avisa).
- Arquivo exportado do GTM: até **500 KB**. Acima disso o painel recusa com a mensagem "Arquivo grande demais; exporte só o contêiner web".
- A IA sugere. Nada é criado sem você marcar e aprovar.
- Cada análise gasta crédito da **sua** conta da Anthropic.

## Formulários dentro de quadros (iframe) de outras ferramentas

Quando o formulário ou a agenda vem de outra ferramenta e aparece dentro de um quadro na página, o script **não enxerga** o que acontece lá dentro. É uma regra dos navegadores, não um defeito.

- **GoHighLevel**: tem solução. O Lead chega pelo webhook da tela **Webhooks**.
- **Typeform, Calendly e outras**: a IA avisa que o formulário está em um quadro e que precisa do aviso (webhook) da ferramenta, mas o painel **ainda não tem** a tela para receber esses avisos. Por enquanto, esses envios não são medidos. Uma saída é mandar a pessoa, depois do envio, para uma página de obrigado no seu site e medir a abertura dessa página (como visualização, nunca como Lead).

## Código de teste da Meta: o que ele faz e o que não faz

O **código de teste** (aquele que começa com TEST, da aba "Testar eventos" do Gerenciador de Eventos) serve para você **ver** os eventos chegando nessa aba.

- Ele **não tira o evento das campanhas**. Segundo a documentação da Meta, os eventos enviados com código de teste não são descartados: entram no Gerenciador de Eventos e continuam contando para direcionamento e para os números dos anúncios.
- O sistema só marca como teste o que sai pelo **servidor**. No site de verdade, o Pixel do navegador dispara normalmente, com ou sem o código.
- Na página de teste do painel (**Testar agora**) e no **Simular compra ou lead**, o evento vai só pelo servidor, com o código. Mesmo assim ele conta na Meta: um Lead de teste é um Lead a mais, e a compra simulada é uma compra de R$ 197 a mais.

**Para testar sem misturar com campanhas, use um Pixel só de teste.** É um conjunto de dados criado no Gerenciador de Eventos só para isso, que nenhuma campanha usa. Cadastre o cliente com esse Pixel (e o token e o código de teste dele), faça os testes e, no fim, troque pelo Pixel de verdade em **Plataformas** > **Editar**: novo ID do Pixel, novo token e o campo do código de teste em branco.

Enquanto houver um código de teste salvo, o painel mostra um aviso amarelo. Apague o código assim que terminar de testar: ele é só para testes, e a Meta pede para tirar dos envios de verdade.

## Plataformas que aparecem como "em breve"

Na tela de adicionar plataforma aparecem TikTok, LinkedIn, Taboola, Outbrain, Pinterest e "Outra plataforma" com a etiqueta **em breve**. Elas ainda não funcionam. Hoje funcionam: Meta, Google Analytics 4, Google Ads e OpenAI Ads.

## Conversas de WhatsApp

O sistema mede o **clique** no link do WhatsApp. Ele **não** mede a conversa. Veja [`whatsapp-conversas.md`](whatsapp-conversas.md).

## Outras coisas que o sistema não faz

- **Aviso de cookies e consentimento**: não há. O script mede todo visitante que abre a página. Se o seu site precisa pedir consentimento antes de medir, isso não se resolve no painel.
- **Exportar os dados**: não há botão para baixar planilha ou relatório.
- **Limpeza de dados**: o sistema não apaga eventos antigos sozinho e não tem tela para apagar os dados de uma só pessoa. O que existe é excluir o cliente inteiro, na **Zona de perigo**.
- **Mandar leads e compras para outro lugar**: o painel não envia nada para CRM, planilha ou ferramenta de automação. Ele só **recebe** avisos (Hotmart, Kiwify e GoHighLevel).
- **Escolher eventos por Pixel**: com mais de um Pixel da Meta, cada evento vai para todos os Pixels ativos. Não dá para mandar um evento só para um deles.

## Sem suporte

- Este projeto é entregue **como está**. Não há suporte, garantia de funcionamento nem garantia de resultado.
- Cada pessoa instala e cuida da **própria** cópia. Se algo quebrar, use os prompts da pasta [`prompts/`](../prompts) com o Claude Code ou o Codex.
- A licença (MIT) permite usar, alterar e compartilhar o projeto. O autor pede que ele não seja vendido como produto com o nome dele: é um pedido, não uma restrição da licença.
- Seguir os termos dos planos gratuitos (Cloudflare e Supabase) e das plataformas de anúncio é responsabilidade de quem instala.
- Os dados dos visitantes ficam no **seu** banco. Cuidar deles, inclusive pela **LGPD** (aviso de privacidade no site, consentimento quando necessário, pedidos de exclusão), é responsabilidade de quem instala.
