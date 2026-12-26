import { MatchRecordRepository } from '../storage/matchStore';
import { NetMessage } from './types';

const SYNC_CHUNK_SIZE = 20;

export interface MatchArchiveSyncOptions {
  readonly matchStore: MatchRecordRepository;
  readonly send: (remotePeerId: string, msg: NetMessage) => boolean;
  readonly onRecordsMerged?: (addedCount: number) => void;
}

/**
 * Madde 32: Oyuncular bağlanınca maç kayıtları matchId'ye göre çift oluşmadan birleştirilir.
 */
export class MatchArchiveSyncController {
  private readonly matchStore: MatchRecordRepository;
  private readonly send: (remotePeerId: string, msg: NetMessage) => boolean;
  private readonly onRecordsMerged?: (addedCount: number) => void;

  constructor(options: MatchArchiveSyncOptions) {
    this.matchStore = options.matchStore;
    this.send = options.send;
    this.onRecordsMerged = options.onRecordsMerged;
  }

  async onPeerConnected(remotePeerId: string): Promise<void> {
    const matchIds = await this.matchStore.getAllMatchIds();
    this.send(remotePeerId, {
      type: 'match_sync_ids',
      matchIds,
    });
  }

  async handleMessage(remotePeerId: string, msg: NetMessage): Promise<boolean> {
    if (msg.type === 'match_sync_ids') {
      const localIds = new Set(await this.matchStore.getAllMatchIds());
      const missing = msg.matchIds.filter((id) => !localIds.has(id));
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
      const res = await this.matchStore.mergeMatchRecords(msg.records);
      if (res.added > 0 && this.onRecordsMerged) {
        this.onRecordsMerged(res.added);
      }
      return true;
    }

    return false;
  }
}
