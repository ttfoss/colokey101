import { sha256Hex } from '../core/hash';
import { MatchRecord } from '../match/types';
import {
  IndexedDbMatchStore,
  MatchRecordRepository,
  MemoryMatchStore,
} from './matchStore';
import { KeyValueStorageLike } from './profileStore';

export interface CloudSession {
  readonly serverUrl: string;
  readonly token: string;
  readonly playerId: string;
  readonly username: string;
  readonly displayName: string;
  readonly createdAt: string;
}

export type CloudAuthResult =
  | { readonly ok: true; readonly session: CloudSession }
  | { readonly ok: false; readonly error: string };

export type ProviderProbeResult =
  | {
      readonly ok: true;
      readonly serverUrl: string;
      readonly label: string;
      readonly requiresRegisterSecret: boolean;
    }
  | { readonly ok: false; readonly error: string };

export interface CloudSyncResult {
  readonly ok: boolean;
  readonly uploaded: number;
  readonly downloaded: number;
  readonly unauthorized?: boolean;
  readonly refreshedToken?: string;
}

const SESSION_STORAGE_KEY = 'colokey101_cloud_session_v1';
const LAST_PROVIDER_STORAGE_KEY = 'colokey101_last_provider_v1';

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

export function normalizeServerUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Kısa Cloudflare subdomain adlarını ("velitegin" -> "https://colokey101-api.velitegin.workers.dev")
 * veya tam URL'leri normalize eder.
 */
