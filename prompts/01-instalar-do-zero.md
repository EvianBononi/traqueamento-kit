# 01. Instalar do zero

**Quando usar:** é a primeira vez que você abre este projeto e ainda não tem o painel funcionando.

## O que você vai precisar ter em mãos

- Uma conta grátis na **Cloudflare**, com um **domínio seu** já adicionado e com status "Ativo". Se o domínio ainda não está na Cloudflare, saiba antes: levar o domínio para lá mexe com o site e o e-mail dele. A IA explica o cuidado a tomar antes de qualquer troca.
- Uma conta grátis no **Supabase**.
- Um editor de código (o VS Code, por exemplo) e o **Claude Code** ou o **Codex** instalado, aberto na pasta deste projeto. O [`README.md`](../README.md) diz onde baixar cada um.
- O **e-mail** que você quer usar para entrar no painel.
- Cerca de **uma hora** sem pressa.

Se ainda não tem as contas, tudo bem: a IA guia a criação, uma de cada vez.

## O prompt

O prompt de instalação é o arquivo [`COMECE-AQUI.md`](../COMECE-AQUI.md), na raiz do projeto.

1. Abra o arquivo `COMECE-AQUI.md`.
2. Copie **todo** o conteúdo.
3. Cole na conversa do Claude Code ou do Codex e envie.

Se preferir não copiar, cole só isto:

```text
Leia o arquivo COMECE-AQUI.md desta pasta e siga exatamente o que ele diz, do começo ao fim. Comece agora pelo primeiro passo.
```

## O que esperar

- A IA faz uma pergunta ou pede uma tarefa por vez. Você responde "feito" e ela segue.
- Você só **cria contas e faz os logins**. Os comandos são com ela. Em um único momento (o login do Supabase) você cola um comando em um terminal; ela explica como.
- Ela **nunca** vai pedir senha, token ou chave no chat. As chaves da instalação o instalador guarda sozinho no arquivo `.env.local`. Os tokens das plataformas você cola nas telas do painel.
- Se a instalação parar no meio, não tem problema: o instalador continua de onde parou.
- No fim, guarde uma cópia dos arquivos `.env.local` e `.instalacao.json` em um lugar seguro.

**Já instalou antes, em outra pasta ou em outro computador?** Não instale de novo. Copie para esta pasta o `.env.local` e o `.instalacao.json` da instalação antiga e use o [`10-atualizar-e-resolver-problemas.md`](10-atualizar-e-resolver-problemas.md). Sem o `.env.local` antigo, o instalador percebe a instalação anterior e para. Não aceite a opção `--chave-nova` que ele menciona, a não ser que o arquivo antigo tenha se perdido de vez: ela deixa ilegíveis os dados pessoais já guardados.

## Depois disso

Com o painel aberto, o próximo passo é o [`02-cadastrar-um-cliente.md`](02-cadastrar-um-cliente.md). O próprio `COMECE-AQUI.md` já leva você por ele.
