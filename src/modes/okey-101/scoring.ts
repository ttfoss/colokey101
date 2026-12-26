import { RuleConfig } from '../../config/ruleConfig';
import { isRealOkey, resolveTile } from '../../core';
import { OkeySpec, Tile } from '../../core/types';
import {
  FinishKind,
  HandPenaltyRecord,
  SEATS,
  SeatIndex,
} from '../../match/types';
import { PlayerOpenStatus } from './types';

export function partnerSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 2) % 4) as SeatIndex;
}

/**
 * Karar #15:
 * - Elde kalan gerçek okey: config.okey101.remainingOkeyScore (101)
 * - Sahte okey: temsil ettiği taşın sayısı (okeySpec.number)
 * - Normal taş: kendi sayısı
 */
export function calculateHandTilesScore(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  config: RuleConfig,
): number {
  let sum = 0;
  for (const tile of tiles) {
    if (isRealOkey(tile, okeySpec)) {
      sum += config.okey101.remainingOkeyScore;
    } else {
      const resolved = resolveTile(tile, okeySpec);
      if (!resolved.isOkey) {
        sum += resolved.number;
      }
    }
  }
  return sum;
}

export interface FinishFlags {
  readonly isOkeyFinish: boolean;
  readonly isPairsFinish: boolean;
  readonly isEldenFinish: boolean;
}

export function determineOkey101FinishKind(
  flags: FinishFlags,
): Exclude<FinishKind, 'deck_empty'> {
  const { isOkeyFinish, isPairsFinish, isEldenFinish } = flags;
  if (isEldenFinish && isOkeyFinish && isPairsFinish) return 'elden_okey_pairs';
  if (isEldenFinish && isOkeyFinish) return 'elden_okey';
  if (isEldenFinish && isPairsFinish) return 'elden_pairs';
  if (isEldenFinish) return 'elden';
  if (isOkeyFinish && isPairsFinish) return 'okey_and_pairs';
  if (isOkeyFinish) return 'okey';
  if (isPairsFinish) return 'pairs';
  return 'normal';
}

/**
 * Karar #11, #12, #13: Çarpanlar çarpılır.
 */
export function calculateFinishMultiplier(
  flags: FinishFlags,
  config: RuleConfig,
): number {
  let mult = 1;
  if (flags.isOkeyFinish) mult *= config.okey101.okeyWinMultiplier;
  if (flags.isPairsFinish) mult *= config.okey101.pairWinMultiplier;
  if (flags.isEldenFinish) mult *= config.okey101.eldenWinMultiplier;
  return mult;
}

export interface CalculateOkey101HandScoresParams {
  readonly hands: readonly [
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
  ];
  readonly openStatus: readonly [
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
  ];
  readonly okeySpec: OkeySpec;
  readonly config: RuleConfig;
  readonly finishKind: FinishKind;
  readonly winnerSeat: SeatIndex | null;
  readonly finishFlags?: FinishFlags;
  readonly penalties: readonly HandPenaltyRecord[];
}

/**
 * Karar #10–#16 ve #27'ye göre 4 koltuğun el puanını (cezalar dahil) hesaplar.
 * Cezalar sabit kalır, bitiş/çift çarpanlarından etkilenmez.
 */
export function calculateOkey101HandScores(
  params: CalculateOkey101HandScoresParams,
): [number, number, number, number] {
  const {
    hands,
    openStatus,
    okeySpec,
    config,
    finishKind,
    winnerSeat,
    finishFlags,
    penalties,
  } = params;
  const cfg = config.okey101;

  const penaltyBySeat: [number, number, number, number] = [0, 0, 0, 0];
  for (const pen of penalties) {
    penaltyBySeat[pen.seat] += pen.points;
  }

  const result: [number, number, number, number] = [0, 0, 0, 0];

  // Karar #14: Deste biterse kimse winScore almaz; açmayan 202, açan el toplamı, çift açan x2.
  if (finishKind === 'deck_empty' || winnerSeat === null) {
    for (const seat of SEATS) {
      const status = openStatus[seat];
      let base = 0;
      if (status === 'none') {
        base = cfg.unopenedScore;
      } else if (status === 'melds') {
        base = calculateHandTilesScore(hands[seat], okeySpec, config);
      } else {
        base =
          calculateHandTilesScore(hands[seat], okeySpec, config) *
          cfg.pairOpenMultiplier;
      }
      result[seat] = base + penaltyBySeat[seat];
    }
    return result;
  }

  const flags: FinishFlags = finishFlags ?? {
    isOkeyFinish:
      finishKind === 'okey' ||
      finishKind === 'okey_and_pairs' ||
      finishKind === 'elden_okey' ||
      finishKind === 'elden_okey_pairs',
    isPairsFinish:
      finishKind === 'pairs' ||
      finishKind === 'okey_and_pairs' ||
      finishKind === 'elden_pairs' ||
      finishKind === 'elden_okey_pairs',
    isEldenFinish:
      finishKind === 'elden' ||
      finishKind === 'elden_okey' ||
      finishKind === 'elden_pairs' ||
      finishKind === 'elden_okey_pairs',
  };

  const finishMult = calculateFinishMultiplier(flags, config);
  const winnerPartner = cfg.paired ? partnerSeat(winnerSeat) : null;

  for (const seat of SEATS) {
    let base = 0;
    if (seat === winnerSeat) {
      base = cfg.winScore * finishMult;
    } else if (winnerPartner !== null && seat === winnerPartner) {
      // Karar #27: Biri bitince eşinin o eldeki taş puanı 0'dır, cezaları kalır.
      base = 0;
    } else {
      const status = openStatus[seat];
      if (status === 'none') {
        base = cfg.unopenedScore * finishMult;
      } else if (status === 'melds') {
        base =
          calculateHandTilesScore(hands[seat], okeySpec, config) * finishMult;
      } else {
        base =
          calculateHandTilesScore(hands[seat], okeySpec, config) *
          cfg.pairOpenMultiplier *
          finishMult;
      }
    }
    result[seat] = base + penaltyBySeat[seat];
  }

  return result;
}
