import { RuleConfig, createStandardRuleConfig } from '../../config/ruleConfig';
import {
  isRealOkey,
  prepareDeck,
  resolveTile,
  validateMeld,
  validatePair,
} from '../../core';
import {
  OkeySpec,
  Rng,
  TILE_COLORS,
  Tile,
  TileColor,
} from '../../core/types';
import {
  FinishKind,
  HandPenaltyRecord,
  HandRecord,
  SEATS,
  SeatIndex,
  TEAM_SEAT_PAIRS,
} from '../../match/types';
import {
  calculateOkey101HandScores,
  determineOkey101FinishKind,
  partnerSeat,
} from './scoring';
import {
  isTileIslekOnTable,
  tryLayoffTilesToMeld,
  tryTakeOkeyFromMeld,
  tryTakeOkeyFromPair,
} from './table';
import {
  DiscardTileUsageKind,
  Okey101Action,
  Okey101ActionResult,
  Okey101HandState,
  Okey101MatchState,
  Okey101TurnSnapshot,
  PendingDiscardPenalty,
  TableMeld,
  TablePair,
} from './types';

function nextSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 1) % 4) as SeatIndex;
}

function prevSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 3) % 4) as SeatIndex;
}

function takeSnapshot(hand: Okey101HandState): Okey101TurnSnapshot {
  return {
    hands: [
      [...hand.hands[0]],
      [...hand.hands[1]],
      [...hand.hands[2]],
      [...hand.hands[3]],
    ],
    discardPiles: [
      [...hand.discardPiles[0]],
      [...hand.discardPiles[1]],
      [...hand.discardPiles[2]],
      [...hand.discardPiles[3]],
    ],
    tableMelds: hand.tableMelds.map((m) => ({
      ...m,
      slots: [...m.slots],
    })),
    tablePairs: hand.tablePairs.map((p) => ({
      ...p,
      tiles: [p.tiles[0], p.tiles[1]],
    })),
    tilePlacedBySeat: { ...hand.tilePlacedBySeat },
    penalties: [...hand.penalties],
    nextTableId: hand.nextTableId,
    openStatus: [
      hand.openStatus[0],
      hand.openStatus[1],
      hand.openStatus[2],
      hand.openStatus[3],
    ],
    highestMeldOpen: hand.highestMeldOpen,
    highestPairOpen: hand.highestPairOpen,
  };
}

function restoreFromSnapshot(
  hand: Okey101HandState,
  snap: Okey101TurnSnapshot,
): Okey101HandState {
  return {
    ...hand,
    hands: [
      [...snap.hands[0]],
      [...snap.hands[1]],
      [...snap.hands[2]],
      [...snap.hands[3]],
    ],
    discardPiles: [
      [...snap.discardPiles[0]],
      [...snap.discardPiles[1]],
      [...snap.discardPiles[2]],
      [...snap.discardPiles[3]],
    ],
    tableMelds: snap.tableMelds.map((m) => ({
      ...m,
      slots: [...m.slots],
    })),
    tablePairs: snap.tablePairs.map((p) => ({
      ...p,
      tiles: [p.tiles[0], p.tiles[1]],
    })),
    tilePlacedBySeat: { ...snap.tilePlacedBySeat },
    penalties: [...snap.penalties],
    nextTableId: snap.nextTableId,
    openStatus: [
      snap.openStatus[0],
      snap.openStatus[1],
      snap.openStatus[2],
      snap.openStatus[3],
    ],
    highestMeldOpen: snap.highestMeldOpen,
    highestPairOpen: snap.highestPairOpen,
    usedDiscardTile: false,
    usedDiscardKind: 'none',
    openedThisTurn: false,
    turnOwnMeldsCount: 0,
    turnOpenedMeldPoints: 0,
    turnOpenedPairsCount: 0,
    openingMeetsThreshold: false,
  };
}

function computeNextUsedDiscardKind(
  hand: Okey101HandState,
  usedInThisAction: boolean,
  actionKind: DiscardTileUsageKind,
): DiscardTileUsageKind {
  if (!usedInThisAction || actionKind === 'none') return hand.usedDiscardKind;
  if (hand.usedDiscardKind !== 'none') return hand.usedDiscardKind;
  return actionKind;
}

function getEffectivePickupMultipliers(config: RuleConfig): {
  readonly meldMult: number;
  readonly pairMult: number;
} {
  const cfg = config.okey101;
  if (!cfg.discardTenFoldPenaltyEnabled) {
    return { meldMult: 0, pairMult: 0 };
  }
  return {
    meldMult: Math.max(0, cfg.discardPickupMeldMultiplier ?? 10),
    pairMult: Math.max(0, cfg.discardPickupPairMultiplier ?? 20),
  };
}

/**
 * Yandan alınan taş cezası (seri/işleme çarpanı, çift çarpanı veya işlek taş):
 * Aynı taş için yalnızca tek ceza yazılır ve sıradaki oyuncunun turu bitince kesinleşir.
 */
function resolvePendingDiscardPenalty(
  state: Okey101MatchState,
  hand: Okey101HandState,
): HandPenaltyRecord | null {
  const pending = hand.pendingDiscardPenalty;
  if (!pending) return null;

  const cfg = state.config.okey101;
  if (!cfg.penaltiesEnabled) return null;

  const { meldMult, pairMult } = getEffectivePickupMultipliers(state.config);

  const tookPendingTile =
    hand.turnDrawSource === 'discard' &&
    hand.mustUseTileId === pending.tileId &&
    hand.usedDiscardTile;

  if (tookPendingTile) {
    if (hand.usedDiscardKind === 'opened_pairs' && pairMult > 0) {
      const points = pending.tileNumber * pairMult;
      return {
        seat: pending.discarderSeat,
        playerId: state.seatPlayerIds[pending.discarderSeat],
        kind: 'discard_opened_pairs',
        points,
        tileNumber: pending.tileNumber,
        multiplier: pairMult,
      };
    }
    if (hand.usedDiscardKind === 'opened_melds' && meldMult > 0) {
      const points = pending.tileNumber * meldMult;
      return {
        seat: pending.discarderSeat,
        playerId: state.seatPlayerIds[pending.discarderSeat],
        kind: 'discard_opened_melds',
        points,
        tileNumber: pending.tileNumber,
        multiplier: meldMult,
      };
    }
    if (hand.usedDiscardKind === 'laid_off' && meldMult > 0) {
      const points = pending.tileNumber * meldMult;
      return {
        seat: pending.discarderSeat,
        playerId: state.seatPlayerIds[pending.discarderSeat],
        kind: 'discard_laid_off',
        points,
        tileNumber: pending.tileNumber,
        multiplier: meldMult,
      };
    }
  }

  if (pending.wasIslekOnTable && cfg.discardIslekPenalty > 0) {
    return {
      seat: pending.discarderSeat,
      playerId: state.seatPlayerIds[pending.discarderSeat],
      kind: 'discard_islek',
      points: cfg.discardIslekPenalty,
    };
  }

  return null;
}

export function getRequiredMeldOpenPoints(
  hand: Okey101HandState,
  config: RuleConfig,
): number {
  if (config.okey101.katlamali && hand.highestMeldOpen !== null) {
    return hand.highestMeldOpen + 1;
  }
  return config.okey101.minOpenPoints;
}

export function getRequiredPairOpenCount(
  hand: Okey101HandState,
  config: RuleConfig,
): number {
  if (config.okey101.katlamali && hand.highestPairOpen !== null) {
    return hand.highestPairOpen + 1;
  }
  return config.okey101.minOpenPairs;
}

export interface CreateOkey101MatchOptions {
  readonly matchId?: string;
  readonly config?: RuleConfig;
  readonly dealerSeat?: SeatIndex;
  readonly seatPlayerIds?: readonly [string, string, string, string];
  readonly rng?: Rng;
}

