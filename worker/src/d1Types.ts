export interface D1ResultMeta {
  readonly changes?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  readonly results: T[];
  readonly success: boolean;
  readonly meta?: D1ResultMeta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface WorkerEnv {
  readonly DB: D1Database;
  /** Kayıt sırasında istenen grup kayıt parolası (boşsa açık kayıt) */
  readonly REGISTER_SECRET?: string;
  /** Oturum token imzalama gizli anahtarı (HMAC-SHA256) */
  readonly AUTH_SECRET?: string;
  /** Yönetici şifre sıfırlama gizli anahtarı */
  readonly ADMIN_SECRET?: string;
  /** Opsiyonel Cloudflare Calls TURN token ID (aylık 1 TB ücretsiz aktarıcı için) */
  readonly CF_TURN_TOKEN_ID?: string;
  /** Opsiyonel Cloudflare Calls TURN API token */
  readonly CF_TURN_API_TOKEN?: string;
}
