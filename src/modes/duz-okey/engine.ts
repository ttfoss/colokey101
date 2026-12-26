import { RuleConfig, createStandardRuleConfig } from '../../config/ruleConfig';
import {
  canPartitionIntoMelds,
  canPartitionIntoPairs,
  isIndicatorMatch,
  isRealOkey,
  prepareDeck,
} from '../../core';
import { NumberTile, Rng, Tile } from '../../core/types';
import { HandRecord, SEATS, SeatIndex } from '../../match/types';
import {
  DuzOkeyAction,
  DuzOkeyActionResult,
  DuzOkeyFinishKind,
  DuzOkeyHandState,
  DuzOkeyMatchState,
} from './types';

function nextSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 1) % 4) as SeatIndex;
}

function prevSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 3) % 4) as SeatIndex;
}

export interface CreateDuzOkeyMatchOptions {
  readonly matchId?: string;
  readonly config?: RuleConfig;
  readonly dealerSeat?: SeatIndex;
  readonly rng?: Rng;
}

function dealHand(
  handNumber: number,
  dealerSeat: SeatIndex,
  config: RuleConfig,
  rng: Rng,
): DuzOkeyHandState {
  const { indicator, okeySpec, drawPile } = prepareDeck(rng);
  const startingSeat = nextSeat(dealerSeat);
  const handSize = config.duzOkey.handSize;

  const hands: [Tile[], Tile[], Tile[], Tile[]] = [[], [], [], []];
  let cursor = 0;

  for (const seat of SEATS) {
    const count = seat === startingSeat ? handSize + 1 : handSize;
    hands[seat] = drawPile.slice(cursor, cursor + count);
    cursor += count;
  }

  const remainingDeck = drawPile.slice(cursor);

  return {
    handNumber,
    dealerSeat,
    startingSeat,
    currentSeat: startingSeat,
    phase: 'waiting_discard',
    indicator,
    okeySpec,
    drawPile: remainingDeck,
    discardPiles: [[], [], [], []],
    hands,
    hasActedInHand: [false, false, false, false],
    indicatorShownBySeat: null,
    handScoreDeltas: [0, 0, 0, 0],
    finishTile: null,
    winnerSeat: null,
    finishKind: null,
    winningPartition: null,
  };
}

export function createDuzOkeyMatch(
  options: CreateDuzOkeyMatchOptions = {},
): DuzOkeyMatchState {
  const config = options.config ?? createStandardRuleConfig('duz-okey');
  if (config.mode !== 'duz-okey') {
    throw new Error('Düz Okey motoru yalnızca duz-okey modunda başlatılabilir.');
  }

  const rng = options.rng ?? Math.random;
  const dealerSeat = options.dealerSeat ?? 0;
  const startScore = config.duzOkey.startingScore;
  const hand = dealHand(1, dealerSeat, config, rng);

  return {
    matchId: options.matchId ?? `duz-${Date.now()}`,
    config,
    scores: [startScore, startScore, startScore, startScore],
    hand,
    completedHands: [],
    status: 'in_progress',
    winnerSeats: [],
  };
}

export interface DuzOkeyFinishEvaluation {
  readonly valid: boolean;
  readonly finishKind: Exclude<DuzOkeyFinishKind, 'deck_empty'> | null;
  readonly partition: readonly (readonly Tile[])[] | null;
  readonly penaltyToOthers: number;
}

