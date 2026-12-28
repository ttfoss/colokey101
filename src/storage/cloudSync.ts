import { MatchRecord } from '../match/types';
import { MatchRecordRepository } from './matchStore';
import { KeyValueStorageLike } from './profileStore';

export interface CloudSession {
  readonly token: string;
  readonly playerId: string;
  readonly username: string;
  readonly displayName: string;
  readonly createdAt: string;
}

export type CloudAuthResult =
  | { readonly ok: true; readonly session: CloudSession }
  | { readonly ok: false; readonly error: string };

export interface CloudSyncResult {
  readonly ok: boolean;
  readonly uploaded: number;
  readonly downloaded: number;
  readonly unauthorized?: boolean;
}

const SESSION_STORAGE_KEY = 'colokey101_cloud_session_v1';
const SYNCED_IDS_STORAGE_KEY = 'colokey101_cloud_synced_ids_v1';

function getDefaultStorage(): KeyValueStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Kısıtlı ortam
  }
  return null;
}

export function getConfiguredCloudApiUrl(): string {
  try {
    const env = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    const raw = env?.VITE_CLOUD_API_URL ?? '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function loadCloudSession(
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): CloudSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudSession>;
    if (
      typeof parsed.token !== 'string' ||
      parsed.token.length === 0 ||
      typeof parsed.playerId !== 'string' ||
      parsed.playerId.length === 0 ||
      typeof parsed.username !== 'string' ||
      typeof parsed.displayName !== 'string'
    ) {
      return null;
    }
    return {
      token: parsed.token,
      playerId: parsed.playerId,
      username: parsed.username,
      displayName: parsed.displayName,
      createdAt:
        typeof parsed.createdAt === 'string' && parsed.createdAt.length > 0
          ? parsed.createdAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveCloudSession(
  session: CloudSession,
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Sessizce yoksay
  }
}

export function clearCloudSession(
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
    storage.removeItem(SYNCED_IDS_STORAGE_KEY);
  } catch {
    // Sessizce yoksay
  }
}

