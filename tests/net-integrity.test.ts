import { describe, expect, it } from 'vitest';
import { createStandardRuleConfig } from '../src/config/ruleConfig';
import {
  applyOkey101Action,
  createOkey101Match,
  redealOkey101CurrentHand,
} from '../src/modes/okey-101';
import {
  PeerDescriptor,
  RoomState,
  SeatSlotState,
  canonicalStringify,
  createReplicatedEnvelope,
  electExecutor,
  isHigherAuthority,
  reconcileSnapshots,
  sha256Hex,
  validateOkey101TileConservation,
  validateRoomSnapshotIntegrity,
} from '../src/net';

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeRoomState(seed: number, scoresOverride?: [number, number, number, number]): RoomState {
  const rng = createSeededRng(seed);
  const config = createStandardRuleConfig();
  const baseMatch = createOkey101Match({
    matchId: 'match-int-1',
    config,
    dealerSeat: 0,
    seatPlayerIds: ['p0', 'p1', 'p2', 'p3'],
    rng,
  });
  const match = scoresOverride
    ? {
        ...baseMatch,
        scores: scoresOverride,
        completedHands: [
          {
            handNumber: 1,
            finishKind: 'normal' as const,
            winnerSeat: 0 as const,
            scoresBySeat: scoresOverride,
            penalties: [],
          },
        ],
        hand: { ...baseMatch.hand, handNumber: 2 },
      }
    : baseMatch;

  const seats = [0, 1, 2, 3].map(
    (s): SeatSlotState => ({
      seat: s as 0 | 1 | 2 | 3,
      controller: 'human',
      activePlayerId: `p${s}`,
      activeDisplayName: `Oyuncu ${s}`,
      startedAsBot: false,
      originalPlayerId: `p${s}`,
      originalDisplayName: `Oyuncu ${s}`,
      creditedPlayerId: `p${s}`,
      creditedDisplayName: `Oyuncu ${s}`,
      excludeFromStats: false,
      connected: true,
      disconnectedAtMs: null,
      ready: true,
    }),
  ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

  return {
    roomCode: 'TEST01',
    creatorPlayerId: 'p0',
    executorPlayerId: 'p0',
    config,
    phase: 'playing',
    seats,
    playerJoinOrder: { p0: 1, p1: 2, p2: 3, p3: 4 },
    nextJoinSeq: 5,
    match,
    finalMatchRecord: null,
    nextHandReadyPlayerIds: [],
    botContinueVotes: {},
    takeoverRequests: [],
    mola: {
      requestPlayerIds: [],
      active: false,
      endsAtMs: null,
      readyPlayerIds: [],
    },
    lastNotice: null,
  };
}

describe('Aşama 4: SHA-256 Bütünlük, 106 Taş Korunumu, Uzlaştırma ve Yürütücü Seçimi', () => {
  it('sha256Hex ve canonicalStringify deterministiktir ve bilinen SHA-256 vektörüyle eşleşir', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(canonicalStringify({ b: 2, a: 1 })).toBe(
      canonicalStringify({ a: 1, b: 2 }),
    );
  });

  it('validateOkey101TileConservation geçerli elde 106 taşı doğrular, eksik veya mükerrer taşı yakalar', () => {
    const state = makeRoomState(42);
    expect(validateOkey101TileConservation(state.match!.hand).ok).toBe(true);

    // Bir taş atıldığında da 106 taş korunur
    const startSeat = state.match!.hand.startingSeat;
    const discardTile = state.match!.hand.hands[startSeat][0]!;
    const afterDiscard = applyOkey101Action(state.match!, {
      type: 'discard',
      seat: startSeat,
      tileId: discardTile.id,
    });
    expect(afterDiscard.ok).toBe(true);
    expect(validateOkey101TileConservation(afterDiscard.state.hand).ok).toBe(true);

    // Eksik taş bozulması (105 taş)
    const missingTileHand = {
      ...state.match!.hand,
      drawPile: state.match!.hand.drawPile.slice(1),
    };
    expect(validateOkey101TileConservation(missingTileHand).ok).toBe(false);

    // Mükerrer taş bozulması (106 taş ama biri kopya, biri eksik)
    const dupHand = {
      ...state.match!.hand,
      drawPile: [
        state.match!.hand.indicator,
        ...state.match!.hand.drawPile.slice(1),
      ],
    };
    expect(validateOkey101TileConservation(dupHand).ok).toBe(false);
  });

  it('reconcileSnapshots bozuk özeti ve bozuk 106 taş sayımını (özeti yenilense bile!) reddeder', () => {
    const stV5 = makeRoomState(10);
    const validV5 = createReplicatedEnvelope({
      roomCode: 'TEST01',
      epoch: 1,
      version: 5,
      executorPlayerId: 'p0',
      roomState: stV5,
    });

    // 1) Bozuk hash'li ama daha yüksek sürümlü kopya
    const badHashV9 = {
      ...validV5,
      version: 9,
      stateHash: '0'.repeat(64),
    };

    // 2) 106 taş sayımı bozulmuş ama hash'i YENİDEN HESAPLANMIŞ daha yüksek sürümlü kopya!
    const brokenTilesState: RoomState = {
      ...stV5,
      match: {
        ...stV5.match!,
        hand: {
          ...stV5.match!.hand,
          drawPile: stV5.match!.hand.drawPile.slice(1),
        },
      },
    };
    const brokenTilesV8 = createReplicatedEnvelope({
      roomCode: 'TEST01',
      epoch: 1,
      version: 8,
      executorPlayerId: 'p0',
      roomState: brokenTilesState,
    });
    expect(validateRoomSnapshotIntegrity(brokenTilesV8).ok).toBe(false);

    const res = reconcileSnapshots([
      { peerId: 's0', isExecutor: true, envelope: validV5 },
      { peerId: 's1', isExecutor: false, envelope: badHashV9 },
      { peerId: 's2', isExecutor: false, envelope: brokenTilesV8 },
    ]);

    expect(res.status).toBe('resolved');
    if (res.status === 'resolved') {
      expect(res.winner.version).toBe(5);
      expect(res.winner.stateHash).toBe(validV5.stateHash);
      expect([...res.corruptPeerIds].sort()).toEqual(['s1', 's2']);
    }
  });

  it('reconcileSnapshots aynı sürümde çoğunluğu, eşitlikte yürütücüyü seçer; hepsi bozuksa all_corrupt döner', () => {
    const envA = createReplicatedEnvelope({
      roomCode: 'TEST01',
      epoch: 1,
      version: 10,
      executorPlayerId: 'p0',
      roomState: makeRoomState(101),
    });
    const envB = createReplicatedEnvelope({
      roomCode: 'TEST01',
      epoch: 1,
      version: 10,
      executorPlayerId: 'p0',
      roomState: makeRoomState(202),
    });

    // 2'ye 1 çoğunluk (envB kazanır, yürütücü envA olsa bile!)
    const maj = reconcileSnapshots([
      { peerId: 's0', isExecutor: true, envelope: envA },
      { peerId: 's1', isExecutor: false, envelope: envB },
      { peerId: 's2', isExecutor: false, envelope: envB },
    ]);
    expect(maj.status).toBe('resolved');
    if (maj.status === 'resolved') {
      expect(maj.winner.stateHash).toBe(envB.stateHash);
      expect(maj.outdatedPeerIds).toEqual(['s0']);
    }

    // 2'ye 2 eşitlik (yürütücünün kopyası envA kazanır!)
    const tie = reconcileSnapshots([
      { peerId: 's0', isExecutor: true, envelope: envA },
      { peerId: 's1', isExecutor: false, envelope: envA },
      { peerId: 's2', isExecutor: false, envelope: envB },
      { peerId: 's3', isExecutor: false, envelope: envB },
    ]);
    expect(tie.status).toBe('resolved');
    if (tie.status === 'resolved') {
      expect(tie.winner.stateHash).toBe(envA.stateHash);
    }

    // Hiç sağlam kopya yoksa all_corrupt döner ve redealOkey101CurrentHand önceki ellerin puanlarını korur
    const stWithPrevScores = makeRoomState(303, [-101, 45, 70, 90]);
    const corruptEnv = {
      ...createReplicatedEnvelope({
        roomCode: 'TEST01',
        epoch: 1,
        version: 12,
        executorPlayerId: 'p0',
        roomState: stWithPrevScores,
      }),
      stateHash: 'f'.repeat(64),
    };
    const allCorrupt = reconcileSnapshots([
      { peerId: 's0', isExecutor: true, envelope: corruptEnv },
      { peerId: 's1', isExecutor: false, envelope: corruptEnv },
    ]);
    expect(allCorrupt.status).toBe('all_corrupt');
    if (allCorrupt.status === 'all_corrupt') {
      const redealt = redealOkey101CurrentHand(
        allCorrupt.fallbackEnvelope!.roomState.match!,
        createSeededRng(404),
      );
      expect(redealt.scores).toEqual([-101, 45, 70, 90]);
      expect(redealt.hand.handNumber).toBe(2);
      expect(validateOkey101TileConservation(redealt.hand).ok).toBe(true);
    }
  });

  it('electExecutor masaüstünü telefondan ve erken giriş sırasını geç olandan üstün tutar', () => {
    const mobileFirst: PeerDescriptor = {
      peerId: 's0',
      playerId: 'p-mobile-1',
      displayName: 'Tel 1',
      deviceType: 'mobile',
    };
    const desktopLate: PeerDescriptor = {
      peerId: 's1',
      playerId: 'p-desk-2',
      displayName: 'PC 2',
      deviceType: 'desktop',
    };
    const desktopEarlier: PeerDescriptor = {
      peerId: 's2',
      playerId: 'p-desk-1',
      displayName: 'PC 1',
      deviceType: 'desktop',
    };
    const mobileSecond: PeerDescriptor = {
      peerId: 's3',
      playerId: 'p-mobile-2',
      displayName: 'Tel 2',
      deviceType: 'mobile',
    };

    const joinOrder = {
      'p-mobile-1': 1,
      'p-desk-1': 2,
      'p-desk-2': 3,
      'p-mobile-2': 4,
    };

    // Masaüstü varsa en erken giren masaüstü seçilir
    expect(
      electExecutor([mobileFirst, desktopLate, desktopEarlier, mobileSecond], joinOrder)
        ?.playerId,
    ).toBe('p-desk-1');

    // Masaüstü yoksa en erken giren telefon seçilir
    expect(electExecutor([mobileSecond, mobileFirst], joinOrder)?.playerId).toBe(
      'p-mobile-1',
    );

    // Split-brain yetki karşılaştırması: yüksek epoch her zaman kazanır; eşit epoch'ta PC > telefon
    expect(
      isHigherAuthority(
        { epoch: 3, peer: mobileSecond },
        { epoch: 2, peer: desktopEarlier },
        joinOrder,
      ),
    ).toBe(true);
    expect(
      isHigherAuthority(
        { epoch: 2, peer: desktopEarlier },
        { epoch: 2, peer: mobileFirst },
        joinOrder,
      ),
    ).toBe(true);
  });
});
