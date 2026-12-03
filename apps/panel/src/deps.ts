import type { CheckResult, ClientPlatform, EventDefinition, EventSwitches, Mode, Platform, PlatformFields, PlatformKind, RegisterResult, Result, SeedInput } from '@tk/admin';
import type { EventStatus } from './status';
import type { AiPort } from './ia';
import type { TeamPort } from './equipe';

export type Env = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_KEY: string;
  /** Hostname do motor (destino do CNAME). */
  MOTOR_HOST: string;
  /** Service Binding para o Worker do motor (tk-motor). Ausente no ambiente local: usa https://MOTOR_HOST. */
  MOTOR?: Fetcher;
  /** Origem do painel (ex.: https://painel.seudominio.com.br): comparada com o Origin dos POST. */
  PANEL_ORIGIN: string;
  /** Host da página de teste pública (ex.: teste.seudominio.com.br). */
  TEST_HOST: string;
  ASSETS: Fetcher;
};

export type Session = { userId: string; email: string; accessToken: string; refreshToken: string };
export type User = { id: string; email: string };

/** Autenticação (Supabase Auth) e verificação de membro do painel. */
export interface AuthPort {
  /** null = e-mail ou senha incorretos. */
  signIn(email: string, password: string): Promise<Session | null>;
  /** null = token inválido ou expirado. */
  getUser(accessToken: string): Promise<User | null>;
  /** null = refresh token inválido. */
  refresh(refreshToken: string): Promise<Session | null>;
  isMember(userId: string): Promise<boolean>;
  /** Encerra a sessão no Supabase em todos os dispositivos (melhor esforço). */
  signOut(accessToken: string): Promise<void>;
}

export type ClientSummary = {
  id: string;
  name: string;
  hostname: string | null;
  mode: Mode | null;
  pixelId: string | null;
  publishedVersion: number | null;
};

/** Um site do cliente (linha de client_hostnames). */
export type ClientSite = {
  hostname: string;
  mode: Mode | null;
  allowedOrigins: string[];
  /** Troca de endereço pendente: esta linha é o endereço novo do site cujo endereço é `replaces`. */
  replaces?: string | null;
};

export type ClientDetail = ClientSummary & {
  /** Origens do site principal (o mais antigo); `hostname` e `mode` também são do principal. */
  allowedOrigins: string[];
  /** Todos os sites, o principal primeiro. Ausente = só o principal (hostname/mode/allowedOrigins). */
  sites?: ClientSite[];
  /** Ex.: "EAA…1234" (do primeiro pixel da Meta). O token em si nunca sai do Vault. */
  tokenHint: string | null;
  /**
   * Código de teste, só quando TODOS os pixels da Meta têm um (senão um evento de teste iria para
   * algum pixel sem a marca de teste). É o que libera a página de teste e o "Simular compra".
   */
  testEventCode: string | null;
  /** Algum pixel da Meta está com código de teste (aviso: os eventos aparecem em Testar eventos e continuam contando na Meta). */
  testCodeActive: boolean;
  leadFormSelector: string;
  leadPageContains: string;
  /** GA4 cadastrado (o segredo fica no Vault; aqui só a dica "…abcd"). */
  ga4: { measurementId: string; secretHint: string | null } | null;
  /** Primeira conta do Google Ads cadastrada. */
  googleAds: { conversionId: string } | null;
  /** Todas as plataformas (cartões da tela Plataformas), na ordem de criação. */
  platforms: ClientPlatform[];
  /** Token da URL dos webhooks (/w/hotmart/<token>, /w/kiwify/<token>, /w/ghl/<token>). */
  webhookToken: string | null;
  /** Interruptores de Lead e WhatsApp da config publicada (PageView fica sempre ligado). */
  events: EventSwitches;
  /** Eventos da config publicada (tela Eventos), com a Visita primeiro. */
  eventList: EventDefinition[];
  /** A versão publicada não passa no esquema: a tela Eventos mostra o erro e não deixa salvar. */
  configInvalid?: boolean;
};

/**
 * Evento recebido. `status` resume todas as entregas (para o Sinal);
 * `meta` e `ga4` são por destino ('none' = sem entrega para ele). `source`: 'web' ou 'webhook:<plataforma>'.
 */
export type RecentEvent = {
  time: string;
  name: string;
  status: EventStatus;
  source?: string;
  meta?: EventStatus;
  ga4?: EventStatus;
  /** Entregas da Meta (uma por pixel): total e quantas falharam. */
  metaCount?: { total: number; failed: number };
  /** Página do evento (payload.page_url) e plataformas disparadas no navegador (payload.browser_fired). */
  page?: string;
  fired?: string[];
};

/** Clientes (ordem do nome) e o último evento de cada um (ausente = nenhum evento). */
export type NavData = { clients: ClientSummary[]; last: Map<string, RecentEvent> };

