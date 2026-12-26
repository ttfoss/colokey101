export type GameMode = 'duz-okey' | 'okey-101';

export interface DuzOkeyRuleConfig {
  readonly startingScore: number;
  readonly normalWinPenalty: number;
  readonly okeyWinPenalty: number;
  readonly pairsWinPenalty: number;
  readonly okeyAndPairsWinPenalty: number;
  readonly indicatorShowEnabled: boolean;
  readonly indicatorShowPenalty: number;
  readonly allowWrap12131: boolean;
  readonly handSize: number;
  readonly pairsCountToWin: number;
}

export const PENALTY_STEP = 101;
export const PENALTY_MAX = 1010;

export interface Okey101RuleConfig {
  readonly totalHands: number;
  readonly paired: boolean;
  readonly katlamali: boolean;
  readonly penaltiesEnabled: boolean;
  readonly allowWrap12131: boolean;
  readonly pairLayoffEnabled: boolean;
  readonly handSize: number;
  readonly minOpenPoints: number;
  readonly minOpenPairs: number;
  readonly winScore: number;
  readonly unopenedScore: number;
  readonly remainingOkeyScore: number;
  readonly discardOkeyPenalty: number;
  readonly discardIslekPenalty: number;
  readonly okeyStolenPenalty: number;
  readonly pairOpenMultiplier: number;
  readonly pairWinMultiplier: number;
  readonly okeyWinMultiplier: number;
  readonly eldenWinMultiplier: number;
}

export interface RuleConfig {
  readonly mode: GameMode;
  readonly duzOkey: DuzOkeyRuleConfig;
  readonly okey101: Okey101RuleConfig;
}

/**
 * Karar #23: Standart ayar tek dosyada sabit durur.
 * Hiçbir ceza, ödül, çarpan veya baraj koda gömülmez; hepsi RuleConfig'den gelir.
 */
export const STANDARD_DUZ_OKEY_CONFIG: Readonly<DuzOkeyRuleConfig> =
  Object.freeze({
    startingScore: 20,
    normalWinPenalty: 2,
    okeyWinPenalty: 4,
    pairsWinPenalty: 4,
    okeyAndPairsWinPenalty: 8,
    indicatorShowEnabled: true,
    indicatorShowPenalty: 1,
    allowWrap12131: true,
    handSize: 14,
    pairsCountToWin: 7,
  });

export const STANDARD_OKEY_101_CONFIG: Readonly<Okey101RuleConfig> =
  Object.freeze({
    totalHands: 5,
    paired: false,
    katlamali: true,
    penaltiesEnabled: true,
    allowWrap12131: true,
    pairLayoffEnabled: true,
    handSize: 21,
    minOpenPoints: 101,
    minOpenPairs: 5,
    winScore: -101,
    unopenedScore: 202,
    remainingOkeyScore: 101,
    discardOkeyPenalty: 101,
    discardIslekPenalty: 101,
    okeyStolenPenalty: 101,
    pairOpenMultiplier: 2,
    pairWinMultiplier: 2,
    okeyWinMultiplier: 2,
    eldenWinMultiplier: 2,
  });

export function createStandardRuleConfig(
  mode: GameMode,
  options?: { readonly paired?: boolean },
): RuleConfig {
  return {
    mode,
    duzOkey: { ...STANDARD_DUZ_OKEY_CONFIG },
    okey101: {
      ...STANDARD_OKEY_101_CONFIG,
      paired: options?.paired ?? STANDARD_OKEY_101_CONFIG.paired,
    },
  };
}

/**
 * Karar #23, #24 ve Madde 6:
 * - Düz Okey'de tüm Düz Okey alanları standarda eşit olmalıdır.
 * - 101'de eşli oyun (paired) ve ceza ayarları (penaltiesEnabled, discardOkeyPenalty,
 *   discardIslekPenalty, okeyStolenPenalty) sıralama dışı sayılmaz.
 * - Diğer kurallardan herhangi biri standarttan farklıysa maç sıralama dışı olur.
 */
export function isStandardRuleConfig(config: RuleConfig): boolean {
  if (config.mode === 'duz-okey') {
    const a = config.duzOkey;
    const b = STANDARD_DUZ_OKEY_CONFIG;
    return (
      a.startingScore === b.startingScore &&
      a.normalWinPenalty === b.normalWinPenalty &&
      a.okeyWinPenalty === b.okeyWinPenalty &&
      a.pairsWinPenalty === b.pairsWinPenalty &&
      a.okeyAndPairsWinPenalty === b.okeyAndPairsWinPenalty &&
      a.indicatorShowEnabled === b.indicatorShowEnabled &&
      a.indicatorShowPenalty === b.indicatorShowPenalty &&
      a.allowWrap12131 === b.allowWrap12131 &&
      a.handSize === b.handSize &&
      a.pairsCountToWin === b.pairsCountToWin
    );
  }

  const a = config.okey101;
  const b = STANDARD_OKEY_101_CONFIG;
  return (
    a.totalHands === b.totalHands &&
    a.katlamali === b.katlamali &&
    a.allowWrap12131 === b.allowWrap12131 &&
    a.pairLayoffEnabled === b.pairLayoffEnabled &&
    a.handSize === b.handSize &&
    a.minOpenPoints === b.minOpenPoints &&
    a.minOpenPairs === b.minOpenPairs &&
    a.winScore === b.winScore &&
    a.unopenedScore === b.unopenedScore &&
    a.remainingOkeyScore === b.remainingOkeyScore &&
    a.pairOpenMultiplier === b.pairOpenMultiplier &&
    a.pairWinMultiplier === b.pairWinMultiplier &&
    a.okeyWinMultiplier === b.okeyWinMultiplier &&
    a.eldenWinMultiplier === b.eldenWinMultiplier
  );
}

export function serializeRuleConfig(config: RuleConfig): string {
  return JSON.stringify(config, null, 2);
}

export function parseRuleConfig(json: string): RuleConfig {
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Geçersiz RuleConfig JSON formatı.');
  }
  const obj = parsed as Partial<RuleConfig>;
  if (obj.mode !== 'duz-okey' && obj.mode !== 'okey-101') {
    throw new Error('Geçersiz oyun modu.');
  }
  return {
    mode: obj.mode,
    duzOkey: {
      ...STANDARD_DUZ_OKEY_CONFIG,
      ...(obj.duzOkey ?? {}),
    },
    okey101: {
      ...STANDARD_OKEY_101_CONFIG,
      ...(obj.okey101 ?? {}),
    },
  };
}
