# Segurança: onde ficam as chaves e como não perder nada

Chave, token e senha são a mesma ideia: um texto secreto que dá acesso a uma conta. Quem tem a chave entra. Por isso elas têm lugar certo para ficar.

## Onde cada chave fica

| Chave | Onde fica | Quem coloca |
|---|---|---|
| Chaves do projeto do Supabase | Arquivo `.env.local`, na pasta do projeto, e cofre da Cloudflare (os "secrets" do motor e do painel) | O instalador, sozinho |
| Senha do banco e token do Supabase (opcionais) | Arquivo `.env.local` | Você, no arquivo, só se o instalador pedir. O normal é o login do Supabase bastar |
| `PII_KEY` (a chave que tranca os dados pessoais) | Arquivo `.env.local` e cofre da Cloudflare | O instalador cria sozinho |
| E-mail e senha do painel | Arquivo `.env.local` (linhas `PAINEL_EMAIL` e `PAINEL_SENHA`) | O instalador cria a senha sozinho |
| Lista de endereços do motor (linha `MOTOR_DOMINIOS`). Não é segredo | Arquivo `.env.local` | O instalador, sozinho. Cada `pnpm dominio` acrescenta um endereço |
| Token da API de Conversões da Meta | Cofre do banco (Supabase Vault) | Você, na tela **Plataformas** do painel |
| Chave secreta do GA4 | Cofre do banco | Você, na tela **Plataformas** |
| Chave de IA (Anthropic) | Cofre do banco | Você, na tela **Configurações gerais** |

Depois de salva no painel, a chave **não aparece mais inteira**: a tela mostra só o início e os 4 últimos caracteres. Para trocar, cole uma nova por cima.

IDs **não são segredo**: ID do Pixel, ID de métricas do GA4 (`G-...`), ID de conversão do Google Ads (`AW-...`) e rótulos de conversão aparecem no código de qualquer site. Esses você pode dizer no chat.

## Nunca no chat, nunca no GitHub

- **Nunca cole senha, token ou chave na conversa** com o Claude Code, o Codex ou qualquer outra IA. A IA deste projeto está instruída a não pedir. Se ela pedir, recuse e avise que a regra está no `CLAUDE.md` e no `AGENTS.md`.
- **Nunca mande o `.env.local` para ninguém** nem por print.
- O `.env.local` já está na lista de arquivos que o Git ignora. Se você publicar a sua cópia no GitHub, ele não vai junto. Antes de publicar qualquer coisa, rode `pnpm check:secrets`: o comando avisa se algum arquivo tem cara de segredo. Ele confere só os arquivos que o Git acompanha. Em uma pasta baixada em ZIP (sem Git) ele não tem o que conferir: avisa isso e termina com erro, em vez de dizer que está tudo certo.
- Se for mandar a pasta do projeto para alguém (em ZIP, por exemplo), tire antes o `.env.local` da cópia.
- Os endereços de webhook da tela **Webhooks** também são secretos: quem tem o endereço consegue mandar compras falsas. Cole só dentro da Hotmart, da Kiwify e do GoHighLevel.

Se uma chave vazar (foi colada no chat, apareceu em um print, foi para o GitHub):

1. **Meta**: gere um token novo no Gerenciador de Eventos e troque em **Plataformas** > **Editar**.
2. **GA4**: crie uma chave secreta nova no fluxo de dados e troque em **Plataformas** > **Editar**.
3. **Anthropic**: apague a chave no console da Anthropic, crie outra e cole em **Configurações gerais**.
4. **Chaves do Supabase** (as que ficam no `.env.local`): peça ajuda à IA com o prompt [`10-atualizar-e-resolver-problemas.md`](../prompts/10-atualizar-e-resolver-problemas.md), dizendo que o arquivo vazou. As chaves são trocadas no site do Supabase e o sistema é publicado de novo.

## Guarde uma cópia do `.env.local` e do `.instalacao.json`

Os e-mails e telefones dos visitantes ficam no banco **trancados** com a `PII_KEY`. Essa chave é criada na instalação e existe em dois lugares: no seu `.env.local` e no cofre da Cloudflare (de onde não dá para ler de volta).

