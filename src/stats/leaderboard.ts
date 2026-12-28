import { isBotCharacterId } from '../config/bots';
import { verifyMatchRecordIntegrity } from '../match/scoring';
import { FinishKind, MatchRecord } from '../match/types';
import {
  IndividualLeaderboardEntry,
  LeaderboardModeFilter,
  LeaderboardSortBy,
  RecentMatchOutcome,
  TeamLeaderboardEntry,
} from './types';

export function filterRanked101Records(
  records: readonly MatchRecord[],
): MatchRecord[] {
  const seen = new Set<string>();
  const valid: MatchRecord[] = [];
  for (const raw of records) {
    const check = verifyMatchRecordIntegrity(raw);
    if (!check.ok) continue;
    const rec = check.record;
    if (!rec.isRanked) continue;
    if (seen.has(rec.matchId)) continue;
    seen.add(rec.matchId);
    valid.push(rec);
  }
  // Kronolojik sıra (eski -> yeni)
  return valid.sort((a, b) => a.playedAt.localeCompare(b.playedAt));
}

function compareEntries<
  T extends {
    readonly averageScore: number;
    readonly totalScore: number;
    readonly winRate: number;
    readonly wins: number;
    readonly matches: number;
    readonly sortKey: string;
  },
>(a: T, b: T, sortBy: LeaderboardSortBy): number {
  if (sortBy === 'avg_score') {
    // Az puan daha iyi (fewer is better)
    if (a.averageScore !== b.averageScore) return a.averageScore - b.averageScore;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (a.totalScore !== b.totalScore) return a.totalScore - b.totalScore;
  } else if (sortBy === 'total_score') {
    if (a.totalScore !== b.totalScore) return a.totalScore - b.totalScore;
    if (a.averageScore !== b.averageScore) return a.averageScore - b.averageScore;
    if (b.wins !== a.wins) return b.wins - a.wins;
  } else {
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
    if (a.averageScore !== b.averageScore) return a.averageScore - b.averageScore;
    if (b.matches !== a.matches) return b.matches - a.matches;
  }
  return a.sortKey.localeCompare(b.sortKey);
}

export function buildIndividualLeaderboard(
  records: readonly MatchRecord[],
  options?: {
    readonly filter?: LeaderboardModeFilter;
    readonly sortBy?: LeaderboardSortBy;
  },
): IndividualLeaderboardEntry[] {
  const filter = options?.filter ?? 'all';
  const sortBy = options?.sortBy ?? 'avg_score';
  const ranked = filterRanked101Records(records);

  interface Acc {
    readonly playerId: string;
    displayName: string;
    isBot: boolean;
    matches: number;
    wins: number;
    totalScore: number;
    bestMatchScore: number;
    worstMatchScore: number;
    recentMatches: RecentMatchOutcome[];
    finishCounts: Partial<Record<FinishKind, number>>;
    totalPenalties: number;
    penaltyCount: number;
  }

  const byPlayer = new Map<string, Acc>();

  for (const rec of ranked) {
    if (filter === 'unpaired' && rec.paired) continue;
    if (filter === 'paired' && !rec.paired) continue;

    for (const p of rec.players) {
      if (p.excludeFromStats) continue;

      let acc = byPlayer.get(p.playerId);
      if (!acc) {
        acc = {
          playerId: p.playerId,
          displayName: p.displayName,
          isBot: p.isBot || isBotCharacterId(p.playerId),
          matches: 0,
          wins: 0,
          totalScore: 0,
          bestMatchScore: Number.POSITIVE_INFINITY,
          worstMatchScore: Number.NEGATIVE_INFINITY,
          recentMatches: [],
          finishCounts: {},
          totalPenalties: 0,
          penaltyCount: 0,
        };
        byPlayer.set(p.playerId, acc);
      }

      // Kronolojik sırada ilerlediğimiz için en güncel isim otomatik yerleşir
      acc.displayName = p.displayName;
      acc.isBot = acc.isBot || p.isBot || isBotCharacterId(p.playerId);
      acc.matches += 1;
      if (p.isWinner) acc.wins += 1;
      acc.totalScore += p.totalScore;
      if (p.totalScore < acc.bestMatchScore) acc.bestMatchScore = p.totalScore;
      if (p.totalScore > acc.worstMatchScore) acc.worstMatchScore = p.totalScore;
      acc.totalPenalties += p.totalPenalties;

      acc.recentMatches.push({
        matchId: rec.matchId,
        playedAt: rec.playedAt,
        score: p.totalScore,
        won: p.isWinner,
        paired: rec.paired,
      });

      for (const h of rec.hands) {
        if (h.winnerSeat === p.seat && h.finishKind !== 'deck_empty') {
          acc.finishCounts[h.finishKind] = (acc.finishCounts[h.finishKind] ?? 0) + 1;
        }
        for (const pen of h.penalties) {
          if (pen.seat === p.seat) {
            acc.penaltyCount += 1;
          }
        }
      }
    }
  }

  const rows = Array.from(byPlayer.values()).map((acc) => {
    const averageScore = acc.totalScore / acc.matches;
    const winRate = (acc.wins / acc.matches) * 100;
    return {
      playerId: acc.playerId,
      displayName: acc.displayName,
      isBot: acc.isBot,
      matches: acc.matches,
      wins: acc.wins,
      winRate,
      totalScore: acc.totalScore,
      averageScore,
      bestMatchScore: acc.bestMatchScore,
      worstMatchScore: acc.worstMatchScore,
      recentMatches: acc.recentMatches.slice(-5),
      finishCounts: acc.finishCounts,
      totalPenalties: acc.totalPenalties,
      penaltyCount: acc.penaltyCount,
      sortKey: acc.displayName,
    };
  });

  rows.sort((a, b) => compareEntries(a, b, sortBy));

  return rows.map(({ sortKey: _k, ...entry }) => entry);
}

