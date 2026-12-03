# 05. Criar eventos

**Quando usar:** o script já está no site e você quer medir mais alguma coisa além do que vem pronto (Visita, Lead e Contato pelo WhatsApp), ou mudar para onde cada evento vai.

## O que você vai precisar ter em mãos

- A **lista do que você quer medir**, em palavras simples (ex.: "quem enviou o formulário de inscrição", "quem chegou na página de obrigado", "quem clicou no botão Agendar").
- O **endereço das páginas** onde cada coisa acontece.
- As **plataformas já cadastradas** na tela Plataformas. Para o Google Ads, as conversões (nome e rótulo) já adicionadas no cartão da conta.
- De preferência, um **código de teste** salvo no Pixel da Meta, para ver os testes na aba "Testar eventos" do Gerenciador de Eventos. Os eventos de teste continuam contando na Meta: para testar sem misturar com campanhas, use um Pixel só de teste.

## As regras que valem sempre

1. **Lead só nasce de formulário enviado ou de agendamento concluído.** Nunca de abrir uma página.
2. **Página de obrigado não é Lead.** Ela vira uma visualização: `TypView` na Meta (evento personalizado) e `typ_view` no GA4.
3. **WhatsApp é Contact.** O clique no link do WhatsApp vira `Contact` na Meta e `contact` no GA4. Não é Lead.
4. **Cada ação da pessoa conta uma vez.** Antes de salvar, confira se outro evento ou uma tag antiga já mede a mesma coisa.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero criar ou ajustar eventos de um cliente no painel do Traqueamento. Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça token, senha ou chave no chat.
- Se tiver dúvida sobre o nome de um botão ou campo, leia apps/panel/src/views.ts e packages/admin/src/event-editor.ts em vez de adivinhar.
- Você pode baixar as páginas do site com curl para achar o id de um formulário ou de um botão. Não envie formulários nem dispare eventos por conta própria.

Regras fixas (não abra exceção, mesmo que eu peça):
- Lead (e equivalentes: cadastro, inscrição) só por "Um formulário é enviado" ou por agendamento concluído avisado pelo site ("O site avisa um evento (dataLayer)"). Nunca por "Uma página é aberta".
- Página de obrigado vira visualização: na Meta, "Personalizado…" com o nome TypView; no GA4, typ_view. Nunca Lead, nunca Purchase.
- Clique em WhatsApp vira Contact na Meta e contact no GA4.
- Compra não se cria aqui: ela vem dos webhooks (prompts/08-webhooks-de-compra-e-crm.md).
- Uma ação da pessoa = um evento. Se dois eventos medirem a mesma ação, avise que vai contar em dobro e resolva antes de salvar.

Roteiro:

1. Peça para eu abrir o painel, entrar no cliente e abrir "Eventos". Peça para eu ler a lista que já existe (nome, a frase "Quando: ..." e as etiquetas de cada plataforma). O padrão é: "Visita", "Lead" (formulário com e-mail ou telefone) e "Contato pelo WhatsApp" (clique em link de WhatsApp), mais o cartão fixo "Compra".

2. Pergunte o que eu quero medir. Para cada item, decida comigo, usando as regras fixas, se ele já está coberto pelo que existe, se é um ajuste em um evento existente ("Editar") ou se é um evento novo.

