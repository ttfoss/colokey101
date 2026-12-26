import { ReplicatedRoomEnvelope } from '../net/types';
import { KeyValueStorageLike } from './profileStore';

export interface RoomSnapshotStorage {
  load(roomCode: string): ReplicatedRoomEnvelope | null;
  save(roomCode: string, envelope: ReplicatedRoomEnvelope): void;
  remove(roomCode: string): void;
}

const SNAPSHOT_PREFIX = 'okey_room_snapshot_v1_';
const SNAPSHOT_INDEX_KEY = 'okey_room_snapshot_index_v1';
const MAX_STORED_ROOMS = 5;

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

export class LocalRoomSnapshotStore implements RoomSnapshotStorage {
  private readonly storage: KeyValueStorageLike | null;

  constructor(storage: KeyValueStorageLike | null = getDefaultStorage()) {
    this.storage = storage;
  }

  load(roomCode: string): ReplicatedRoomEnvelope | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(`${SNAPSHOT_PREFIX}${roomCode}`);
      if (!raw) return null;
      return JSON.parse(raw) as ReplicatedRoomEnvelope;
    } catch {
      return null;
    }
  }

  save(roomCode: string, envelope: ReplicatedRoomEnvelope): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(
        `${SNAPSHOT_PREFIX}${roomCode}`,
        JSON.stringify(envelope),
      );
      const rawIdx = this.storage.getItem(SNAPSHOT_INDEX_KEY);
      let index: string[] = [];
      if (rawIdx) {
        const parsed: unknown = JSON.parse(rawIdx);
        if (Array.isArray(parsed)) {
          index = parsed.filter((x): x is string => typeof x === 'string');
        }
      }
      index = [roomCode, ...index.filter((c) => c !== roomCode)];
      while (index.length > MAX_STORED_ROOMS) {
        const evicted = index.pop();
        if (evicted) {
          this.storage.removeItem(`${SNAPSHOT_PREFIX}${evicted}`);
        }
      }
      this.storage.setItem(SNAPSHOT_INDEX_KEY, JSON.stringify(index));
    } catch {
      // Depolama doluysa sessizce yoksay
    }
  }

  remove(roomCode: string): void {
    if (!this.storage) return;
    try {
      this.storage.removeItem(`${SNAPSHOT_PREFIX}${roomCode}`);
      const rawIdx = this.storage.getItem(SNAPSHOT_INDEX_KEY);
      if (rawIdx) {
        const parsed: unknown = JSON.parse(rawIdx);
        if (Array.isArray(parsed)) {
          const next = parsed.filter((c) => c !== roomCode);
          this.storage.setItem(SNAPSHOT_INDEX_KEY, JSON.stringify(next));
        }
      }
    } catch {
      // Sessizce yoksay
    }
  }
}

export class MemoryRoomSnapshotStore implements RoomSnapshotStorage {
  private readonly map = new Map<string, ReplicatedRoomEnvelope>();

  load(roomCode: string): ReplicatedRoomEnvelope | null {
    const found = this.map.get(roomCode);
    return found ? structuredClone(found) : null;
  }

  save(roomCode: string, envelope: ReplicatedRoomEnvelope): void {
    this.map.set(roomCode, structuredClone(envelope));
  }

  remove(roomCode: string): void {
    this.map.delete(roomCode);
  }
}
