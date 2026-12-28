import {
  computeMatchRecordHash,
  verifyMatchRecordIntegrity,
} from '../match/scoring';
import { MatchRecord } from '../match/types';
import { PlayerProfile, parsePlayerProfileJson } from './profileStore';

export interface MatchRecordRepository {
  /** Yeni kayıt eklendiyse (veya bozuk yerel kayıt sağlam olanla onarıldıysa) true döner. */
  saveMatchRecord(record: MatchRecord): Promise<boolean>;
  getMatchRecord(matchId: string): Promise<MatchRecord | null>;
  getAllMatchRecords(): Promise<MatchRecord[]>;
  getAllMatchIds(): Promise<string[]>;
  /** Yalnızca bütünlüğü sağlam yerel kayıtların matchId -> recordHash haritasını döner. */
  getAllMatchDigests(): Promise<Record<string, string>>;
  getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]>;
  mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; repaired: number; skipped: number }>;
  countMatches(): Promise<number>;
}

const BACKUP_SCHEMA = 'okey101-backup-v1';
const DEFAULT_DB_NAME = 'okey_101_db';
const DB_VERSION = 1;
const STORE_NAME = 'matches';

export function validateMatchRecord(raw: unknown): MatchRecord | null {
  const res = verifyMatchRecordIntegrity(raw);
  return res.ok ? res.record : null;
}

function sortMatchesDesc(records: MatchRecord[]): MatchRecord[] {
  return [...records].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
}

export class MemoryMatchStore implements MatchRecordRepository {
  private readonly map = new Map<string, MatchRecord>();

  /** Testlerde bozuk yerel kayıt senaryosunu simüle etmek için. */
  _injectRawForTest(matchId: string, raw: unknown): void {
    this.map.set(matchId, raw as MatchRecord);
  }

  async saveMatchRecord(record: MatchRecord): Promise<boolean> {
    const valid = validateMatchRecord(record);
    if (!valid) return false;
    const existing = this.map.get(valid.matchId);
    if (existing !== undefined && validateMatchRecord(existing) !== null) {
      // Yereldeki sağlam kayıt asla ezilmez (immutable)
      return false;
    }
    this.map.set(valid.matchId, structuredClone(valid));
    return true;
  }

  async getMatchRecord(matchId: string): Promise<MatchRecord | null> {
    const found = this.map.get(matchId);
    const valid = found ? validateMatchRecord(found) : null;
    return valid ? structuredClone(valid) : null;
  }

  async getAllMatchRecords(): Promise<MatchRecord[]> {
    const validList: MatchRecord[] = [];
    for (const raw of this.map.values()) {
      const valid = validateMatchRecord(raw);
      if (valid) validList.push(structuredClone(valid));
    }
    return sortMatchesDesc(validList);
  }

  async getAllMatchIds(): Promise<string[]> {
    const ids: string[] = [];
    for (const [id, raw] of this.map.entries()) {
      if (validateMatchRecord(raw) !== null) {
        ids.push(id);
      }
    }
    return ids;
  }

  async getAllMatchDigests(): Promise<Record<string, string>> {
    const digests: Record<string, string> = {};
    for (const [id, raw] of this.map.entries()) {
      const valid = validateMatchRecord(raw);
      if (valid) {
        digests[id] = valid.recordHash ?? computeMatchRecordHash(valid);
      }
    }
    return digests;
  }

  async getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]> {
    const out: MatchRecord[] = [];
    for (const id of ids) {
      const raw = this.map.get(id);
      const valid = raw ? validateMatchRecord(raw) : null;
      if (valid) out.push(structuredClone(valid));
    }
    return out;
  }

  async mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; repaired: number; skipped: number }> {
    let added = 0;
    let repaired = 0;
    let skipped = 0;
    for (const raw of records) {
      const valid = validateMatchRecord(raw);
      if (!valid) {
        skipped++;
        continue;
      }
      const existing = this.map.get(valid.matchId);
      if (existing === undefined) {
        this.map.set(valid.matchId, structuredClone(valid));
        added++;
      } else if (validateMatchRecord(existing) === null) {
        // Bozuk yerel kaydı sağlam kopyayla onar (self-heal)
        this.map.set(valid.matchId, structuredClone(valid));
        repaired++;
      } else {
        skipped++;
      }
    }
    return { added, repaired, skipped };
  }

  async countMatches(): Promise<number> {
    let count = 0;
    for (const raw of this.map.values()) {
      if (validateMatchRecord(raw) !== null) count++;
    }
    return count;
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
      let written = false;

      getReq.onsuccess = () => {
        if (getReq.result === undefined) {
          store.add(structuredClone(valid));
          written = true;
        } else if (validateMatchRecord(getReq.result) === null) {
          // Bozuk yerel kayıt sağlam olanla onarılır; sağlam kayıt asla ezilmez
          store.put(structuredClone(valid));
          written = true;
        }
      };
      tx.oncomplete = () => resolve(written);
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
        resolve(validateMatchRecord(req.result));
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
    const all = await this.getAllMatchRecords();
    return all.map((r) => r.matchId);
  }

  async getAllMatchDigests(): Promise<Record<string, string>> {
    const all = await this.getAllMatchRecords();
    const digests: Record<string, string> = {};
    for (const r of all) {
      digests[r.matchId] = r.recordHash ?? computeMatchRecordHash(r);
    }
    return digests;
  }

  async getMatchesByIds(ids: readonly string[]): Promise<MatchRecord[]> {
    if (ids.length === 0) return [];
    const idSet = new Set(ids);
    const all = await this.getAllMatchRecords();
    return all.filter((r) => idSet.has(r.matchId));
  }

  async mergeMatchRecords(
    records: readonly MatchRecord[],
  ): Promise<{ added: number; repaired: number; skipped: number }> {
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
      return { added: 0, repaired: 0, skipped };
    }

    const db = await this.openDb();
    return new Promise<{ added: number; repaired: number; skipped: number }>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        let added = 0;
        let repaired = 0;

        for (const rec of validList) {
          const getReq = store.get(rec.matchId);
          getReq.onsuccess = () => {
            if (getReq.result === undefined) {
              store.add(structuredClone(rec));
              added++;
            } else if (validateMatchRecord(getReq.result) === null) {
              store.put(structuredClone(rec));
              repaired++;
            } else {
              skipped++;
            }
          };
        }

        tx.oncomplete = () => resolve({ added, repaired, skipped });
        tx.onerror = () =>
          reject(tx.error ?? new Error('Maç kayıtları birleştirilemedi.'));
        tx.onabort = () =>
          reject(tx.error ?? new Error('Maç birleştirme iptal edildi.'));
      },
    );
  }

  async countMatches(): Promise<number> {
    const all = await this.getAllMatchRecords();
    return all.length;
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