**Se a `PII_KEY` se perder ou for trocada, os dados pessoais já guardados não poderão mais ser lidos.** O resto continua funcionando: os eventos vão para as plataformas embaralhados, sem depender dessa cópia.

O que fazer:

1. Logo depois de instalar, copie os arquivos `.env.local` e `.instalacao.json` para um lugar seguro: um gerenciador de senhas ou um pen drive guardado. É o mesmo pedido que o instalador faz na caixa final. O `.env.local` é o que não pode se perder, por causa da `PII_KEY`. O `.instalacao.json` não tem segredo, mas é ele que diz ao instalador que a instalação já existe: sem ele, o `pnpm atualizar` não roda.
2. Não deixe a única cópia na pasta de Downloads nem em uma pasta que você pode apagar.
3. **Para trocar de computador ou de pasta, copie os dois arquivos primeiro** e use `pnpm atualizar`. Se você rodar `pnpm instalar` em uma pasta nova sem o `.env.local`, o instalador percebe que já existe uma instalação, para e explica o que fazer. Ele só cria outra `PII_KEY` se você confirmar com a opção `--chave-nova`.
4. **Só use `--chave-nova` se o `.env.local` se perdeu de vez** e você aceita perder os dados pessoais já guardados: com a chave nova eles ficam ilegíveis para sempre.
5. Nunca troque a `PII_KEY` por outra "só para testar".

## Quem acessa o painel

- O painel pede **e-mail e senha**. Não existe tela de cadastro: só entra quem o instalador cadastrou ou quem foi adicionado em **Equipe** (veja abaixo).
- A senha que o instalador cria fica no `.env.local`, na linha `PAINEL_SENHA`. Guarde em um gerenciador de senhas. Para trocar a senha, entre no painel e vá em **Configurações gerais > Minha senha**: digite a senha atual e a nova duas vezes. Se você esqueceu a senha e não consegue entrar, rode `pnpm senha` em um terminal seu: ele pede a senha nova duas vezes, sem mostrar na tela, e não guarda essa senha em arquivo (a linha `PAINEL_SENHA` fica vazia). O comando usa as chaves do Supabase que estão no `.env.local`; sem esse arquivo ele avisa e para.
- Se já existia um usuário com o mesmo e-mail no seu projeto do Supabase, o instalador **não troca a senha dele**: avisa e segue. A troca só acontece em Minha senha, com o `pnpm senha` ou com a confirmação `pnpm instalar --trocar-senha` (nesse caso o instalador cria uma senha nova e guarda no `.env.local`).
- Os logins da Cloudflare e do Supabase feitos na instalação ficam salvos no computador. Não instale em computador emprestado.
- Quem entra no painel vê **todos os clientes** e pode trocar chaves e excluir clientes. Não compartilhe o login com o cliente final. Se ele quiser ver os números, mostre a tela ou mande um print do **Acompanhamento**.
- Sempre clique em **Sair** em computador que não é seu.

### Equipe

- Em **Configurações gerais > Equipe** você vê quem tem acesso ao painel, adiciona um membro (e-mail e uma senha inicial) e remove quem não deve mais entrar. O painel não deixa você remover a si mesmo nem o último membro.
- **Todo membro vê e edita todos os clientes**, como você. Adicione só quem trabalha com você, nunca o cliente final.
- Passe a senha inicial para a pessoa por um canal seguro (um gerenciador de senhas compartilhado, por exemplo), nunca em grupo ou e-mail aberto. Depois ela troca em **Minha senha**.

## O que o sistema já faz por você

- A chave mais poderosa do banco só existe no servidor. Ela nunca vai para o navegador nem para o script do site.
- O banco só responde a quem está cadastrado como membro do painel.
- E-mail e telefone saem para as plataformas embaralhados (hash SHA-256), como a Meta e o Google pedem.
- As mensagens de erro e os registros não mostram chaves.

## Em caso de dúvida

Abra o Claude Code ou o Codex na pasta do projeto e pergunte. As regras de segurança que a IA segue estão no [`CLAUDE.md`](../CLAUDE.md) e no [`AGENTS.md`](../AGENTS.md).
