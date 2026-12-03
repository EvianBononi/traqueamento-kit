# 07. Migrar do GTM ou do Stape (a "virada")

**Quando usar:** o site já mede com Google Tag Manager, com Pixel colado direto no site ou com um servidor de traqueamento (Stape ou outro GTM de servidor), e você vai trocar tudo pelo Traqueamento.

## O que você vai precisar ter em mãos

- **Uma a duas horas livres**, em um horário de pouco movimento no site. A virada começa e termina no mesmo dia.
- Acesso ao **Google Tag Manager** do cliente com permissão para **publicar**.
- Acesso ao **Gerenciador de Eventos da Meta** (e ao GA4 e ao Google Ads, se usar).
- Acesso para **editar o site**.
- Acesso à conta do **servidor antigo** (Stape ou outro), se existir.
- O cliente **já cadastrado** no painel ([`02-cadastrar-um-cliente.md`](02-cadastrar-um-cliente.md)).
- O **arquivo exportado do GTM** (no GTM: Admin > Exportar contêiner). Ele serve de cópia de segurança e de mapa das tags.

## As três regras da virada

1. **Pausar, nunca apagar.** As tags antigas ficam pausadas no GTM. Se algo der errado, é só reativar.
2. **Nunca deixar os dois sistemas ligados de um dia para o outro.** Enquanto os dois disparam, tudo conta em dobro.
3. **Só desligar o servidor antigo no fim**, depois de conferir que o novo está entregando.

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero migrar o traqueamento de um cliente do Google Tag Manager (e do servidor antigo, se houver) para o Traqueamento desta pasta. Siga as regras do AGENTS.md (ou CLAUDE.md).

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça token, senha ou chave no chat.
- Você não mexe no GTM nem no servidor antigo: você me diz onde clicar e eu faço.
- NUNCA me mande apagar uma tag, um acionador, um contêiner ou um trecho de código antigo. Só pausar. Se o código está colado direto no site, peça para eu guardar uma cópia em um arquivo de texto antes de tirar.
- Não avance de etapa sem a conferência da etapa anterior.
- Se algo sair do esperado, pare e me mostre como voltar atrás (reativar as tags pausadas e publicar o GTM).

ANTES DE COMEÇAR (nada muda no site ainda)

A. Pergunte se tenho de uma a duas horas livres agora e se é um horário de pouco movimento. Explique o motivo: do momento em que o script novo entra no site até as tags antigas serem pausadas, os eventos contam em dobro. Por isso a virada é feita de uma vez, no mesmo dia. Se eu não tiver esse tempo, pare aqui.

B. Inventário. Peça para eu exportar o contêiner WEB do GTM (Admin > Exportar contêiner) e salvar o arquivo em uma pasta deste computador. Leia o arquivo e monte uma tabela: tag, plataforma (Meta, GA4, Google Ads, outra), evento, quando dispara. Baixe também a página inicial do site (curl) e veja se há Pixel, GA4 ou Google Ads colados direto no código, fora do GTM. Atenção: não peça o arquivo do contêiner de SERVIDOR, ele pode conter tokens.

C. Separe a tabela em dois grupos e me mostre:
   - "O Traqueamento assume": tags da Meta (Pixel e API de Conversões), do GA4, do Google Ads e da OpenAI, das plataformas que vou cadastrar no painel.
   - "Continua no GTM": todo o resto (outras redes de anúncio, mapas de calor, chat, etc.). Essas tags NÃO são pausadas.
   Se eu não for cadastrar o GA4 ou o Google Ads no painel, as tags deles continuam no GTM.

D. Confirme que o cliente já existe no painel. Se não existir, faça antes o prompts/02-cadastrar-um-cliente.md.

A VIRADA (tudo no mesmo dia, nesta ordem)

1. Instalar o script em TODAS as páginas do site, seguindo o prompts/03-instalar-o-script-no-site.md. Confira que a linha aparece uma vez só em cada página e que a "Visita" aparece em "Acompanhamento" > "Últimos eventos". A partir daqui os eventos estão contando em dobro: não pare até o passo 7.

2. Cadastrar as plataformas que faltam em "Plataformas" (outros Pixels, GA4, Google Ads com as conversões, OpenAI Ads), com os mesmos IDs e rótulos que estão nas tags antigas. Use a tabela do inventário. Em cada cartão da Meta e do GA4, "Testar conexão".

