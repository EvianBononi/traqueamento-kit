# Como o Traqueamento funciona

Leia uma vez para entender o que cada peça faz. Não precisa decorar nada: o painel e os prompts da pasta [`prompts/`](../prompts) guiam você na hora de usar.

## Em poucas palavras

Você cola uma linha de script no site. A partir daí, cada visita, cada formulário enviado e cada clique no WhatsApp é anotado no seu banco de dados e entregue às plataformas de anúncio que você cadastrou. As compras da Hotmart e da Kiwify chegam por um aviso automático (webhook). Você acompanha tudo pelo painel.

## O desenho

```
SITE (seusite.com.br)
  └─ uma linha de script
       │  avisa: visita, formulário enviado, clique
       ▼
MOTOR (t.seusite.com.br) ──grava──> BANCO (Supabase, na sua conta)
       │
       └─ pelo servidor ──> Meta (API de Conversões)

NAVEGADOR de quem visita
       ├──> Meta (Pixel, com o mesmo número do evento)
       ├──> GA4
       ├──> Google Ads
       └──> OpenAI Ads

Hotmart / Kiwify / GoHighLevel ──aviso (webhook)──> MOTOR ──> Meta e GA4

PAINEL (painel.seudominio.com.br): onde você cadastra e confere tudo
```

## As peças

| Peça | Onde fica | O que faz |
|---|---|---|
| **Script** | No site, em uma linha: `<script async src="https://t.seusite.com.br/s.js"></script>` | Percebe a visita, o formulário enviado e os cliques. Avisa o motor e dispara as plataformas no navegador. Nunca trava o site nem o formulário. |
| **Motor** | Na sua Cloudflare, no endereço `t.seusite.com.br` | Recebe os avisos do script e os webhooks, grava no banco e manda os eventos para a Meta pelo servidor. Para o GA4, o servidor manda só a compra e o lead que chegam por webhook. |
| **Banco** | No seu projeto do Supabase | Guarda clientes, eventos, visitas e as chaves (em um cofre). |
| **Painel** | Na sua Cloudflare, no endereço `painel.seudominio.com.br` | É a tela onde você cadastra clientes, plataformas e eventos e confere se está funcionando. |

Tudo roda nas **suas** contas. Ninguém além de você tem acesso aos dados.

## O caminho de uma visita

1. A pessoa abre uma página do site. O script carrega do endereço do motor: no **endereço automático** (o padrão), é o `t.` do domínio da instalação, com uma chave do cliente; no modo **Completo**, é o `t.seusite.com.br`, um pedaço do **próprio domínio do site**.
2. O script avisa o motor: "abriram esta página". O motor grava a **Visita** no banco.
3. O motor devolve a lista de eventos que você configurou no painel. O script passa a vigiar só o que está nessa lista.
4. O motor grava no navegador os cookies de identificação (pequenos arquivos que lembram quem é o visitante). No modo Completo, como o motor está no domínio do site, esses cookies duram mais tempo, inclusive no Safari. No endereço automático, valem só os cookies criados pelo navegador: no Safari a medição pode durar menos.
5. Quando a pessoa envia um formulário com e-mail ou telefone, o script avisa o motor: vira um **Lead**. Quando clica em um link de WhatsApp, vira um **Contato pelo WhatsApp**.

## Para onde cada evento vai

### Meta: pelo navegador e pelo servidor, sem contar em dobro

O script dispara o Pixel no navegador. Ao mesmo tempo, o motor envia o mesmo evento pela **API de Conversões** (o caminho direto do servidor para a Meta). Os dois vão com o **mesmo número de identificação do evento** e para o **mesmo ID de Pixel**. A Meta percebe que é o mesmo evento e conta uma vez só.

Por que mandar pelos dois caminhos? Porque o navegador falha às vezes (bloqueador de anúncio, internet ruim). O servidor não falha por isso.