export function evaluateDuzOkeyFinish(
  handTiles: readonly Tile[],
  finishTileId: number,
  indicator: NumberTile,
  okeySpec: DuzOkeyHandState['okeySpec'],
  config: RuleConfig,
): DuzOkeyFinishEvaluation {
  void indicator;
  const finishTile = handTiles.find((t) => t.id === finishTileId);
  if (!finishTile) {
    return {
      valid: false,
      finishKind: null,
      partition: null,
      penaltyToOthers: 0,
    };
  }

  const remaining = handTiles.filter((t) => t.id !== finishTileId);
  if (remaining.length !== config.duzOkey.handSize) {
    return {
      valid: false,
      finishKind: null,
      partition: null,
      penaltyToOthers: 0,
    };
  }

  const discardedOkey = isRealOkey(finishTile, okeySpec);

  const pairsPartition =
    remaining.length === config.duzOkey.pairsCountToWin * 2
      ? canPartitionIntoPairs(remaining, okeySpec)
      : null;

  const meldsPartition = canPartitionIntoMelds(remaining, okeySpec, {
    allowWrap12131: config.duzOkey.allowWrap12131,
  });

  if (!pairsPartition && !meldsPartition) {
    return {
      valid: false,
      finishKind: null,
      partition: null,
      penaltyToOthers: 0,
    };
  }

  // Hem çift hem seri/grup geçerliyse daha yüksek ceza düşüren (çift) tercih edilir.
  const isPairsWin =
    pairsPartition !== null &&
    (meldsPartition === null ||
      config.duzOkey.pairsWinPenalty >= config.duzOkey.normalWinPenalty);

  const duzCfg = config.duzOkey;

  if (isPairsWin && discardedOkey) {
    return {
      valid: true,
      finishKind: 'okey_and_pairs',
      partition: pairsPartition,
      penaltyToOthers: duzCfg.okeyAndPairsWinPenalty,
    };
  }
  if (discardedOkey) {
    return {
      valid: true,
      finishKind: 'okey',
      partition: meldsPartition!,
      penaltyToOthers: duzCfg.okeyWinPenalty,
    };
  }
  if (isPairsWin) {
    return {
      valid: true,
      finishKind: 'pairs',
      partition: pairsPartition,
      penaltyToOthers: duzCfg.pairsWinPenalty,
    };
  }

  return {
    valid: true,
    finishKind: 'normal',
    partition: meldsPartition!,
    penaltyToOthers: duzCfg.normalWinPenalty,
  };
}

function finalizeHandAndMaybeMatch(
  state: DuzOkeyMatchState,
  updatedScores: readonly [number, number, number, number],
  updatedHand: DuzOkeyHandState,
  finishKind: DuzOkeyFinishKind,
  winnerSeat: SeatIndex | null,
): DuzOkeyMatchState {
  const handRecord: HandRecord = {
    handNumber: updatedHand.handNumber,
    finishKind,
    winnerSeat,
    scoresBySeat: updatedHand.handScoreDeltas,
    penalties: [],
    indicatorShownBySeat: updatedHand.indicatorShownBySeat,
  };

  const completedHands = [...state.completedHands, handRecord];
  const someoneEliminated = updatedScores.some((s) => s <= 0);

  if (someoneEliminated) {
    const maxScore = Math.max(...updatedScores);
    const winnerSeats = SEATS.filter((s) => updatedScores[s] === maxScore);
    return {
      ...state,
      scores: updatedScores,
      hand: {
        ...updatedHand,
        phase: 'match_over',
        winnerSeat,
        finishKind,
      },
      completedHands,
      status: 'finished',
      winnerSeats,
    };
  }

  return {
    ...state,
    scores: updatedScores,
    hand: {
      ...updatedHand,
      phase: 'hand_over',
      winnerSeat,
      finishKind,
    },
    completedHands,
  };
}

