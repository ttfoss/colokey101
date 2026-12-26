import { getOkeySpecFromIndicator } from '../core/tiles';
import { Tile } from '../core/types';
import { Okey101HandState } from '../modes/okey-101/types';
import { ReplicatedRoomEnvelope, RoomState } from './types';

// --- SAF TS SENKRON SHA-256 (0 BAĞIMLILIK, DETERMINİSTİK) ---
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Hex(input: string): string {
  const encoder = new TextEncoder();
  const data = encoder.encode(input);
  const bitLen = data.length * 8;

  // Padding: 0x80 + zeros + 64-bit big-endian bit length
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(',')}}`;
}

export function computeRoomStateHash(roomState: RoomState): string {
  return sha256Hex(canonicalStringify(roomState));
}

export function createReplicatedEnvelope(params: {
  readonly roomCode: string;
  readonly epoch: number;
  readonly version: number;
  readonly executorPlayerId: string;
  readonly roomState: RoomState;
}): ReplicatedRoomEnvelope {
  return {
    roomCode: params.roomCode,
    epoch: params.epoch,
    version: params.version,
    executorPlayerId: params.executorPlayerId,
    stateHash: computeRoomStateHash(params.roomState),
    roomState: params.roomState,
  };
}

export type IntegrityCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/**
 * Madde 18: 106 taş sayımı ve tekilliği doğrulaması.
 * Tüm aktif alanlar (gösterge, deste, 4 el, 4 atılan yığını, açık perler,
 * açık çiftler ve varsa bitiş taşı) toplamda 0..105 arası tam 106 benzersiz taş içermelidir.
 */
export function validateOkey101TileConservation(
  hand: Okey101HandState,
): IntegrityCheckResult {
  if (!hand || typeof hand !== 'object') {
    return { ok: false, reason: 'El durumu eksik.' };
  }
  if (!hand.indicator || hand.indicator.kind !== 'number') {
    return { ok: false, reason: 'Gösterge geçerli bir sayılı taş değil.' };
  }

  const expectedOkey = getOkeySpecFromIndicator(hand.indicator);
  if (
    !hand.okeySpec ||
    hand.okeySpec.color !== expectedOkey.color ||
    hand.okeySpec.number !== expectedOkey.number
  ) {
    return { ok: false, reason: 'Okey tanımı göstergeyle uyuşmuyor.' };
  }

  if (!Array.isArray(hand.hands) || hand.hands.length !== 4) {
    return { ok: false, reason: 'Oyuncu elleri 4 koltuk içermiyor.' };
  }
  if (!Array.isArray(hand.discardPiles) || hand.discardPiles.length !== 4) {
    return { ok: false, reason: 'Atılan taş yığınları 4 koltuk içermiyor.' };
  }

  const allTiles: Tile[] = [hand.indicator];
  if (!Array.isArray(hand.drawPile)) {
    return { ok: false, reason: 'Deste dizisi geçersiz.' };
  }
  allTiles.push(...hand.drawPile);

  for (const h of hand.hands) {
    if (!Array.isArray(h)) return { ok: false, reason: 'Oyuncu eli dizi değil.' };
    allTiles.push(...h);
  }
  for (const pile of hand.discardPiles) {
    if (!Array.isArray(pile)) return { ok: false, reason: 'Atılan yığını dizi değil.' };
    allTiles.push(...pile);
  }
  if (!Array.isArray(hand.tableMelds) || !Array.isArray(hand.tablePairs)) {
    return { ok: false, reason: 'Masa per/çift listesi geçersiz.' };
  }
  for (const meld of hand.tableMelds) {
    if (!meld || !Array.isArray(meld.slots)) {
      return { ok: false, reason: 'Masa peri bozuk.' };
    }
    for (const slot of meld.slots) {
      if (!slot || !slot.tile) {
        return { ok: false, reason: 'Masa peri yuvası bozuk.' };
      }
      allTiles.push(slot.tile);
    }
  }
  for (const pair of hand.tablePairs) {
    if (!pair || !Array.isArray(pair.tiles) || pair.tiles.length !== 2) {
      return { ok: false, reason: 'Masa çifti bozuk.' };
    }
    allTiles.push(pair.tiles[0], pair.tiles[1]);
  }
  if (hand.finishTile !== null && hand.finishTile !== undefined) {
    allTiles.push(hand.finishTile);
  }

  if (allTiles.length !== 106) {
    return {
      ok: false,
      reason: `106 taş sayımı bozuk (bulunan: ${allTiles.length}).`,
    };
  }

  const seen = new Set<number>();
  for (const t of allTiles) {
    if (
      !t ||
      typeof t.id !== 'number' ||
      !Number.isInteger(t.id) ||
      t.id < 0 ||
      t.id > 105
    ) {
      return { ok: false, reason: `Geçersiz taş kimliği: ${String(t?.id)}` };
    }
    if (seen.has(t.id)) {
      return { ok: false, reason: `Mükerrer taş tespit edildi: ${t.id}` };
    }
    seen.add(t.id);
  }

  if (seen.size !== 106) {
    return { ok: false, reason: `Eksik taş kimliği var (benzersiz: ${seen.size}).` };
  }

  return { ok: true };
}

export function validateRoomSnapshotIntegrity(
  envelope: unknown,
): IntegrityCheckResult {
  if (typeof envelope !== 'object' || envelope === null) {
    return { ok: false, reason: 'Kopya nesnesi boş.' };
  }

  const env = envelope as Partial<ReplicatedRoomEnvelope>;
  if (
    typeof env.roomCode !== 'string' ||
    env.roomCode.length === 0 ||
    typeof env.epoch !== 'number' ||
    !Number.isInteger(env.epoch) ||
    env.epoch < 0 ||
    typeof env.version !== 'number' ||
    !Number.isInteger(env.version) ||
    env.version < 0 ||
    typeof env.executorPlayerId !== 'string' ||
    typeof env.stateHash !== 'string' ||
    env.stateHash.length !== 64 ||
    typeof env.roomState !== 'object' ||
    env.roomState === null
  ) {
    return { ok: false, reason: 'Kopya zarf alanları geçersiz.' };
  }

  const state = env.roomState;
  if (state.roomCode !== env.roomCode) {
    return { ok: false, reason: 'Oda kodu zarf ile uyuşmuyor.' };
  }
  if (!Array.isArray(state.seats) || state.seats.length !== 4) {
    return { ok: false, reason: 'Koltuk dizisi geçersiz.' };
  }

  const expectedHash = computeRoomStateHash(state);
  if (expectedHash !== env.stateHash) {
    return { ok: false, reason: 'Durum özeti (hash) tutmuyor.' };
  }

  if (state.match !== null) {
    if (
      !Array.isArray(state.match.scores) ||
      state.match.scores.length !== 4 ||
      !Array.isArray(state.match.seatPlayerIds) ||
      state.match.seatPlayerIds.length !== 4
    ) {
      return { ok: false, reason: 'Maç puan/koltuk yapısı bozuk.' };
    }
    const tileCheck = validateOkey101TileConservation(state.match.hand);
    if (!tileCheck.ok) return tileCheck;
  }

  return { ok: true };
}

export interface SnapshotCandidate {
  readonly peerId: string;
  readonly isExecutor: boolean;
  readonly envelope: ReplicatedRoomEnvelope | null;
}

export type ReconcileResult =
  | {
      readonly status: 'resolved';
      readonly winner: ReplicatedRoomEnvelope;
      readonly corruptPeerIds: readonly string[];
      readonly outdatedPeerIds: readonly string[];
    }
  | {
      readonly status: 'all_corrupt';
      readonly corruptPeerIds: readonly string[];
      readonly fallbackEnvelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly status: 'empty';
    };

/**
 * Madde 18 kopya uzlaştırma algoritması:
 * 1) Özeti tutmayan veya 106 taş sayımı bozuk kopyalar yok sayılır.
 * 2) Sağlam kopyalarda en yüksek sürüm geçerlidir.
 * 3) Aynı sürümde fark varsa çoğunluk, eşitlikte yürütücünün kopyası geçerli sayılır.
 * 4) Hiç sağlam kopya yoksa `all_corrupt` döner (el önceki puanlarla yeniden dağıtılır).
 */
export function reconcileSnapshots(
  candidates: readonly SnapshotCandidate[],
): ReconcileResult {
  const nonNull = candidates.filter((c) => c.envelope !== null);
  if (nonNull.length === 0) {
    return { status: 'empty' };
  }

  const valid: Array<{
    readonly peerId: string;
    readonly isExecutor: boolean;
    readonly envelope: ReplicatedRoomEnvelope;
  }> = [];
  const corruptPeerIds: string[] = [];

  for (const c of nonNull) {
    const check = validateRoomSnapshotIntegrity(c.envelope);
    if (check.ok && c.envelope) {
      valid.push({
        peerId: c.peerId,
        isExecutor: c.isExecutor,
        envelope: c.envelope,
      });
    } else {
      corruptPeerIds.push(c.peerId);
    }
  }

  if (valid.length === 0) {
    // En yüksek sürümlü (veya yürütücü) ham kopyayı önceki ellerin puanlarını kurtarmak için ver
    const sortedRaw = [...nonNull].sort((a, b) => {
      const vA = typeof a.envelope?.version === 'number' ? a.envelope.version : -1;
      const vB = typeof b.envelope?.version === 'number' ? b.envelope.version : -1;
      if (vB !== vA) return vB - vA;
      if (a.isExecutor !== b.isExecutor) return a.isExecutor ? -1 : 1;
      return a.peerId.localeCompare(b.peerId);
    });
    return {
      status: 'all_corrupt',
      corruptPeerIds,
      fallbackEnvelope: sortedRaw[0]?.envelope ?? null,
    };
  }

  let maxVersion = -1;
  for (const v of valid) {
    if (v.envelope.version > maxVersion) {
      maxVersion = v.envelope.version;
    }
  }

  const topVersion = valid.filter((v) => v.envelope.version === maxVersion);

  interface HashGroup {
    readonly stateHash: string;
    readonly envelope: ReplicatedRoomEnvelope;
    count: number;
    hasExecutor: boolean;
    minPeerId: string;
  }

  const groups = new Map<string, HashGroup>();
  for (const item of topVersion) {
    const key = item.envelope.stateHash;
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
      if (item.isExecutor) existing.hasExecutor = true;
      if (item.peerId < existing.minPeerId) existing.minPeerId = item.peerId;
    } else {
      groups.set(key, {
        stateHash: key,
        envelope: item.envelope,
        count: 1,
        hasExecutor: item.isExecutor,
        minPeerId: item.peerId,
      });
    }
  }

  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.hasExecutor !== b.hasExecutor) return a.hasExecutor ? -1 : 1;
    return a.minPeerId.localeCompare(b.minPeerId);
  });

  const winner = sortedGroups[0]!.envelope;
  const outdatedPeerIds: string[] = [];

  for (const item of valid) {
    if (
      item.envelope.version !== winner.version ||
      item.envelope.stateHash !== winner.stateHash
    ) {
      outdatedPeerIds.push(item.peerId);
    }
  }

  return {
    status: 'resolved',
    winner,
    corruptPeerIds,
    outdatedPeerIds,
  };
}
