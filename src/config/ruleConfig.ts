export type GameMode = '101';

export const PENALTY_STEP = 101;
export const PENALTY_MAX = 1010;

export interface Okey101RuleConfig {
  readonly totalHands: number;
  readonly paired: boolean;
  /** true = Kapışma (sıralamaya dahil), false = Isınma (sıralamasız) */
  readonly ranked: boolean;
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
  readonly discardTenFoldPenaltyEnabled: boolean;
  /** Yandan alınan taşla seri/grup açma veya masaya işleme çarpanı (0 = kapalı, standart 10) */
  readonly discardPickupMeldMultiplier: number;
  /** Yandan alınan taşla çift açma / çift ekleme çarpanı (0 = kapalı, standart 20) */
  readonly discardPickupPairMultiplier: number;
  readonly pairOpenMultiplier: number;
  readonly pairWinMultiplier: number;
  readonly okeyWinMultiplier: number;
  readonly eldenWinMultiplier: number;
}

export interface RuleConfig {
  readonly mode: GameMode;
  readonly okey101: Okey101RuleConfig;
}

/**
 * Karar #23: Standart ayar tek dosyada sabit durur.
 * Hiçbir ceza, ödül, çarpan veya baraj koda gömülmez; hepsi RuleConfig'den gelir.
 */
export const STANDARD_OKEY_101_CONFIG: Readonly<Okey101RuleConfig> =
  Object.freeze({
    totalHands: 5,
    paired: false,
    ranked: true,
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
    discardTenFoldPenaltyEnabled: true,
    discardPickupMeldMultiplier: 10,
    discardPickupPairMultiplier: 20,
    pairOpenMultiplier: 2,
    pairWinMultiplier: 2,
    okeyWinMultiplier: 2,
    eldenWinMultiplier: 2,
  });

export function createStandardRuleConfig(options?: {
  readonly paired?: boolean;
  readonly ranked?: boolean;
}): RuleConfig {
  return {
    mode: '101',
    okey101: {
      ...STANDARD_OKEY_101_CONFIG,
      paired: options?.paired ?? STANDARD_OKEY_101_CONFIG.paired,
      ranked: options?.ranked ?? STANDARD_OKEY_101_CONFIG.ranked,
    },
  };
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
  if (obj.mode !== '101') {
    throw new Error('Geçersiz oyun modu.');
  }
  return {
    mode: '101',
    okey101: {
      ...STANDARD_OKEY_101_CONFIG,
      ...(obj.okey101 ?? {}),
    },
  };
}
