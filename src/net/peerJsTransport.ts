import Peer, { DataConnection } from 'peerjs';
import {
  MeshTransport,
  ROOM_SLOT_COUNT,
  TransportStatus,
  getAllRoomSlotPeerIds,
  makeRoomSlotPeerId,
  normalizeRoomCode,
} from './transport';
import { NetMessage } from './types';

export interface PeerJsTransportOptions {
  readonly roomCode: string;
  readonly probeIntervalMs?: number;
  readonly outboundTimeoutMs?: number;
  readonly extraIceServers?: readonly RTCIceServer[];
}

export const DEFAULT_STUN_ICE_SERVERS: readonly RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/**
 * PeerJS `serialization: 'json'` kanalı 16.300 bayt (chunkedMTU) ve üzeri mesajlarda
 * `message-too-big` hatası fırlatıp bağlantıyı düşürür. 106 taşlı oyun durumu kolayca
 * 16–40 KB'ye ulaştığı için eşik üstü mesajlar UTF-8 + Base64 parçalar halinde gönderilir.
 */
export const MAX_DIRECT_JSON_BYTES = 11_000;
export const CHUNK_RAW_BYTES = 6_000;
const MAX_CHUNKS_PER_MESSAGE = 512;
const MAX_PENDING_CHUNK_GROUPS = 16;
const CHUNK_GROUP_TTL_MS = 30_000;

export interface WireChunkFrame {
  readonly __ckChunk: 1;
  readonly id: number;
  readonly idx: number;
  readonly total: number;
  readonly b64: string;
}

const wireEncoder = new TextEncoder();
const wireDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWireChunkFrame(raw: unknown): raw is WireChunkFrame {
  if (typeof raw !== 'object' || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.__ckChunk === 1 &&
    typeof obj.id === 'number' &&
    Number.isInteger(obj.id) &&
    typeof obj.idx === 'number' &&
    Number.isInteger(obj.idx) &&
    typeof obj.total === 'number' &&
    Number.isInteger(obj.total) &&
    typeof obj.b64 === 'string'
  );
}

/**
 * Küçük NetMessage'ları doğrudan tek JSON nesnesi olarak bırakır;
 * MAX_DIRECT_JSON_BYTES sınırını aşan mesajları UTF-8 güvenli Base64 parçalara böler.
 * Her parça PeerJS'nin 16.300 bayt sınırının güvenle altında (~8.1 KB) kalır.
 */
export function encodeWireFrames(
  msg: NetMessage,
  nextChunkId: () => number,
): Array<NetMessage | WireChunkFrame> {
  const utf8 = wireEncoder.encode(JSON.stringify(msg));
  if (utf8.byteLength <= MAX_DIRECT_JSON_BYTES) {
    return [msg];
  }

  const id = nextChunkId();
  const total = Math.ceil(utf8.byteLength / CHUNK_RAW_BYTES);
  const frames: WireChunkFrame[] = [];
  for (let idx = 0; idx < total; idx++) {
    const start = idx * CHUNK_RAW_BYTES;
    const slice = utf8.subarray(start, Math.min(utf8.byteLength, start + CHUNK_RAW_BYTES));
    frames.push({
      __ckChunk: 1,
      id,
      idx,
      total,
      b64: bytesToBase64(slice),
    });
  }
  return frames;
}

interface PendingChunkGroup {
  readonly total: number;
  readonly parts: Array<Uint8Array | null>;
  receivedCount: number;
  updatedAtMs: number;
}

export class WireChunkReassembler {
  private readonly groups = new Map<number, PendingChunkGroup>();

