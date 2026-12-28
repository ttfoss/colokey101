import { GameMode, RuleConfig } from '../config/ruleConfig';

export type SeatIndex = 0 | 1 | 2 | 3;

export const SEATS: readonly SeatIndex[] = [0, 1, 2, 3] as const;

export const TEAM_SEAT_PAIRS: readonly [
  readonly [SeatIndex, SeatIndex],
  readonly [SeatIndex, SeatIndex],
] = [
  [0, 2],
  [1, 3],
] as const;

export type TeamKey = string;

export type FinishKind =
  | 'normal'
  | 'okey'
  | 'pairs'
  | 'okey_and_pairs'
  | 'elden'
  | 'elden_okey'
  | 'elden_pairs'
  | 'elden_okey_pairs'
  | 'deck_empty';

export type HandPenaltyKind =
  | 'discard_okey'
  | 'discard_islek'
  | 'discard_opened_melds'
  | 'discard_opened_pairs'
  | 'discard_laid_off'
  | 'okey_stolen';

export interface HandPenaltyRecord {
  readonly seat: SeatIndex;
  readonly playerId: string;
  readonly kind: HandPenaltyKind;
  readonly points: number;
  readonly tileNumber?: number;
  readonly multiplier?: 10 | 20;
}

export interface HandRecord {
  readonly handNumber: number;
  readonly finishKind: FinishKind;
  readonly winnerSeat: SeatIndex | null;
  readonly scoresBySeat: readonly [number, number, number, number];
  readonly penalties: readonly HandPenaltyRecord[];
}

export interface MatchParticipantInput {
  readonly seat: SeatIndex;
  /**
   * Sonucun yazılacağı oyuncunun kalıcı kimliği (Karar #21 ve #28'deki
   * koltuk devralma seçimine göre belirlenir).
   */
  readonly creditedPlayerId: string;
  readonly creditedDisplayName: string;
  readonly isBot: boolean;
  readonly startedAsBot: boolean;
  /**
   * Botlar veya baştan bot olan koltuğu sonradan devralan oyuncular için true.
   */
  readonly excludeFromStats: boolean;
}

export interface MatchPlayerRecord {
  readonly seat: SeatIndex;
  readonly playerId: string;
  readonly displayName: string;
  readonly isBot: boolean;
  readonly startedAsBot: boolean;
  readonly excludeFromStats: boolean;
  readonly totalScore: number;
  readonly totalPenalties: number;
  readonly netScore: number;
  readonly isWinner: boolean;
}

export interface MatchTeamRecord {
  readonly teamKey: TeamKey;
  readonly playerIds: readonly [string, string];
  readonly displayNames: readonly [string, string];
  readonly seats: readonly [SeatIndex, SeatIndex];
  readonly totalScore: number;
  readonly netScore: number;
  readonly isWinner: boolean;
}

export interface MatchRecord {
  readonly matchId: string;
  readonly playedAt: string;
  readonly mode: GameMode;
  readonly paired: boolean;
  readonly config: RuleConfig;
  /** true = Kapışma (sıralamaya dahil), false = Isınma (sıralamasız) */
  readonly isRanked: boolean;
  /** Başlangıçta en az 1 bot koltuğu olan maç */
  readonly isBotMatch: boolean;
  readonly players: readonly [
    MatchPlayerRecord,
    MatchPlayerRecord,
    MatchPlayerRecord,
    MatchPlayerRecord,
  ];
  readonly teams?: readonly [MatchTeamRecord, MatchTeamRecord];
  readonly hands: readonly HandRecord[];
  /** SHA-256 içerik bütünlük mührü (bozuk/değişmiş kayıt tespiti) */
  readonly recordHash?: string;
}
