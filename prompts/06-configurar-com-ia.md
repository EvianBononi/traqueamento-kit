# 06. Configurar com IA

**Quando usar:** você quer que o painel leia uma página do site (e, se houver, o Google Tag Manager do cliente) e sugira os eventos, em vez de criar um por um à mão. É opcional: tudo funciona sem isso pelo botão **+ Novo evento**.

Para um cliente que ainda não existe, dá para fazer isso já no cadastro: "Novo cliente" > "Configurar com IA: ler o site e sugerir tudo" > "Criar e analisar". O painel cria o cliente e analisa a página inicial do site; siga este roteiro a partir do passo 6 (veja o [`02-cadastrar-um-cliente.md`](02-cadastrar-um-cliente.md)).

## O que você vai precisar ter em mãos

- Uma **chave de API da Anthropic** com crédito. Ela se cria em console.anthropic.com > API Keys > Create Key, e o crédito se adiciona em Billing. O uso é cobrado na **sua** conta da Anthropic. Essa chave é diferente da assinatura do Claude Code.
- O **endereço completo** da página a analisar, com `https://`, do site do cliente.
- Opcional: o **arquivo exportado do GTM** do cliente (no GTM: Admin > Exportar contêiner; arquivo `.json` de até 500 KB).
- O cliente já cadastrado e, de preferência, a linha do script já instalada.

A chave é colada **no painel**, em Configurações gerais. Nunca no chat.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero usar o botão "Configurar com IA" do painel do Traqueamento para sugerir os eventos de um cliente. Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça a chave da Anthropic nem qualquer token no chat. Eu colo no painel.
- Se tiver dúvida sobre o nome de um botão ou campo, leia apps/panel/src/ia.ts e apps/panel/src/geral.ts em vez de adivinhar.
- A IA do painel só sugere. Você revisa comigo cada sugestão antes de eu aprovar.

Regras para revisar as sugestões (as mesmas do prompts/05-criar-eventos.md):
- Lead só por formulário enviado ou agendamento concluído. Nunca por abrir página.
- Página de obrigado vira TypView (Meta) e typ_view (GA4). Nunca Lead.
- WhatsApp vira Contact.
- Uma ação da pessoa = um evento. Nada de contar em dobro.

Roteiro:

1. A chave. Peça para eu abrir o painel e clicar em "Configurações gerais" (no pé do menu). Em "Chave de IA", eu colo a chave no campo "Chave de API da Anthropic" e clico em "Salvar". Deve aparecer "Chave salva. O botão "Configurar com IA" da tela Eventos já pode ser usado." Depois peça para eu clicar em "Testar chave": o certo é "Chave funcionando.". Se a chave for recusada, confira comigo se ela começa com sk-ant-, se foi copiada inteira e se a conta tem crédito em Billing.

2. Peça para eu entrar no cliente, abrir "Eventos" e clicar em "Configurar com IA".

3. No campo "Endereço da página", eu colo o endereço completo (com https://) de uma página do site do cliente. Comece pela página mais importante (a de captura ou a de vendas).

4. Pergunte se o cliente já usa o Google Tag Manager. Se usar, peça para eu abrir "O cliente já usa o Google Tag Manager? (opcional)":
   - Melhor caminho: enviar o "Arquivo exportado do GTM" (no GTM: Admin > Exportar contêiner). Com ele a IA vê as tags e os gatilhos que já existem e recria igual.
   - Sem o arquivo: deixe marcada a caixa "Ler o GTM instalado na página, se houver". O painel lê a versão publicada do contêiner.

5. Peça para eu clicar em "Analisar página" e ler para você o que apareceu. Erros comuns:
   - "Use uma página do site deste cliente.": o endereço é de outro domínio.
   - "Esta página redireciona para outro site; use o endereço final.": use o endereço para onde a página leva.
   - "Arquivo grande demais; exporte só o contêiner web.": o arquivo passou de 500 KB.
   - "Muitas análises seguidas; aguarde alguns minutos.": o limite é de 10 análises a cada 10 minutos por cliente.
   - "Não encontrei nada para medir nesta página.": a página provavelmente é montada por JavaScript e a IA não enxerga. Use o arquivo do GTM ou crie à mão (prompts/05-criar-eventos.md).

6. "Plataformas encontradas": são os IDs achados na página e no GTM. Para cada um, o painel mostra "já cadastrada" ou o botão "Adicionar".
   - Meta e GA4: "Adicionar" abre o formulário de Plataformas já com o ID. Eu colo o token (ou a chave secreta), salvo e volto para a análise.
   - Google Ads e OpenAI Ads: "Adicionar" cadastra direto.
   - Conversões do Google Ads achadas: em cada linha, escolha em "Dispara no evento" qual evento usa a conversão (ou "decidir depois") e clique em "Ligar ao evento" ou "Adicionar conversão".
   - "encontrado, mas ainda sem suporte": plataforma que o sistema ainda não atende.

7. "Eventos sugeridos": peça para eu ler cada sugestão (título e explicação). Revise uma por uma com as regras acima e me diga: marcar ou desmarcar, e por quê.
   - Etiqueta "já existe": o evento já está na lista. Normalmente fica desmarcado.
   - Etiqueta "precisa de 1 passo seu": leia comigo o passo que falta.
   - Linha sem caixa de marcar: é só um aviso (por exemplo, formulário dentro de um quadro), não cria evento.

8. Quando a seleção estiver certa, peça para eu clicar em "Aprovar os selecionados". Deve aparecer "N eventos criados e versão X publicada. Chega ao site em até 1 minuto."

9. Leia comigo os blocos "Avisos" e "O que falta" e resolva cada item (instalar o script, cadastrar plataforma, adicionar código de teste, pausar tags antigas, webhook do GoHighLevel). Sobre o código de teste, avise: ele faz os eventos aparecerem em "Testar eventos", mas eles continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste. Se aparecer aviso de Pixel, GA4, Google Ads ou GTM já instalados "por fora", o caminho é o prompts/07-migrar-do-gtm-ou-stape.md.

10. Para outra página: "Analisar outra página". Repita para a página de obrigado e para as páginas de venda. Cuidado para não aprovar duas vezes o mesmo evento.

11. Explique as "Análises salvas": o painel guarda as 10 mais recentes de cada cliente. "Abrir" mostra o resultado de novo sem gastar crédito. "Analisar de novo" chama a IA outra vez e gasta crédito. "Excluir" apaga a análise, não os eventos criados.

12. Abra "Eventos" comigo e confira a lista final. Depois teste com o prompts/09-conferir-se-esta-funcionando.md.
```

## Depois disso

Teste os eventos criados com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