Se a Meta estiver fora do ar, o motor tenta de novo sozinho: depois de 1 minuto, 5 minutos, 30 minutos, 2 horas, 6 horas e 24 horas.

### GA4, Google Ads e OpenAI Ads: pelo navegador

Essas três recebem os eventos do site só pelo navegador de quem visita.

- **GA4**: a visita é registrada sozinha pela tag do GA4 que o script carrega. Os outros eventos (Lead, por exemplo) vão com o nome que você escolher.
- **Google Ads**: você cadastra a conta (ID que começa com `AW-`) e as conversões (nome e rótulo). Em cada evento você escolhe qual conversão ele dispara. O script envia junto o e-mail e o telefone do formulário para o Google casar a conversão com o clique no anúncio (isso se chama conversões otimizadas).
- **OpenAI Ads**: você cadastra o ID do pixel e escolhe o nome do evento.

O painel sabe o que a Meta respondeu. Nessas três, ele só sabe o que o script confirmou que disparou. Veja o guia [`prompts/09-conferir-se-esta-funcionando.md`](../prompts/09-conferir-se-esta-funcionando.md).

### Compras: por webhook

Webhook é um aviso automático que uma ferramenta manda para outra. Quando a Hotmart ou a Kiwify aprova uma compra, ela avisa o motor. O motor transforma o aviso em um **Purchase** (compra) na Meta e, quando dá para ligar a compra a uma visita, também no GA4.

Para saber de qual visita veio a compra, o script acrescenta sozinho a identificação do visitante nos links de checkout da Hotmart e da Kiwify que estão no site. Se isso não der certo, o motor tenta ligar pelo e-mail do comprador.

No GA4, a compra só é enviada quando o motor consegue ligar a compra a uma visita que tinha o GA4. Na Meta, vai sempre.

### GoHighLevel: o Lead também vem por webhook

O formulário do GoHighLevel fica dentro de um quadro (iframe) na página. O script não consegue ler o que a pessoa digita ali. Por isso o Lead vem do próprio GoHighLevel, por um webhook. Ele vira Lead na Meta e, quando se liga a uma visita com GA4, também no GA4. A tela **Webhooks** do painel mostra o passo a passo.

## Um cliente pode ter vários sites e vários Pixels

- **Vários sites**: em **Instalação**, o botão **+ Adicionar site** cria uma linha de script para outro domínio do mesmo cliente. Os eventos e as plataformas valem para todos os sites dele. Limite: 10 sites por cliente.
- **Sites em outros domínios**: o instalador coloca o motor no endereço `t.` do domínio da instalação. O padrão para cada site é o **endereço automático**: a linha do script aponta para esse endereço do motor com uma chave do cliente (`/s.js?c=...`), e funciona com o domínio do site em qualquer lugar, sem DNS e sem comando. Quem quiser o modo **Completo** (melhor precisão no Safari) liga o endereço `t.` do próprio site ao motor com o comando `pnpm dominio t.outrosite.com.br`, uma vez só (a IA roda para você); aí o domínio precisa estar na sua conta da Cloudflare. O passo a passo está em [`prompts/02-cadastrar-um-cliente.md`](../prompts/02-cadastrar-um-cliente.md).
- **Vários Pixels**: em **Plataformas**, você pode adicionar a mesma plataforma mais de uma vez (por exemplo, dois Pixels da Meta). Cada evento vai para todos os Pixels ativos.
- **Vários clientes**: cada cliente tem as próprias plataformas, eventos e webhooks. Um não enxerga o outro.

## O que cada tela do painel faz

No menu da esquerda ficam os **Clientes**. Ao lado de cada nome há uma bolinha: ela mostra se o cliente recebeu eventos nas últimas 24 horas ou se o último evento falhou. Clicando em um cliente aparecem as cinco telas dele.

