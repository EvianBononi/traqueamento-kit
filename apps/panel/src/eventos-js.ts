/**
 * JS mínimo da tela Eventos, servido de /eventos.js (script-src 'self'; sem framework).
 * Sem JS a tela funciona igual: cada destino tem uma caixa de seleção "enviar".
 * Com JS: as caixas somem, o × tira a plataforma do evento, "+ Adicionar destino" traz de volta
 * "Testar este evento" mostra a linha de ajuda e a ajuda do "Disparar quando" mostra só a opção escolhida.
 * Os campos do gatilho já mudam só com CSS (:has).
 */
export const EVENTOS_JS_PATH = '/eventos.js';

export const EVENTOS_JS = `document.addEventListener('DOMContentLoaded', function () {
  var ed = document.getElementById('editor');
  if (!ed) return;
  ed.classList.add('js');
  var rows = Array.prototype.slice.call(ed.querySelectorAll('.dest[data-kind]'));
  var add = ed.querySelector('[data-add]');
  var menu = ed.querySelector('[data-menu]');
  function box(row) { return row.querySelector('input.dest-on'); }
  function sync() {
    var off = 0;
    rows.forEach(function (row) {
      var on = box(row).checked;
      row.hidden = !on;
      var opt = menu && menu.querySelector('[data-kind="' + row.getAttribute('data-kind') + '"]');
      if (opt) opt.hidden = on;
      if (!on) off++;
    });
    var none = menu && menu.querySelector('[data-none]');
    if (none) none.hidden = off > 0;
  }
  rows.forEach(function (row) {
    var x = row.querySelector('[data-remove]');
    if (!x) return;
    x.hidden = false;
    x.addEventListener('click', function () { box(row).checked = false; sync(); if (add && !add.hidden) add.focus(); });
  });
  if (add) add.hidden = false;
  if (add && menu) {
    add.addEventListener('click', function () { menu.hidden = !menu.hidden; add.setAttribute('aria-expanded', String(!menu.hidden)); });
    menu.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-kind]');
      if (!b) return;
      var row = ed.querySelector('.dest[data-kind="' + b.getAttribute('data-kind') + '"]');
      if (!row) return;
      box(row).checked = true;
      menu.hidden = true;
      add.setAttribute('aria-expanded', 'false');
      sync();
      var f = row.querySelector('select, input:not([type=checkbox]):not([type=hidden])');
      if (f) f.focus();
    });
  }
  sync();
  // Seletor: o próprio navegador diz se ele é válido (o servidor confere de novo ao salvar).
  function checkSelector(input) {
    var msg = '';
    var v = input.value.trim();
    if (v) { try { document.querySelector(v); } catch (e) { msg = 'Este seletor não é válido. Confira o # do id, o ponto da classe e os colchetes.'; } }
    var err = input.parentNode.querySelector('[data-js-err]');
    if (!err) { err = document.createElement('span'); err.className = 'err'; err.setAttribute('data-js-err', ''); input.insertAdjacentElement('afterend', err); }
    err.textContent = msg;
    err.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    return !msg;
  }
  var selectors = Array.prototype.slice.call(ed.querySelectorAll('input[data-selector]'));
  selectors.forEach(function (i) { i.addEventListener('change', function () { checkSelector(i); }); });
  ed.addEventListener('submit', function (e) {
    var bad = selectors.filter(function (i) { return i.offsetParent !== null && !checkSelector(i); });
    if (!bad.length) return;
    e.preventDefault();
    e.stopPropagation(); // o app.js não marca o formulário como enviado
    bad[0].focus();
  });
  // Ajuda do "Disparar quando": só a da opção escolhida (sem escolha, todas). Sem JS, todas aparecem.
  var trig = ed.querySelector('#ev-trigger');
  var help = ed.querySelector('[data-trigger-help]');
  function syncHelp() {
    if (!trig || !help) return;
    var v = trig.value;
    Array.prototype.forEach.call(help.querySelectorAll('li[data-for]'), function (li) { li.hidden = !!v && li.getAttribute('data-for') !== v; });
    var tit = help.querySelector('.gatilho-tit');
    if (tit) tit.hidden = !!v;
    help.classList.toggle('uma', !!v);
  }
  if (trig) trig.addEventListener('change', syncHelp);
  syncHelp();
  var test = ed.querySelector('[data-test-event]');
  var hint = ed.querySelector('[data-test-hint]');
  if (test && hint) test.addEventListener('click', function () { hint.hidden = false; });
});
`;