function dealHand(
  handNumber: number,
  dealerSeat: SeatIndex,
  config: RuleConfig,
  rng: Rng,
): Okey101HandState {
  const { indicator, okeySpec, drawPile } = prepareDeck(rng);
  const startingSeat = nextSeat(dealerSeat);
  const handSize = config.okey101.handSize;

  const hands: [Tile[], Tile[], Tile[], Tile[]] = [[], [], [], []];
  let cursor = 0;

  for (const seat of SEATS) {
    const count = seat === startingSeat ? handSize + 1 : handSize;
    hands[seat] = drawPile.slice(cursor, cursor + count);
    cursor += count;
  }

  const remainingDeck = drawPile.slice(cursor);

  const baseHand: Okey101HandState = {
    handNumber,
    dealerSeat,
    startingSeat,
    currentSeat: startingSeat,
    phase: 'playing',
    indicator,
    okeySpec,
    drawPile: remainingDeck,
    discardPiles: [[], [], [], []],
    hands,
    openStatus: ['none', 'none', 'none', 'none'],
    tableMelds: [],
    tablePairs: [],
    tilePlacedBySeat: {},
    nextTableId: 1,
    highestMeldOpen: null,
    highestPairOpen: null,
    turnDrawSource: 'initial',
    cancelledDiscardThisTurn: false,
    mustUseTileId: null,
    usedDiscardTile: false,
    usedDiscardKind: 'none',
    pendingDiscardPenalty: null,
    openedThisTurn: false,
    turnOwnMeldsCount: 0,
    turnOpenedMeldPoints: 0,
    turnOpenedPairsCount: 0,
    openingMeetsThreshold: false,
    postDrawSnapshot: null,
    preDiscardDrawSnapshot: null,
    penalties: [],
    handScores: [0, 0, 0, 0],
    finishTile: null,
    winnerSeat: null,
    finishKind: null,
  };

  return {
    ...baseHand,
    postDrawSnapshot: takeSnapshot(baseHand),
  };
}

export function createOkey101Match(
  options: CreateOkey101MatchOptions = {},
): Okey101MatchState {
  const config = options.config ?? createStandardRuleConfig();
  if (config.mode !== '101') {
    throw new Error('101 Okey motoru yalnızca 101 modunda başlatılabilir.');
  }

  const rng = options.rng ?? Math.random;
  const dealerSeat = options.dealerSeat ?? 0;
  const seatPlayerIds = options.seatPlayerIds ?? [
    'seat-0',
    'seat-1',
    'seat-2',
    'seat-3',
  ];
  const hand = dealHand(1, dealerSeat, config, rng);

  return {
    matchId: options.matchId ?? `101-${Date.now()}`,
    config,
    seatPlayerIds,
    scores: [0, 0, 0, 0],
    hand,
    completedHands: [],
    status: 'in_progress',
    winnerSeats: [],
  };
}

/**
 * Madde 18: Hiç sağlam kopya yoksa mevcut el iptal edilip
 * önceki tamamlanmış ellerin puanlarıyla yeniden dağıtılır.
 */
export function redealOkey101CurrentHand(
  state: Okey101MatchState,
  rng: Rng = Math.random,
): Okey101MatchState {
  const scores: [number, number, number, number] = [0, 0, 0, 0];
  for (const hr of state.completedHands) {
    for (const seat of SEATS) {
      scores[seat] += hr.scoresBySeat[seat];
    }
  }

  const freshHand = dealHand(
    state.hand.handNumber,
    state.hand.dealerSeat,
    state.config,
    rng,
  );

  return {
    matchId: state.matchId,
    config: state.config,
    seatPlayerIds: [
      state.seatPlayerIds[0],
      state.seatPlayerIds[1],
      state.seatPlayerIds[2],
      state.seatPlayerIds[3],
    ],
    scores,
    hand: freshHand,
    completedHands: [...state.completedHands],
    status: 'in_progress',
    winnerSeats: [],
  };
}

/**
 * Madde 21(a): Puanı devralan oyuncuya koltuğun tüm maç sonucu ve cezaları yazılır.
 */
export function updateOkey101SeatPlayerId(
  state: Okey101MatchState,
  seat: SeatIndex,
  newPlayerId: string,
): Okey101MatchState {
  const nextSeatPlayerIds = state.seatPlayerIds.map((id, idx) =>
    idx === seat ? newPlayerId : id,
  ) as [string, string, string, string];

  const remapPenalties = (
    list: readonly HandPenaltyRecord[],
  ): HandPenaltyRecord[] =>
    list.map((pen) =>
      pen.seat === seat ? { ...pen, playerId: newPlayerId } : pen,
    );

  const nextCompletedHands: HandRecord[] = state.completedHands.map((hr) => ({
    ...hr,
    penalties: remapPenalties(hr.penalties),
  }));

  const nextHand: Okey101HandState = {
    ...state.hand,
    penalties: remapPenalties(state.hand.penalties),
  };

  return {
    ...state,
    seatPlayerIds: nextSeatPlayerIds,
    completedHands: nextCompletedHands,
    hand: nextHand,
  };
}

function finalizeHandAndMaybeMatch(
  state: Okey101MatchState,
  updatedHand: Okey101HandState,
  finishKind: FinishKind,
  winnerSeat: SeatIndex | null,
  finishFlags?: {
    readonly isOkeyFinish: boolean;
    readonly isPairsFinish: boolean;
    readonly isEldenFinish: boolean;
  },
): Okey101MatchState {
  const handScores = calculateOkey101HandScores({
    hands: updatedHand.hands,
    openStatus: updatedHand.openStatus,
    okeySpec: updatedHand.okeySpec,
    config: state.config,
    finishKind,
    winnerSeat,
    finishFlags,
    penalties: updatedHand.penalties,
  });

  const newTotalScores: [number, number, number, number] = [
    state.scores[0] + handScores[0],
    state.scores[1] + handScores[1],
    state.scores[2] + handScores[2],
    state.scores[3] + handScores[3],
  ];

  const handRecord: HandRecord = {
    handNumber: updatedHand.handNumber,
    finishKind,
    winnerSeat,
    scoresBySeat: handScores,
    penalties: updatedHand.penalties,
  };

  const completedHands = [...state.completedHands, handRecord];
  const isMatchOver = updatedHand.handNumber >= state.config.okey101.totalHands;

  const clearedHand: Okey101HandState = {
    ...updatedHand,
    handScores,
    winnerSeat,
    finishKind,
    turnDrawSource: null,
    mustUseTileId: null,
    usedDiscardTile: false,
    usedDiscardKind: 'none',
    pendingDiscardPenalty: null,
    openedThisTurn: false,
    turnOwnMeldsCount: 0,
    turnOpenedMeldPoints: 0,
    turnOpenedPairsCount: 0,
    openingMeetsThreshold: false,
    postDrawSnapshot: null,
    preDiscardDrawSnapshot: null,
  };

  if (isMatchOver) {
    let winnerSeats: SeatIndex[];
    if (state.config.okey101.paired) {
      const teamTotals = TEAM_SEAT_PAIRS.map(
        ([sA, sB]) => newTotalScores[sA] + newTotalScores[sB],
      ) as [number, number];
      const minTeam = Math.min(teamTotals[0], teamTotals[1]);
      winnerSeats = [];
      TEAM_SEAT_PAIRS.forEach(([sA, sB], idx) => {
        if (teamTotals[idx] === minTeam) {
          winnerSeats.push(sA, sB);
        }
      });
    } else {
      const minScore = Math.min(...newTotalScores);
      winnerSeats = SEATS.filter((s) => newTotalScores[s] === minScore);
    }

    return {
      ...state,
      scores: newTotalScores,
      hand: {
        ...clearedHand,
        phase: 'match_over',
      },
      completedHands,
      status: 'finished',
      winnerSeats,
    };
  }

  return {
    ...state,
    scores: newTotalScores,
    hand: {
      ...clearedHand,
      phase: 'hand_over',
    },
    completedHands,
  };
}