| Tela | Para que serve |
|---|---|
| **Clientes** | Lista dos clientes e quando chegou o último evento de cada um. |
| **Novo cliente** | Nome e site, e depois uma de duas opções. **Cadastrar manualmente**: ID do Pixel, token da API de Conversões e código de teste, os três opcionais (cliente só com Google deixa em branco); o botão **Criar e publicar** já deixa o cliente pronto e mostra a linha do script. **Configurar com IA: ler o site e sugerir tudo** (com a chave de IA salva): o botão **Criar e analisar** cria o cliente, lê a página inicial do site e mostra as plataformas e os eventos encontrados, para aprovar um por um. |
| **Plataformas** | Para onde os dados do cliente são enviados. Botão **+ Adicionar plataforma**: Meta, Google Analytics 4, Google Ads e OpenAI Ads. Cada cartão tem **Editar**; Meta e GA4 têm **Testar conexão**. No cartão do Google Ads ficam as **Conversões desta conta**. |
| **Eventos** | O que é medido no site e para onde cada coisa vai. Nada dispara fora desta lista. Já vem com **Visita**, **Lead** e **Contato pelo WhatsApp**. Botões **+ Novo evento** e **Configurar com IA**. A **Compra** aparece aqui só para consulta: ela vem dos webhooks. |
| **Acompanhamento** | O que chegou do site e para onde foi. Tem os totais do período (**Hoje**, **7 dias**, **30 dias**), o gráfico por dia, o quadro **Para onde foi**, os **Erros de disparo** (com o botão **Reenviar as falhas**) e os **Últimos eventos**. No fim da tela fica a **Zona de perigo**, para excluir o cliente. |
| **Instalação** | A linha do script de cada site, com o botão **Copiar linha**, o **+ Adicionar site**, o **Trocar endereço** de cada site e o passo de teste com o botão **Testar agora**. |
| **Webhooks** | Os endereços para colar na Hotmart, na Kiwify e no GoHighLevel, com o passo a passo de cada um, e o **Simular compra ou lead** para testar. |
| **Configurações gerais** | Vale para todos os clientes. Hoje guarda só a **Chave de IA** (da Anthropic), usada pelo botão **Configurar com IA** e pela opção de mesmo nome do **Novo cliente**. É opcional. |

Toda vez que você salva algo em Plataformas ou Eventos, o painel publica uma versão nova da configuração. Ela chega ao site em até 1 minuto. Você não precisa mexer no site de novo.

## Sobre os testes

Se o cliente tem Pixel da Meta, o **Testar agora** e o **Simular compra ou lead** pedem um **código de teste** salvo nele (ele fica no Gerenciador de Eventos, na aba "Testar eventos"). O código faz os eventos aparecerem em "Testar eventos". Ele **não** tira os eventos das campanhas: eles continuam contando na Meta. Cliente sem Pixel usa o **Testar agora** sem código; o **Simular** precisa de um Pixel com código de teste. Em todos os casos o teste é um evento de verdade: conta também no GA4 e no Google Ads do cliente. Para testar sem misturar com campanhas, use plataformas só de teste. Os detalhes estão em [`limites-e-avisos.md`](limites-e-avisos.md).

## E os dados pessoais?

- E-mail e telefone vão para as plataformas embaralhados (em "hash", um código que não dá para ler de volta). É assim que a Meta e o Google pedem.
- A cópia legível fica no seu banco, trancada com uma chave que só você tem (a `PII_KEY`). Veja [`seguranca.md`](seguranca.md).
- Os tokens das plataformas ficam em um cofre do banco. O painel mostra só o início e os 4 últimos caracteres.

## Para ler em seguida

- [`limites-e-avisos.md`](limites-e-avisos.md): o que o sistema não faz e os limites dos planos gratuitos.
- [`seguranca.md`](seguranca.md): onde ficam as chaves e como não perder nada.
- [`whatsapp-conversas.md`](whatsapp-conversas.md): o que ainda não está incluso.
