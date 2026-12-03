import type { ConditionLocation, EventDefinition } from '@tk/core';
import { locationOf, matchDefinition } from '@tk/core/conditions';
import { log } from './debug';

/** Esta página como o motor a vê (URL cortada em 2048): condições e exclusões decidem igual nos dois lados. */
export function here(): ConditionLocation {
  return locationOf(location.href);
}

/**
 * Escuta `submit` em fase de captura no `document` (antes dos manipuladores do site).
 * Só observa: nunca chama `preventDefault`, nunca interrompe o envio.
 */
export function attachFormTriggers(defs: EventDefinition[], onFire: (def: EventDefinition, form: HTMLFormElement) => void): void {
  const formDefs = defs.filter((d) => d.enabled !== false && d.trigger?.type === 'form_submit');
  if (formDefs.length === 0) return;
  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target;
      if (!(form instanceof HTMLFormElement)) return;
      for (const def of formDefs) {
        try {
          if (def.trigger.type !== 'form_submit') continue;
          if (form.matches(def.trigger.form_selector) && form.checkValidity() && matchDefinition(def, here())) {
            onFire(def, form);
          }
        } catch (e) {
          log('erro', e); // seletor inválido ou erro no disparo: ignora esta definição
        }
      }
    },
    true,
  );
}

type DataLayer = unknown[] & { push: (...items: unknown[]) => number };

/**
 * Gatilhos `datalayer_event`: lê os pushes que já estão no `dataLayer` e envolve o `push` (os futuros).
 * Sempre chama o `push` anterior primeiro (o GTM/gtag segue igual) e nunca deixa erro subir.
 * `onFire` recebe o valor de `event_id_key` do push (padrão `event_id`), se houver.
 */
export function attachDataLayer(defs: EventDefinition[], onFire: (def: EventDefinition, eventId: unknown) => void): void {
  const dlDefs = defs.filter((d) => d.enabled !== false && d.trigger?.type === 'datalayer_event');
  if (dlDefs.length === 0) return;
  const w = window as Window & { dataLayer?: DataLayer };
  const dl = (w.dataLayer = w.dataLayer || ([] as unknown as DataLayer));
  if (!Array.isArray(dl)) return;
  const handle = (item: unknown) => {
    try {
      if (!item || typeof item !== 'object') return;
      const name = (item as Record<string, unknown>).event;
      if (typeof name !== 'string') return;
      for (const def of dlDefs) {
        const t = def.trigger;
        if (t.type === 'datalayer_event' && t.event === name && matchDefinition(def, here())) {
          onFire(def, (item as Record<string, unknown>)[t.event_id_key || 'event_id']);
        }
      }
    } catch (e) {
      log('erro', e);
    }
  };
  for (const item of Array.from(dl)) handle(item);
  const original = dl.push;
  dl.push = function (this: unknown, ...items: unknown[]) {
    const r = original.apply(this, items);
    for (const item of items) handle(item);
    return r;
  };
}

/** Gatilhos `element_click`: um ouvinte delegado (fase de captura) que só observa o clique. Seletor inválido: ignora. */
export function attachElementClicks(defs: EventDefinition[], onFire: (def: EventDefinition) => void): void {
  const clickDefs = defs.filter((d) => d.enabled !== false && d.trigger?.type === 'element_click');
  if (clickDefs.length === 0) return;
  document.addEventListener(
    'click',
    (ev) => {
      const el = ev.target instanceof Element ? ev.target : null;
      if (!el) return;
      for (const def of clickDefs) {
        try {
          if (def.trigger.type === 'element_click' && el.closest(def.trigger.selector) && matchDefinition(def, here())) onFire(def);
        } catch (e) {
          log('erro', e); // seletor inválido: ignora esta definição
        }
      }
    },
    true,
  );
}