  push(raw: unknown, nowMs = Date.now()): NetMessage | null {
    if (typeof raw !== 'object' || raw === null) return null;
    if (!isWireChunkFrame(raw)) {
      return raw as NetMessage;
    }

    if (
      raw.total < 1 ||
      raw.total > MAX_CHUNKS_PER_MESSAGE ||
      raw.idx < 0 ||
      raw.idx >= raw.total
    ) {
      return null;
    }

    this.pruneStale(nowMs);

    let group = this.groups.get(raw.id);
    if (!group || group.total !== raw.total) {
      if (this.groups.size >= MAX_PENDING_CHUNK_GROUPS) {
        const oldestKey = this.groups.keys().next().value;
        if (oldestKey !== undefined) this.groups.delete(oldestKey);
      }
      group = {
        total: raw.total,
        parts: new Array<Uint8Array | null>(raw.total).fill(null),
        receivedCount: 0,
        updatedAtMs: nowMs,
      };
      this.groups.set(raw.id, group);
    }

    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(raw.b64);
    } catch {
      this.groups.delete(raw.id);
      return null;
    }

    if (group.parts[raw.idx] === null) {
      group.receivedCount++;
    }
    group.parts[raw.idx] = bytes;
    group.updatedAtMs = nowMs;

    if (group.receivedCount < group.total) {
      return null;
    }

    this.groups.delete(raw.id);

    let totalLen = 0;
    for (const part of group.parts) {
      if (!part) return null;
      totalLen += part.byteLength;
    }
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const part of group.parts) {
      if (!part) return null;
      merged.set(part, offset);
      offset += part.byteLength;
    }

    try {
      const parsed: unknown = JSON.parse(wireDecoder.decode(merged));
      if (typeof parsed !== 'object' || parsed === null) return null;
      return parsed as NetMessage;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.groups.clear();
  }

  private pruneStale(nowMs: number): void {
    for (const [id, group] of this.groups.entries()) {
      if (nowMs - group.updatedAtMs > CHUNK_GROUP_TTL_MS) {
        this.groups.delete(id);
      }
    }
  }
}

interface PendingOutboundEntry {
  readonly conn: DataConnection;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * PeerJS 'peer-unavailable' hata mesajından (ör. "Could not connect to peer okey101v1-99ETSC-s0")
 * hedef peer ID'sini güvenle ayıklar.
 */
export function extractUnavailablePeerId(message?: string): string | null {
  if (!message) return null;
  const m = /Could not connect to peer\s+([A-Za-z0-9_-]+)/i.exec(message);
  return m?.[1] ?? null;
}

/**
 * Sunucusuz PeerJS tam eşler arası ağ (full mesh) taşıyıcısı.
 * - Oda koduna bağlı sabit 8 slot (s0..s7) kullanır; böylece odayı kuran düşse bile
 *   yeni gelenler veya dönenler diğer bağlı cihazları doğrudan bulur.
 * - Çift yönlü eşzamanlı arama (glare) durumunda küçük peerId'nin kanalını tutar ve
 *   yedek kanalı kapatırken yanlış kopma olayı tetiklemez.
 * - Giden bağlantıları zaman aşımı, 'peer-unavailable' ve ICE 'failed' takibiyle
 *   temizler; takılı kalma (deadlock) olmadan yeniden dener.
 */
export class PeerJsMeshTransport implements MeshTransport {
  private readonly roomCode: string;
  private readonly probeIntervalMs: number;
  private readonly outboundTimeoutMs: number;
  private readonly iceServers: RTCIceServer[];
  private _peerId = '';
  private peer: Peer | null = null;
  private readonly openConnections = new Map<string, DataConnection>();
  private readonly pendingOutbound = new Map<string, PendingOutboundEntry>();
  private readonly silentClosing = new WeakSet<DataConnection>();
  private readonly reassemblers = new WeakMap<DataConnection, WireChunkReassembler>();
  private nextChunkId = 1;
  private readonly peerConnectedCbs = new Set<(id: string) => void>();
  private readonly peerDisconnectedCbs = new Set<(id: string) => void>();
  private readonly messageCbs = new Set<(id: string, msg: NetMessage) => void>();
  private readonly statusCbs = new Set<(s: TransportStatus, d?: string) => void>();
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private fastProbeTickCount = 0;
  private failedIceCount = 0;
  private destroyed = false;

