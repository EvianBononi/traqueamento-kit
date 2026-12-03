import type { Trigger, UserData } from '@tk/core';

export type FormUser = UserData & { full_name?: string };
type Key = keyof FormUser;
type FieldMap = NonNullable<Extract<Trigger, { type: 'form_submit' }>['field_map']>;
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Limite por valor (o motor rejeita o lote inteiro acima de 2048). */
const MAX_LEN = 256;
const SKIP_TYPES = /^(hidden|password|checkbox|radio|submit|button|reset|file|image)$/;

/** Ordem importa: o primeiro que casar define a chave do campo. `(^|[^a-z])x([^a-z]|$)` = palavra inteira. */
const RULES: [Key, RegExp, RegExp?][] = [
  ['em', /e-?mail/],
  ['ph', /phone|telefone|whatsapp|celular|fone/],
  ['fn', /first_?name|primeiro_?nome/],
  ['ln', /last_?name|sobrenome/],
  ['full_name', /(^|[^a-z])(full_?name|nome_?completo|nome|name)([^a-z]|$)/, /empresa|company/],
  ['ct', /(^|[^a-z])(cidade|city)([^a-z]|$)/],
  ['st', /(^|[^a-z])(estado|uf|state)([^a-z]|$)/, /civil/],
  ['zp', /(^|[^a-z])cep([^a-z]|$)|zip/],
];

function value(el: Field): string {
  return String(el.value ?? '').trim().slice(0, MAX_LEN);
}

function fields(form: HTMLFormElement): Field[] {
  return Array.from(form.elements).filter(
    (el): el is Field => el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement,
  );
}

function autoKey(el: Field): Key | undefined {
  if (el.type === 'email') return 'em';
  if (el.type === 'tel') return 'ph';
  const id = `${el.name} ${el.id}`.toLowerCase();
  for (const [key, re, not] of RULES) if (re.test(id) && !not?.test(id)) return key;
  return undefined;
}

/** Dados do usuário digitados no formulário: mapa explícito primeiro, depois detecção automática. */
export function extractUser(form: HTMLFormElement, map?: FieldMap): FormUser {
  const user: FormUser = {};
  const all = fields(form);
  for (const [key, name] of Object.entries(map ?? {}) as [Key, string][]) {
    const el = all.find((f) => f.name === name || f.id === name);
    const v = el ? value(el) : '';
    if (v) user[key] = v;
  }
  for (const el of all) {
    if (SKIP_TYPES.test(el.type)) continue;
    const key = autoKey(el);
    if (!key || user[key]) continue;
    const v = value(el);
    if (v) user[key] = v;
  }
  return user;
}
