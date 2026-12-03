export type Env = {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
  /** base64, 32 bytes */
  PII_KEY: string;
  ASSETS: Fetcher;
  /** Endereço do próprio motor (ex.: t.motor.test). Nele, `?c=<chave>` resolve o site pelo endereço automático. */
  MOTOR_HOST?: string;
};
