import { canonicalStringify, sha256Hex } from '../core/hash';
import { getOkeySpecFromIndicator } from '../core/tiles';
import { Tile } from '../core/types';
import { Okey101HandState } from '../modes/okey-101/types';
import { ReplicatedRoomEnvelope, RoomState } from './types';

export { canonicalStringify, sha256Hex };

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
    if (b.envelope.epoch !== a.envelope.epoch) {
      return b.envelope.epoch - a.envelope.epoch;
    }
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