  constructor(options: PeerJsTransportOptions) {
    this.roomCode = normalizeRoomCode(options.roomCode);
    this.probeIntervalMs = options.probeIntervalMs ?? 3500;
    this.outboundTimeoutMs = options.outboundTimeoutMs ?? 7500;
    this.iceServers = [
      ...DEFAULT_STUN_ICE_SERVERS,
      ...(options.extraIceServers ?? []),
    ];
  }

  get peerId(): string {
    return this._peerId;
  }

  getFailedIceCount(): number {
    return this.failedIceCount;
  }

  async connect(): Promise<string> {
    if (this.destroyed) {
      throw new Error('Taşıyıcı kapatılmış.');
    }
    if (this.peer && this._peerId) {
      return this._peerId;
    }

    this.emitStatus('connecting', 'Sinyal sunucusuna bağlanılıyor…');

    let signalingFailureCount = 0;
    for (let slot = 0; slot < ROOM_SLOT_COUNT; slot++) {
      if (this.destroyed) throw new Error('Bağlantı iptal edildi.');
      const candidateId = makeRoomSlotPeerId(this.roomCode, slot);
      const outcome = await this.tryClaimSlot(candidateId);
      if (outcome === 'claimed') {
        this._peerId = candidateId;
        this.emitStatus('open', `Yuva hazır (${candidateId.split('-').pop() ?? 's?'})`);
        this.probeAllSlots();
        this.startProbeLoop();
        return candidateId;
      }
      if (outcome === 'network_error') {
        signalingFailureCount++;
        if (signalingFailureCount >= 3) {
          const msg =
            'Sinyal sunucusuna ulaşılamadı. İnternet veya VPN bağlantınızı kontrol edin.';
          this.emitStatus('error', msg);
          throw new Error(msg);
        }
        await new Promise((r) => setTimeout(r, 400));
      } else {
        await new Promise((r) =>
          setTimeout(r, 30 + Math.floor(Math.random() * 40)),
        );
      }
    }

    const fullMsg = 'Oda bağlantı yuvaları dolu.';
    this.emitStatus('error', fullMsg);
    throw new Error(fullMsg);
  }

