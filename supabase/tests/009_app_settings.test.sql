begin;
select plan(17);

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a9');
insert into public.app_members (user_id) values ('00000000-0000-0000-0000-0000000000a9');

-- Permissões
set local role anon;
select throws_ok($$select public.tk_get_app_secret('ai_key')$$, '42501', null, 'anon não lê segredo');
select throws_ok($$select public.tk_set_app_secret('ai_key', 'x')$$, '42501', null, 'anon não grava segredo');
select is((select count(*) from public.app_settings), 0::bigint, 'anon não vê app_settings');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
select throws_ok($$select public.tk_get_app_secret('ai_key')$$, '42501', null, 'membro não lê segredo');
select throws_ok($$select public.tk_set_app_secret('ai_key', 'x')$$, '42501', null, 'membro não grava segredo');

-- Gravar e ler
set local role service_role;
select lives_ok($$select public.tk_set_app_secret('ai_key', 'chave-1')$$, 'service_role grava segredo');
select is(public.tk_get_app_secret('ai_key'), 'chave-1', 'service_role lê o segredo gravado');
select is(public.tk_get_app_secret('nao_existe'), null, 'nome sem segredo devolve null');

reset role;
select secret_id as first_id from public.app_settings where name = 'ai_key' \gset
select isnt(:'first_id'::text, null::text, 'app_settings guarda o secret_id');

-- Atualizar sem duplicar
set local role service_role;
select public.tk_set_app_secret('ai_key', 'chave-2');
select is(public.tk_get_app_secret('ai_key'), 'chave-2', 'regravar atualiza o segredo');
reset role;
select is((select secret_id::text from public.app_settings where name = 'ai_key'), :'first_id', 'secret_id não muda');
select is((select count(*) from vault.secrets where name = 'tk_app_ai_key'), 1::bigint, 'um único segredo no Vault');

-- Nome inválido
set local role service_role;
select throws_ok($$select public.tk_set_app_secret('AI-KEY', 'x')$$, '22023', null, 'nome com maiúscula/hífen recusado');
select throws_ok($$select public.tk_set_app_secret('a_nome_muito_grande_com_mais_de_quarenta_c', 'x')$$, '22023', null, 'nome com mais de 40 recusado');
select throws_ok($$select public.tk_get_app_secret('../dest')$$, '22023', null, 'leitura com nome inválido recusada');

-- Membro vê e edita a parte pública (RLS), sem segredo
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}';
update public.app_settings set public = '{"hint":"sk-…abcd","provider":"anthropic"}' where name = 'ai_key';
select is((select public->>'provider' from public.app_settings where name = 'ai_key'), 'anthropic', 'membro edita a parte pública');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}';
select is((select count(*) from public.app_settings), 0::bigint, 'quem não é membro não vê app_settings');

select * from finish();
rollback;