export function applyDuzOkeyAction(
  state: DuzOkeyMatchState,
  action: DuzOkeyAction,
  rng: Rng = Math.random,
): DuzOkeyActionResult {
  const { hand, config } = state;

  if (action.type === 'start_next_hand') {
    if (state.status !== 'in_progress' || hand.phase !== 'hand_over') {
      return {
        ok: false,
        error: 'Yeni el başlatılamaz.',
        state,
      };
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

  if (action.type === 'show_indicator') {
    if (!config.duzOkey.indicatorShowEnabled) {
      return { ok: false, error: 'Gösterge gösterme bu masada kapalı.', state };
    }
    if (hand.indicatorShownBySeat !== null) {
      return { ok: false, error: 'Bu elde gösterge zaten gösterildi.', state };
    }
    if (hand.hasActedInHand[seat]) {
      return {
        ok: false,
        error: 'Gösterge yalnızca ilk hamleden önce gösterilebilir.',
        state,
      };
    }

    const hasMatchingIndicator = hand.hands[seat].some((t) =>
      isIndicatorMatch(t, hand.indicator),
    );
    if (!hasMatchingIndicator) {
      return { ok: false, error: 'Elde göstergenin eşi yok.', state };
    }

    const penalty = config.duzOkey.indicatorShowPenalty;
    const newScores: [number, number, number, number] = [
      state.scores[0],
      state.scores[1],
      state.scores[2],
      state.scores[3],
    ];
    const newDeltas: [number, number, number, number] = [
      hand.handScoreDeltas[0],
      hand.handScoreDeltas[1],
      hand.handScoreDeltas[2],
      hand.handScoreDeltas[3],
    ];

    for (const s of SEATS) {
      if (s !== seat) {
        newScores[s] -= penalty;
        newDeltas[s] -= penalty;
      }
    }

    return {
      ok: true,
      state: {
        ...state,
        scores: newScores,
        hand: {
          ...hand,
          indicatorShownBySeat: seat,
          handScoreDeltas: newDeltas,
        },
      },
    };
  }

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
    ) as unknown as DuzOkeyHandState['hands'];
    const newActed = hand.hasActedInHand.map((a, i) =>
      i === seat ? true : a,
    ) as unknown as DuzOkeyHandState['hasActedInHand'];

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          drawPile: newDrawPile,
          hands: newHands,
          hasActedInHand: newActed,
          phase: 'waiting_discard',
        },
      },
    };
  }

  if (action.type === 'draw_from_discard') {
    if (hand.phase !== 'waiting_draw') {
      return { ok: false, error: 'Şu an taş çekme aşamasında değil.', state };
    }
    const leftSeat = prevSeat(seat);
    const leftPile = hand.discardPiles[leftSeat];
    if (leftPile.length === 0) {
      return { ok: false, error: 'Yandan çekilecek taş yok.', state };
    }

    const drawn = leftPile[leftPile.length - 1]!;
    const newDiscardPiles = hand.discardPiles.map((pile, i) =>
      i === leftSeat ? pile.slice(0, -1) : pile,
    ) as unknown as DuzOkeyHandState['discardPiles'];
    const newHands = hand.hands.map((h, i) =>
      i === seat ? [...h, drawn] : h,
    ) as unknown as DuzOkeyHandState['hands'];
    const newActed = hand.hasActedInHand.map((a, i) =>
      i === seat ? true : a,
    ) as unknown as DuzOkeyHandState['hasActedInHand'];

    return {
      ok: true,
      state: {
        ...state,
        hand: {
          ...hand,
          discardPiles: newDiscardPiles,
          hands: newHands,
          hasActedInHand: newActed,
          phase: 'waiting_discard',
        },
      },
    };
  }

  if (action.type === 'discard') {
    if (hand.phase !== 'waiting_discard') {
      return { ok: false, error: 'Şu an taş atma aşamasında değil.', state };
    }
    const tile = hand.hands[seat].find((t) => t.id === action.tileId);
    if (!tile) {
      return { ok: false, error: 'Atılmak istenen taş elde yok.', state };
    }

    const newHands = hand.hands.map((h, i) =>
      i === seat ? h.filter((t) => t.id !== action.tileId) : h,
    ) as unknown as DuzOkeyHandState['hands'];
    const newDiscardPiles = hand.discardPiles.map((pile, i) =>
      i === seat ? [...pile, tile] : pile,
    ) as unknown as DuzOkeyHandState['discardPiles'];
    const newActed = hand.hasActedInHand.map((a, i) =>
      i === seat ? true : a,
    ) as unknown as DuzOkeyHandState['hasActedInHand'];

    const updatedHand: DuzOkeyHandState = {
      ...hand,
      hands: newHands,
      discardPiles: newDiscardPiles,
      hasActedInHand: newActed,
    };

    // Karar #6: Deste biterse el berabere biter, bitiş puanı değişmez.
    if (hand.drawPile.length === 0) {
      return {
        ok: true,
        state: finalizeHandAndMaybeMatch(
          state,
          state.scores,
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
        },
      },
    };
  }

  if (action.type === 'finish') {
    if (hand.phase !== 'waiting_discard') {
      return { ok: false, error: 'Şu an bitiş aşamasında değil.', state };
    }

    const evalResult = evaluateDuzOkeyFinish(
      hand.hands[seat],
      action.tileId,
      hand.indicator,
      hand.okeySpec,
      config,
    );

    // Karar #5: El geçersizse taş geri döner, ceza yok.
    if (!evalResult.valid || !evalResult.finishKind) {
      return {
        ok: false,
        error: 'El geçerli bir bitiş oluşturmuyor.',
        state,
      };
    }

    const finishTile = hand.hands[seat].find((t) => t.id === action.tileId)!;
    const newHands = hand.hands.map((h, i) =>
      i === seat ? h.filter((t) => t.id !== action.tileId) : h,
    ) as unknown as DuzOkeyHandState['hands'];

    const newScores: [number, number, number, number] = [
      state.scores[0],
      state.scores[1],
      state.scores[2],
      state.scores[3],
    ];
    const newDeltas: [number, number, number, number] = [
      hand.handScoreDeltas[0],
      hand.handScoreDeltas[1],
      hand.handScoreDeltas[2],
      hand.handScoreDeltas[3],
    ];

    for (const s of SEATS) {
      if (s !== seat) {
        newScores[s] -= evalResult.penaltyToOthers;
        newDeltas[s] -= evalResult.penaltyToOthers;
      }
    }

    const updatedHand: DuzOkeyHandState = {
      ...hand,
      hands: newHands,
      handScoreDeltas: newDeltas,
      finishTile,
      winningPartition: evalResult.partition,
    };

    return {
      ok: true,
      state: finalizeHandAndMaybeMatch(
        state,
        newScores,
        updatedHand,
        evalResult.finishKind,
        seat,
      ),
    };
  }

  return { ok: false, error: 'Bilinmeyen hamle.', state };
}