  private tryClaimSlot(
    candidateId: string,
  ): Promise<'claimed' | 'unavailable' | 'network_error'> {
    return new Promise((resolve) => {
      let settled = false;
      const peer = new Peer(candidateId, {
        debug: 0,
        config: {
          iceServers: this.iceServers,
        },
      });

      const cleanupBeforeOpen = () => {
        try {
          peer.destroy();
        } catch {
          // Sessizce yoksay
        }
      };

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupBeforeOpen();
        resolve('network_error');
      }, 6500);

      peer.on('open', () => {
        if (settled) {
          cleanupBeforeOpen();
          return;
        }
        settled = true;
        clearTimeout(timeout);
        this.peer = peer;
        this.attachPeerListeners(peer);
        resolve('claimed');
      });

      peer.on('error', (err: { type?: string }) => {
        if (settled) return;
        if (err?.type === 'unavailable-id') {
          settled = true;
          clearTimeout(timeout);
          cleanupBeforeOpen();
          resolve('unavailable');
        } else if (
          err?.type === 'network' ||
          err?.type === 'server-error' ||
          err?.type === 'socket-error' ||
          err?.type === 'socket-closed'
        ) {
          settled = true;
          clearTimeout(timeout);
          cleanupBeforeOpen();
          resolve('network_error');
        }
      });
    });
  }

  private clearPendingOutbound(remotePeerId: string, closeConn = false): void {
    const entry = this.pendingOutbound.get(remotePeerId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pendingOutbound.delete(remotePeerId);
    if (closeConn) {
      this.silentClosing.add(entry.conn);
      try {
        entry.conn.close();
      } catch {
        // Sessizce yoksay
      }
    }
  }

  private attachPeerListeners(peer: Peer): void {
    peer.on('connection', (conn) => {
      this.wireConnection(conn, false);
    });

    peer.on('disconnected', () => {
      if (this.destroyed || !this.peer) return;
      // Sinyal sunucusu koptuysa mevcut WebRTC kanallarını bozmadan yeniden bağlan
      try {
        this.peer.reconnect();
      } catch {
        // Sessizce yoksay
      }
    });

    peer.on('error', (err: { type?: string; message?: string }) => {
      // 'peer-unavailable' boş slot aramalarında normaldir; ilgili giden slotu serbest bırak
      if (err?.type === 'peer-unavailable') {
        const targetId = extractUnavailablePeerId(err.message);
        if (targetId) {
          this.clearPendingOutbound(targetId, true);
        }
        return;
      }
      this.emitStatus('error', err?.message ?? err?.type ?? 'Ağ hatası');
    });
  }

  connectToPeer(remotePeerId: string): void {
    if (this.destroyed || !this.peer || !this._peerId) return;
    if (remotePeerId === this._peerId) return;
    if (this.openConnections.has(remotePeerId)) return;
    if (this.pendingOutbound.has(remotePeerId)) return;

    try {
      const conn = this.peer.connect(remotePeerId, {
        reliable: true,
        serialization: 'json',
      });
      const timer = setTimeout(() => {
        if (this.destroyed) return;
        if (this.pendingOutbound.get(remotePeerId)?.conn === conn) {
          this.clearPendingOutbound(remotePeerId, true);
        }
      }, this.outboundTimeoutMs);
      this.pendingOutbound.set(remotePeerId, { conn, timer });
      this.wireConnection(conn, true);
    } catch {
      this.clearPendingOutbound(remotePeerId, false);
    }
  }

  private watchIceState(conn: DataConnection, remoteId: string): void {
    const pc = (conn as unknown as { peerConnection?: RTCPeerConnection })
      .peerConnection;
    if (!pc || typeof pc.addEventListener !== 'function') return;

    const onIceChange = () => {
      if (this.destroyed) return;
      const state = pc.iceConnectionState;
      if (state === 'failed') {
        this.failedIceCount++;
        if (this.pendingOutbound.get(remoteId)?.conn === conn) {
          this.clearPendingOutbound(remoteId, true);
        }
        if (this.openConnections.size === 0) {
          this.emitStatus(
            'connecting',
            'ice_failed: Doğrudan bağlantı kurulamadı (VPN veya güvenlik duvarı engelliyor olabilir).',
          );
        }
      }
    };

    pc.addEventListener('iceconnectionstatechange', onIceChange);
  }

  private wireConnection(conn: DataConnection, isOutbound: boolean): void {
    const remoteId = conn.peer;
    const reassembler = new WireChunkReassembler();
    this.reassemblers.set(conn, reassembler);

    this.watchIceState(conn, remoteId);

    const handleOpen = () => {
      this.clearPendingOutbound(remoteId, false);
      if (this.destroyed) {
        this.silentClosing.add(conn);
        conn.close();
        return;
      }

      const existing = this.openConnections.get(remoteId);
      if (existing && existing !== conn) {
        // Glare koruması: küçük peerId'nin başlattığı bağlantı kalır, diğeri sessizce kapanır
        const keepIncoming =
          (!isOutbound && remoteId < this._peerId) ||
          (isOutbound && this._peerId < remoteId);
        if (keepIncoming) {
          this.silentClosing.add(existing);
          this.reassemblers.get(existing)?.clear();
          try {
            existing.close();
          } catch {
            // Yoksay
          }
          this.openConnections.set(remoteId, conn);
        } else {
          this.silentClosing.add(conn);
          reassembler.clear();
          try {
            conn.close();
          } catch {
            // Yoksay
          }
        }
        return;
      }

      this.openConnections.set(remoteId, conn);
      this.emitStatus('open');
      for (const cb of Array.from(this.peerConnectedCbs)) {
        cb(remoteId);
      }
    };

    const handleClose = () => {
      reassembler.clear();
      if (this.pendingOutbound.get(remoteId)?.conn === conn) {
        this.clearPendingOutbound(remoteId, false);
      }
      if (this.silentClosing.has(conn)) return;
      if (this.openConnections.get(remoteId) === conn) {
        this.openConnections.delete(remoteId);
        for (const cb of Array.from(this.peerDisconnectedCbs)) {
          cb(remoteId);
        }
      }
    };

    const handleError = () => {
      handleClose();
      // Hata sonrası yarı-açık zombi kanal bırakma; her iki taraf temizce kapanıp yeniden bağlansın
      this.silentClosing.add(conn);
      try {
        conn.close();
      } catch {
        // Yoksay
      }
    };

    conn.on('open', handleOpen);
    conn.on('close', handleClose);
    conn.on('error', handleError);
    conn.on('data', (raw: unknown) => {
      if (this.destroyed) return;
      const decoded = reassembler.push(raw);
      if (!decoded) return;
      for (const cb of Array.from(this.messageCbs)) {
        cb(remoteId, decoded);
      }
    });

    if (conn.open) {
      handleOpen();
    }
  }

  private probeAllSlots(): void {
    const allSlots = getAllRoomSlotPeerIds(this.roomCode);
    for (const slotId of allSlots) {
      if (slotId !== this._peerId) {
        this.connectToPeer(slotId);
      }
    }
  }

  private startProbeLoop(): void {
    if (this.probeTimer !== null) clearInterval(this.probeTimer);
    this.fastProbeTickCount = 0;
    this.probeTimer = setInterval(() => {
      if (this.destroyed) return;
      this.fastProbeTickCount++;
      // Henüz hiç eş bağlı değilse her 3.5 sn'de dene; 4 kişilik odada 3 eşe ulaşana kadar ~10.5 sn'de bir eksik eşleri tara
      if (this.openConnections.size === 0) {
        this.probeAllSlots();
      } else if (this.openConnections.size < 3 && this.fastProbeTickCount % 3 === 0) {
        this.probeAllSlots();
      }
    }, this.probeIntervalMs);
  }

  dropPeer(remotePeerId: string): void {
    const conn = this.openConnections.get(remotePeerId);
    if (!conn) return;
    this.openConnections.delete(remotePeerId);
    this.reassemblers.get(conn)?.clear();
    this.silentClosing.add(conn);
    try {
      conn.close();
    } catch {
      // Yoksay
    }
    for (const cb of Array.from(this.peerDisconnectedCbs)) {
      cb(remotePeerId);
    }
  }

  private sendFramesToConnection(
    remotePeerId: string,
    conn: DataConnection,
    msg: NetMessage,
  ): boolean {
    if (!conn.open) return false;
    const frames = encodeWireFrames(msg, () => this.nextChunkId++);
    try {
      for (const frame of frames) {
        conn.send(frame);
      }
      return true;
    } catch {
      this.dropPeer(remotePeerId);
      return false;
    }
  }

  send(remotePeerId: string, msg: NetMessage): boolean {
    if (this.destroyed) return false;
    const conn = this.openConnections.get(remotePeerId);
    if (!conn || !conn.open) return false;
    return this.sendFramesToConnection(remotePeerId, conn, msg);
  }

  broadcast(msg: NetMessage): void {
    if (this.destroyed) return;
    for (const [remoteId, conn] of Array.from(this.openConnections.entries())) {
      if (!conn.open) continue;
      this.sendFramesToConnection(remoteId, conn, msg);
    }
  }

  getConnectedPeerIds(): string[] {
    return Array.from(this.openConnections.keys());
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

  disconnect(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.probeTimer !== null) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    for (const entry of this.pendingOutbound.values()) {
      clearTimeout(entry.timer);
      this.silentClosing.add(entry.conn);
      try {
        entry.conn.close();
      } catch {
        // Yoksay
      }
    }
    this.pendingOutbound.clear();
    for (const conn of this.openConnections.values()) {
      this.silentClosing.add(conn);
      try {
        conn.close();
      } catch {
        // Yoksay
      }
    }
    this.openConnections.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Yoksay
      }
      this.peer = null;
    }
    this.emitStatus('closed');
  }

  private emitStatus(status: TransportStatus, detail?: string): void {
    for (const cb of Array.from(this.statusCbs)) {
      cb(status, detail);
    }
  }
}
