import { FinishKind, TeamKey } from '../match/types';

export type LeaderboardModeFilter = 'all' | 'unpaired' | 'paired';

export type LeaderboardSortBy = 'avg_score' | 'total_score' | 'win_rate';

export interface RecentMatchOutcome {
  readonly matchId: string;
  readonly playedAt: string;
  readonly score: number;
  readonly won: boolean;
  readonly paired: boolean;
}

export interface IndividualLeaderboardEntry {
  readonly playerId: string;
  readonly displayName: string;
  readonly isBot: boolean;
  readonly matches: number;
  readonly wins: number;
  readonly winRate: number;
  readonly totalScore: number;
  /** Ana sıralama ölçütü: Toplam Puan / Toplam Maç (az puan daha iyi / fewer is better) */
  readonly averageScore: number;
  /** En iyi maç = en düşük (en eksi) puan */
  readonly bestMatchScore: number;
  /** En kötü maç = en yüksek puan */
  readonly worstMatchScore: number;
  /** En güncel en fazla 5 maç (en yenisi sonda veya kronolojik) */
  readonly recentMatches: readonly RecentMatchOutcome[];
  /** Oyuncunun kazandığı ellerdeki bitiş türleri dağılımı */
  readonly finishCounts: Readonly<Partial<Record<FinishKind, number>>>;
  readonly totalPenalties: number;
  readonly penaltyCount: number;
}

export interface TeamLeaderboardEntry {
  readonly teamKey: TeamKey;
  readonly playerIds: readonly [string, string];
  readonly displayNames: readonly [string, string];
  readonly hasBot: boolean;
  readonly matches: number;
  readonly wins: number;
  readonly winRate: number;
  readonly totalScore: number;
  /** Ana sıralama ölçütü: Takım Toplam Puan / Takım Maç (az puan daha iyi) */
  readonly averageScore: number;
  readonly bestMatchScore: number;
  readonly worstMatchScore: number;
  readonly recentMatches: readonly RecentMatchOutcome[];
  readonly finishCounts: Readonly<Partial<Record<FinishKind, number>>>;
  readonly totalPenalties: number;
  readonly penaltyCount: number;
}

export interface SharedMatchSummary {
  readonly matchId: string;
  readonly playedAt: string;
  readonly paired: boolean;
  readonly scoreA: number;
  readonly scoreB: number;
  readonly winner: 'A' | 'B' | 'tie';
}

export interface HeadToHeadResult {
  readonly kind: 'player' | 'team';
  readonly idA: string;
  readonly nameA: string;
  readonly idB: string;
  readonly nameB: string;
  readonly sharedMatches: number;
  readonly winsA: number;
  readonly winsB: number;
  readonly ties: number;
  readonly totalScoreA: number;
  readonly totalScoreB: number;
  readonly averageScoreA: number;
  readonly averageScoreB: number;
  /** totalScoreA - totalScoreB (eksi değer A'nın daha az puanla önde olduğunu gösterir) */
  readonly scoreDiffAB: number;
  readonly recentSharedMatches: readonly SharedMatchSummary[];
}

export interface ScoreSeriesPoint {
  readonly matchIndex: number;
  readonly matchId: string;
  readonly playedAt: string;
  readonly matchScore: number;
  readonly cumulativeTotal: number;
  readonly runningAverage: number;
}

export interface EntityScoreSeries {
  readonly id: string;
  readonly label: string;
  readonly isBot: boolean;
  readonly points: readonly ScoreSeriesPoint[];
}
