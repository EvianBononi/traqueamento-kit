import { createApp } from './app';
import { createDeps } from './supabase';

/** Painel de traqueamento (Cloudflare Worker): cadastro e gestão dos clientes. */
export default createApp(createDeps);