function resolveTilesFromHand(
  handTiles: readonly Tile[],
  tileIds: readonly number[],
): { ok: true; tiles: Tile[]; remaining: Tile[]; idSet: Set<number> } | { ok: false; error: string } {
  const idSet = new Set<number>();
  const byId = new Map<number, Tile>();
  for (const t of handTiles) {
    byId.set(t.id, t);
  }

  const tiles: Tile[] = [];
  for (const id of tileIds) {
    if (idSet.has(id)) {
      return { ok: false, error: 'Aynı taş birden fazla kez seçilemez.' };
    }
    const tile = byId.get(id);
    if (!tile) {
      return { ok: false, error: 'Seçilen taşlardan biri elde bulunmuyor.' };
    }
    idSet.add(id);
    tiles.push(tile);
  }

  const remaining = handTiles.filter((t) => !idSet.has(t.id));
  return { ok: true, tiles, remaining, idSet };
}

function executeFinish(
  state: Okey101MatchState,
  seat: SeatIndex,
  tileId: number,
): Okey101ActionResult {
  const { hand } = state;
  const playerHand = hand.hands[seat];

  if (playerHand.length !== 1) {
    return {
      ok: false,
      error: 'Bitmek için elde atılacak yalnızca 1 taş kalmalıdır.',
      state,
    };
  }

  const finishTile = playerHand[0]!;
  if (finishTile.id !== tileId) {
    return {
      ok: false,
      error: 'Bitiş taşı elde bulunmuyor.',
      state,
    };
  }

  // Karar #8: Yandan alınan taş mutlaka açış/işlemede kullanılmış olmalıdır.
  if (hand.mustUseTileId !== null && !hand.usedDiscardTile) {
    return {
      ok: false,
      error:
        'Yandan alınan taş bu tur açış veya işlemede kullanılmalıdır; bitiş taşı olarak atılamaz.',
      state,
    };
  }

  // Karar #13: Elden bitmede en az bir kendi peri/çifti açılmış olmalıdır.
  if (hand.openStatus[seat] === 'none') {
    return {
      ok: false,
      error: 'Bitmek için elinizi açmış olmalısınız.',
      state,
    };
  }
  if (hand.openedThisTurn && hand.turnOwnMeldsCount < 1) {
    return {
      ok: false,
      error: 'Elden bitmek için aynı turda en az bir geçerli kendi perinizi açmalısınız.',
      state,
    };
  }

  const isOkeyFinish = isRealOkey(finishTile, hand.okeySpec);
  const isPairsFinish = hand.openStatus[seat] === 'pairs';
  const isEldenFinish = hand.openedThisTurn;

  const finishFlags = { isOkeyFinish, isPairsFinish, isEldenFinish };
  const finishKind = determineOkey101FinishKind(finishFlags);

  const newHands = hand.hands.map((h, i) =>
    i === seat ? [] : h,
  ) as unknown as Okey101HandState['hands'];

  // Sıradaki oyuncunun turu el bitirişiyle tamamlanıyor: önceki atanın bekleyen cezası kesinleşir.
  // Bitiş taşı olarak atılan taş ise ceza almaz.
  const settledPrevPenalty = resolvePendingDiscardPenalty(state, hand);
  const finalPenalties: HandPenaltyRecord[] = settledPrevPenalty
    ? [...hand.penalties, settledPrevPenalty]
    : [...hand.penalties];

  const updatedHand: Okey101HandState = {
    ...hand,
    hands: newHands,
    penalties: finalPenalties,
    pendingDiscardPenalty: null,
    finishTile,
  };

  return {
    ok: true,
    state: finalizeHandAndMaybeMatch(
      state,
      updatedHand,
      finishKind,
      seat,
      finishFlags,
    ),
  };
}

