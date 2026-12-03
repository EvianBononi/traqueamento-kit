# 04. Segundo site no mesmo cliente

**Quando usar:** o cliente já está cadastrado e tem outro domínio (uma página de vendas em outro endereço, por exemplo) que deve ser medido junto, com as mesmas plataformas e os mesmos eventos.

## O que você vai precisar ter em mãos

- O **endereço do outro site** (só o domínio, como `outrosite.com.br`).
- Esse domínio **na sua conta da Cloudflare**, com status "Ativo", para o endereço de traqueamento `t.outrosite.com.br` funcionar. Se ele não puder ir para a sua Cloudflare, dá para usar um endereço em um domínio seu, com medição pior no Safari (o roteiro explica).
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

2. Explique em uma frase: cada site tem a própria linha de script, porque cada um usa o próprio endereço de traqueamento (t.<site>). As plataformas e os eventos são do cliente e valem para todos os sites dele.

3. Ligar o endereço de traqueamento do site novo ao motor. Você mesmo roda, na pasta do projeto: `pnpm dominio t.<outro site>` (um endereço por vez). Se o comando for abrir o login da Cloudflare, me avise antes: eu clico em "Allow".
   - O comando confere se o domínio está na minha conta da Cloudflare e ativo, publica o motor em todos os endereços (os que já estavam ligados continuam) e espera o novo responder. A Cloudflare cria sozinha o registro no DNS e o cadeado (https). O certo é terminar com "Pronto: <endereço> está ligado ao motor." Nesse caso o painel trata o site como modo Completo.
   - Se ele parar com "O domínio de ... não está na sua conta da Cloudflare", leia comigo as duas saídas que a mensagem mostra. A segunda é usar um endereço em um domínio meu que esteja na Cloudflare: você roda `pnpm dominio t-outrosite.<meu domínio>` e, no passo 4, eu escrevo esse endereço em "Endereço do traqueamento". Nesse caso o painel usa o modo Sem DNS e só os cookies criados pelo navegador valem, o que mede pior, principalmente no Safari. Pergunte qual caminho eu prefiro.
   - Se ele parar com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços"), seguido da lista de endereços que já existem na internet ou que ele não conseguiu conferir, pare e me pergunte para que cada um serve. Só rode de novo com `--trocar` se eu disser que pode: o que funcionava nesse endereço para de funcionar.

4. Peça para eu abrir o painel, entrar no cliente, abrir "Instalação" e clicar em "+ Adicionar site". Campos:
   - "Endereço do site": o domínio do outro site
   - "Endereço do traqueamento (opcional)": em branco usa o padrão t.(site). Só preencho se o passo 3 ligou outro endereço
   Depois, o botão "Adicionar site".

5. Deve aparecer "Site adicionado. Instale a linha do script nas páginas de <outro site>." e, em "Sites deste cliente", um bloco novo com a linha desse site. O primeiro site continua marcado como "principal". Se aparecer "O domínio ... já está em uso", esse endereço de traqueamento já pertence a outro site ou cliente. O limite é de 10 sites por cliente.

6. Conferir: rode `pnpm conferir`. Ele confere os endereços da instalação, o endereço novo e o banco. Enquanto algo não responder, não siga.

7. Peça para eu clicar em "Copiar linha" no bloco do site NOVO (cada site tem a sua; não serve a do site principal) e instale no outro site seguindo o roteiro do prompts/03-instalar-o-script-no-site.md, inclusive a conferência de que a linha aparece uma vez só por página.

8. Peça para eu abrir o outro site em uma aba anônima e depois olhar "Acompanhamento" > "Últimos eventos". Com mais de um site, a coluna "Página" mostra o domínio na frente do caminho (ex.: outrosite.com.br/obrigado). Só diga que funcionou depois que eu confirmar que vi a Visita do site novo.

9. Lembre: os eventos são os mesmos nos dois sites. Se um evento só deve valer em um deles, uso "Em quais páginas" > "Só as que contêm…" ou "Nunca nestas páginas" na tela "Eventos". O trecho é comparado com o endereço inteiro da página, então pode ser o próprio domínio (ex.: outrosite.com.br).

10. Se um dia eu quiser tirar o site: "Instalação" > no bloco dele, "Remover" > "Sim, remover". A linha do script para de funcionar nas páginas dele. O site principal não pode ser removido. O endereço de traqueamento continua ligado ao motor, o que não atrapalha; para desligar também, siga "Sites em outros domínios" no AGENTS.md.
```

## Trocar o endereço de traqueamento de um site

**Quando usar:** você conseguiu o acesso ao domínio do cliente e quer passar um site de **Sem DNS** (endereço em um domínio seu) para **Completo** (`t.<site>`), ou precisa fazer o contrário. Vale para qualquer site do cliente, inclusive o principal.

No painel: "Instalação" > no bloco do site, "Trocar endereço" > "Endereço novo do traqueamento" > "Criar endereço novo". O endereço atual continua funcionando até você remover, e nenhuma visita se perde. Depois, siga os passos que a tela mostra:

1. Ligar o endereço novo ao motor com `pnpm dominio <endereço novo>`. O domínio desse endereço precisa estar na conta da Cloudflare de quem instalou o sistema.
2. Trocar a linha no site: tirar a antiga e colar a nova (botão "Copiar linha" do endereço novo).
3. Abrir o site e conferir em "Acompanhamento" se os eventos chegam.
4. "Remover endereço antigo" > "Sim, remover endereço antigo". Para desistir antes disso, "Cancelar troca".

## Depois disso

Confira os eventos do site novo com o [`09-conferir-se-esta-funcionando.md`](09-conferir-se-esta-funcionando.md).
