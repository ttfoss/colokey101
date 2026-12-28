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
          try {
            existing.close();
          } catch {
            // Yoksay
          }
          this.openConnections.set(remoteId, conn);
        } else {
          this.silentClosing.add(conn);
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

    conn.on('open', handleOpen);
    conn.on('close', handleClose);
    conn.on('error', handleClose);
    conn.on('data', (raw: unknown) => {
      if (this.destroyed) return;
      if (typeof raw !== 'object' || raw === null) return;
      for (const cb of Array.from(this.messageCbs)) {
        cb(remoteId, raw as NetMessage);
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
      // Henüz hiç eş bağlı değilse her 3.5 sn'de dene; bağlıyken 3 tikte bir (~10.5 sn) eksik eşleri tara
      if (this.openConnections.size === 0) {
        this.probeAllSlots();
      } else if (this.openConnections.size < 4 && this.fastProbeTickCount % 3 === 0) {
        this.probeAllSlots();
      }
    }, this.probeIntervalMs);
  }

  send(remotePeerId: string, msg: NetMessage): boolean {
    if (this.destroyed) return false;
    const conn = this.openConnections.get(remotePeerId);
    if (!conn || !conn.open) return false;
    try {
      conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  broadcast(msg: NetMessage): void {
    if (this.destroyed) return;
    for (const [remoteId, conn] of this.openConnections.entries()) {
      if (!conn.open) continue;
      try {
        conn.send(msg);
      } catch {
        this.openConnections.delete(remoteId);
      }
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