export function applyOkey101Action(
  state: Okey101MatchState,
  action: Okey101Action,
  rng: Rng = Math.random,
): Okey101ActionResult {
  const { hand, config } = state;

  if (action.type === 'start_next_hand') {
    if (state.status !== 'in_progress' || hand.phase !== 'hand_over') {
      return { ok: false, error: 'Yeni el başlatılamaz.', state };
    }
    const nextDealer = nextSeat(hand.dealerSeat);
    const nextHand = dealHand(hand.handNumber + 1, nextDealer, config, rng);
    return {
      ok: true,
      state: {
        ...state,
        hand: nextHand,
      },
    };
  }

  if (state.status !== 'in_progress') {
    return { ok: false, error: 'Oyun sona erdi.', state };
  }

  if (hand.phase === 'hand_over' || hand.phase === 'match_over') {
    return { ok: false, error: 'El sona erdi.', state };
  }

  if (action.seat !== hand.currentSeat) {
    return { ok: false, error: 'Sıra bu oyuncuda değil.', state };
  }

  const seat = action.seat;

  // --- DRAW PHASE ---
  if (action.type === 'draw_from_deck') {
    if (hand.phase !== 'waiting_draw') {
      return { ok: false, error: 'Şu an taş çekme aşamasında değil.', state };
    }
    if (hand.drawPile.length === 0) {
      return { ok: false, error: 'Destede taş kalmadı.', state };
    }

    const drawn = hand.drawPile[0]!;
    const newDrawPile = hand.drawPile.slice(1);
    const newHands = hand.hands.map((h, i) =>
      i === seat ? [...h, drawn] : h,
    ) as unknown as Okey101HandState['hands'];

    const nextHand: Okey101HandState = {
      ...hand,
      drawPile: newDrawPile,
      hands: newHands,
      phase: 'playing',
      turnDrawSource: 'deck',
      mustUseTileId: null,
      usedDiscardTile: false,
      usedDiscardKind: 'none',
      openedThisTurn: false,
      turnOwnMeldsCount: 0,
      turnOpenedMeldPoints: 0,
      turnOpenedPairsCount: 0,
      openingMeetsThreshold: false,
      preDiscardDrawSnapshot: null,
    };

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...nextHand,
          postDrawSnapshot: takeSnapshot(nextHand),
        },
      },
    };
  }

  if (action.type === 'draw_from_discard') {
    if (hand.phase !== 'waiting_draw') {
      return { ok: false, error: 'Şu an taş çekme aşamasında değil.', state };
    }
    if (hand.cancelledDiscardThisTurn) {
      return {
        ok: false,
        error: 'Geri bıraktığınız taşı aynı tur yeniden alamazsınız.',
        state,
      };
    }
    const leftSeat = prevSeat(seat);
    const leftPile = hand.discardPiles[leftSeat];
    if (leftPile.length === 0) {
      return { ok: false, error: 'Yandan çekilecek taş yok.', state };
    }

    const preDiscardDrawSnapshot = takeSnapshot(hand);
    const drawn = leftPile[leftPile.length - 1]!;
    const newDiscardPiles = hand.discardPiles.map((pile, i) =>
      i === leftSeat ? pile.slice(0, -1) : pile,
    ) as unknown as Okey101HandState['discardPiles'];
    const newHands = hand.hands.map((h, i) =>
      i === seat ? [...h, drawn] : h,
    ) as unknown as Okey101HandState['hands'];

    const nextHand: Okey101HandState = {
      ...hand,
      discardPiles: newDiscardPiles,
      hands: newHands,
      phase: 'playing',
      turnDrawSource: 'discard',
      mustUseTileId: drawn.id,
      usedDiscardTile: false,
      usedDiscardKind: 'none',
      openedThisTurn: false,
      turnOwnMeldsCount: 0,
      turnOpenedMeldPoints: 0,
      turnOpenedPairsCount: 0,
      openingMeetsThreshold: false,
      preDiscardDrawSnapshot,
    };

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...nextHand,
          postDrawSnapshot: takeSnapshot(nextHand),
        },
      },
    };
  }

  // Tüm sonraki hamleler 'playing' aşamasında geçerlidir.
  if (hand.phase !== 'playing') {
    return {
      ok: false,
      error: 'Önce desteden veya yandan taş çekmelisiniz.',
      state,
    };
  }

  // --- REVERT / CANCEL DISCARD DRAW ---
  if (action.type === 'revert_turn') {
    if (!hand.postDrawSnapshot) {
      return { ok: false, error: 'Geri alınacak tur hamlesi yok.', state };
    }
    const restored = restoreFromSnapshot(hand, hand.postDrawSnapshot);
    return {
      ok: true,
      state: {
        ...state,
        hand: restored,
      },
    };
  }

  if (action.type === 'cancel_discard_draw') {
    if (hand.turnDrawSource !== 'discard' || !hand.preDiscardDrawSnapshot) {
      return {
        ok: false,
        error: 'Bu tur yandan taş çekilmedi.',
        state,
      };
    }
    if (hand.drawPile.length === 0) {
      return { ok: false, error: 'Destede taş kalmadı.', state };
    }

    // Karar #8: Taşı geri bırak, bu tur yapılan açış/işlemeleri geri al, desteden çek, ceza yok.
    const restoredPreDraw = restoreFromSnapshot(hand, hand.preDiscardDrawSnapshot);
    const drawn = restoredPreDraw.drawPile[0]!;
    const newDrawPile = restoredPreDraw.drawPile.slice(1);
    const newHands = restoredPreDraw.hands.map((h, i) =>
      i === seat ? [...h, drawn] : h,
    ) as unknown as Okey101HandState['hands'];

    const nextHand: Okey101HandState = {
      ...restoredPreDraw,
      drawPile: newDrawPile,
      hands: newHands,
      phase: 'playing',
      turnDrawSource: 'deck',
      cancelledDiscardThisTurn: true,
      mustUseTileId: null,
      usedDiscardTile: false,
      usedDiscardKind: 'none',
      preDiscardDrawSnapshot: null,
    };

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...nextHand,
          postDrawSnapshot: takeSnapshot(nextHand),
        },
      },
    };
  }

  // --- OPEN MELDS ---
  if (action.type === 'open_melds') {
    if (hand.openStatus[seat] !== 'none') {
      return { ok: false, error: 'Elinizi zaten açtınız.', state };
    }
    if (action.melds.length === 0) {
      return { ok: false, error: 'Açmak için en az bir per seçmelisiniz.', state };
    }

    const flatIds = action.melds.flat();
    const resolvedHand = resolveTilesFromHand(hand.hands[seat], flatIds);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: 0 taşla bitiş geçersiz, elde atılacak en az 1 taş kalmalı.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const byId = new Map<number, Tile>();
    for (const t of hand.hands[seat]) byId.set(t.id, t);

    let totalPoints = 0;
    let nextId = hand.nextTableId;
    const newMelds: TableMeld[] = [];

    for (const meldIds of action.melds) {
      const meldTiles = meldIds.map((id) => byId.get(id)!);
      const val = validateMeld(meldTiles, hand.okeySpec, {
        allowWrap12131: config.okey101.allowWrap12131,
        ...(action.ordered !== undefined ? { ordered: action.ordered } : {}),
      });
      if (!val.valid) {
        return { ok: false, error: `Geçersiz per: ${val.reason}`, state };
      }
      totalPoints += val.points;
      newMelds.push({
        id: nextId++,
        ownerSeat: seat,
        type: val.type,
        slots: val.slots,
      });
    }

    const requiredPoints = getRequiredMeldOpenPoints(hand, config);
    const meetsThreshold = totalPoints >= requiredPoints;
    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'opened_melds',
    );

    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];
    const newOpenStatus = hand.openStatus.map((s, i) =>
      i === seat ? 'melds' : s,
    ) as unknown as Okey101HandState['openStatus'];

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    for (const id of flatIds) nextPlacedBySeat[id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          openStatus: newOpenStatus,
          tableMelds: [...hand.tableMelds, ...newMelds],
          tilePlacedBySeat: nextPlacedBySeat,
          nextTableId: nextId,
          openedThisTurn: true,
          turnOwnMeldsCount: hand.turnOwnMeldsCount + newMelds.length,
          turnOpenedMeldPoints: totalPoints,
          openingMeetsThreshold: meetsThreshold,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- OPEN PAIRS ---
  if (action.type === 'open_pairs') {
    if (hand.openStatus[seat] !== 'none') {
      return { ok: false, error: 'Elinizi zaten açtınız.', state };
    }
    if (action.pairs.length === 0) {
      return { ok: false, error: 'Açmak için en az bir çift seçmelisiniz.', state };
    }

    const flatIds = action.pairs.flat();
    const resolvedHand = resolveTilesFromHand(hand.hands[seat], flatIds);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: 0 taşla bitiş geçersiz.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const byId = new Map<number, Tile>();
    for (const t of hand.hands[seat]) byId.set(t.id, t);

    let nextId = hand.nextTableId;
    const newPairs: TablePair[] = [];

    for (const [idA, idB] of action.pairs) {
      const tileA = byId.get(idA)!;
      const tileB = byId.get(idB)!;
      if (!validatePair(tileA, tileB, hand.okeySpec)) {
        return {
          ok: false,
          error: 'Seçilen taşlardan biri geçerli bir çift oluşturmuyor.',
          state,
        };
      }
      newPairs.push({
        id: nextId++,
        ownerSeat: seat,
        tiles: [tileA, tileB],
      });
    }

    const requiredPairs = getRequiredPairOpenCount(hand, config);
    const meetsThreshold = newPairs.length >= requiredPairs;
    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'opened_pairs',
    );

    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];
    const newOpenStatus = hand.openStatus.map((s, i) =>
      i === seat ? 'pairs' : s,
    ) as unknown as Okey101HandState['openStatus'];

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    for (const id of flatIds) nextPlacedBySeat[id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          openStatus: newOpenStatus,
          tablePairs: [...hand.tablePairs, ...newPairs],
          tilePlacedBySeat: nextPlacedBySeat,
          nextTableId: nextId,
          openedThisTurn: true,
          turnOwnMeldsCount: hand.turnOwnMeldsCount + newPairs.length,
          turnOpenedPairsCount: newPairs.length,
          openingMeetsThreshold: meetsThreshold,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- ADD MELD (after opening via melds) ---
  if (action.type === 'add_meld') {
    const status = hand.openStatus[seat];
    if (status === 'none') {
      return { ok: false, error: 'Önce elinizi açmalısınız.', state };
    }
    // Karar #16a: Çiftle açan oyuncu yeni seri/grup peri hiçbir zaman açamaz.
    if (status === 'pairs') {
      return {
        ok: false,
        error: 'Çiftle açan oyuncu yeni seri veya grup peri açamaz.',
        state,
      };
    }

    const resolvedHand = resolveTilesFromHand(hand.hands[seat], action.tileIds);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: 0 taşla bitiş geçersiz.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const val = validateMeld(resolvedHand.tiles, hand.okeySpec, {
      allowWrap12131: config.okey101.allowWrap12131,
      ...(action.ordered !== undefined ? { ordered: action.ordered } : {}),
    });
    if (!val.valid) {
      return { ok: false, error: `Geçersiz per: ${val.reason}`, state };
    }

    const newMeld: TableMeld = {
      id: hand.nextTableId,
      ownerSeat: seat,
      type: val.type,
      slots: val.slots,
    };

    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];

    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'opened_melds',
    );

    const updatedTurnPoints = hand.openedThisTurn
      ? hand.turnOpenedMeldPoints + val.points
      : hand.turnOpenedMeldPoints;
    const updatedMeetsThreshold = hand.openedThisTurn
      ? updatedTurnPoints >= getRequiredMeldOpenPoints(hand, config)
      : hand.openingMeetsThreshold;

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    for (const id of action.tileIds) nextPlacedBySeat[id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tableMelds: [...hand.tableMelds, newMeld],
          tilePlacedBySeat: nextPlacedBySeat,
          nextTableId: hand.nextTableId + 1,
          turnOwnMeldsCount: hand.openedThisTurn
            ? hand.turnOwnMeldsCount + 1
            : hand.turnOwnMeldsCount,
          turnOpenedMeldPoints: updatedTurnPoints,
          openingMeetsThreshold: updatedMeetsThreshold,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- ADD PAIRS (after opening via pairs) ---
  if (action.type === 'add_pairs') {
    const status = hand.openStatus[seat];
    if (status === 'none') {
      return { ok: false, error: 'Önce elinizi açmalısınız.', state };
    }
    if (status === 'melds') {
      return {
        ok: false,
        error: 'Seri veya grup ile açan oyuncu çift açamaz.',
        state,
      };
    }
    if (action.pairs.length === 0) {
      return { ok: false, error: 'En az bir çift seçilmelidir.', state };
    }

    const flatIds = action.pairs.flat();
    const resolvedHand = resolveTilesFromHand(hand.hands[seat], flatIds);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: 0 taşla bitiş geçersiz.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const byId = new Map<number, Tile>();
    for (const t of hand.hands[seat]) byId.set(t.id, t);

    let nextId = hand.nextTableId;
    const newPairs: TablePair[] = [];
    for (const [idA, idB] of action.pairs) {
      const tileA = byId.get(idA)!;
      const tileB = byId.get(idB)!;
      if (!validatePair(tileA, tileB, hand.okeySpec)) {
        return {
          ok: false,
          error: 'Seçilen taşlardan biri geçerli bir çift oluşturmuyor.',
          state,
        };
      }
      newPairs.push({
        id: nextId++,
        ownerSeat: seat,
        tiles: [tileA, tileB],
      });
    }

    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];

    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'opened_pairs',
    );

    const updatedTurnPairs = hand.openedThisTurn
      ? hand.turnOpenedPairsCount + newPairs.length
      : hand.turnOpenedPairsCount;
    const updatedMeetsThreshold = hand.openedThisTurn
      ? updatedTurnPairs >= getRequiredPairOpenCount(hand, config)
      : hand.openingMeetsThreshold;

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    for (const id of flatIds) nextPlacedBySeat[id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tablePairs: [...hand.tablePairs, ...newPairs],
          tilePlacedBySeat: nextPlacedBySeat,
          nextTableId: nextId,
          turnOwnMeldsCount: hand.openedThisTurn
            ? hand.turnOwnMeldsCount + newPairs.length
            : hand.turnOwnMeldsCount,
          turnOpenedPairsCount: updatedTurnPairs,
          openingMeetsThreshold: updatedMeetsThreshold,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- LAYOFF TO MELD (both melds & pairs openers allowed, incl. opening turn) ---
  if (action.type === 'layoff_to_meld') {
    if (hand.openStatus[seat] === 'none') {
      return {
        ok: false,
        error: 'Masadaki perlere işleme yapmak için önce elinizi açmalısınız.',
        state,
      };
    }

    const meldIdx = hand.tableMelds.findIndex((m) => m.id === action.meldId);
    if (meldIdx === -1) {
      return { ok: false, error: 'Hedef per masada bulunamadı.', state };
    }

    const resolvedHand = resolveTilesFromHand(hand.hands[seat], action.tileIds);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: Son taşı işleyerek 0 taşla bitme denemesi reddedilir.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const targetMeld = hand.tableMelds[meldIdx]!;
    const layoff = tryLayoffTilesToMeld(
      targetMeld,
      resolvedHand.tiles,
      hand.okeySpec,
      config.okey101.allowWrap12131,
      action.position,
    );
    if (!layoff.valid) {
      return { ok: false, error: layoff.reason, state };
    }

    const updatedTableMelds = hand.tableMelds.map((m, idx) =>
      idx === meldIdx ? { ...m, slots: layoff.updatedSlots } : m,
    );
    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];
    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'laid_off',
    );

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    for (const id of action.tileIds) nextPlacedBySeat[id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tableMelds: updatedTableMelds,
          tilePlacedBySeat: nextPlacedBySeat,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- LAYOFF PAIR TO PAIRS-OPENER'S AREA (Çift işleme) ---
  if (action.type === 'layoff_pair_to_pairs_player') {
    if (!config.okey101.pairLayoffEnabled) {
      return {
        ok: false,
        error: 'Çift işleme bu masada kapalı.',
        state,
      };
    }
    if (hand.openStatus[seat] !== 'melds') {
      return {
        ok: false,
        error: 'Çift işlemek için seri/grupla açmış olmalısınız.',
        state,
      };
    }
    if (hand.openStatus[action.targetSeat] !== 'pairs') {
      return {
        ok: false,
        error: 'Yalnızca çift açmış bir oyuncunun alanına çift işlenebilir.',
        state,
      };
    }

    const [idA, idB] = action.pair;
    const resolvedHand = resolveTilesFromHand(hand.hands[seat], [idA, idB]);
    if (!resolvedHand.ok) {
      return { ok: false, error: resolvedHand.error, state };
    }

    // Karar #16b: 0 taşla bitiş geçersiz.
    if (resolvedHand.remaining.length < 1) {
      return {
        ok: false,
        error:
          'Bitmek için elde atılacak en az 1 taş kalmalıdır (0 taşla bitiş geçersiz).',
        state,
      };
    }

    const tileA = resolvedHand.tiles[0]!;
    const tileB = resolvedHand.tiles[1]!;
    if (!validatePair(tileA, tileB, hand.okeySpec)) {
      return {
        ok: false,
        error: 'Seçilen taşlar geçerli bir çift oluşturmuyor.',
        state,
      };
    }

    const newPair: TablePair = {
      id: hand.nextTableId,
      ownerSeat: action.targetSeat,
      tiles: [tileA, tileB],
    };
    const newHands = hand.hands.map((h, i) =>
      i === seat ? resolvedHand.remaining : h,
    ) as unknown as Okey101HandState['hands'];
    const usedInThisAction =
      hand.mustUseTileId !== null && resolvedHand.idSet.has(hand.mustUseTileId);
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'laid_off',
    );

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
      [tileA.id]: seat,
      [tileB.id]: seat,
    };

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tablePairs: [...hand.tablePairs, newPair],
          tilePlacedBySeat: nextPlacedBySeat,
          nextTableId: hand.nextTableId + 1,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- TAKE OKEY FROM MELD ---
  if (action.type === 'take_okey_from_meld') {
    if (hand.openStatus[seat] === 'none') {
      return {
        ok: false,
        error: 'Masadan okey alabilmek için önce elinizi açmalısınız.',
        state,
      };
    }

    const meldIdx = hand.tableMelds.findIndex((m) => m.id === action.meldId);
    if (meldIdx === -1) {
      return { ok: false, error: 'Hedef per masada bulunamadı.', state };
    }

    const tile = hand.hands[seat].find((t) => t.id === action.tileId);
    if (!tile) {
      return { ok: false, error: 'Seçilen taş elde bulunmuyor.', state };
    }

    const targetMeld = hand.tableMelds[meldIdx]!;
    const takeResult = tryTakeOkeyFromMeld(
      targetMeld,
      tile,
      hand.okeySpec,
      action.slotIndex,
    );
    if (!takeResult.valid) {
      return { ok: false, error: takeResult.reason, state };
    }

    const updatedTableMelds = hand.tableMelds.map((m, idx) =>
      idx === meldIdx ? { ...m, slots: takeResult.updatedSlots } : m,
    );
    const newPlayerHand = [
      ...hand.hands[seat].filter((t) => t.id !== tile.id),
      takeResult.takenOkey,
    ];
    const newHands = hand.hands.map((h, i) =>
      i === seat ? newPlayerHand : h,
    ) as unknown as Okey101HandState['hands'];
    const usedInThisAction =
      hand.mustUseTileId !== null && tile.id === hand.mustUseTileId;
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'laid_off',
    );

    const placerSeat: SeatIndex =
      hand.tilePlacedBySeat[takeResult.takenOkey.id] ?? targetMeld.ownerSeat;
    const isSelfOrPartner =
      placerSeat === seat ||
      (config.okey101.paired && partnerSeat(placerSeat) === seat);
    const nextPenalties: HandPenaltyRecord[] = [...hand.penalties];
    if (
      !isSelfOrPartner &&
      config.okey101.penaltiesEnabled &&
      config.okey101.okeyStolenPenalty > 0
    ) {
      nextPenalties.push({
        seat: placerSeat,
        playerId: state.seatPlayerIds[placerSeat],
        kind: 'okey_stolen',
        points: config.okey101.okeyStolenPenalty,
      });
    }

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    delete nextPlacedBySeat[takeResult.takenOkey.id];
    nextPlacedBySeat[tile.id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tableMelds: updatedTableMelds,
          tilePlacedBySeat: nextPlacedBySeat,
          penalties: nextPenalties,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- TAKE OKEY FROM PAIR ---
  if (action.type === 'take_okey_from_pair') {
    if (hand.openStatus[seat] === 'none') {
      return {
        ok: false,
        error: 'Masadan okey alabilmek için önce elinizi açmalısınız.',
        state,
      };
    }

    const pairIdx = hand.tablePairs.findIndex((p) => p.id === action.pairId);
    if (pairIdx === -1) {
      return { ok: false, error: 'Hedef çift masada bulunamadı.', state };
    }

    const tile = hand.hands[seat].find((t) => t.id === action.tileId);
    if (!tile) {
      return { ok: false, error: 'Seçilen taş elde bulunmuyor.', state };
    }

    const targetPair = hand.tablePairs[pairIdx]!;
    const takeResult = tryTakeOkeyFromPair(targetPair, tile, hand.okeySpec);
    if (!takeResult.valid) {
      return { ok: false, error: takeResult.reason, state };
    }

    const updatedTablePairs = hand.tablePairs.map((p, idx) =>
      idx === pairIdx ? { ...p, tiles: takeResult.updatedTiles } : p,
    );
    const newPlayerHand = [
      ...hand.hands[seat].filter((t) => t.id !== tile.id),
      takeResult.takenOkey,
    ];
    const newHands = hand.hands.map((h, i) =>
      i === seat ? newPlayerHand : h,
    ) as unknown as Okey101HandState['hands'];
    const usedInThisAction =
      hand.mustUseTileId !== null && tile.id === hand.mustUseTileId;
    const usedDiscardTile = hand.usedDiscardTile || usedInThisAction;
    const usedDiscardKind = computeNextUsedDiscardKind(
      hand,
      usedInThisAction,
      'laid_off',
    );

    const placerSeat: SeatIndex =
      hand.tilePlacedBySeat[takeResult.takenOkey.id] ?? targetPair.ownerSeat;
    const isSelfOrPartner =
      placerSeat === seat ||
      (config.okey101.paired && partnerSeat(placerSeat) === seat);
    const nextPenalties: HandPenaltyRecord[] = [...hand.penalties];
    if (
      !isSelfOrPartner &&
      config.okey101.penaltiesEnabled &&
      config.okey101.okeyStolenPenalty > 0
    ) {
      nextPenalties.push({
        seat: placerSeat,
        playerId: state.seatPlayerIds[placerSeat],
        kind: 'okey_stolen',
        points: config.okey101.okeyStolenPenalty,
      });
    }

    const nextPlacedBySeat: Record<number, SeatIndex> = {
      ...hand.tilePlacedBySeat,
    };
    delete nextPlacedBySeat[takeResult.takenOkey.id];
    nextPlacedBySeat[tile.id] = seat;

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          hands: newHands,
          tablePairs: updatedTablePairs,
          tilePlacedBySeat: nextPlacedBySeat,
          penalties: nextPenalties,
          usedDiscardTile,
          usedDiscardKind,
        },
      },
    };
  }

  // --- FINISH ---
  if (action.type === 'finish') {
    return executeFinish(state, seat, action.tileId);
  }

  // --- DISCARD ---
  if (action.type === 'discard') {
    const playerHand = hand.hands[seat];
    const tile = playerHand.find((t) => t.id === action.tileId);
    if (!tile) {
      return { ok: false, error: 'Atılmak istenen taş elde yok.', state };
    }

    // Elde yalnızca 1 taş kaldıysa bu atış el bitirişidir.
    if (playerHand.length === 1) {
      return executeFinish(state, seat, action.tileId);
    }

    // Karar #13: Bu tur barajı geçmeden açış yapıldıysa ve el bitmiyorsa açış kabul edilmez, taşlar ele geri döner.
    if (hand.openedThisTurn && !hand.openingMeetsThreshold) {
      const revertedHand = hand.postDrawSnapshot
        ? restoreFromSnapshot(hand, hand.postDrawSnapshot)
        : hand;
      const openType = hand.openStatus[seat];
      const thresholdMsg =
        openType === 'pairs'
          ? `Çift açış barajı (${getRequiredPairOpenCount(revertedHand, config)} çift) sağlanmadı ve el bitmedi; açılan taşlar elinize geri döndü.`
          : `Açış barajı (${getRequiredMeldOpenPoints(revertedHand, config)} puan) sağlanmadı ve el bitmedi; açılan taşlar elinize geri döndü.`;

      return {
        ok: false,
        error: thresholdMsg,
        state: {
          ...state,
          hand: revertedHand,
        },
        reverted: true,
      };
    }

    // Karar #8: Yandan alınan taş bu tur kullanılmadıysa taş atılamaz.
    if (hand.mustUseTileId !== null && !hand.usedDiscardTile) {
      return {
        ok: false,
        error:
          'Yandan alınan taş bu tur açış veya işlemede kullanılmalıdır; kullanılamıyorsa taşı geri bırakıp desteden çekin.',
        state,
      };
    }

    // Katlamalı yüksek açış kaydını güncelle (tur commit edilirken)
    let nextHighestMeldOpen = hand.highestMeldOpen;
    let nextHighestPairOpen = hand.highestPairOpen;
    if (hand.openedThisTurn && hand.openingMeetsThreshold) {
      if (hand.openStatus[seat] === 'melds') {
        nextHighestMeldOpen =
          nextHighestMeldOpen === null
            ? hand.turnOpenedMeldPoints
            : Math.max(nextHighestMeldOpen, hand.turnOpenedMeldPoints);
      } else if (hand.openStatus[seat] === 'pairs') {
        nextHighestPairOpen =
          nextHighestPairOpen === null
            ? hand.turnOpenedPairsCount
            : Math.max(nextHighestPairOpen, hand.turnOpenedPairsCount);
      }
    }

    // 1) Önceki oyuncunun bekleyen yandan taş cezasını bu tur bittiği için kesinleştir
    const newPenalties: HandPenaltyRecord[] = [...hand.penalties];
    const settledPrevPenalty = resolvePendingDiscardPenalty(state, hand);
    if (settledPrevPenalty) {
      newPenalties.push(settledPrevPenalty);
    }

    // 2) Bu tur atılan taşın cezasını değerlendir:
    // - Gerçek okey: 10 kat uygulanmaz, okey atma cezası hemen yazılır.
    // - 10 kat kuralı kapalıysa veya deste bittiği için sıradaki oynamayacaksa: işlekse işlek taş cezası hemen yazılır.
    // - 10 kat kuralı açıksa ve oyun devam ediyorsa: ceza sıradaki oyuncunun turu bitince kesinleşmek üzere bekletilir.
    let nextPendingDiscardPenalty: PendingDiscardPenalty | null = null;
    const endsImmediatelyByEmptyDeck = hand.drawPile.length === 0;

    if (isRealOkey(tile, hand.okeySpec)) {
      if (config.okey101.penaltiesEnabled && config.okey101.discardOkeyPenalty > 0) {
        newPenalties.push({
          seat,
          playerId: state.seatPlayerIds[seat],
          kind: 'discard_okey',
          points: config.okey101.discardOkeyPenalty,
        });
      }
    } else {
      const resolvedTile = resolveTile(tile, hand.okeySpec);
      const tileNumber = resolvedTile.isOkey
        ? hand.okeySpec.number
        : resolvedTile.number;
      const wasIslek = isTileIslekOnTable(
        tile,
        hand.tableMelds,
        hand.tablePairs,
        hand.okeySpec,
        config.okey101.allowWrap12131,
      );

      const { meldMult, pairMult } = getEffectivePickupMultipliers(config);
      const anyPickupMultActive = meldMult > 0 || pairMult > 0;

      if (!anyPickupMultActive || endsImmediatelyByEmptyDeck) {
        if (
          config.okey101.penaltiesEnabled &&
          config.okey101.discardIslekPenalty > 0 &&
          wasIslek
        ) {
          newPenalties.push({
            seat,
            playerId: state.seatPlayerIds[seat],
            kind: 'discard_islek',
            points: config.okey101.discardIslekPenalty,
          });
        }
      } else {
        nextPendingDiscardPenalty = {
          discarderSeat: seat,
          tileId: tile.id,
          tileNumber,
          wasIslekOnTable: wasIslek,
        };
      }
    }

    const newHands = hand.hands.map((h, i) =>
      i === seat ? h.filter((t) => t.id !== tile.id) : h,
    ) as unknown as Okey101HandState['hands'];
    const newDiscardPiles = hand.discardPiles.map((pile, i) =>
      i === seat ? [...pile, tile] : pile,
    ) as unknown as Okey101HandState['discardPiles'];

    const updatedHand: Okey101HandState = {
      ...hand,
      hands: newHands,
      discardPiles: newDiscardPiles,
      highestMeldOpen: nextHighestMeldOpen,
      highestPairOpen: nextHighestPairOpen,
      penalties: newPenalties,
      pendingDiscardPenalty: nextPendingDiscardPenalty,
    };

    // Karar #14: Destedeki son taşı çeken oyuncu taşını attığında el hemen biter.
    if (endsImmediatelyByEmptyDeck) {
      return {
        ok: true,
        state: finalizeHandAndMaybeMatch(
          state,
          updatedHand,
          'deck_empty',
          null,
        ),
      };
    }

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...updatedHand,
          currentSeat: nextSeat(seat),
          phase: 'waiting_draw',
          turnDrawSource: null,
          cancelledDiscardThisTurn: false,
          mustUseTileId: null,
          usedDiscardTile: false,
          usedDiscardKind: 'none',
          openedThisTurn: false,
          turnOwnMeldsCount: 0,
          turnOpenedMeldPoints: 0,
          turnOpenedPairsCount: 0,
          openingMeetsThreshold: false,
          postDrawSnapshot: null,
          preDiscardDrawSnapshot: null,
        },
      },
    };
  }

  return { ok: false, error: 'Bilinmeyen hamle.', state };
}