3. Para cada evento novo, me guie no botão "+ Novo evento":

   a. "Nome do evento": um nome que eu entenda (ex.: Agendamento, Viu a página de obrigado).

   b. Passo 1, "Quando acontece", campo "Disparar quando". Escolha uma das opções:
      - "Uma página é aberta": para visualizações. Use "Em quais páginas" > "Só as que contêm…" com um trecho do endereço (ex.: /obrigado). O painel exige o trecho: sem ele seria uma segunda Visita em toda página.
      - "Um formulário é enviado": "Qual formulário" pode ser "Qualquer um com e-mail ou telefone" ou "Um formulário específico". No específico, preencha "Seletor do formulário" com o id da tag <form> e # na frente (ex.: #form-inscricao). Ache o id para mim baixando a página.
      - "Clique em link": preencha "O endereço do link contém" (ex.: wa.me/, api.whatsapp.com/). Separe por vírgula; vale se o link tiver qualquer um.
      - "Clique em botão ou elemento": preencha "Seletor do botão" com o id do botão e # na frente (ex.: #botao-agendar).
      - "O site avisa um evento (dataLayer)": preencha "Nome do evento" com o nome exato que o site manda (ex.: schedule). Serve para ferramentas de agenda e formulários que avisam o site quando terminam.
      Em qualquer opção: "Em quais páginas" ("Todas as páginas" ou "Só as que contêm…") e "Nunca nestas páginas" (opcional, separado por vírgula).

   c. Passo 2, "Enviar para". Só aparecem as plataformas ativas do cliente:
      - Meta: escolha um evento padrão da lista (Lead, Contact, Schedule, CompleteRegistration, ViewContent, InitiateCheckout e outros) ou "Personalizado…" e digite o nome exato (ex.: TypView).
      - GA4: digite o nome do evento (ex.: generate_lead, contact, typ_view). Só letras, números e _.
      - Google Ads: clique em "+ Adicionar destino" > "Google Ads" e escolha a conversão. Se a lista mostrar "(já usada em: ...)", essa conversão já dispara em outro evento: confirme comigo antes de usar, para não contar em dobro. Se não houver conversão, ela é adicionada antes em "Plataformas".
      - OpenAI Ads: "+ Adicionar destino" > "OpenAI Ads", escolha "Padrão" ou "Personalizado" e digite o nome.
      Para não enviar a uma plataforma, clique no × da linha dela.

   d. Clique em "Salvar e publicar". Deve aparecer "Evento salvo e versão N publicada. Chega ao site em até 1 minuto."

4. Modelos prontos (use quando couber):
   - Página de obrigado: "Uma página é aberta" + "Só as que contêm…" /obrigado. Meta: "Personalizado…" TypView. GA4: typ_view.
   - Agendamento: "Clique em botão ou elemento" ou "O site avisa um evento (dataLayer)". Meta: Schedule. GA4: schedule.
   - WhatsApp em botão que não é link: "Clique em botão ou elemento". Meta: Contact. GA4: contact.
   - Lead só de um formulário: edite o evento "Lead" e troque para "Um formulário específico".

5. Antes de cada "Salvar e publicar", faça a checagem de contagem em dobro e me diga o resultado:
   - Existe outro evento com o mesmo gatilho na mesma página?
   - O formulário manda a pessoa para a página de obrigado? Então o envio é o Lead e a página é só TypView.
   - A mesma conversão do Google Ads está em dois eventos?
   - O site ainda tem Pixel, GA4, Google Ads ou GTM antigos disparando o mesmo evento? Se tiver, o caminho é o prompts/07-migrar-do-gtm-ou-stape.md.

6. Testar: no editor do evento há o botão "Testar este evento". Ele abre a página inicial do site principal em outra aba, com o modo de depuração ligado (o script escreve o que fez no Console do navegador, tecla F12, nas linhas que começam com [tk]). Eu vou até a página do evento e faço a ação. Se o evento fica em outra página, acrescento ?tk_debug=1 no fim do endereço dela para continuar vendo as mensagens.
   - Avise antes: a ação é um evento de verdade e conta nas plataformas, com ou sem código de teste. Para testar sem misturar com campanhas, use um Pixel só de teste.
   - Com código de teste salvo no Pixel: confira também na Meta, em Gerenciador de Eventos > Testar eventos (lá aparece o envio do servidor).
   Depois, confira em "Acompanhamento" > "Últimos eventos" se o evento apareceu uma vez só.

7. Para parar de medir algo sem perder a configuração, use o interruptor do cartão (liga e desliga). "Excluir" apaga de vez. A "Visita" não pode ser excluída, só desligada. O limite é de 30 eventos por cliente.

No fim, liste os eventos que ficaram ativos, com o que cada um envia para cada plataforma, e diga se algum ponto de contagem em dobro ficou em aberto.
```

## Depois disso

Confira os números com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
