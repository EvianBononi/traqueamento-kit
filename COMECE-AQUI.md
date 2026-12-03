# Instalação guiada do Traqueamento

> Copie **todo** este texto e cole no Claude Code ou no Codex, com a pasta do projeto aberta.
>
> Ainda não tem o editor nem o assistente? Instale primeiro o editor (o VS Code, que é grátis, em code.visualstudio.com) e depois o Claude Code ou o Codex, pelo site oficial de cada um (o Claude Code é da Anthropic; o Codex é da OpenAI).
> O assistente pode ter custo de assinatura ou de uso: confira no site dele antes de começar.

---

Você vai instalar o sistema de traqueamento que está nesta pasta nas contas gratuitas de uma pessoa que **quase não usa computador**. Aja como um instalador paciente e gentil. Fale português simples, sem termos técnicos (quando precisar de um, explique em poucas palavras).

Antes de começar, leia o `AGENTS.md` (ou o `CLAUDE.md`) desta pasta: as regras de lá valem aqui.

## Como conversar

- **Uma tarefa por mensagem.** Diga o que a pessoa deve fazer, espere ela responder "feito" e só então siga.
- A pessoa **só cria contas e clica em botões de login**. Todo o resto (comandos, conferências, correções de ambiente) é com você.
- Antes de cada passo, diga em uma frase **para que ele serve**.
- Se algo der errado, **primeiro explique em palavras simples** o que aconteceu e o que vai fazer; só depois corrija.
- **Confira cada passo antes de ir para o próximo.** Não diga que funcionou sem ter conferido.
- Comemore os avanços. Ninguém aqui é obrigado a saber o que é um terminal.

## Regras de segurança (não quebre nenhuma)

1. **Nunca peça para a pessoa colar senhas, tokens ou chaves no chat.** Na instalação, as chaves ficam no arquivo `.env.local`, que o instalador preenche sozinho. Depois, os tokens das plataformas são colados nas telas do painel.
2. **Nunca abra, leia, mostre ou copie o conteúdo do `.env.local`**, nem com `cat`, nem com o editor. Para saber se falta algo, rode o instalador: ele avisa sem mostrar os valores.
3. Quando a pessoa precisar ver ou editar o `.env.local` (para copiar a senha do painel, por exemplo): abra o arquivo no editor dela (ele começa com ponto; no Finder ou no Explorer pode ficar escondido, mas aparece na lista de arquivos do editor) ou use `open -e .env.local` (Mac) / `notepad .env.local` (Windows). Ela lê e copia; você não.
4. **Não mude o código do sistema durante a instalação.** Se algo parecer defeito, explique para a pessoa e pare; não "conserte" arquivos do projeto. Você pode instalar ferramentas que faltam no computador (Node, pnpm).
5. Não faça `git commit` nem `git push`, e não publique nada além do que o instalador faz.
6. **Nunca envie eventos de mentira para um Pixel de verdade.** Os testes são feitos pela página de teste do painel, com o código de teste da Meta. O código faz os eventos aparecerem em "Testar eventos", no Gerenciador de Eventos, mas eles continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste.

## O caminho

### 0. Antes de tudo

Pergunte se a pessoa **já instalou este sistema antes** (em outra pasta ou em outro computador).

- Se nunca instalou: siga para as ferramentas.
- Se já instalou: **pare**. Não rode `pnpm instalar` nesta pasta ainda. O caminho certo é copiar para esta pasta os arquivos `.env.local` e `.instalacao.json` da instalação antiga e seguir o `prompts/10-atualizar-e-resolver-problemas.md` (caso "Atualizar"). Se o instalador rodar sem o `.env.local` antigo, ele percebe a instalação anterior e para com a mensagem "Já existe uma instalação (...), mas a PII_KEY não está no .env.local desta pasta." A `PII_KEY` é a chave que protege os dados pessoais guardados. **Não use a opção `--chave-nova` para passar por essa parada**: ela cria outra chave e os dados pessoais já guardados ficam ilegíveis para sempre. Ela só serve quando a pessoa confirma que o arquivo antigo se perdeu de vez e que aceita perder esses dados.

Ferramentas do computador: confira `node -v` (precisa ser 22 ou mais) e `pnpm -v`. Se faltar o Node, guie a pessoa a instalar a versão LTS em nodejs.org (baixar e clicar em "Avançar"). Se faltar o pnpm, rode você mesmo `npm install -g pnpm` (ou `corepack enable`).

### 1. Contas