export function buildTeamLeaderboard(
  records: readonly MatchRecord[],
  options?: {
    readonly sortBy?: LeaderboardSortBy;
  },
): TeamLeaderboardEntry[] {
  const sortBy = options?.sortBy ?? 'avg_score';
  const ranked = filterRanked101Records(records).filter(
    (r) => r.paired && r.teams && r.teams.length === 2,
  );

  interface TeamAcc {
    readonly teamKey: string;
    readonly playerIds: readonly [string, string];
    displayNames: readonly [string, string];
    hasBot: boolean;
    matches: number;
    wins: number;
    totalScore: number;
    bestMatchScore: number;
    worstMatchScore: number;
    recentMatches: RecentMatchOutcome[];
    finishCounts: Partial<Record<FinishKind, number>>;
    totalPenalties: number;
    penaltyCount: number;
  }

  const byTeam = new Map<string, TeamAcc>();

  for (const rec of ranked) {
    for (const team of rec.teams!) {
      const [sA, sB] = team.seats;
      const pA = rec.players[sA];
      const pB = rec.players[sB];
      if (pA.excludeFromStats || pB.excludeFromStats) continue;

      let acc = byTeam.get(team.teamKey);
      if (!acc) {
        acc = {
          teamKey: team.teamKey,
          playerIds: team.playerIds,
          displayNames: team.displayNames,
          hasBot:
            pA.isBot ||
            pB.isBot ||
            isBotCharacterId(pA.playerId) ||
            isBotCharacterId(pB.playerId),
          matches: 0,
          wins: 0,
          totalScore: 0,
          bestMatchScore: Number.POSITIVE_INFINITY,
          worstMatchScore: Number.NEGATIVE_INFINITY,
          recentMatches: [],
          finishCounts: {},
          totalPenalties: 0,
          penaltyCount: 0,
        };
        byTeam.set(team.teamKey, acc);
      }

      acc.displayNames = team.displayNames;
      acc.matches += 1;
      if (team.isWinner) acc.wins += 1;
      acc.totalScore += team.totalScore;
      if (team.totalScore < acc.bestMatchScore) acc.bestMatchScore = team.totalScore;
      if (team.totalScore > acc.worstMatchScore) acc.worstMatchScore = team.totalScore;
      acc.totalPenalties += pA.totalPenalties + pB.totalPenalties;

      acc.recentMatches.push({
        matchId: rec.matchId,
        playedAt: rec.playedAt,
        score: team.totalScore,
        won: team.isWinner,
        paired: true,
      });

      for (const h of rec.hands) {
        if (
          (h.winnerSeat === sA || h.winnerSeat === sB) &&
          h.finishKind !== 'deck_empty'
        ) {
          acc.finishCounts[h.finishKind] = (acc.finishCounts[h.finishKind] ?? 0) + 1;
        }
        for (const pen of h.penalties) {
          if (pen.seat === sA || pen.seat === sB) {
            acc.penaltyCount += 1;
          }
        }
      }
    }
  }

  const rows = Array.from(byTeam.values()).map((acc) => {
    const averageScore = acc.totalScore / acc.matches;
    const winRate = (acc.wins / acc.matches) * 100;
    return {
      teamKey: acc.teamKey,
      playerIds: acc.playerIds,
      displayNames: acc.displayNames,
      hasBot: acc.hasBot,
      matches: acc.matches,
      wins: acc.wins,
      winRate,
      totalScore: acc.totalScore,
      averageScore,
      bestMatchScore: acc.bestMatchScore,
      worstMatchScore: acc.worstMatchScore,
      recentMatches: acc.recentMatches.slice(-5),
      finishCounts: acc.finishCounts,
      totalPenalties: acc.totalPenalties,
      penaltyCount: acc.penaltyCount,
      sortKey: `${acc.displayNames[0]} + ${acc.displayNames[1]}`,
    };
  });

  rows.sort((a, b) => compareEntries(a, b, sortBy));

  return rows.map(({ sortKey: _k, ...entry }) => entry);
}
