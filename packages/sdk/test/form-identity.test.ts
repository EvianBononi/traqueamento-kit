import { describe, expect, it } from 'vitest';
import { extractUser } from '../src/form-identity';

function form(html: string): HTMLFormElement {
  document.body.innerHTML = `<form>${html}</form>`;
  return document.querySelector('form') as HTMLFormElement;
}

describe('extractUser', () => {
  it('detects_fields_automatically', () => {
    const f = form(`
      <input name="nome_completo" value=" Ana Maria Souza ">
      <input name="E-mail" value="ana@x.com">
      <input name="celular" value="(11) 98765-4321">
      <input name="cidade" value="São Paulo">
      <select name="uf"><option value="SP" selected>SP</option></select>
      <input name="cep" value="01001-000">
      <input type="password" name="senha_email" value="segredo">
      <input type="hidden" name="form_name" value="Lançamento">
      <input type="checkbox" name="aceito_email" value="sim" checked>`);
    expect(extractUser(f)).toEqual({
      full_name: 'Ana Maria Souza',
      em: 'ana@x.com',
      ph: '(11) 98765-4321',
      ct: 'São Paulo',
      st: 'SP',
      zp: '01001-000',
    });
  });

  it('uses_input_types_and_name_variants', () => {
    const f = form(`
      <input type="email" name="campo1" value="a@b.com">
      <input type="tel" name="campo2" value="11987654321">
      <input name="first_name" value="Ana">
      <input name="sobrenome" value="Souza">
      <input name="state" value="RJ">
      <input name="zip" value="20000-000">`);
    expect(extractUser(f)).toEqual({ em: 'a@b.com', ph: '11987654321', fn: 'Ana', ln: 'Souza', st: 'RJ', zp: '20000-000' });
  });

  it('elementor_style_names', () => {
    const f = form(`
      <input name="form_fields[name]" value="Ana Souza">
      <input name="form_fields[email]" value="a@b.com">
      <input name="form_fields[whatsapp]" value="11987654321">
      <input name="form_fields[message]" value="oi">`);
    expect(extractUser(f)).toEqual({ full_name: 'Ana Souza', em: 'a@b.com', ph: '11987654321' });
  });

  it('ignores_empty_and_misleading_fields', () => {
    const f = form(`
      <input name="email" value="">
      <input name="username" value="ana123">
      <input name="nome_empresa" value="ACME">
      <input name="estado_civil" value="casada">
      <input name="ethnicity" value="x">
      <input name="capacity" value="10">
      <input name="statement" value="texto">
      <input name="email" value="segundo@x.com">`);
    expect(extractUser(f)).toEqual({ em: 'segundo@x.com' });
  });

  it('city_and_state_as_whole_words', () => {
    const f = form(`<input name="billing_city" value="Recife"><input name="form_fields[state]" value="PE">`);
    expect(extractUser(f)).toEqual({ ct: 'Recife', st: 'PE' });
  });

  it('explicit_field_map_wins', () => {
    const f = form(`
      <input name="email" value="auto@x.com">
      <input name="contato" value="mapeado@x.com">
      <input id="zap" name="campo_x" value="11911112222">`);
    expect(extractUser(f, { em: 'contato', ph: 'zap' })).toEqual({ em: 'mapeado@x.com', ph: '11911112222' });
  });

  it('caps_long_values', () => {
    const f = form(`<input name="email" value="${'a'.repeat(5000)}">`);
    expect(extractUser(f).em!.length).toBeLessThanOrEqual(256);
  });
});
