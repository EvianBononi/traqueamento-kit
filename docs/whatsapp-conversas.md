# Conversas do WhatsApp: provisionado, ainda não incluso

Hoje o Traqueamento mede o **clique** no link do WhatsApp que está no site. Esse clique vira o evento **Contato pelo WhatsApp** (na Meta, `Contact`).

O que ele **ainda não faz** é acompanhar a **conversa**: saber que a pessoa mandou mensagem, que virou cliente, e avisar a Meta dessa conversão.

Para isso existe um código que a Meta coloca na conversa quando ela começa em um anúncio de "clique para o WhatsApp". O nome dele é `ctwa_clid`. Com esse código, o sistema poderia enviar a conversão de volta para a Meta e ligar a venda feita no WhatsApp ao anúncio certo.

Só que ler as mensagens e o `ctwa_clid` exige uma **ferramenta paga de WhatsApp** (a API oficial ou um serviço que a ofereça). Isso não cabe em um sistema que roda de graça.

O banco **já tem os campos reservados** para guardar esse código e a referência da conversa. Hoje eles ficam sempre vazios. Não há tela no painel nem data prevista para esse recurso.

Na prática: não prometa traqueamento de conversas ao vender o serviço para um cliente. Use o evento **Contato pelo WhatsApp** e lembre que ele conta cliques, não conversas.
