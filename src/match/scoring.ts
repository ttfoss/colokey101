import { RuleConfig, isStandardRuleConfig } from '../config/ruleConfig';
import {
  HandRecord,
  MatchParticipantInput,
  MatchPlayerRecord,
  MatchRecord,
  MatchTeamRecord,
  SEATS,
  SeatIndex,
  TEAM_SEAT_PAIRS,
  TeamKey,
} from './types';

/**
 * Karar #27: Ali+Ayşe ile Ayşe+Ali aynı takımdır.
 */
export function normalizeTeamKey(playerIdA: string, playerIdB: string): TeamKey {
  return playerIdA <= playerIdB
    ? `${playerIdA}::${playerIdB}`
    : `${playerIdB}::${playerIdA}`;
}

/**
 * Karar #26: Bireysel net puan (101 Okey, artı her zaman iyi):
 * - Eşsiz: diğer üç oyuncunun puan ortalaması - kendi puanı
 * - Eşli: iki rakibin puan ortalaması - kendi puanı
 */
export function calculateIndividualNetScores(
  paired: boolean,
  totalScores: readonly [number, number, number, number],
): [number, number, number, number] {
  const result: [number, number, number, number] = [0, 0, 0, 0];

  for (const seat of SEATS) {
    const own = totalScores[seat];
    if (paired) {
      const oppSeats: readonly [SeatIndex, SeatIndex] =
        seat === 0 || seat === 2 ? [1, 3] : [0, 2];
      const oppAvg = (totalScores[oppSeats[0]] + totalScores[oppSeats[1]]) / 2;
      result[seat] = oppAvg - own;
    } else {
      const othersSum =
        totalScores[0] + totalScores[1] + totalScores[2] + totalScores[3] - own;
      result[seat] = othersSum / 3 - own;
    }
  }

  return result;
}

export interface BuildMatchRecordParams {
  readonly matchId: string;
  readonly playedAt: string;
  readonly config: RuleConfig;
  readonly participants: readonly [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ];
  readonly totalScores: readonly [number, number, number, number];
  readonly hands: readonly HandRecord[];
}

export function buildMatchRecord(params: BuildMatchRecordParams): MatchRecord {
  const { matchId, playedAt, config, participants, totalScores, hands } = params;
  const paired = config.okey101.paired;
  const isStandardConfig = isStandardRuleConfig(config);
  const isBotMatch = participants.some((p) => p.startedAsBot);
  const isRanked = isStandardConfig && !isBotMatch;

  const netScores = calculateIndividualNetScores(paired, totalScores);

  const penaltiesBySeat: [number, number, number, number] = [0, 0, 0, 0];
  for (const hand of hands) {
    for (const pen of hand.penalties) {
      penaltiesBySeat[pen.seat] += pen.points;
    }
  }

  const winnerSeats = new Set<SeatIndex>();
  let teams: readonly [MatchTeamRecord, MatchTeamRecord] | undefined;

  if (paired) {
    // Karar #27: Takım puanı iki eşin puanının, takım net puanı net puanlarının toplamıdır.
    const teamTotals = TEAM_SEAT_PAIRS.map(
      ([sA, sB]) => totalScores[sA] + totalScores[sB],
    ) as [number, number];
    const minTeamTotal = Math.min(teamTotals[0], teamTotals[1]);

    const builtTeams = TEAM_SEAT_PAIRS.map(([sA, sB], idx) => {
      const pA = participants[sA];
      const pB = participants[sB];
      const isWinner = teamTotals[idx]! === minTeamTotal;
      if (isWinner) {
        winnerSeats.add(sA);
        winnerSeats.add(sB);
      }
      const orderedIds: readonly [string, string] =
        pA.creditedPlayerId <= pB.creditedPlayerId
          ? [pA.creditedPlayerId, pB.creditedPlayerId]
          : [pB.creditedPlayerId, pA.creditedPlayerId];
      const orderedNames: readonly [string, string] =
        pA.creditedPlayerId <= pB.creditedPlayerId
          ? [pA.creditedDisplayName, pB.creditedDisplayName]
          : [pB.creditedDisplayName, pA.creditedDisplayName];

      return {
        teamKey: normalizeTeamKey(pA.creditedPlayerId, pB.creditedPlayerId),
        playerIds: orderedIds,
        displayNames: orderedNames,
        seats: [sA, sB] as readonly [SeatIndex, SeatIndex],
        totalScore: teamTotals[idx]!,
        netScore: netScores[sA] + netScores[sB],
        isWinner,
      };
    });
    teams = [builtTeams[0]!, builtTeams[1]!];
  } else {
    const minScore = Math.min(...totalScores);
    for (const seat of SEATS) {
      if (totalScores[seat] === minScore) winnerSeats.add(seat);
    }
  }

  const players = SEATS.map((seat): MatchPlayerRecord => {
    const p = participants[seat];
    return {
      seat,
      playerId: p.creditedPlayerId,
      displayName: p.creditedDisplayName,
      isBot: p.isBot,
      startedAsBot: p.startedAsBot,
      excludeFromStats: p.excludeFromStats,
      totalScore: totalScores[seat],
      totalPenalties: penaltiesBySeat[seat],
      netScore: netScores[seat],
      isWinner: winnerSeats.has(seat),
    };
  }) as [
    MatchPlayerRecord,
    MatchPlayerRecord,
    MatchPlayerRecord,
    MatchPlayerRecord,
  ];

  return {
    matchId,
    playedAt,
    mode: '101',
    paired,
    config,
    isStandardConfig,
    isRanked,
    isBotMatch,
    players,
    ...(teams ? { teams } : {}),
    hands,
  };
}
