import { Rng } from '../core/types';
import { NetMessage } from './types';

export const ROOM_SLOT_COUNT = 8;

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(rng: Rng = Math.random, length = 6): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(rng() * ROOM_CODE_ALPHABET.length);
    out += ROOM_CODE_ALPHABET[idx] ?? 'A';
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function makeRoomSlotPeerId(roomCode: string, slotIndex: number): string {
  return `okey101v1-${normalizeRoomCode(roomCode)}-s${slotIndex}`;
}

export function getAllRoomSlotPeerIds(roomCode: string): string[] {
  const ids: string[] = [];
  for (let i = 0; i < ROOM_SLOT_COUNT; i++) {
    ids.push(makeRoomSlotPeerId(roomCode, i));
  }
  return ids;
}

export type TransportStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

export interface MeshTransport {
  readonly peerId: string;
  connect(): Promise<string>;
  disconnect(): void;
  connectToPeer(remotePeerId: string): void;
  dropPeer?(remotePeerId: string): void;
  send(remotePeerId: string, msg: NetMessage): boolean;
  broadcast(msg: NetMessage): void;
  getConnectedPeerIds(): string[];
  onPeerConnected(cb: (remotePeerId: string) => void): () => void;
  onPeerDisconnected(cb: (remotePeerId: string) => void): () => void;
  onMessage(cb: (remotePeerId: string, msg: NetMessage) => void): () => void;
  onStatusChange(cb: (status: TransportStatus, detail?: string) => void): () => void;
}

export type MessageInterceptor = (
  fromPeerId: string,
  toPeerId: string,
  msg: NetMessage,
) => boolean;

/**
 * Vitest dayanıklılık testleri (Madde 21a) için tam eşler arası bellek içi ağ simülatörü.
 * Ağ bölünmesi (split-brain), paket kesme ve ani eş düşmesi senaryolarını destekler.
 */
export class InMemoryMeshHub {
  private readonly transports = new Map<string, InMemoryMeshTransport>();
  private partitionGroupA: Set<string> | null = null;
  private partitionGroupB: Set<string> | null = null;
  private interceptor: MessageInterceptor | null = null;

  createTransport(roomCode: string, preferredSlot?: number): InMemoryMeshTransport {
    const normalized = normalizeRoomCode(roomCode);
    let slot = preferredSlot;
    if (slot === undefined) {
      for (let i = 0; i < ROOM_SLOT_COUNT; i++) {
        const candidate = makeRoomSlotPeerId(normalized, i);
        if (!this.transports.has(candidate)) {
          slot = i;
          break;
        }
      }
    }
    if (slot === undefined) {
      throw new Error('Odadaki tüm Peer slotları dolu.');
    }
    const peerId = makeRoomSlotPeerId(normalized, slot);
    return new InMemoryMeshTransport(this, peerId, normalized);
  }

  setMessageInterceptor(fn: MessageInterceptor | null): void {
    this.interceptor = fn;
  }

  canCommunicate(peerA: string, peerB: string): boolean {
    if (!this.partitionGroupA || !this.partitionGroupB) return true;
    const aInA = this.partitionGroupA.has(peerA);
    const bInA = this.partitionGroupA.has(peerB);
    const aInB = this.partitionGroupB.has(peerA);
    const bInB = this.partitionGroupB.has(peerB);
    if ((aInA && bInB) || (aInB && bInA)) return false;
    return true;
  }

  setPartition(groupAPeerIds: readonly string[], groupBPeerIds: readonly string[]): void {
    this.partitionGroupA = new Set(groupAPeerIds);
    this.partitionGroupB = new Set(groupBPeerIds);

    for (const peerA of groupAPeerIds) {
      const tA = this.transports.get(peerA);
      if (!tA) continue;
      for (const peerB of groupBPeerIds) {
        const tB = this.transports.get(peerB);
        if (!tB) continue;
        tA._dropConnection(peerB);
        tB._dropConnection(peerA);
      }
    }
  }