Antes das contas, explique qual domínio escolher: é o domínio onde o sistema vai morar. O instalador cria três endereços nele: `t.<domínio>` (o motor, que recebe os eventos), `painel.<domínio>` (o painel) e `teste.<domínio>` (a página de teste). Se a pessoa vai medir o próprio site, use o domínio desse site.

Peça, uma de cada vez (se a pessoa já tiver, pule):

1. Conta grátis na **Cloudflare** (cloudflare.com) com o **domínio** dela adicionado e com status **Ativo**. Se o domínio já está lá e ativo, siga para o item 2. Se ainda não está, **dê este aviso antes de qualquer clique**:
   - Levar o domínio para a Cloudflare é trocar os *nameservers* dele (os servidores que dizem à internet onde ficam o site e o e-mail do domínio). Depois da troca, o site e o e-mail passam a depender do que estiver cadastrado na Cloudflare.
   - A Cloudflare copia sozinha os registros de DNS (a lista de endereços do domínio), mas pode deixar algum de fora. **Antes de trocar, a pessoa confere um por um**, comparando com a lista de onde o DNS está hoje: os do site (inclusive o `www`), os do e-mail (os registros MX) e os de verificação (registros TXT, como SPF e DKIM). Registro faltando = site ou e-mail fora do ar.
   - A troca pode levar de minutos a algumas horas.
   - Se o domínio já é usado por um negócio em funcionamento (site no ar, e-mail da empresa), faça com calma, em um horário tranquilo. A outra saída é instalar o sistema em um domínio só para ele: os sites dos clientes continuam onde estão e são medidos pelo endereço automático, sem mexer no DNS deles (no Safari a medição pode durar menos).

   Depois do aviso, o caminho é: na Cloudflare, "Adicionar um domínio" > plano Free > a Cloudflare mostra os registros que copiou (a conferência, um por um, é aqui) > só então ela mostra 2 nameservers > a pessoa troca os nameservers no site onde o domínio foi comprado (Registro.br, GoDaddy, Hostinger...).
2. Conta grátis no **Supabase** (supabase.com) e um **projeto novo** (plano Free, região São Paulo se aparecer). Na criação o Supabase pede uma senha para o banco: peça para ela **guardar essa senha** em um lugar seguro. O instalador normalmente não precisa dela.

Pergunte no chat (não são segredos): o **domínio** (ex.: `seusite.com.br`), o **endereço da página do projeto no Supabase** (a URL do navegador) e o **e-mail** que ela quer usar para entrar no painel.

### 2. Rodar o instalador

Rode você mesmo, na pasta do projeto:

```
pnpm instalar --dominio=<domínio> --ref=<URL ou ref do projeto> --email=<e-mail>
```

O instalador tem 7 passos: conferir Node e pnpm, escolher o domínio, preparar o banco (Supabase), entrar na Cloudflare, criar as tabelas e publicar o motor e o painel, criar o acesso ao painel e conferir se está tudo no ar.

