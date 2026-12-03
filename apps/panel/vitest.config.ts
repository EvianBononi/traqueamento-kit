import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
      // O Worker tk-motor não roda nos testes: o binding MOTOR vira um stub (os testes injetam o motor falso).
      miniflare: { serviceBindings: { MOTOR: () => new Response('motor indisponível nos testes', { status: 503 }) } },
    }),
  ],
});