/** Leituras do painel (service_role, no servidor). */
export interface DataPort {
  /** Tela Acompanhamento: JSON cru da tk_panel_summary (período [from, to)); lido em acompanhamento.ts. */
  panelSummary?(clientId: string, from: string, to: string): Promise<unknown>;
  /** "Reenviar": entregas que falharam desde `since` (cliente + destino) voltam para a fila; devolve quantas. */
  retryDeliveries?(clientId: string, destinationId: string, since: string): Promise<number>;
  listClients(): Promise<ClientSummary[]>;
  getClient(id: string): Promise<ClientDetail | null>;
  /** Últimos eventos do cliente (mais novo primeiro) com o status da entrega. */
  recentEvents(clientId: string, limit?: number): Promise<RecentEvent[]>;
  /** Último evento de cada cliente (para o ponto de status da barra lateral). Ausente = nenhum evento. */
  lastEvents(clientIds: string[]): Promise<Map<string, RecentEvent>>;
  /** Barra lateral e lista: clientes + último evento de cada um, numa só ida ao banco (tk_panel_nav). */
  panelNav(): Promise<NavData>;
  hostnameTaken(hostname: string): Promise<boolean>;
  slugTaken(slug: string): Promise<boolean>;
}

/** Escritas, sempre pelas regras de @tk/admin com o cliente service_role. */
export interface AdminPort {
  registerClient(input: SeedInput): Promise<RegisterResult>;
  /**
   * Publica uma versão nova a partir da mais nova, mantendo os eventos (só acerta os destinos com as
   * plataformas ativas; `renames` = conversões do Google Ads que mudaram de "AW-…/rótulo").
   */
  republish(input: { clientId: string; renames?: Array<[string, string]> | undefined }): Promise<Result<{ version: number }>>;
  /** Tela Eventos: cada ação publica uma versão nova. `originalKey` null = evento novo. */
  saveEvent(input: { clientId: string; originalKey: string | null; event: EventDefinition }): Promise<Result<{ version: number; key: string }>>;
  setEventEnabled(input: { clientId: string; key: string; enabled: boolean }): Promise<Result<{ version: number }>>;
  deleteEvent(input: { clientId: string; key: string }): Promise<Result<{ version: number }>>;
  /** Plataformas: sempre pelo par (cliente, id do destino). Segredos só vão ao cofre (RPC). */
  createPlatform(input: { clientId: string; kind: PlatformKind; label: string; fields: PlatformFields }): Promise<Result<{ id: string }>>;
  updatePlatform(input: { clientId: string; id: string; label: string; fields: PlatformFields }): Promise<Result<{ kind: PlatformKind; renames: Array<[string, string]> }>>;
  removePlatform(clientId: string, id: string): Promise<Result<{ kind: PlatformKind }>>;
  saveConversion(input: { clientId: string; destinationId: string; conversionId?: string | undefined; name: string; label: string }): Promise<Result<{ renames: Array<[string, string]> }>>;
  removeConversion(input: { clientId: string; destinationId: string; conversionId: string }): Promise<Result>;
  /** "Testar conexão" de um cartão (Meta ou GA4) com o que está salvo (lê o segredo do Vault no servidor). */
  checkPlatform(clientId: string, id: string): Promise<CheckResult>;
  /** Compra de teste no webhook do cliente (X-TK-Test: 1). */
  simulatePurchase(input: { platform: Platform; webhookToken: string; email: string }): Promise<CheckResult>;
  /** Lead de teste no webhook do GoHighLevel do cliente (X-TK-Test: 1). */
  simulateGhlLead(input: { webhookToken: string; email: string }): Promise<CheckResult>;
  deleteClient(clientId: string): Promise<Result>;
  /** Sites do cliente (Instalação): hostname único entre todos os clientes; o principal não sai. */
  addSite(input: { clientId: string; hostname: string; mode: Mode; allowedOrigins: string[] }): Promise<Result>;
  removeSite(clientId: string, hostname: string): Promise<Result>;
  /** Trocar endereço: cria o novo (mesmas origens, ligado ao antigo `from`); cancelar apaga o novo; concluir apaga o antigo. */
  startSwap(input: { clientId: string; from: string; hostname: string; mode: Mode }): Promise<Result>;
  cancelSwap(clientId: string, from: string): Promise<Result>;
  finishSwap(clientId: string, from: string): Promise<Result>;
}

/**
 * `ai`: "Configurar com IA" e a chave de IA (ia.ts). Ausente = telas da IA indisponíveis.
 * `team`: Minha senha e Equipe (equipe.ts). Ausente = esses blocos não aparecem em Configurações gerais.
 */
export type Deps = { auth: AuthPort; data: DataPort; admin: AdminPort; motorHost: string; ai?: AiPort; team?: TeamPort };