export interface DuzOkeySeatBreakdownLine {
  readonly label: string;
  readonly amount: string;
}

export interface DuzOkeySeatHandBreakdown {
  readonly seat: SeatIndex;
  readonly lines: readonly DuzOkeySeatBreakdownLine[];
  readonly delta: number;
}

export interface DuzOkeyHandBreakdown {
  readonly finishLabel: string;
  readonly bySeat: readonly [
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
  ];
}

export function buildDuzOkeyHandBreakdown(
  state: DuzOkeyMatchState,
): DuzOkeyHandBreakdown {
  const { hand, config } = state;
  const duzCfg = config.duzOkey;

  const finishKind = hand.finishKind ?? 'deck_empty';
  let finishLabel = 'Deste bitti (berabere)';
  let winPenalty = 0;

  if (finishKind === 'normal') {
    finishLabel = 'Normal bitiş';
    winPenalty = duzCfg.normalWinPenalty;
  } else if (finishKind === 'okey') {
    finishLabel = 'Okey atarak bitiş';
    winPenalty = duzCfg.okeyWinPenalty;
  } else if (finishKind === 'pairs') {
    finishLabel = '7 çiftle bitiş';
    winPenalty = duzCfg.pairsWinPenalty;
  } else if (finishKind === 'okey_and_pairs') {
    finishLabel = '7 çift + Okey atarak bitiş';
    winPenalty = duzCfg.okeyAndPairsWinPenalty;
  }

  const bySeat = SEATS.map((seat): DuzOkeySeatHandBreakdown => {
    const lines: DuzOkeySeatBreakdownLine[] = [];

    if (hand.indicatorShownBySeat !== null) {
      if (hand.indicatorShownBySeat === seat) {
        lines.push({ label: 'Gösterge gösterdi', amount: '0' });
      } else {
        lines.push({
          label: 'Rakip gösterge gösterdi',
          amount: `-${duzCfg.indicatorShowPenalty}`,
        });
      }
    }

    if (finishKind === 'deck_empty' || hand.winnerSeat === null) {
      lines.push({ label: 'Deste bitti (puan değişmedi)', amount: '0' });
    } else if (seat === hand.winnerSeat) {
      lines.push({ label: `${finishLabel} (kazandı)`, amount: '0' });
    } else {
      lines.push({ label: finishLabel, amount: `-${winPenalty}` });
    }

    return {
      seat,
      lines,
      delta: hand.handScoreDeltas[seat],
    };
  }) as [
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
    DuzOkeySeatHandBreakdown,
  ];

  return {
    finishLabel,
    bySeat,
  };
}
