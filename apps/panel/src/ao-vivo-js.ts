/**
 * JS mínimo do "ao vivo" das telas do cliente, servido de /ao-vivo.js (script-src 'self'; sem framework).
 * Sem JS nada muda: "Atualizar" é um link para a própria página e o interruptor fica escondido.
 * Com JS: busca a MESMA URL (com ?p= e ?e=) com o cookie da sessão e troca só os blocos marcados com
 * `data-ao-vivo` (o Sinal e o conteúdo do Acompanhamento), sem recarregar nem perder a rolagem.
 * Sozinho a cada 15 s com a aba visível (pausa escondida). No máximo 1 pedido a cada 15 s por aba, contando
 * o botão. Não troca enquanto há um <details> aberto ou um campo em foco dentro de um bloco.
 * Resposta diferente de 200 (sessão expirou, redirecionou): para e pede para recarregar.
 */
export const AO_VIVO_JS_PATH = '/ao-vivo.js';

export const AO_VIVO_JS = `(function () {
  var bar = document.querySelector('[data-ao-vivo-barra]');
  if (!bar || !window.fetch || !window.DOMParser) return;
  // Página com erro de formulário (resposta de um envio): a URL não é uma tela para buscar de novo; o link segue valendo.
  if (document.querySelector('.banner.is-error, [aria-invalid="true"]')) return;
  var btn = bar.querySelector('[data-atualizar]');
  var hora = bar.querySelector('[data-hora]');
  var chave = bar.querySelector('[data-sozinho]');
  var box = chave && chave.querySelector('input');
  var erro = bar.querySelector('[data-erro]');
  var KEY = 'tk-ao-vivo';
  var PASSO = 15000;
  var ultimo = Date.now();
  var timer = null;
  var buscando = false;
  var parado = false;
  var fmt;
  try { fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', second: '2-digit' }); } catch (e) { fmt = null; }

  function ligado() { try { return localStorage.getItem(KEY) !== '0'; } catch (e) { return true; } }
  function guardar(v) { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {} }

  /** Alguém mexendo num bloco: <details> aberto ou campo em foco. */
  function ocupado() {
    var blocos = document.querySelectorAll('[data-ao-vivo]');
    var ativo = document.activeElement;
    for (var i = 0; i < blocos.length; i++) {
      if (blocos[i].querySelector('details[open]')) return true;
      if (ativo && blocos[i].contains(ativo) && /^(INPUT|TEXTAREA|SELECT)$/.test(ativo.tagName)) return true;
    }
    return false;
  }

  function falhou() {
    parado = true;
    clearTimeout(timer);
    if (hora) hora.hidden = true;
    if (chave) chave.hidden = true;
    if (erro) erro.hidden = false;
  }

  function trocar(doc) {
    var velhos = document.querySelectorAll('[data-ao-vivo]');
    var x = window.scrollX, y = window.scrollY;
    for (var i = 0; i < velhos.length; i++) {
      var nome = velhos[i].getAttribute('data-ao-vivo');
      var novo = doc.querySelector('[data-ao-vivo="' + nome + '"]');
      if (!novo) return false;
      // Bolinha "nova" só anima quando chegou um evento novo.
      var a = velhos[i].querySelector('.d-new'), b = novo.querySelector('.d-new');
      if (a && b && a.getAttribute('title') === b.getAttribute('title')) b.classList.remove('d-new');
      velhos[i].replaceWith(document.importNode(novo, true));
    }
    window.scrollTo(x, y);
    return true;
  }

  function buscar(manual) {
    if (parado || buscando) return;
    if (!manual && ocupado()) { agendar(); return; }
    buscando = true;
    ultimo = Date.now();
    fetch(location.pathname + location.search, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { Accept: 'text/html' } })
      .then(function (res) {
        if (res.status !== 200 || res.type === 'opaqueredirect') throw new Error('status');
        return res.text();
      })
      .then(function (txt) {
        buscando = false;
        if (!manual && ocupado()) { agendar(); return; }
        if (!trocar(new DOMParser().parseFromString(txt, 'text/html'))) { falhou(); return; }
        if (hora) hora.textContent = 'Atualizado às ' + (fmt ? fmt.format(new Date()) : new Date().toLocaleTimeString('pt-BR'));
        agendar();
      })
      .catch(function () { buscando = false; falhou(); });
  }

  /** Próximo pedido: nunca antes de 15 s do último. */
  function agendar(manual) {
    clearTimeout(timer);
    if (parado || document.hidden || (!manual && !(box && box.checked))) return;
    timer = setTimeout(function () { buscar(manual); }, Math.max(0, ultimo + PASSO - Date.now()));
  }

  if (chave && box) {
    box.checked = ligado();
    chave.hidden = false;
    box.addEventListener('change', function () { guardar(box.checked); agendar(); });
  }
  if (btn) {
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      if (parado) return;
      if (hora && !buscando) hora.textContent = 'Atualizando…';
      agendar(true);
    });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) clearTimeout(timer); else agendar();
  });
  agendar();
})();
`;
