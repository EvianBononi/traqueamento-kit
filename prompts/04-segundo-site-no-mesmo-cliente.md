# 04. Segundo site no mesmo cliente

**Quando usar:** o cliente já está cadastrado e tem outro domínio (uma página de vendas em outro endereço, por exemplo) que deve ser medido junto, com as mesmas plataformas e os mesmos eventos.

## O que você vai precisar ter em mãos

- O **endereço do outro site** (só o domínio, como `outrosite.com.br`).
- Nada de DNS: o padrão é o **endereço automático**, que funciona com o domínio do site em qualquer lugar. Só para o modo **Completo** (`t.outrosite.com.br`, melhor precisão no Safari) o domínio precisa estar **na sua conta da Cloudflare**, com status "Ativo".
- **Acesso para editar** o outro site.

Se o outro site é de **outro cliente** (outro Pixel, outras conversões), não use este guia: cadastre um cliente novo com o [`02-cadastrar-um-cliente.md`](02-cadastrar-um-cliente.md).

## O prompt

Copie tudo e cole no Claude Code ou no Codex, com a pasta do projeto aberta.

```text
Quero adicionar um segundo site a um cliente que já existe no painel do Traqueamento. Siga as regras do AGENTS.md (ou CLAUDE.md) desta pasta.

Como me ajudar:
- Um passo por mensagem, em português simples. Espere eu responder antes de seguir.
- Nunca me peça senha, token ou chave no chat.
- Se tiver dúvida sobre o nome de um botão ou campo, leia apps/panel/src/views.ts em vez de adivinhar.

Roteiro:

1. Pergunte o endereço do outro site (só o domínio) e confirme comigo que ele é do MESMO cliente: mesmas plataformas e mesmos eventos. Se for outro cliente, pare e me mande para o prompts/02-cadastrar-um-cliente.md.

2. Explique em uma frase: cada site tem a própria linha de script. As plataformas e os eventos são do cliente e valem para todos os sites dele.
   Pergunte se eu quero o endereço automático (o padrão: sem DNS e sem comando; no Safari a medição pode durar menos) ou o modo Completo (t.<outro site>, melhor precisão, com o domínio na MINHA conta da Cloudflare). Na dúvida, fique no automático: dá para trocar depois pelo "Trocar endereço".

3. Só para o modo Completo (no automático, pule este passo). Você mesmo roda, na pasta do projeto: `pnpm dominio t.<outro site>` (um endereço por vez). Se o comando for abrir o login da Cloudflare, me avise antes: eu clico em "Allow".
   - O comando confere se o domínio está na minha conta da Cloudflare e ativo, publica o motor em todos os endereços (os que já estavam ligados continuam) e espera o novo responder. A Cloudflare cria sozinha o registro no DNS e o cadeado (https). O certo é terminar com "Pronto: <endereço> está ligado ao motor."
   - Se ele parar com "O domínio de ... não está na sua conta da Cloudflare", leia comigo as duas saídas que a mensagem mostra. A mais simples é ficar no endereço automático. Pergunte qual caminho eu prefiro.
   - Se ele parar com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços"), seguido da lista de endereços que já existem na internet ou que ele não conseguiu conferir, pare e me pergunte para que cada um serve. Só rode de novo com `--trocar` se eu disser que pode: o que funcionava nesse endereço para de funcionar.

4. Peça para eu abrir o painel, entrar no cliente, abrir "Instalação" e clicar em "+ Adicionar site". Campos:
   - "Endereço do site": o domínio do outro site
   - "Endereço do traqueamento (opcional)": em branco usa o endereço automático. Só preencho no modo Completo, com o endereço que o passo 3 ligou (ex.: t.<outro site>)
   Depois, o botão "Adicionar site".

5. Deve aparecer "Site adicionado. Instale a linha do script nas páginas de <outro site>." e, em "Sites deste cliente", um bloco novo com a linha desse site. O primeiro site continua marcado como "principal". Se aparecer "O domínio ... já está em uso", esse endereço de traqueamento já pertence a outro site ou cliente. O limite é de 10 sites por cliente.

6. Conferir: rode `pnpm conferir`. Ele confere os endereços da instalação (o automático usa o do motor), os ligados com `pnpm dominio` e o banco. Enquanto algo não responder, não siga.

7. Peça para eu clicar em "Copiar linha" no bloco do site NOVO (cada site tem a sua; não serve a do site principal) e instale no outro site seguindo o roteiro do prompts/03-instalar-o-script-no-site.md, inclusive a conferência de que a linha aparece uma vez só por página.

8. Peça para eu abrir o outro site em uma aba anônima e depois olhar "Acompanhamento" > "Últimos eventos". Com mais de um site, a coluna "Página" mostra o domínio na frente do caminho (ex.: outrosite.com.br/obrigado). Só diga que funcionou depois que eu confirmar que vi a Visita do site novo.

9. Lembre: os eventos são os mesmos nos dois sites. Se um evento só deve valer em um deles, uso "Em quais páginas" > "Só as que contêm…" ou "Nunca nestas páginas" na tela "Eventos". O trecho é comparado com o endereço inteiro da página, então pode ser o próprio domínio (ex.: outrosite.com.br).

10. Se um dia eu quiser tirar o site: "Instalação" > no bloco dele, "Remover" > "Sim, remover". A linha do script para de funcionar nas páginas dele. O site principal não pode ser removido. No modo Completo, o endereço de traqueamento continua ligado ao motor, o que não atrapalha; para desligar também, siga "Sites em outros domínios" no AGENTS.md.
```

## Trocar o endereço de traqueamento de um site

**Quando usar:** você conseguiu pôr o domínio do cliente na sua Cloudflare e quer passar um site do **endereço automático** para o modo **Completo** (`t.<site>`), ou precisa fazer o contrário. Vale para qualquer site do cliente, inclusive o principal.

No painel: "Instalação" > no bloco do site, "Trocar endereço":

- Para o automático: "Trocar para o endereço automático". Nada a configurar no DNS.
- Para o Completo: "Endereço novo do traqueamento" > "Criar endereço novo". Antes de trocar a linha no site, ligue o endereço ao motor com `pnpm dominio <endereço novo>` (o domínio precisa estar na conta da Cloudflare de quem instalou o sistema).

O endereço atual continua funcionando até você remover, e nenhuma visita se perde. Depois, siga os passos que a tela mostra:

1. Trocar a linha no site: tirar a antiga e colar a nova (botão "Copiar linha" do endereço novo).
2. Abrir o site e conferir em "Acompanhamento" se os eventos chegam.
3. "Remover endereço antigo" > "Sim, remover endereço antigo". Para desistir antes disso, "Cancelar troca".

## Depois disso

Confira os eventos do site novo com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