  healPartition(): void {
    this.partitionGroupA = null;
    this.partitionGroupB = null;
    const active = Array.from(this.transports.values());
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i]!;
        const b = active[j]!;
        if (a.roomCode === b.roomCode) {
          this.linkPair(a, b);
        }
      }
    }
  }

  register(transport: InMemoryMeshTransport): void {
    this.transports.set(transport.peerId, transport);
    for (const other of this.transports.values()) {
      if (other.peerId === transport.peerId) continue;
      if (other.roomCode !== transport.roomCode) continue;
      if (this.canCommunicate(transport.peerId, other.peerId)) {
        this.linkPair(transport, other);
      }
    }
  }

  unregister(peerId: string): void {
    const target = this.transports.get(peerId);
    if (!target) return;
    this.transports.delete(peerId);
    for (const other of this.transports.values()) {
      other._dropConnection(peerId);
    }
    target._dropAllConnections();
  }

  connectPair(fromPeerId: string, toPeerId: string): void {
    const a = this.transports.get(fromPeerId);
    const b = this.transports.get(toPeerId);
    if (!a || !b || a.peerId === b.peerId) return;
    if (!this.canCommunicate(a.peerId, b.peerId)) return;
    this.linkPair(a, b);
  }

  private linkPair(a: InMemoryMeshTransport, b: InMemoryMeshTransport): void {
    a._addConnection(b.peerId);
    b._addConnection(a.peerId);
  }

  deliver(fromPeerId: string, toPeerId: string, msg: NetMessage): boolean {
    const sender = this.transports.get(fromPeerId);
    const receiver = this.transports.get(toPeerId);
    if (!sender || !receiver) return false;
    if (!sender.getConnectedPeerIds().includes(toPeerId)) return false;
    if (!this.canCommunicate(fromPeerId, toPeerId)) return false;

    const cloned = structuredClone(msg);
    if (this.interceptor && !this.interceptor(fromPeerId, toPeerId, cloned)) {
      return false;
    }
    receiver._receive(fromPeerId, cloned);
    return true;
  }
}

export class InMemoryMeshTransport implements MeshTransport {
  readonly peerId: string;
  readonly roomCode: string;
  private readonly hub: InMemoryMeshHub;
  private readonly peers = new Set<string>();
  private readonly peerConnectedCbs = new Set<(id: string) => void>();
  private readonly peerDisconnectedCbs = new Set<(id: string) => void>();
  private readonly messageCbs = new Set<(id: string, msg: NetMessage) => void>();
  private readonly statusCbs = new Set<(s: TransportStatus, d?: string) => void>();
  private connected = false;

  constructor(hub: InMemoryMeshHub, peerId: string, roomCode: string) {
    this.hub = hub;
    this.peerId = peerId;
    this.roomCode = roomCode;
  }

  async connect(): Promise<string> {
    if (this.connected) return this.peerId;
    this.connected = true;
    this.emitStatus('open');
    this.hub.register(this);
    return this.peerId;
  }

  disconnect(): void {
    if (!this.connected) return;
    this.connected = false;
    this.hub.unregister(this.peerId);
    this.emitStatus('closed');
  }

  connectToPeer(remotePeerId: string): void {
    if (!this.connected) return;
    this.hub.connectPair(this.peerId, remotePeerId);
  }

  send(remotePeerId: string, msg: NetMessage): boolean {
    if (!this.connected) return false;
    return this.hub.deliver(this.peerId, remotePeerId, msg);
  }

  broadcast(msg: NetMessage): void {
    if (!this.connected) return;
    for (const remoteId of Array.from(this.peers)) {
      this.hub.deliver(this.peerId, remoteId, msg);
    }
  }

  getConnectedPeerIds(): string[] {
    return Array.from(this.peers);
  }

  onPeerConnected(cb: (remotePeerId: string) => void): () => void {
    this.peerConnectedCbs.add(cb);
    return () => this.peerConnectedCbs.delete(cb);
  }

  onPeerDisconnected(cb: (remotePeerId: string) => void): () => void {
    this.peerDisconnectedCbs.add(cb);
    return () => this.peerDisconnectedCbs.delete(cb);
  }

  onMessage(cb: (remotePeerId: string, msg: NetMessage) => void): () => void {
    this.messageCbs.add(cb);
    return () => this.messageCbs.delete(cb);
  }

  onStatusChange(
    cb: (status: TransportStatus, detail?: string) => void,
  ): () => void {
    this.statusCbs.add(cb);
    return () => this.statusCbs.delete(cb);
  }

  _addConnection(remotePeerId: string): void {
    if (this.peers.has(remotePeerId)) return;
    this.peers.add(remotePeerId);
    for (const cb of Array.from(this.peerConnectedCbs)) {
      cb(remotePeerId);
    }
  }

  _dropConnection(remotePeerId: string): void {
    if (!this.peers.delete(remotePeerId)) return;
    for (const cb of Array.from(this.peerDisconnectedCbs)) {
      cb(remotePeerId);
    }
  }

  _dropAllConnections(): void {
    const old = Array.from(this.peers);
    this.peers.clear();
    for (const id of old) {
      for (const cb of Array.from(this.peerDisconnectedCbs)) {
        cb(id);
      }
    }
  }

  _receive(remotePeerId: string, msg: NetMessage): void {
    if (!this.connected) return;
    for (const cb of Array.from(this.messageCbs)) {
      cb(remotePeerId, msg);
    }
  }

  private emitStatus(status: TransportStatus, detail?: string): void {
    for (const cb of Array.from(this.statusCbs)) {
      cb(status, detail);
    }
  }
}
