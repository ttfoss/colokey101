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

export interface Okey101SeatBreakdownLine {
  readonly label: string;
  readonly amount: string;
}

export interface Okey101SeatHandBreakdown {
  readonly seat: SeatIndex;
  readonly lines: readonly Okey101SeatBreakdownLine[];
  readonly totalHandScore: number;
}

export interface Okey101HandBreakdown {
  readonly finishLabel: string;
  readonly finishMultiplier: number;
  readonly bySeat: readonly [
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
  ];
}

export function getFinishKindLabelTr(finishKind: FinishKind): string {
  switch (finishKind) {
    case 'deck_empty':
      return 'Deste bitti';
    case 'normal':
      return 'Normal bitiş';
    case 'okey':
      return 'Okey ile bitiş';
    case 'pairs':
      return 'Çiftle bitiş';
    case 'okey_and_pairs':
      return 'Çiftle ve Okey atarak bitiş';
    case 'elden':
      return 'Elden bitiş';
    case 'elden_okey':
      return 'Elden ve Okey atarak bitiş';
    case 'elden_pairs':
      return 'Elden çiftle bitiş';
    case 'elden_okey_pairs':
      return 'Elden çiftle ve Okey atarak bitiş';
  }
}

/**
 * El sonunda her koltuğun taban puanı, çarpanı ve cezalarını satır satır açıklar.
 * Arayüz kural hesabı yapmadan doğrudan bu açıklamayı gösterir.
 */
export function buildOkey101HandBreakdown(
  params: CalculateOkey101HandScoresParams,
): Okey101HandBreakdown {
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
  const totals = calculateOkey101HandScores(params);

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

  const finishMult =
    finishKind === 'deck_empty' || winnerSeat === null
      ? 1
      : calculateFinishMultiplier(flags, config);
  const winnerPartner =
    cfg.paired && winnerSeat !== null ? partnerSeat(winnerSeat) : null;

  const multReasons: string[] = [];
  if (flags.isOkeyFinish) multReasons.push(`Okey ×${cfg.okeyWinMultiplier}`);
  if (flags.isPairsFinish) multReasons.push(`Çift ×${cfg.pairWinMultiplier}`);
  if (flags.isEldenFinish) multReasons.push(`Elden ×${cfg.eldenWinMultiplier}`);

  const fmtSigned = (n: number) => (n > 0 ? `+${n}` : String(n));

  const seatsBreakdown = SEATS.map((seat): Okey101SeatHandBreakdown => {
    const lines: Okey101SeatBreakdownLine[] = [];
    const status = openStatus[seat];
    const seatPenalties = penalties.filter((p) => p.seat === seat);

    if (finishKind === 'deck_empty' || winnerSeat === null) {
      if (status === 'none') {
        lines.push({
          label: 'Açmadı',
          amount: fmtSigned(cfg.unopenedScore),
        });
      } else {
        const raw = calculateHandTilesScore(hands[seat], okeySpec, config);
        const okeyCount = hands[seat].filter((t) =>
          isRealOkey(t, okeySpec),
        ).length;
        const baseLabel =
          okeyCount > 0
            ? `Elde kalan taşlar (${okeyCount} okey dahil)`
            : 'Elde kalan taşlar';
        if (status === 'pairs' && cfg.pairOpenMultiplier > 1 && raw > 0) {
          const finalVal = raw * cfg.pairOpenMultiplier;
          lines.push({
            label: `${baseLabel} · Çift açtı (×${cfg.pairOpenMultiplier})`,
            amount: `${raw} × ${cfg.pairOpenMultiplier} = ${fmtSigned(finalVal)}`,
          });
        } else {
          lines.push({
            label: baseLabel,
            amount: fmtSigned(raw),
          });
        }
      }
    } else if (seat === winnerSeat) {
      if (finishMult > 1) {
        const finalVal = cfg.winScore * finishMult;
        lines.push({
          label: `El bitiş ödülü (${multReasons.join(', ')})`,
          amount: `${cfg.winScore} × ${finishMult} = ${fmtSigned(finalVal)}`,
        });
      } else {
        lines.push({
          label: 'El bitiş ödülü',
          amount: fmtSigned(cfg.winScore),
        });
      }
    } else if (winnerPartner !== null && seat === winnerPartner) {
      lines.push({
        label: 'Eşi bitirdi (taş puanı sıfır)',
        amount: '0',
      });
    } else if (status === 'none') {
      if (finishMult > 1) {
        const finalVal = cfg.unopenedScore * finishMult;
        lines.push({
          label: `Açmadı (${multReasons.join(', ')})`,
          amount: `${cfg.unopenedScore} × ${finishMult} = ${fmtSigned(finalVal)}`,
        });
      } else {
        lines.push({
          label: 'Açmadı',
          amount: fmtSigned(cfg.unopenedScore),
        });
      }
    } else {
      const raw = calculateHandTilesScore(hands[seat], okeySpec, config);
      const okeyCount = hands[seat].filter((t) =>
        isRealOkey(t, okeySpec),
      ).length;
      const baseLabel =
        okeyCount > 0
          ? `Elde kalan taşlar (${okeyCount} okey dahil)`
          : 'Elde kalan taşlar';
      let totalMult = 1;
      const parts: string[] = [];
      if (status === 'pairs' && cfg.pairOpenMultiplier > 1) {
        totalMult *= cfg.pairOpenMultiplier;
        parts.push(`Çift açtı ×${cfg.pairOpenMultiplier}`);
      }
      if (finishMult > 1) {
        totalMult *= finishMult;
        parts.push(...multReasons);
      }
      if (totalMult > 1 && raw > 0) {
        const finalVal = raw * totalMult;
        lines.push({
          label: `${baseLabel} (${parts.join(', ')})`,
          amount: `${raw} × ${totalMult} = ${fmtSigned(finalVal)}`,
        });
      } else {
        lines.push({
          label: baseLabel,
          amount: fmtSigned(raw),
        });
      }
    }

    for (const pen of seatPenalties) {
      let penLabel: string;
      if (pen.kind === 'discard_okey') {
        penLabel = 'Ceza: Okey attı';
      } else if (pen.kind === 'okey_stolen') {
        penLabel = 'Ceza: Okey çaldırdı';
      } else if (pen.kind === 'discard_opened_melds') {
        const n = pen.tileNumber ?? Math.round(pen.points / 10);
        const m = pen.multiplier ?? 10;
        penLabel = `Attığın ${n} ile açıldı: ${n} x ${m} = ${pen.points}`;
      } else if (pen.kind === 'discard_opened_pairs') {
        const n = pen.tileNumber ?? Math.round(pen.points / 20);
        const m = pen.multiplier ?? 20;
        penLabel = `Attığın ${n} ile çift açıldı: ${n} x ${m} = ${pen.points}`;
      } else if (pen.kind === 'discard_laid_off') {
        const n = pen.tileNumber ?? Math.round(pen.points / 10);
        const m = pen.multiplier ?? 10;
        penLabel = `Attığın ${n} masaya işlendi: ${n} x ${m} = ${pen.points}`;
      } else {
        penLabel = 'Ceza: İşlek taş attı';
      }
      lines.push({
        label: penLabel,
        amount: fmtSigned(pen.points),
      });
    }

    return {
      seat,
      lines,
      totalHandScore: totals[seat],
    };
  }) as [
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
    Okey101SeatHandBreakdown,
  ];

  return {
    finishLabel: getFinishKindLabelTr(finishKind),
    finishMultiplier: finishMult,
    bySeat: seatsBreakdown,
  };
}
