import { MatchRecord } from '../match/types';
import { PlayerProfile, parsePlayerProfileJson } from './profileStore';

export interface MatchRecordRepository {
  /** Yeni kayıt eklendiyse true, aynı matchId zaten varsa false döner. */
  saveMatchRecord(record: MatchRecord): Promise<boolean>;
  getMatchRecord(matchId: string): Promise<MatchRecord | null>;
  getAllMatchRecords(): Promise<MatchRecord[]>;
  getAllMatchIds(): Promise<string[]>;
  getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]>;
  mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; skipped: number }>;
  countMatches(): Promise<number>;
}

const BACKUP_SCHEMA = 'okey101-backup-v1';
const DEFAULT_DB_NAME = 'okey_101_db';
const DB_VERSION = 1;
const STORE_NAME = 'matches';

export function validateMatchRecord(raw: unknown): MatchRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Partial<MatchRecord>;
  if (
    typeof r.matchId !== 'string' ||
    r.matchId.trim().length === 0 ||
    typeof r.playedAt !== 'string' ||
    r.mode !== '101' ||
    typeof r.paired !== 'boolean' ||
    typeof r.config !== 'object' ||
    r.config === null ||
    r.config.mode !== '101' ||
    !Array.isArray(r.players) ||
    r.players.length !== 4 ||
    !Array.isArray(r.hands)
  ) {
    return null;
  }

  for (const p of r.players) {
    if (
      typeof p !== 'object' ||
      p === null ||
      typeof p.playerId !== 'string' ||
      typeof p.displayName !== 'string' ||
      typeof p.totalScore !== 'number'
    ) {
      return null;
    }
  }

  return r as MatchRecord;
}

function sortMatchesDesc(records: MatchRecord[]): MatchRecord[] {
  return [...records].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
}

export class MemoryMatchStore implements MatchRecordRepository {
  private readonly map = new Map<string, MatchRecord>();

  async saveMatchRecord(record: MatchRecord): Promise<boolean> {
    const valid = validateMatchRecord(record);
    if (!valid) return false;
    if (this.map.has(valid.matchId)) return false;
    this.map.set(valid.matchId, structuredClone(valid));
    return true;
  }

  async getMatchRecord(matchId: string): Promise<MatchRecord | null> {
    const found = this.map.get(matchId);
    return found ? structuredClone(found) : null;
  }

  async getAllMatchRecords(): Promise<MatchRecord[]> {
    return sortMatchesDesc(
      Array.from(this.map.values()).map((r) => structuredClone(r)),
    );
  }

  async getAllMatchIds(): Promise<string[]> {
    return Array.from(this.map.keys());
  }

  async getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]> {
    const out: MatchRecord[] = [];
    for (const id of ids) {
      const rec = this.map.get(id);
      if (rec) out.push(structuredClone(rec));
    }
    return out;
  }

  async mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; skipped: number }> {
    let added = 0;
    let skipped = 0;
    for (const raw of records) {
      const valid = validateMatchRecord(raw);
      if (!valid || this.map.has(valid.matchId)) {
        skipped++;
        continue;
      }
      this.map.set(valid.matchId, structuredClone(valid));
      added++;
    }
    return { added, skipped };
  }

  async countMatches(): Promise<number> {
    return this.map.size;
  }
}

