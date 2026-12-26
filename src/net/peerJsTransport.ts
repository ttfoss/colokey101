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
}

/**
 * Sunucusuz PeerJS tam eşler arası ağ (full mesh) taşıyıcısı.
 * - Oda koduna bağlı sabit 8 slot (s0..s7) kullanır; böylece odayı kuran düşse bile
 *   yeni gelenler veya dönenler diğer bağlı cihazları doğrudan bulur.
 * - Çift yönlü eşzamanlı arama (glare) durumunda küçük peerId'nin kanalını tutar ve
 *   yedek kanalı kapatırken yanlış kopma olayı tetiklemez.
 */
export class PeerJsMeshTransport implements MeshTransport {
  private readonly roomCode: string;
  private readonly probeIntervalMs: number;
  private _peerId = '';
  private peer: Peer | null = null;
  private readonly openConnections = new Map<string, DataConnection>();
  private readonly pendingOutbound = new Set<string>();
  private readonly silentClosing = new WeakSet<DataConnection>();
  private readonly peerConnectedCbs = new Set<(id: string) => void>();
  private readonly peerDisconnectedCbs = new Set<(id: string) => void>();
  private readonly messageCbs = new Set<(id: string, msg: NetMessage) => void>();
  private readonly statusCbs = new Set<(s: TransportStatus, d?: string) => void>();
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;

  constructor(options: PeerJsTransportOptions) {
    this.roomCode = normalizeRoomCode(options.roomCode);
    this.probeIntervalMs = options.probeIntervalMs ?? 10_000;
  }

  get peerId(): string {
    return this._peerId;
  }

  async connect(): Promise<string> {
    if (this.destroyed) {
      throw new Error('Taşıyıcı kapatılmış.');
    }
    if (this.peer && this._peerId) {
      return this._peerId;
    }

    this.emitStatus('connecting');

    for (let slot = 0; slot < ROOM_SLOT_COUNT; slot++) {
      if (this.destroyed) throw new Error('Bağlantı iptal edildi.');
      const candidateId = makeRoomSlotPeerId(this.roomCode, slot);
      const claimed = await this.tryClaimSlot(candidateId);
      if (claimed) {
        this._peerId = candidateId;
        this.emitStatus('open');
        this.probeAllSlots();
        this.startProbeLoop();
        return candidateId;
      }
      await new Promise((r) => setTimeout(r, 30 + Math.floor(Math.random() * 40)));
    }

    this.emitStatus('error', 'Oda bağlantı yuvaları dolu.');
    throw new Error('Oda bağlantı yuvaları dolu.');
  }

  private tryClaimSlot(candidateId: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const peer = new Peer(candidateId, {
        debug: 0,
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
        resolve(false);
      }, 6000);

      peer.on('open', () => {
        if (settled) {
          cleanupBeforeOpen();
          return;
        }
        settled = true;
        clearTimeout(timeout);
        this.peer = peer;
        this.attachPeerListeners(peer);
        resolve(true);
      });

      peer.on('error', (err: { type?: string }) => {
        if (settled) return;
        if (err?.type === 'unavailable-id') {
          settled = true;
          clearTimeout(timeout);
          cleanupBeforeOpen();
          resolve(false);
        } else if (
          err?.type === 'network' ||
          err?.type === 'server-error' ||
          err?.type === 'socket-error' ||
          err?.type === 'socket-closed'
        ) {
          settled = true;
          clearTimeout(timeout);
          cleanupBeforeOpen();
          resolve(false);
        }
      });
    });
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
      // 'peer-unavailable' boş slot aramalarında normaldir; sessizce yoksay
      if (err?.type === 'peer-unavailable') return;
      this.emitStatus('error', err?.message ?? err?.type ?? 'Ağ hatası');
    });
  }

  connectToPeer(remotePeerId: string): void {
    if (this.destroyed || !this.peer || !this._peerId) return;
    if (remotePeerId === this._peerId) return;
    if (this.openConnections.has(remotePeerId)) return;
    if (this.pendingOutbound.has(remotePeerId)) return;

    this.pendingOutbound.add(remotePeerId);
    try {
      const conn = this.peer.connect(remotePeerId, {
        reliable: true,
        serialization: 'json',
      });
      this.wireConnection(conn, true);
    } catch {
      this.pendingOutbound.delete(remotePeerId);
    }
  }

  private wireConnection(conn: DataConnection, isOutbound: boolean): void {
    const remoteId = conn.peer;

    const handleOpen = () => {
      this.pendingOutbound.delete(remoteId);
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
      for (const cb of Array.from(this.peerConnectedCbs)) {
        cb(remoteId);
      }
    };

    const handleClose = () => {
      this.pendingOutbound.delete(remoteId);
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
    this.probeTimer = setInterval(() => {
      if (this.destroyed) return;
      if (this.openConnections.size < 4) {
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
    for (const conn of this.openConnections.values()) {
      this.silentClosing.add(conn);
      try {
        conn.close();
      } catch {
        // Yoksay
      }
    }
    this.openConnections.clear();
    this.pendingOutbound.clear();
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