function loadSyncedIds(
  storage: KeyValueStorageLike | null,
): Set<string> {
  if (!storage) return new Set<string>();
  try {
    const raw = storage.getItem(SYNCED_IDS_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set<string>();
    return new Set(arr.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set<string>();
  }
}

function saveSyncedIds(
  ids: ReadonlySet<string>,
  storage: KeyValueStorageLike | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(SYNCED_IDS_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // Sessizce yoksay
  }
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface CloudSyncClientOptions {
  readonly baseUrl?: string;
  readonly fetchFn?: FetchLike;
  readonly storage?: KeyValueStorageLike | null;
}

interface AuthResponseJson {
  readonly ok?: boolean;
  readonly error?: string;
  readonly token?: string;
  readonly user?: {
    readonly playerId?: string;
    readonly username?: string;
    readonly displayName?: string;
    readonly createdAt?: string;
  };
}

export class CloudSyncClient {
  readonly baseUrl: string;
  private readonly fetchFn: FetchLike | null;
  private readonly storage: KeyValueStorageLike | null;
  private syncInFlight: Promise<CloudSyncResult> | null = null;

  constructor(options?: CloudSyncClientOptions) {
    this.baseUrl = (options?.baseUrl ?? getConfiguredCloudApiUrl())
      .trim()
      .replace(/\/+$/, '');
    this.fetchFn =
      options?.fetchFn ??
      (typeof globalThis.fetch === 'function'
        ? (input, init) => globalThis.fetch(input, init)
        : null);
    this.storage =
      options?.storage !== undefined ? options.storage : getDefaultStorage();
  }

  isConfigured(): boolean {
    return this.baseUrl.length > 0 && this.fetchFn !== null;
  }

  async getInfo(): Promise<
    | { readonly ok: true; readonly requiresRegisterSecret: boolean }
    | { readonly ok: false; readonly error: string }
  > {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Bulut sunucusu yapılandırılmamış.' };
    }
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/info`, {
        method: 'GET',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        requiresRegisterSecret?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          error: data.error ?? 'Sunucuya ulaşılamadı.',
        };
      }
      return {
        ok: true,
        requiresRegisterSecret: Boolean(data.requiresRegisterSecret),
      };
    } catch {
      return { ok: false, error: 'Sunucuya bağlanılamadı.' };
    }
  }

  private parseAuthResponse(
    res: Response,
    data: AuthResponseJson,
  ): CloudAuthResult {
    if (
      !res.ok ||
      !data.ok ||
      typeof data.token !== 'string' ||
      !data.user ||
      typeof data.user.playerId !== 'string' ||
      typeof data.user.username !== 'string' ||
      typeof data.user.displayName !== 'string'
    ) {
      return {
        ok: false,
        error: data.error ?? 'İşlem tamamlanamadı.',
      };
    }
    return {
      ok: true,
      session: {
        token: data.token,
        playerId: data.user.playerId,
        username: data.user.username,
        displayName: data.user.displayName,
        createdAt: data.user.createdAt ?? new Date().toISOString(),
      },
    };
  }

  async register(params: {
    readonly username: string;
    readonly password: string;
    readonly registerSecret?: string;
  }): Promise<CloudAuthResult> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Bulut sunucusu yapılandırılmamış.' };
    }
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as AuthResponseJson;
      return this.parseAuthResponse(res, data);
    } catch {
      return { ok: false, error: 'Sunucuya bağlanılamadı. İnternetini kontrol et.' };
    }
  }

  async login(params: {
    readonly username: string;
    readonly password: string;
  }): Promise<CloudAuthResult> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Bulut sunucusu yapılandırılmamış.' };
    }
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as AuthResponseJson;
      return this.parseAuthResponse(res, data);
    } catch {
      return { ok: false, error: 'Sunucuya bağlanılamadı. İnternetini kontrol et.' };
    }
  }

  async changePassword(
    token: string,
    params: {
      readonly currentPassword: string;
      readonly newPassword: string;
    },
  ): Promise<CloudAuthResult> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Bulut sunucusu yapılandırılmamış.' };
    }
    try {
      const res = await this.fetchFn(
        `${this.baseUrl}/api/auth/change-password`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(params),
        },
      );
      const data = (await res.json()) as AuthResponseJson;
      return this.parseAuthResponse(res, data);
    } catch {
      return { ok: false, error: 'Sunucuya bağlanılamadı.' };
    }
  }

  async uploadMatch(
    token: string,
    record: MatchRecord,
  ): Promise<{ readonly ok: boolean; readonly unauthorized?: boolean }> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false };
    }
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/matches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ record }),
      });
      if (res.status === 401) {
        return { ok: false, unauthorized: true };
      }
      if (!res.ok) return { ok: false };
      const synced = loadSyncedIds(this.storage);
      synced.add(record.matchId);
      saveSyncedIds(synced, this.storage);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  async syncMatches(
    token: string,
    matchStore: MatchRecordRepository,
  ): Promise<CloudSyncResult> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, uploaded: 0, downloaded: 0 };
    }
    if (this.syncInFlight) return this.syncInFlight;
    const fetchFn = this.fetchFn;

    const task = (async (): Promise<CloudSyncResult> => {
      try {
        const localRecords = await matchStore.getAllMatchRecords();
        const syncedIds = loadSyncedIds(this.storage);
        const knownIds = localRecords.map((r) => r.matchId);
        const unsyncedRecords = localRecords.filter(
          (r) => !syncedIds.has(r.matchId),
        );

        const res = await fetchFn(`${this.baseUrl}/api/matches/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            knownIds,
            records: unsyncedRecords,
          }),
        });

        if (res.status === 401) {
          return { ok: false, uploaded: 0, downloaded: 0, unauthorized: true };
        }
        if (!res.ok) {
          return { ok: false, uploaded: 0, downloaded: 0 };
        }

        const data = (await res.json()) as {
          ok?: boolean;
          uploaded?: number;
          missingRecords?: MatchRecord[];
        };
        if (!data.ok) {
          return { ok: false, uploaded: 0, downloaded: 0 };
        }

        const missing = Array.isArray(data.missingRecords)
          ? data.missingRecords
          : [];
        let downloaded = 0;
        if (missing.length > 0) {
          const merged = await matchStore.mergeMatchRecords(missing);
          downloaded = merged.added;
        }

        for (const r of localRecords) syncedIds.add(r.matchId);
        for (const r of missing) {
          if (typeof r.matchId === 'string') syncedIds.add(r.matchId);
        }
        saveSyncedIds(syncedIds, this.storage);

        return {
          ok: true,
          uploaded: typeof data.uploaded === 'number' ? data.uploaded : 0,
          downloaded,
        };
      } catch {
        return { ok: false, uploaded: 0, downloaded: 0 };
      }
    })();

    this.syncInFlight = task;
    try {
      return await task;
    } finally {
      this.syncInFlight = null;
    }
  }
}