export class IndexedDbMatchStore implements MatchRecordRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private readonly dbName: string;
  private readonly idbFactory: IDBFactory;

  constructor(options?: {
    readonly dbName?: string;
    readonly idbFactory?: IDBFactory;
  }) {
    this.dbName = options?.dbName ?? DEFAULT_DB_NAME;
    const factory = options?.idbFactory ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB bu ortamda kullanılamıyor.');
    }
    this.idbFactory = factory;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.idbFactory.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, {
            keyPath: 'matchId',
          });
          store.createIndex('playedAt', 'playedAt', { unique: false });
          store.createIndex('isRanked', 'isRanked', { unique: false });
          store.createIndex('isBotMatch', 'isBotMatch', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB açılamadı.'));
    });

    return this.dbPromise;
  }

  async saveMatchRecord(record: MatchRecord): Promise<boolean> {
    const valid = validateMatchRecord(record);
    if (!valid) return false;
    const db = await this.openDb();
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(valid.matchId);
      let inserted = false;

      getReq.onsuccess = () => {
        if (getReq.result === undefined) {
          store.add(structuredClone(valid));
          inserted = true;
        }
      };
      tx.oncomplete = () => resolve(inserted);
      tx.onerror = () =>
        reject(tx.error ?? new Error('Maç kaydı yazılamadı.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Maç kaydı iptal edildi.'));
    });
  }

  async getMatchRecord(matchId: string): Promise<MatchRecord | null> {
    const db = await this.openDb();
    return new Promise<MatchRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(matchId);
      req.onsuccess = () => {
        const valid = validateMatchRecord(req.result);
        resolve(valid);
      };
      req.onerror = () => reject(req.error ?? new Error('Maç kaydı okunamadı.'));
    });
  }

  async getAllMatchRecords(): Promise<MatchRecord[]> {
    const db = await this.openDb();
    return new Promise<MatchRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as unknown[])
          .map(validateMatchRecord)
          .filter((x): x is MatchRecord => x !== null);
        resolve(sortMatchesDesc(list));
      };
      req.onerror = () => reject(req.error ?? new Error('Maç kayıtları okunamadı.'));
    });
  }

  async getAllMatchIds(): Promise<string[]> {
    const db = await this.openDb();
    return new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => {
        resolve((req.result as unknown[]).map((k) => String(k)));
      };
      req.onerror = () =>
        reject(req.error ?? new Error('Maç kimlikleri okunamadı.'));
    });
  }

  async getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]> {
    if (ids.length === 0) return [];
    const idSet = new Set(ids);
    const all = await this.getAllMatchRecords();
    return all.filter((r) => idSet.has(r.matchId));
  }

  async mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; skipped: number }> {
    const validList: MatchRecord[] = [];
    let skipped = 0;
    const seen = new Set<string>();

    for (const raw of records) {
      const valid = validateMatchRecord(raw);
      if (!valid || seen.has(valid.matchId)) {
        skipped++;
        continue;
      }
      seen.add(valid.matchId);
      validList.push(valid);
    }

    if (validList.length === 0) {
      return { added: 0, skipped };
    }

    const db = await this.openDb();
    return new Promise<{ added: number; skipped: number }>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      let added = 0;

      for (const rec of validList) {
        const getReq = store.get(rec.matchId);
        getReq.onsuccess = () => {
          if (getReq.result === undefined) {
            store.add(structuredClone(rec));
            added++;
          } else {
            skipped++;
          }
        };
      }

      tx.oncomplete = () => resolve({ added, skipped });
      tx.onerror = () =>
        reject(tx.error ?? new Error('Maç kayıtları birleştirilemedi.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Maç birleştirme iptal edildi.'));
    });
  }

  async countMatches(): Promise<number> {
    const db = await this.openDb();
    return new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Maç sayısı alınamadı.'));
    });
  }
}

export function createDefaultMatchStore(): MatchRecordRepository {
  try {
    if (typeof globalThis.indexedDB !== 'undefined') {
      return new IndexedDbMatchStore();
    }
  } catch {
    // Fallback
  }
  return new MemoryMatchStore();
}

export function exportFullBackupJson(
  profile: PlayerProfile,
  matches: readonly MatchRecord[],
): string {
  return JSON.stringify(
    {
      schema: BACKUP_SCHEMA,
      exportedAt: new Date().toISOString(),
      profile: {
        schema: 'okey101-profile-v1',
        playerId: profile.playerId,
        displayName: profile.displayName,
        createdAt: profile.createdAt,
      },
      matches,
    },
    null,
    2,
  );
}

export function parseFullBackupJson(json: string): {
  readonly profile: PlayerProfile | null;
  readonly matches: MatchRecord[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Geçersiz yedek JSON formatı.');
  }

  if (Array.isArray(parsed)) {
    const matches = parsed
      .map(validateMatchRecord)
      .filter((x): x is MatchRecord => x !== null);
    return { profile: null, matches };
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Geçersiz yedek dosyası.');
  }

  const obj = parsed as {
    schema?: unknown;
    profile?: unknown;
    matches?: unknown;
  };

  if (obj.schema !== undefined && obj.schema !== BACKUP_SCHEMA) {
    throw new Error('Desteklenmeyen yedek dosya sürümü.');
  }

  let profile: PlayerProfile | null = null;
  if (obj.profile !== undefined && obj.profile !== null) {
    profile = parsePlayerProfileJson(JSON.stringify(obj.profile));
  }

  const rawMatches = Array.isArray(obj.matches) ? obj.matches : [];
  const matches = rawMatches
    .map(validateMatchRecord)
    .filter((x): x is MatchRecord => x !== null);

  return { profile, matches };
}