export function resolveProviderCandidateUrl(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Yalnızca kısa ad (ör. "velitegin", "alivelideli")
  if (/^[a-z0-9][a-z0-9-]{0,62}$/i.test(trimmed)) {
    return `https://colokey101-api.${trimmed.toLowerCase()}.workers.dev`;
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (!candidate.includes('.')) return null;
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function formatProviderShortLabel(serverUrl: string): string {
  const norm = normalizeServerUrl(serverUrl);
  try {
    const host = new URL(norm).hostname.toLowerCase();
    const m = /^colokey101-api\.([a-z0-9-]+)\.workers\.dev$/.exec(host);
    if (m && m[1]) return m[1];
    return host;
  } catch {
    return norm;
  }
}

export function getProviderHashPrefix(serverUrl: string): string {
  return sha256Hex(normalizeServerUrl(serverUrl).toLowerCase()).slice(0, 12);
}

/**
 * Her bulut sağlayıcı için cihazda tamamen izole IndexedDB veritabanı oluşturur.
 */
export function createProviderMatchStore(
  serverUrl: string,
): MatchRecordRepository {
  const dbName = `okey_101_cloud_${getProviderHashPrefix(serverUrl)}`;
  if (typeof indexedDB === 'undefined') {
    return new MemoryMatchStore();
  }
  return new IndexedDbMatchStore({ dbName });
}

export function loadSavedProviderInput(
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): string {
  if (!storage) return '';
  try {
    return storage.getItem(LAST_PROVIDER_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveProviderInput(
  input: string,
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const clean = input.trim();
    if (clean) storage.setItem(LAST_PROVIDER_STORAGE_KEY, clean);
    else storage.removeItem(LAST_PROVIDER_STORAGE_KEY);
  } catch {
    // Sessizce yoksay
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
      typeof parsed.serverUrl !== 'string' ||
      parsed.serverUrl.trim().length === 0 ||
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
      serverUrl: normalizeServerUrl(parsed.serverUrl),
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
  } catch {
    // Sessizce yoksay
  }
}

function getSyncedIdsKey(serverUrl: string): string {
  return `colokey101_cloud_synced_${getProviderHashPrefix(serverUrl)}`;
}

function getSinceKey(serverUrl: string): string {
  return `colokey101_cloud_since_${getProviderHashPrefix(serverUrl)}`;
}

function loadSyncedIds(
  serverUrl: string,
  storage: KeyValueStorageLike | null,
): Set<string> {
  if (!storage) return new Set<string>();
  try {
    const raw = storage.getItem(getSyncedIdsKey(serverUrl));
    if (!raw) return new Set<string>();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set<string>();
    return new Set(arr.filter((x): x is string => typeof x === 'string'));
  } catch {
    return new Set<string>();
  }
}

function saveSyncedIds(
  serverUrl: string,
  ids: ReadonlySet<string>,
  storage: KeyValueStorageLike | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(getSyncedIdsKey(serverUrl), JSON.stringify([...ids]));
  } catch {
    // Sessizce yoksay
  }
}

function loadSinceCursor(
  serverUrl: string,
  storage: KeyValueStorageLike | null,
): string | null {
  if (!storage) return null;
  try {
    const val = storage.getItem(getSinceKey(serverUrl));
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

function saveSinceCursor(
  serverUrl: string,
  since: string,
  storage: KeyValueStorageLike | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(getSinceKey(serverUrl), since);
  } catch {
    // Sessizce yoksay
  }
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface CloudSyncClientOptions {
  readonly baseUrl: string;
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

export async function probeProvider(
  rawInput: string,
  fetchFn?: FetchLike,
): Promise<ProviderProbeResult> {
  const candidate = resolveProviderCandidateUrl(rawInput);
  if (!candidate) {
    return {
      ok: false,
      error: 'Sağlayıcı bulunamadı. Lütfen sağlayıcının tam adresini girin.',
    };
  }
  const client = new CloudSyncClient({ baseUrl: candidate, fetchFn });
  const info = await client.getInfo();
  if (!info.ok) {
    return {
      ok: false,
      error: 'Sağlayıcı bulunamadı. Lütfen sağlayıcının tam adresini girin.',
    };
  }
  return {
    ok: true,
    serverUrl: candidate,
    label: formatProviderShortLabel(candidate),
    requiresRegisterSecret: info.requiresRegisterSecret,
  };
}

export class CloudSyncClient {
  readonly baseUrl: string;
  private readonly fetchFn: FetchLike | null;
  private readonly storage: KeyValueStorageLike | null;
  private syncInFlight: Promise<CloudSyncResult> | null = null;

  constructor(options: CloudSyncClientOptions) {
    this.baseUrl = normalizeServerUrl(options.baseUrl);
    this.fetchFn =
      options.fetchFn ??
      (typeof globalThis.fetch === 'function'
        ? (input, init) => globalThis.fetch(input, init)
        : null);
    this.storage =
      options.storage !== undefined ? options.storage : getDefaultStorage();
  }

  isConfigured(): boolean {
    return this.baseUrl.length > 0 && this.fetchFn !== null;
  }

  async getInfo(): Promise<
    | { readonly ok: true; readonly requiresRegisterSecret: boolean }
    | { readonly ok: false; readonly error: string }
  > {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Sağlayıcı adresi geçersiz.' };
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
          error: data.error ?? 'Sağlayıcıya ulaşılamadı.',
        };
      }
      return {
        ok: true,
        requiresRegisterSecret: Boolean(data.requiresRegisterSecret),
      };
    } catch {
      return { ok: false, error: 'Sağlayıcıya bağlanılamadı.' };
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
        serverUrl: this.baseUrl,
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
      return { ok: false, error: 'Sağlayıcı adresi geçersiz.' };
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
      return { ok: false, error: 'Sağlayıcıya bağlanılamadı. İnternetini kontrol et.' };
    }
  }

  async login(params: {
    readonly username: string;
    readonly password: string;
  }): Promise<CloudAuthResult> {
    if (!this.isConfigured() || !this.fetchFn) {
      return { ok: false, error: 'Sağlayıcı adresi geçersiz.' };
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
      return { ok: false, error: 'Sağlayıcıya bağlanılamadı. İnternetini kontrol et.' };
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
      return { ok: false, error: 'Sağlayıcı adresi geçersiz.' };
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
      return { ok: false, error: 'Sağlayıcıya bağlanılamadı.' };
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
      const synced = loadSyncedIds(this.baseUrl, this.storage);
      synced.add(record.matchId);
      saveSyncedIds(this.baseUrl, synced, this.storage);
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
        const syncedIds = loadSyncedIds(this.baseUrl, this.storage);
        const knownIds = localRecords.map((r) => r.matchId);
        const unsyncedRecords = localRecords.filter(
          (r) => !syncedIds.has(r.matchId),
        );
        const since =
          localRecords.length > 0
            ? loadSinceCursor(this.baseUrl, this.storage)
            : null;

        const res = await fetchFn(`${this.baseUrl}/api/matches/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            knownIds,
            records: unsyncedRecords,
            ...(since ? { since } : {}),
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
          rejected?: number;
          rejectedIds?: string[];
          missingRecords?: MatchRecord[];
          serverNow?: string;
          refreshedToken?: string;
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

        const rejectedSet = new Set<string>(
          Array.isArray(data.rejectedIds)
            ? data.rejectedIds.filter((id): id is string => typeof id === 'string')
            : [],
        );
        const hasUntrackedRejections =
          typeof data.rejected === 'number' &&
          data.rejected > 0 &&
          rejectedSet.size === 0;
        const unsyncedIdSet = new Set(unsyncedRecords.map((r) => r.matchId));

        for (const r of localRecords) {
          if (rejectedSet.has(r.matchId)) continue;
          if (hasUntrackedRejections && unsyncedIdSet.has(r.matchId)) continue;
          syncedIds.add(r.matchId);
        }
        for (const r of missing) {
          if (typeof r.matchId === 'string') syncedIds.add(r.matchId);
        }
        saveSyncedIds(this.baseUrl, syncedIds, this.storage);
        if (typeof data.serverNow === 'string' && data.serverNow.length > 0) {
          saveSinceCursor(this.baseUrl, data.serverNow, this.storage);
        }

        return {
          ok: true,
          uploaded: typeof data.uploaded === 'number' ? data.uploaded : 0,
          downloaded,
          ...(typeof data.refreshedToken === 'string' &&
          data.refreshedToken.length > 0
            ? { refreshedToken: data.refreshedToken }
            : {}),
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

/**
 * Bulut sağlayıcıda opsiyonel Cloudflare TURN tanımlıysa kısa ömürlü ICE sunucularını alır.
 * Hata veya zaman aşımında boş dizi döner; P2P bağlantıyı asla engellemez.
 */
export async function fetchCloudTurnIceServers(
  serverUrl: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<RTCIceServer[]> {
  const base = normalizeServerUrl(serverUrl);
  if (!base || !token) return [];
  const ctrl =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    ctrl !== null ? setTimeout(() => ctrl.abort(), 2200) : null;
  try {
    const res = await fetchFn(`${base}/api/turn`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      ...(ctrl ? { signal: ctrl.signal } : {}),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      iceServers?: unknown;
    };
    if (!data.ok || !Array.isArray(data.iceServers)) return [];
    return data.iceServers.filter(
      (entry): entry is RTCIceServer =>
        typeof entry === 'object' &&
        entry !== null &&
        'urls' in (entry as Record<string, unknown>),
    );
  } catch {
    return [];
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