function generateEldenCandidateMelds(
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
  mustUseTileId: number | null,
): number[][] {
  const maxLen = hand.length - 1;
  if (maxLen < 3) return [];

  const okeys = hand.filter((t) => isRealOkey(t, okeySpec));
  const normals = hand.filter((t) => !isRealOkey(t, okeySpec));
  const seen = new Set<string>();
  const out: number[][] = [];

  const pushIfValid = (tiles: readonly Tile[]) => {
    if (tiles.length < 3 || tiles.length > maxLen) return;
    const ids = tiles.map((t) => t.id);
    const key = [...ids].sort((a, b) => a - b).join(',');
    if (seen.has(key)) return;
    const val = validateMeld(tiles, okeySpec, { allowWrap12131 });
    if (val.valid) {
      seen.add(key);
      out.push(val.slots.map((s) => s.tile.id));
    }
  };

  // 1) Aynı renk seriler (çift kopya desteğiyle)
  for (const color of TILE_COLORS) {
    const byNum = new Map<number, Tile[]>();
    for (const t of normals) {
      const r = resolveTile(t, okeySpec);
      if (!r.isOkey && r.color === color) {
        const list = byNum.get(r.number);
        if (list) {
          if (t.id === mustUseTileId) list.unshift(t);
          else list.push(t);
        } else {
          byNum.set(r.number, [t]);
        }
      }
    }

    for (const copyPass of [0, 1] as const) {
      if (copyPass === 1 && ![...byNum.values()].some((l) => l.length > 1)) {
        continue;
      }
      for (let start = 1; start <= 13; start++) {
        if (!byNum.has(start) && okeys.length === 0) continue;
        if (
          !byNum.has(start) &&
          !byNum.has(start + 1) &&
          !(okeys.length >= 2 && byNum.has(start + 2))
        ) {
          continue;
        }
        const chosen: Tile[] = [];
        let okeyUsed = 0;
        for (let len = 1; len <= Math.min(13, maxLen); len++) {
          const rawNum = start + len - 1;
          let num: number;
          if (rawNum <= 13) {
            num = rawNum;
          } else if (allowWrap12131 && rawNum === 14 && len >= 3) {
            num = 1;
          } else {
            break;
          }
          const bucket = byNum.get(num);
          const match = bucket ? (bucket[copyPass] ?? bucket[0]) : undefined;
          if (match) {
            chosen.push(match);
          } else if (okeyUsed < okeys.length) {
            chosen.push(okeys[okeyUsed++]!);
          } else {
            break;
          }
          if (len >= 3 && okeyUsed < chosen.length) {
            pushIfValid(chosen);
          }
          if (num === 1 && rawNum === 14) break;
        }
      }
    }
  }

  // 2) Aynı sayı gruplar (3 veya 4 taş, çift kopya desteğiyle)
  for (let num = 1; num <= 13; num++) {
    const byColor = new Map<TileColor, Tile[]>();
    for (const t of normals) {
      const r = resolveTile(t, okeySpec);
      if (!r.isOkey && r.number === num) {
        const list = byColor.get(r.color);
        if (list) {
          if (t.id === mustUseTileId) list.unshift(t);
          else list.push(t);
        } else {
          byColor.set(r.color, [t]);
        }
      }
    }
    const colors = Array.from(byColor.keys());
    const emitForList = (list: Tile[]) => {
      if (list.length === 4) {
        pushIfValid(list);
        for (let skip = 0; skip < 4; skip++) {
          pushIfValid(list.filter((_, idx) => idx !== skip));
        }
      } else if (list.length === 3) {
        pushIfValid(list);
        if (okeys.length >= 1) pushIfValid([...list, okeys[0]!]);
      } else if (list.length === 2 && okeys.length >= 1) {
        pushIfValid([...list, okeys[0]!]);
        if (okeys.length >= 2) pushIfValid([...list, okeys[0]!, okeys[1]!]);
      } else if (list.length === 1 && okeys.length >= 2) {
        pushIfValid([list[0]!, okeys[0]!, okeys[1]!]);
      }
    };
    emitForList(colors.map((c) => byColor.get(c)![0]!));
    if (colors.some((c) => byColor.get(c)!.length > 1)) {
      for (const altColor of colors) {
        if (byColor.get(altColor)!.length > 1) {
          emitForList(
            colors.map((c) =>
              c === altColor ? byColor.get(c)![1]! : byColor.get(c)![0]!,
            ),
          );
        }
      }
    }
  }

  // Önce daha çok taş kullanan ve mustUseTileId içeren perleri dene
  out.sort((a, b) => {
    const aReq = mustUseTileId !== null && a.includes(mustUseTileId) ? 1 : 0;
    const bReq = mustUseTileId !== null && b.includes(mustUseTileId) ? 1 : 0;
    if (bReq !== aReq) return bReq - aReq;
    return b.length - a.length;
  });

  return out;
}