3. Recriar os eventos que o GTM fazia, na tela "Eventos". Dois caminhos:
   - "Configurar com IA", enviando o arquivo exportado do GTM (prompts/06-configurar-com-ia.md).
   - "+ Novo evento", um por um (prompts/05-criar-eventos.md).
   Em qualquer caminho, aplique as regras: Lead só por formulário enviado ou agendamento; página de obrigado vira TypView/typ_view; WhatsApp vira Contact. Se o GTM antigo disparava Lead ao abrir a página de obrigado, NÃO copie: o Lead passa a ser o envio do formulário. Ao final, compare a lista de eventos do painel com o grupo "O Traqueamento assume" e me diga se sobrou algo.

4. Conferir que o sistema novo está entregando, antes de pausar qualquer coisa:
   a. Peça para eu fazer no site, em uma aba anônima e sem bloqueador, cada ação medida: abrir a página, enviar o formulário, clicar no WhatsApp, chegar na página de obrigado.
   b. No painel, "Acompanhamento" > "Últimos eventos": cada ação aparece, e na coluna "Meta" está "aceito". "aceito" é a resposta da própria Meta.
   c. Na Meta, Gerenciador de Eventos > conjunto de dados: os eventos chegam pelo navegador e pelo servidor.
   d. Em "Erros de disparo" não pode haver erro novo.
   Se algum evento não chegou, corrija agora. Não pause nada enquanto isso não estiver certo.

5. PAUSAR as tags antigas. No GTM, para cada tag do grupo "O Traqueamento assume": abra a tag, clique nos três pontinhos no canto e escolha "Pausar". Não apague. Leia a lista comigo, uma por uma, para não pausar nada do grupo "Continua no GTM". Se havia código colado direto no site, peça para eu guardar uma cópia do trecho e só então tirar.

6. PUBLICAR o GTM: "Enviar" > "Publicar". Sem publicar, as tags continuam disparando. Se o site tem cache, peça para eu limpar.

7. Conferir que ficou UM disparo só:
   a. Baixe de novo as páginas com curl e confirme que não sobrou Pixel, GA4 nem Google Ads colado direto no código.
   b. Peça para eu repetir cada ação no site, em aba anônima.
   c. Na Meta, cada ação aparece uma vez (o navegador e o servidor são juntados em um evento só). Se aparecer duas vezes, ainda há tag antiga ligada: ache e pause.
   d. No GA4, em Relatórios > Tempo real, cada visita conta uma vez.
   e. No painel, "Últimos eventos" mostra uma linha por ação.

8. Compras: se a Hotmart ou a Kiwify avisavam o servidor antigo, troque agora para os endereços da tela "Webhooks" (prompts/08-webhooks-de-compra-e-crm.md). Dentro da Hotmart ou da Kiwify, desative o webhook antigo em vez de apagar. Dois avisos de compra ligados também contam em dobro.

9. Só agora, DESLIGAR O SERVIDOR ANTIGO (Stape ou outro contêiner de servidor): com as tags do site pausadas e as compras apontando para o motor novo, ele não recebe mais nada. Peça para eu pausar ou cancelar o serviço na conta dele.

10. Se eu usei um código de teste da Meta durante a virada, peça para eu apagar agora (Plataformas > Meta > "Editar" > limpar "Código de teste" > "Salvar"). Lembre: o código não tira os eventos das campanhas, só marca como teste o que o servidor envia. Para testar sem misturar com campanhas, use um Pixel só de teste.

DEPOIS

11. Diga o que eu devo olhar amanhã: "Acompanhamento" com o período "Hoje", os "Erros de disparo" e, na Meta, se o número de eventos está parecido com o de antes (se caiu pela metade, havia contagem em dobro antes; se dobrou, sobrou tag ligada).

12. As tags antigas ficam pausadas. Não apague.

Se a virada não puder terminar hoje: volte atrás em vez de deixar os dois ligados. Tire a linha do script do site, reative no GTM o que foi pausado e publique o GTM.

No fim, entregue um resumo: o que foi pausado, o que continua no GTM, quais eventos o Traqueamento passou a medir e o que ficou pendente.
```

## Depois disso

Acompanhe os primeiros dias com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