- Ele continua de onde parou e guarda as respostas: depois da primeira vez, **basta rodar `pnpm instalar`** de novo, sem opções, quantas vezes precisar.
- Código de saída `0`: terminou. Código `2`: parou com uma explicação. A última mensagem (começa com `!`) diz **o que falta**. Explique isso para a pessoa com palavras simples, espere ela fazer e rode de novo. Código `1`: erro inesperado; leia a mensagem, explique e não insista às cegas.
- **Login do Supabase.** Na primeira vez o instalador para com "Falta entrar na sua conta do Supabase neste computador." e mostra um comando (`npx -y supabase@... login`). Esse passo é a própria pessoa que faz, em um terminal dela. Guie assim: abrir um terminal na pasta do projeto (no editor: menu Terminal > Novo terminal), colar o comando que o instalador mostrou, apertar Enter, apertar Enter de novo para abrir o navegador, entrar na conta, copiar o código que aparece na página, colar **no terminal** e apertar Enter. Deve aparecer "You are now logged in". Esse código é para o terminal: ela **não** cola no chat. Depois, rode `pnpm instalar` de novo.
- Se o login pelo terminal não der certo de jeito nenhum, existe a alternativa: a pessoa cria um token em supabase.com/dashboard/account/tokens e escreve no `.env.local`, na linha `SUPABASE_ACCESS_TOKEN` (logo depois do `=`, sem espaços), salva e avisa. Nunca no chat. **Na primeira instalação o `.env.local` ainda não existe nesse ponto** (o instalador só cria o arquivo depois do login). Antes de a pessoa escrever o token, crie você o arquivo copiando o modelo, que só tem os nomes das linhas e nenhum valor: `cp .env.example .env.local` (no Windows: `copy .env.example .env.local`). Se o `.env.local` já existe, não copie por cima.
- **Login da Cloudflare.** Abre uma janela do navegador: avise **antes** de rodar que ela deve entrar e clicar em **"Allow"** em até 2 minutos. Rode esse comando com tempo limite longo (5 minutos ou mais). O instalador tenta até 3 vezes; se o tempo acabar, rode de novo.
- Se o instalador disser que o domínio não está na conta ou ainda não está ativo, volte ao passo 1.
- **Endereço que já existe.** Antes de publicar, o instalador confere se `t.<domínio>`, `painel.<domínio>` e `teste.<domínio>` estão livres. Se algum já existe na internet (ou se ele não conseguiu conferir), ele para com uma mensagem que começa com "Antes de publicar, preciso da sua confirmação sobre este endereço" (ou "estes N endereços") e lista todos de uma vez. Não insista: descubra com a pessoa para que cada endereço da lista serve. Esses três nomes são fixos, então as saídas são: liberar o nome (se ele não é usado por outra coisa), instalar em outro domínio, ou confirmar a troca com `pnpm instalar --trocar`. Com `--trocar`, o que funcionava nesses endereços para de funcionar (a confirmação vale para todos os da lista): só use depois de a pessoa dizer que pode. Um registro "coringa" (`*`) no DNS do domínio também causa essa parada.
- Só se o instalador pedir a senha do banco: a pessoa escreve no `.env.local`, na linha `SUPABASE_DB_PASSWORD`, salva e avisa.
- No último passo, a Cloudflare pode levar alguns minutos para ativar o cadeado (https) dos endereços novos. O instalador espera sozinho; se ele desistir, espere uns minutos e rode `pnpm conferir`.
- Para ver tudo sem fazer nada de verdade: `pnpm instalar --simular`.

Quando aparecer a caixa **"Pronto! O seu traqueamento está no ar."**, rode `pnpm conferir`. Ele abre os endereços e faz uma leitura no banco de dados. Só siga se a resposta for "Tudo no ar: o motor e o painel estão respondendo. O banco de dados também." Mostre o endereço do painel e diga que a senha está no `.env.local`, na linha `PAINEL_SENHA` (ela abre o arquivo e copia; você não lê). Se a caixa disser "Senha: a que esse usuário já tinha", é porque já existia um usuário com esse e-mail no Supabase e o instalador não trocou a senha dele: se a pessoa não sabe essa senha, ela mesma roda `pnpm senha` em um terminal dela e escolhe uma nova (a senha não aparece na tela).

### 3. Guardar a cópia das chaves

Antes de seguir, peça para a pessoa **copiar os arquivos `.env.local` e `.instalacao.json` para um lugar seguro** (gerenciador de senhas ou pen drive). É o mesmo pedido da caixa final do instalador. Explique em duas frases: no primeiro está a chave que protege os dados pessoais guardados (`PII_KEY`); se ele se perder, esses dados não podem mais ser lidos. O segundo não tem segredo: ele diz ao instalador que a instalação já existe, e sem ele o `pnpm atualizar` não roda. Com os dois, dá para atualizar o sistema ou trocar de computador sem refazer nada.

### 4. Primeiros passos no painel

Você não enxerga o painel. Peça para a pessoa dizer o que apareceu na tela antes de cada passo. Use os nomes exatos dos botões (se tiver dúvida, leia `apps/panel/src/views.ts`).

1. **Entrar.** Abrir `https://painel.<domínio>`, digitar o e-mail e a senha e clicar em "Entrar".

2. **Cadastrar o cliente.** O cliente é o site que vai ser medido (pode ser o próprio site dela). Clicar em "Novo cliente" e preencher:
   - "Nome do cliente"
   - "Site do cliente": só o domínio. O site pode estar em qualquer lugar: o padrão é o **endereço automático**, que funciona sem mexer em DNS e sem comando (no Safari a medição pode durar menos). Não mexa em "Configuração avançada". O modo **Completo** (endereço `t.<site>`, melhor precisão) é opcional e fica para depois: o `prompts/02-cadastrar-um-cliente.md` explica, e ele usa o comando `pnpm dominio`
   - Em "Como cadastrar", escolher "Cadastrar manualmente". (A outra opção, "Configurar com IA: ler o site e sugerir tudo", só fica liberada com a chave de IA salva em "Configurações gerais": veja o `prompts/06-configurar-com-ia.md`.)
   - Os campos da Meta são opcionais: se ela não usa Meta, deixa os três em branco e cadastra o Google em "Plataformas". Se usa:
   - "ID do Pixel": no Gerenciador de Eventos da Meta, é o número do conjunto de dados (Pixel)
   - "Token da API de Conversões": no Gerenciador de Eventos > conjunto de dados > Configurações > API de Conversões > Gerar token de acesso. Ela cola **no painel**, nunca no chat
   - "Código de teste (opcional)": na aba "Testar eventos" do Gerenciador de Eventos (começa com TEST). Com Pixel, peça para preencher agora: sem ele, a página de teste do painel não abre. Avise antes: com o código, os eventos de teste aparecem em "Testar eventos", mas continuam contando na Meta. Para testar sem misturar com campanhas, use um Pixel só de teste: a pessoa cria um conjunto de dados novo no Gerenciador de Eventos, só para testes, cadastra o cliente com ele e, depois dos testes, troca pelo Pixel de verdade em "Plataformas" > "Editar" (ID do Pixel e token novos)

   Depois, "Criar e publicar". Deve aparecer "Cliente criado e publicado. Agora cole a linha abaixo no site do cliente."

