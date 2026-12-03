# 08. Webhooks de compra e de CRM

**Quando usar:** o cliente vende pela Hotmart ou pela Kiwify e você quer que cada compra aprovada chegue à Meta (e ao GA4, quando a compra se liga a uma visita com GA4), ou o formulário do site é do GoHighLevel e o Lead precisa vir de lá.

Webhook é um aviso automático: a plataforma chama um endereço do seu motor toda vez que algo acontece.

## O que você vai precisar ter em mãos

- Acesso à conta da **Hotmart**, da **Kiwify** ou do **GoHighLevel** do cliente, com permissão para criar webhook (no GoHighLevel, para criar workflow e editar o formulário).
- O cliente **já cadastrado** no painel, com o Pixel da Meta. Para a compra ir também ao GA4, o GA4 cadastrado com a chave secreta.
- Um **código de teste** salvo no Pixel da Meta, para poder usar o botão de simular. A compra e o lead simulados aparecem em "Testar eventos" e continuam contando na Meta: para testar sem misturar com campanhas, use um Pixel só de teste.
- O **e-mail** que você usou no Lead de teste (se já testou a página de teste).

Os endereços de webhook são **secretos**: quem tem o endereço consegue mandar compras falsas. Cole só dentro da plataforma. Não cole no chat.

O painel recebe avisos de **Hotmart, Kiwify e GoHighLevel**. Outras plataformas de venda e outros CRMs não têm tela. O painel também não envia os leads para um CRM ou para ferramentas de automação.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero configurar os webhooks de um cliente no painel do Traqueamento (Hotmart, Kiwify ou GoHighLevel). Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça para colar aqui o endereço do webhook, tokens ou senhas. O endereço eu copio do painel e colo direto na plataforma.
- Se tiver dúvida sobre o nome de um botão ou campo, leia a parte "Webhooks" de apps/panel/src/views.ts em vez de adivinhar.
- Nunca mande compra ou lead de mentira para um Pixel sem código de teste.

Roteiro:

1. Pergunte quais destes o cliente usa: Hotmart, Kiwify, GoHighLevel. Faça só os que ele usa.

2. Peça para eu abrir o painel, entrar no cliente e abrir "Webhooks". Explique em duas frases o que a tela diz: cada compra aprovada vira um Purchase na Meta e, no GA4, só quando a compra se liga a uma visita com GA4; os endereços são só deste cliente.

HOTMART
3. No bloco "Hotmart", clico em "Copiar".
4. Na Hotmart: Ferramentas > Webhook (API e notificações) > Cadastrar webhook. Colo o endereço, escolho a versão 2.0.0 e o produto (ou todos). Marco o evento "Compra aprovada" e salvo.

KIWIFY
5. No bloco "Kiwify", clico em "Copiar".
6. Na Kiwify: Apps > Webhooks > Criar webhook. Colo o endereço e escolho o produto (ou todos). Marco o evento "Compra aprovada" e salvo.

GOHIGHLEVEL (formulário)
7. Explique o motivo: o formulário do GoHighLevel fica dentro de um quadro (iframe) na página e o script não consegue ler o que a pessoa digita. Por isso o Lead vem do próprio GoHighLevel e vira Lead na Meta (e no GA4, quando se liga a uma visita).
8. No formulário do GoHighLevel, adiciono um campo oculto (Hidden field) ligado a um campo personalizado com a chave tk_vid. Em "Query key", também tk_vid. O script preenche esse campo sozinho: é ele que liga o lead à visita (anúncio, UTMs, navegador).
9. No bloco "GoHighLevel (formulário)" do painel, clico em "Copiar". No GoHighLevel: Automação > Workflow > crio um com o gatilho "Form Submitted" (escolho o formulário) > adiciono a ação "Webhook" > colo o endereço (método POST) > Salvar e Publicar.
10. Se o formulário do GoHighLevel tiver o Pixel da Meta configurado nele, eu removo de lá: senão o Lead conta em dobro.

TESTAR
11. Confira comigo se há um código de teste no Pixel da Meta (Plataformas > cartão da Meta). Sem ele, os botões de simular ficam desligados. Se faltar: Gerenciador de Eventos > Testar eventos > copio o código > Plataformas > Meta > "Editar" > "Código de teste" > "Salvar". Avise antes de simular: a compra de teste (R$ 197) e o lead de teste vão para a Meta com o código, aparecem em "Testar eventos" e continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.
12. Se eu ainda não fiz um Lead de teste: "Instalação" > "Testar agora" > preencho o formulário da página de teste e guardo o e-mail usado.
13. Em "Webhooks" > "Simular compra ou lead": preencho "E-mail do comprador" com o mesmo e-mail do Lead de teste, escolho a "Plataforma" e clico em "Simular compra" (manda uma compra de teste de R$ 197). Para o GoHighLevel, "Simular lead (GHL)". Peça para eu ler a mensagem que aparecer.
14. Conferir: na Meta, Gerenciador de Eventos > Testar eventos, aparece o Purchase (ou o Lead). No painel, "Acompanhamento" > "Últimos eventos" mostra a "Compra". No GA4, a compra só é enviada quando se liga a uma visita: por isso o mesmo e-mail do Lead de teste.

FECHAR
15. Peça para eu APAGAR o código de teste agora (Plataformas > Meta > "Editar" > limpar "Código de teste" > "Salvar"). Explique o motivo: enquanto ele estiver salvo, as vendas reais saem marcadas como teste e aparecem em "Testar eventos". O código é só para testes: a Meta pede para tirar dos envios de verdade. O painel mostra um aviso amarelo enquanto o código estiver ativo.
16. Explique o que esperar na primeira venda real: ela aparece em "Últimos eventos" como "Compra", com "aceito" na coluna da Meta. O motor só conta compra aprovada: reembolso, boleto gerado e carrinho abandonado são ignorados. O aviso repetido da mesma compra não conta duas vezes.
17. Explique como a compra é ligada à visita: o script acrescenta sozinho a identificação do visitante nos links do site que levam ao checkout da Hotmart (pay.hotmart.com e go.hotmart.com) e da Kiwify (pay.kiwify.com.br). Por isso o botão de compra deve ser um link direto para o checkout. Se não achar a visita por esse caminho, o motor tenta pelo e-mail do comprador.
18. Se a Hotmart ou a Kiwify já avisavam outro sistema de traqueamento (servidor antigo), lembre que dois avisos ligados contam a compra em dobro: veja o prompts/07-migrar-do-gtm-ou-stape.md.

No fim, diga o que ficou configurado em cada plataforma e confirme que o código de teste foi apagado.
```

## Depois disso

Acompanhe as primeiras compras com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
