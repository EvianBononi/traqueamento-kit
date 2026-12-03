/** `?tk_debug=1` na URL liga os registros no console; sem isso o script fica em silêncio total. */
let enabled = false;
try {
  enabled = /[?&]tk_debug=1(&|$)/.test(location.search);
} catch {
  // sem `location`: segue em silêncio
}

export function log(...args: unknown[]): void {
  if (!enabled) return;
  try {
    console.info('[tk]', ...args);
  } catch {
    // console indisponível
  }
}

/** Executa `fn` sem deixar nenhum erro subir para a página. */
export function safe<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R | undefined {
  return (...args: A) => {
    try {
      return fn(...args);
    } catch (e) {
      log('erro', e);
      return undefined;
    }
  };
}
