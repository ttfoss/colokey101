import { isBotCharacterId } from '../config/bots';
import { MatchRecord } from '../match/types';
import { filterRanked101Records } from './leaderboard';
import {
  EntityScoreSeries,
  LeaderboardModeFilter,
  ScoreSeriesPoint,
} from './types';

export function buildIndividualScoreSeries(
  records: readonly MatchRecord[],
  options?: {
    readonly filter?: LeaderboardModeFilter;
  },
): EntityScoreSeries[] {
  const filter = options?.filter ?? 'all';
  const ranked = filterRanked101Records(records);

  interface Acc {
    readonly id: string;
    label: string;
    isBot: boolean;
    cumulativeTotal: number;
    points: ScoreSeriesPoint[];
  }

  const map = new Map<string, Acc>();

  for (const rec of ranked) {
    if (filter === 'unpaired' && rec.paired) continue;
    if (filter === 'paired' && !rec.paired) continue;

    for (const p of rec.players) {
      if (p.excludeFromStats) continue;

      let acc = map.get(p.playerId);
      if (!acc) {
        acc = {
          id: p.playerId,
          label: p.displayName,
          isBot: p.isBot || isBotCharacterId(p.playerId),
          cumulativeTotal: 0,
          points: [],
        };
        map.set(p.playerId, acc);
      }

      acc.label = p.displayName;
      acc.cumulativeTotal += p.totalScore;
      const matchIndex = acc.points.length + 1;
      acc.points.push({
        matchIndex,
        matchId: rec.matchId,
        playedAt: rec.playedAt,
        matchScore: p.totalScore,
        cumulativeTotal: acc.cumulativeTotal,
        runningAverage: acc.cumulativeTotal / matchIndex,
      });
    }
  }

  return Array.from(map.values())
    .map((acc) => ({
      id: acc.id,
      label: acc.label,
      isBot: acc.isBot,
      points: acc.points,
    }))
    .sort((a, b) => {
      const avgA = a.points[a.points.length - 1]?.runningAverage ?? 0;
      const avgB = b.points[b.points.length - 1]?.runningAverage ?? 0;
      return avgA - avgB;
    });
}

export function buildTeamScoreSeries(
  records: readonly MatchRecord[],
): EntityScoreSeries[] {
  const ranked = filterRanked101Records(records).filter(
    (r) => r.paired && r.teams && r.teams.length === 2,
  );

  interface Acc {
    readonly id: string;
    label: string;
    isBot: boolean;
    cumulativeTotal: number;
    points: ScoreSeriesPoint[];
  }

  const map = new Map<string, Acc>();

  for (const rec of ranked) {
    for (const team of rec.teams!) {
      const pA = rec.players[team.seats[0]];
      const pB = rec.players[team.seats[1]];
      if (pA.excludeFromStats || pB.excludeFromStats) continue;

      let acc = map.get(team.teamKey);
      if (!acc) {
        acc = {
          id: team.teamKey,
          label: `${team.displayNames[0]} + ${team.displayNames[1]}`,
          isBot:
            pA.isBot ||
            pB.isBot ||
            isBotCharacterId(pA.playerId) ||
            isBotCharacterId(pB.playerId),
          cumulativeTotal: 0,
          points: [],
        };
        map.set(team.teamKey, acc);
      }

      acc.label = `${team.displayNames[0]} + ${team.displayNames[1]}`;
      acc.cumulativeTotal += team.totalScore;
      const matchIndex = acc.points.length + 1;
      acc.points.push({
        matchIndex,
        matchId: rec.matchId,
        playedAt: rec.playedAt,
        matchScore: team.totalScore,
        cumulativeTotal: acc.cumulativeTotal,
        runningAverage: acc.cumulativeTotal / matchIndex,
      });
    }
  }

  return Array.from(map.values())
    .map((acc) => ({
      id: acc.id,
      label: acc.label,
      isBot: acc.isBot,
      points: acc.points,
    }))
    .sort((a, b) => {
      const avgA = a.points[a.points.length - 1]?.runningAverage ?? 0;
      const avgB = b.points[b.points.length - 1]?.runningAverage ?? 0;
      return avgA - avgB;
    });
}
