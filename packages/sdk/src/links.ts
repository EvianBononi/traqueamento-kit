import type { EventDefinition } from '@tk/core';
import { matchDefinition } from '@tk/core/conditions';
import { log } from './debug';
import { here } from './triggers';

/** Algum trecho (não vazio) aparece no endereço, sem diferenciar maiúsculas. */
export function matchesLink(href: string, needles: readonly unknown[]): boolean {
  const h = href.toLowerCase();
  return needles.some((n) => typeof n === 'string' && n !== '' && h.includes(n.toLowerCase()));
}

function hrefOf(n: unknown): string | undefined {
  if (!(n instanceof Element)) return undefined;
  // <a>/<area>: endereço absoluto; outros elementos (SVG, [href] de botões de plugins): o atributo cru.
  const h = n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement ? n.href : n.getAttribute('href');
  return h || undefined;
}

/** Endereço do link do evento: o primeiro elemento com `href` do alvo para cima (atravessa shadow DOM aberto). */
export function linkHref(ev: Event): string | undefined {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  if (path.length) {
    for (const n of path) {
      const h = hrefOf(n);
      if (h) return h;
    }
    return undefined;
  }
  for (let n = ev.target instanceof Element ? ev.target : null; n; n = n.parentElement) {
    const h = hrefOf(n);
    if (h) return h;
  }
  return undefined;
}

/** Clique comum (inclui Ctrl/Cmd), clique do meio e Enter no link. Botão direito e outras teclas, não. */
function isActivation(ev: Event): boolean {
  if (ev.type === 'auxclick') return (ev as MouseEvent).button === 1;
  if (ev.type === 'keydown') return (ev as KeyboardEvent).key === 'Enter';
  return true;
}

/**
 * Um ouvinte delegado em fase de captura no `document` para os gatilhos `link_click` ligados.
 * Só observa: nunca chama `preventDefault` e nunca deixa erro subir (a página segue para o link).
 */
export function attachLinkTriggers(defs: EventDefinition[], onFire: (def: EventDefinition) => void): void {
  const linkDefs = defs.filter((d) => d.enabled !== false && d.trigger?.type === 'link_click');
  if (linkDefs.length === 0) return;
  const handle = (ev: Event) => {
    try {
      if (!isActivation(ev)) return;
      const href = linkHref(ev);
      if (!href) return;
      for (const def of linkDefs) {
        try {
          const t = def.trigger;
          if (t.type === 'link_click' && Array.isArray(t.url_contains) && matchesLink(href, t.url_contains) && matchDefinition(def, here())) {
            onFire(def);
          }
        } catch (e) {
          log('erro', e);
        }
      }
    } catch (e) {
      log('erro', e);
    }
  };
  for (const type of ['click', 'auxclick', 'keydown']) document.addEventListener(type, handle, true);
}
