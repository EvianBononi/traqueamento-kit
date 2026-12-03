export type Env = {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
  /** base64, 32 bytes */
  PII_KEY: string;
  ASSETS: Fetcher;
};