/**
 * Baraj altı bir ilk açış sonrasında, oyuncunun elindeki kalan taşları masadaki
 * per/çiftlere işleyerek, masadan okey alıp kullanarak veya yeni per/çift açarak
 * (yandan alınan taş şartı dahil) elde 1 taş bırakıp elden bitirme ihtimalinin
 * olup olmadığını sınırlı geri izleme (backtracking) ile kontrol eder.
 */
export function canFinishEldenAfterOpening(
  state: Okey101MatchState,
  seat: SeatIndex,
): boolean {
  const isWinnableNow = (s: Okey101MatchState): boolean =>
    s.hand.hands[seat].length <= 1 &&
    (s.hand.mustUseTileId === null || s.hand.usedDiscardTile);

  if (isWinnableNow(state)) return true;

  const allowWrap = state.config.okey101.allowWrap12131;
  const visited = new Set<string>();
  const MAX_NODES = 350;

  const makeStateKey = (s: Okey101MatchState): string => {
    const h = s.hand;
    const handKey = h.hands[seat]
      .map((t) => t.id)
      .sort((a, b) => a - b)
      .join(',');
    const meldsKey = h.tableMelds
      .map(
        (m) =>
          `${m.id}:${m.slots.map((sl) => `${sl.tile.id}@${sl.effectiveNumber}`).join('.')}`,
      )
      .join(';');
    const pairsKey = h.tablePairs
      .map((p) => `${p.id}:${p.tiles[0].id}.${p.tiles[1].id}`)
      .join(';');
    return `${handKey}|${meldsKey}|${pairsKey}|${h.usedDiscardTile ? 1 : 0}`;
  };

  const dfs = (cur: Okey101MatchState): boolean => {
    if (isWinnableNow(cur)) return true;
    if (visited.size >= MAX_NODES) return false;

    const key = makeStateKey(cur);
    if (visited.has(key)) return false;
    visited.add(key);

    const h = cur.hand;
    const hand = h.hands[seat];
    const reqTileId =
      h.mustUseTileId !== null && !h.usedDiscardTile ? h.mustUseTileId : null;

    const normals: Tile[] = [];
    const okeys: Tile[] = [];
    for (const tile of hand) {
      if (isRealOkey(tile, h.okeySpec)) okeys.push(tile);
      else normals.push(tile);
    }
    if (reqTileId !== null) {
      normals.sort((a, b) =>
        a.id === reqTileId ? -1 : b.id === reqTileId ? 1 : 0,
      );
    }

    // 1) Perden veya çiftten okey alma (her zaman esnekliği artırır; 1 taş + mustUseTileId iken de geçerlidir)
    for (const tile of normals) {
      for (const meld of h.tableMelds) {
        if (tryTakeOkeyFromMeld(meld, tile, h.okeySpec).valid) {
          const res = applyOkey101Action(cur, {
            type: 'take_okey_from_meld',
            seat,
            meldId: meld.id,
            tileId: tile.id,
          });
          if (res.ok && dfs(res.state)) return true;
        }
      }
      for (const pair of h.tablePairs) {
        if (tryTakeOkeyFromPair(pair, tile, h.okeySpec).valid) {
          const res = applyOkey101Action(cur, {
            type: 'take_okey_from_pair',
            seat,
            pairId: pair.id,
            tileId: tile.id,
          });
          if (res.ok && dfs(res.state)) return true;
        }
      }
    }

    if (hand.length <= 1) return false;

    // 2) Normal taşları masadaki perlere işleme (seri için her iki ucu da dene)
    for (const tile of normals) {
      for (const meld of h.tableMelds) {
        if (meld.type === 'run') {
          for (const pos of ['end', 'start'] as const) {
            if (
              tryLayoffTilesToMeld(meld, [tile], h.okeySpec, allowWrap, pos)
                .valid
            ) {
              const res = applyOkey101Action(cur, {
                type: 'layoff_to_meld',
                seat,
                meldId: meld.id,
                tileIds: [tile.id],
                position: pos,
              });
              if (res.ok && dfs(res.state)) return true;
            }
          }
        } else if (
          tryLayoffTilesToMeld(meld, [tile], h.okeySpec, allowWrap).valid
        ) {
          const res = applyOkey101Action(cur, {
            type: 'layoff_to_meld',
            seat,
            meldId: meld.id,
            tileIds: [tile.id],
          });
          if (res.ok && dfs(res.state)) return true;
        }
      }
    }

    // 3) Kalan taşlarla yeni kendi peri (`add_meld`) veya yeni çift (`add_pairs`) ekleme
    if (h.openStatus[seat] === 'melds' && hand.length >= 4) {
      const candidateMelds = generateEldenCandidateMelds(
        hand,
        h.okeySpec,
        allowWrap,
        reqTileId,
      );
      for (const tileIds of candidateMelds) {
        const res = applyOkey101Action(cur, {
          type: 'add_meld',
          seat,
          tileIds,
        });
        if (res.ok && dfs(res.state)) return true;
      }
    } else if (h.openStatus[seat] === 'pairs' && hand.length >= 3) {
      const triedPairKeys = new Set<string>();
      for (let i = 0; i < hand.length; i++) {
        for (let j = i + 1; j < hand.length; j++) {
          const tA = hand[i]!;
          const tB = hand[j]!;
          if (!validatePair(tA, tB, h.okeySpec)) continue;
          const rA = resolveTile(tA, h.okeySpec);
          const rB = resolveTile(tB, h.okeySpec);
          const kA = rA.isOkey
            ? `O:${tA.id === reqTileId ? 1 : 0}`
            : `${rA.color}${rA.number}:${tA.id === reqTileId ? 1 : 0}`;
          const kB = rB.isOkey
            ? `O:${tB.id === reqTileId ? 1 : 0}`
            : `${rB.color}${rB.number}:${tB.id === reqTileId ? 1 : 0}`;
          const pKey = kA <= kB ? `${kA}|${kB}` : `${kB}|${kA}`;
          if (triedPairKeys.has(pKey)) continue;
          triedPairKeys.add(pKey);

          const res = applyOkey101Action(cur, {
            type: 'add_pairs',
            seat,
            pairs: [[tA.id, tB.id]],
          });
          if (res.ok && dfs(res.state)) return true;
        }
      }
    }

    // 4) Çift işleme açıksa ve seri açan oyuncuysa, çift açanın alanına çift işleme
    if (
      cur.config.okey101.pairLayoffEnabled &&
      h.openStatus[seat] === 'melds' &&
      hand.length >= 3
    ) {
      const pairsTarget = SEATS.find(
        (s) => s !== seat && h.openStatus[s] === 'pairs',
      );
      if (pairsTarget !== undefined) {
        const triedPairKeys = new Set<string>();
        for (let i = 0; i < hand.length; i++) {
          for (let j = i + 1; j < hand.length; j++) {
            const tA = hand[i]!;
            const tB = hand[j]!;
            if (!validatePair(tA, tB, h.okeySpec)) continue;
            const rA = resolveTile(tA, h.okeySpec);
            const rB = resolveTile(tB, h.okeySpec);
            const kA = rA.isOkey
              ? `O:${tA.id === reqTileId ? 1 : 0}`
              : `${rA.color}${rA.number}:${tA.id === reqTileId ? 1 : 0}`;
            const kB = rB.isOkey
              ? `O:${tB.id === reqTileId ? 1 : 0}`
              : `${rB.color}${rB.number}:${tB.id === reqTileId ? 1 : 0}`;
            const pKey = kA <= kB ? `${kA}|${kB}` : `${kB}|${kA}`;
            if (triedPairKeys.has(pKey)) continue;
            triedPairKeys.add(pKey);

            const res = applyOkey101Action(cur, {
              type: 'layoff_pair_to_pairs_player',
              seat,
              targetSeat: pairsTarget,
              pair: [tA.id, tB.id],
            });
            if (res.ok && dfs(res.state)) return true;
          }
        }
      }
    }

    // 5) Gerçek okeyi masadaki pere işleme (geri izleme ile hem 'end' hem 'start' uçlarını dener)
    if (okeys.length > 0) {
      // Eğer eldeki gerçek okeylerden biri reqTileId ise onu tercih et, aksi halde tek okey dalı yeterli
      const repOkey =
        okeys.find((t) => t.id === reqTileId) ?? okeys[0]!;
      for (const meld of h.tableMelds) {
        if (meld.type === 'run') {
          for (const pos of ['end', 'start'] as const) {
            if (
              tryLayoffTilesToMeld(meld, [repOkey], h.okeySpec, allowWrap, pos)
                .valid
            ) {
              const res = applyOkey101Action(cur, {
                type: 'layoff_to_meld',
                seat,
                meldId: meld.id,
                tileIds: [repOkey.id],
                position: pos,
              });
              if (res.ok && dfs(res.state)) return true;
            }
          }
        } else if (
          tryLayoffTilesToMeld(meld, [repOkey], h.okeySpec, allowWrap).valid
        ) {
          const res = applyOkey101Action(cur, {
            type: 'layoff_to_meld',
            seat,
            meldId: meld.id,
            tileIds: [repOkey.id],
          });
          if (res.ok && dfs(res.state)) return true;
        }
      }
    }

    return false;
  };

  return dfs(state);
}
