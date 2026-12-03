import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Caminho do s.js construído (`pnpm run build`). Só para testes em ambiente node. */
export const BUNDLE = resolve(dirname(fileURLToPath(import.meta.url)), '../../../apps/edge/public/s.js');
