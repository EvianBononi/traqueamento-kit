/**
 * Equipe e senha (Configurações gerais): tudo no servidor, com a service key (API admin do Supabase
 * Auth) e a tabela app_members. Senhas nunca são guardadas, registradas ou devolvidas; os erros do
 * Supabase viram códigos fixos (a mensagem original pode conter dados).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type Member = { userId: string; email: string };
export type AddMemberResult = 'criado' | 'ja-existia' | 'ja-membro' | 'senha-fraca' | 'falhou';
export type RemoveMemberResult = 'ok' | 'nao-membro' | 'ultimo' | 'falhou';
export type SetPasswordResult = 'ok' | 'senha-fraca' | 'mesma' | 'falhou';

export interface TeamPort {
  /** Membros com o e-mail do Auth, em ordem de e-mail. */
  listMembers(): Promise<Member[]>;
  /** Confere a senha (login no Supabase Auth); a sessão aberta para conferir é encerrada na hora. */
  checkPassword(email: string, password: string): Promise<boolean>;
  /** Troca a senha e encerra as outras sessões do usuário (mantém a sessão `keepAccessToken`). */
  setPassword(userId: string, password: string, keepAccessToken: string): Promise<SetPasswordResult>;
  /** Cria a conta (e-mail já confirmado) e a torna membro; se o e-mail já existe, só a torna membro. */
  addMember(email: string, password: string): Promise<AddMemberResult>;
  /** Tira de app_members; nunca deixa a tabela vazia. */
  removeMember(userId: string): Promise<RemoveMemberResult>;
}

type Row = Record<string, unknown>;
type AuthError = { code?: string | undefined; status?: number | undefined; message?: string } | null;

const PER_PAGE = 1000;
const MAX_PAGES = 20;

const isWeak = (e: AuthError) => e?.code === 'weak_password';
const isTaken = (e: AuthError) => e?.code === 'email_exists' || e?.code === 'user_already_exists' || (e?.status === 422 && /already/i.test(e.message ?? ''));

export function createTeamPort(service: SupabaseClient, anon: () => SupabaseClient): TeamPort {
  const memberIds = async (): Promise<string[] | null> => {
    const { data, error } = await service.from('app_members').select('user_id');
    return error ? null : ((data ?? []) as Row[]).map((r) => String(r.user_id));
  };

  /** Usuário do Auth pelo e-mail (a API admin não busca por e-mail: percorre as páginas). */
  const findByEmail = async (email: string): Promise<string | null> => {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { data, error } = await service.auth.admin.listUsers({ page, perPage: PER_PAGE });
      if (error) return null;
      const hit = data.users.find((u) => (u.email ?? '').toLowerCase() === email);
      if (hit) return hit.id;
      if (data.users.length < PER_PAGE) return null;
    }
    return null;
  };

  return {
    async listMembers() {
      const [ids, page] = await Promise.all([memberIds(), service.auth.admin.listUsers({ page: 1, perPage: PER_PAGE })]);
      if (!ids) throw new Error('db_failed');
      const known = new Map((page.error ? [] : page.data.users).map((u) => [u.id, u.email ?? '']));
      const out = await Promise.all(
        ids.map(async (id): Promise<Member> => {
          const email = known.get(id);
          if (email !== undefined) return { userId: id, email };
          const r = await service.auth.admin.getUserById(id);
          return { userId: id, email: r.error ? '' : (r.data.user?.email ?? '') };
        }),
      );
      return out.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
    },

    async checkPassword(email, password) {
      try {
        const { data, error } = await anon().auth.signInWithPassword({ email, password });
        if (error || !data.session) return false;
        try {
          await service.auth.admin.signOut(data.session.access_token, 'local');
        } catch {
          // melhor esforço: a sessão de conferência expira sozinha
        }
        return true;
      } catch {
        return false;
      }
    },

    async setPassword(userId, password, keepAccessToken) {
      const { error } = await service.auth.admin.updateUserById(userId, { password });
      if (error) return isWeak(error) ? 'senha-fraca' : error.code === 'same_password' ? 'mesma' : 'falhou';
      try {
        await service.auth.admin.signOut(keepAccessToken, 'others');
      } catch {
        // melhor esforço: a senha já foi trocada
      }
      return 'ok';
    },

    async addMember(email, password) {
      const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
      let userId: string;
      let existed = false;
      if (!created.error && created.data.user) {
        userId = created.data.user.id;
      } else if (isWeak(created.error)) {
        return 'senha-fraca';
      } else if (isTaken(created.error)) {
        const found = await findByEmail(email);
        if (!found) return 'falhou';
        userId = found;
        existed = true;
      } else {
        return 'falhou';
      }
      if (existed) {
        const ids = await memberIds();
        if (!ids) return 'falhou';
        if (ids.includes(userId)) return 'ja-membro';
      }
      const { error } = await service.from('app_members').upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });
      if (error) {
        // Conta criada agora sem virar membro: desfaz (a próxima tentativa cria de novo com a senha digitada).
        if (!existed) await service.auth.admin.deleteUser(userId).catch(() => undefined);
        return 'falhou';
      }
      return existed ? 'ja-existia' : 'criado';
    },

    async removeMember(userId) {
      const ids = await memberIds();
      if (!ids) return 'falhou';
      if (!ids.includes(userId)) return 'nao-membro';
      if (ids.length <= 1) return 'ultimo';
      const del = await service.from('app_members').delete().eq('user_id', userId).select('user_id');
      if (del.error) return 'falhou';
      if ((del.data ?? []).length === 0) return 'nao-membro';
      // Duas remoções ao mesmo tempo podem esvaziar a tabela: devolve este membro.
      const left = await memberIds();
      if (left && left.length === 0) {
        await service.from('app_members').upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });
        return 'ultimo';
      }
      return 'ok';
    },
  };
}
