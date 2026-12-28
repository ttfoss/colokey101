import { MatchRecordRepository } from '../storage/matchStore';
import { NetMessage } from './types';

const SYNC_CHUNK_SIZE = 10;
const IN_FLIGHT_TTL_MS = 8_000;

export interface MatchArchiveSyncOptions {
  readonly matchStore: MatchRecordRepository;
  readonly send: (remotePeerId: string, msg: NetMessage) => boolean;
  readonly onRecordsMerged?: (addedCount: number) => void;
  readonly now?: () => number;
}

/**
 * Madde 32: Yalnızca eklemeli (union-only), SHA-256 doğrulamalı ve
 * in-flight tekilleştirmeli P2P maç kaydı senkronizasyonu.
 * - Yerelde sağlam kayıt asla ezilmez ve silinmez.
 * - Yerelde bozuk kayıt varsa sağlam kopyayla otomatik onarılır (self-heal).
 * - Aynı eksik matchId aynı anda birden fazla eşten tekrar istenmez.
 */
export class MatchArchiveSyncController {
  private readonly matchStore: MatchRecordRepository;
  private readonly send: (remotePeerId: string, msg: NetMessage) => boolean;
  private readonly onRecordsMerged?: (addedCount: number) => void;
  private readonly now: () => number;
  private readonly inFlightRequests = new Map<string, number>();

  constructor(options: MatchArchiveSyncOptions) {
    this.matchStore = options.matchStore;
    this.send = options.send;
    this.onRecordsMerged = options.onRecordsMerged;
    this.now = options.now ?? (() => Date.now());
  }

  private pruneInFlight(): void {
    const cutoff = this.now() - IN_FLIGHT_TTL_MS;
    for (const [id, ts] of this.inFlightRequests.entries()) {
      if (ts < cutoff) this.inFlightRequests.delete(id);
    }
  }

  async onPeerConnected(remotePeerId: string): Promise<void> {
    const digests = await this.matchStore.getAllMatchDigests();
    this.send(remotePeerId, {
      type: 'match_sync_ids',
      matchIds: Object.keys(digests),
      digests,
    });
  }

  async handleMessage(remotePeerId: string, msg: NetMessage): Promise<boolean> {
    if (msg.type === 'match_sync_ids') {
      this.pruneInFlight();
      // getAllMatchDigests yalnızca sağlam yerel kayıtları içerir; bozuk olanlar eksik görünür ve onarılır!
      const localDigests = await this.matchStore.getAllMatchDigests();
      const nowMs = this.now();
      const missing: string[] = [];

      for (const id of msg.matchIds) {
        if (localDigests[id] !== undefined) continue;
        if (this.inFlightRequests.has(id)) continue;
        this.inFlightRequests.set(id, nowMs);
        missing.push(id);
      }

      if (missing.length > 0) {
        this.send(remotePeerId, {
          type: 'match_sync_request',
          matchIds: missing,
        });
      }
      return true;
    }

    if (msg.type === 'match_sync_request') {
      const records = await this.matchStore.getMatchesByIds(msg.matchIds);
      for (let i = 0; i < records.length; i += SYNC_CHUNK_SIZE) {
        this.send(remotePeerId, {
          type: 'match_sync_records',
          records: records.slice(i, i + SYNC_CHUNK_SIZE),
        });
      }
      return true;
    }

    if (msg.type === 'match_sync_records') {
      for (const rec of msg.records) {
        if (rec && typeof rec.matchId === 'string') {
          this.inFlightRequests.delete(rec.matchId);
        }
      }
      const res = await this.matchStore.mergeMatchRecords(msg.records);
      const changed = res.added + res.repaired;
      if (changed > 0 && this.onRecordsMerged) {
        this.onRecordsMerged(changed);
      }
      return true;
    }

    return false;
  }
}