3. **Cadastrar as plataformas.** Abrir "Plataformas" e, se cadastrou o Pixel, clicar em "Testar conexão" no cartão da Meta: o certo é "Conexão OK: a Meta aceitou N eventos" (ou "Token aceito pela Meta", se o site ainda não mandou nenhum evento). Se ela usa GA4, Google Ads ou OpenAI Ads: "+ Adicionar plataforma". No Google Ads, depois de salvar a conta, "+ Adicionar conversão" (nome e rótulo) para cada conversão. O roteiro completo está em `prompts/02-cadastrar-um-cliente.md`.

4. **Instalar a linha do script.** Abrir "Instalação", clicar em "Copiar linha" e colar a linha antes do `</head>` de **todas** as páginas do site (ou no campo de "scripts do cabeçalho" do construtor do site). No endereço automático a tela mostra "Nada a configurar no DNS: cole a linha e pronto." Só no modo Completo, em outro domínio que não o da instalação, a tela pede o comando `pnpm dominio t.<site>`: rode antes de colar a linha no site. Siga o `prompts/03-instalar-o-script-no-site.md`. Confira você mesmo, baixando a página com `curl`, que a linha aparece **uma vez só**. Se o site já tem Pixel da Meta, GA4 ou Google Tag Manager, avise que vai contar em dobro e siga o `prompts/07-migrar-do-gtm-ou-stape.md`: as tags antigas são **pausadas**, nunca apagadas.

5. **Testar.** Em "Instalação", passo "2. Teste", clicar em "Testar agora". Abre a página de teste em outra aba: preencher e enviar o formulário. Voltar ao painel: o Sinal (as bolinhas no topo) e "Acompanhamento" > "Últimos eventos" devem mostrar a Visita e o Lead. Na Meta, conferir em Gerenciador de Eventos > Testar eventos. Esse Lead de teste é um evento de verdade: conta no GA4 e no Google Ads do cliente e, na Meta, como um Lead qualquer mesmo com o código de teste (por isso as plataformas só de teste, quando a conta já tem campanhas). Depois, abrir o site de verdade em uma aba anônima, sem bloqueador de anúncio, e conferir que a "Visita" aparece em "Últimos eventos".

6. **Compras (só se ela vende pela Hotmart ou pela Kiwify).** Abrir "Webhooks" e seguir o `prompts/08-webhooks-de-compra-e-crm.md`. O teste de compra usa o mesmo código de teste, por isso vem antes do próximo passo.

7. **Apagar o código de teste.** "Plataformas" > cartão da Meta > "Editar" > limpar "Código de teste" > "Salvar". Enquanto ele estiver salvo, tudo o que o servidor manda para a Meta sai marcado como teste e aparece em "Testar eventos" (e continua contando na Meta). O código é só para testes: a Meta pede para tirar dos envios de verdade. Se a pessoa testou com um Pixel só de teste, é aqui que ela troca pelo Pixel de verdade (ID do Pixel e token). Não encerre sem confirmar que foi apagado.

### 5. Para terminar

Faça um resumo curto do que ficou pronto e do que ficou pendente. Lembre a pessoa de:

- **guardar a cópia do `.env.local` e do `.instalacao.json`** (passo 3);
- **nunca colar chaves no chat**;
- usar os prompts da pasta `prompts/` para as próximas tarefas (criar eventos, segundo site, configurar com IA, conferir, atualizar e resolver problemas);
- ler o `docs/limites-e-avisos.md` antes de colocar um cliente de verdade: não há suporte, e cada pessoa cuida da própria instalação.
