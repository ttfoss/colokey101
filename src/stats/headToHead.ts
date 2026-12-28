import { MatchRecord } from '../match/types';
import { filterRanked101Records } from './leaderboard';
import { HeadToHeadResult, SharedMatchSummary } from './types';

function areTeammates(seatA: number, seatB: number): boolean {
  return (seatA + 2) % 4 === seatB;
}

/**
 * Madde 30: İki oyuncu arasındaki Kapışma 101 Okey karşılaşması.
 * - Eş oldukları maçlar oyuncu karşılaşmasına dahil edilmez.
 * - Az puan alan taraf o karşılaşmayı kazanır (fewer is better).
 */
export function computePlayerHeadToHead(
  records: readonly MatchRecord[],
  playerIdA: string,
  playerIdB: string,
): HeadToHeadResult {
  const ranked = filterRanked101Records(records);

  let nameA = playerIdA;
  let nameB = playerIdB;
  let winsA = 0;
  let winsB = 0;
  let ties = 0;
  let totalScoreA = 0;
  let totalScoreB = 0;
  const shared: SharedMatchSummary[] = [];

  for (const rec of ranked) {
    const pA = rec.players.find(
      (p) => p.playerId === playerIdA && !p.excludeFromStats,
    );
    const pB = rec.players.find(
      (p) => p.playerId === playerIdB && !p.excludeFromStats,
    );

    if (pA) nameA = pA.displayName;
    if (pB) nameB = pB.displayName;

    if (!pA || !pB || playerIdA === playerIdB) continue;

    // Madde 30: Eş oldukları maçlar oyuncu karşılaşmasına girmez!
    if (rec.paired && areTeammates(pA.seat, pB.seat)) {
      continue;
    }

    totalScoreA += pA.totalScore;
    totalScoreB += pB.totalScore;

    let winner: 'A' | 'B' | 'tie';
    if (rec.paired && rec.teams) {
      const teamA = rec.teams.find((t) => t.seats.includes(pA.seat));
      const teamB = rec.teams.find((t) => t.seats.includes(pB.seat));
      const scoreTeamA = teamA ? teamA.totalScore : pA.totalScore;
      const scoreTeamB = teamB ? teamB.totalScore : pB.totalScore;
      if (scoreTeamA < scoreTeamB) {
        winner = 'A';
        winsA += 1;
      } else if (scoreTeamB < scoreTeamA) {
        winner = 'B';
        winsB += 1;
      } else {
        winner = 'tie';
        ties += 1;
      }
    } else {
      if (pA.totalScore < pB.totalScore) {
        winner = 'A';
        winsA += 1;
      } else if (pB.totalScore < pA.totalScore) {
        winner = 'B';
        winsB += 1;
      } else {
        winner = 'tie';
        ties += 1;
      }
    }

    shared.push({
      matchId: rec.matchId,
      playedAt: rec.playedAt,
      paired: rec.paired,
      scoreA: pA.totalScore,
      scoreB: pB.totalScore,
      winner,
    });
  }

  const sharedMatches = shared.length;
  return {
    kind: 'player',
    idA: playerIdA,
    nameA,
    idB: playerIdB,
    nameB,
    sharedMatches,
    winsA,
    winsB,
    ties,
    totalScoreA,
    totalScoreB,
    averageScoreA: sharedMatches > 0 ? totalScoreA / sharedMatches : 0,
    averageScoreB: sharedMatches > 0 ? totalScoreB / sharedMatches : 0,
    scoreDiffAB: totalScoreA - totalScoreB,
    recentSharedMatches: shared.slice(-10).reverse(),
  };
}

/**
 * Madde 30: İki takım arasındaki eşli Kapışma 101 Okey karşılaşması.
 */
export function computeTeamHeadToHead(
  records: readonly MatchRecord[],
  teamKeyA: string,
  teamKeyB: string,
): HeadToHeadResult {
  const ranked = filterRanked101Records(records).filter(
    (r) => r.paired && r.teams && r.teams.length === 2,
  );

  let nameA = teamKeyA;
  let nameB = teamKeyB;
  let winsA = 0;
  let winsB = 0;
  let ties = 0;
  let totalScoreA = 0;
  let totalScoreB = 0;
  const shared: SharedMatchSummary[] = [];

  for (const rec of ranked) {
    const tA = rec.teams!.find((t) => t.teamKey === teamKeyA);
    const tB = rec.teams!.find((t) => t.teamKey === teamKeyB);

    if (tA) nameA = `${tA.displayNames[0]} + ${tA.displayNames[1]}`;
    if (tB) nameB = `${tB.displayNames[0]} + ${tB.displayNames[1]}`;

    if (!tA || !tB || teamKeyA === teamKeyB) continue;

    const excludeA =
      rec.players[tA.seats[0]].excludeFromStats ||
      rec.players[tA.seats[1]].excludeFromStats;
    const excludeB =
      rec.players[tB.seats[0]].excludeFromStats ||
      rec.players[tB.seats[1]].excludeFromStats;
    if (excludeA || excludeB) continue;

    totalScoreA += tA.totalScore;
    totalScoreB += tB.totalScore;

    let winner: 'A' | 'B' | 'tie';
    if (tA.totalScore < tB.totalScore) {
      winner = 'A';
      winsA += 1;
    } else if (tB.totalScore < tA.totalScore) {
      winner = 'B';
      winsB += 1;
    } else {
      winner = 'tie';
      ties += 1;
    }

    shared.push({
      matchId: rec.matchId,
      playedAt: rec.playedAt,
      paired: true,
      scoreA: tA.totalScore,
      scoreB: tB.totalScore,
      winner,
    });
  }

  const sharedMatches = shared.length;
  return {
    kind: 'team',
    idA: teamKeyA,
    nameA,
    idB: teamKeyB,
    nameB,
    sharedMatches,
    winsA,
    winsB,
    ties,
    totalScoreA,
    totalScoreB,
    averageScoreA: sharedMatches > 0 ? totalScoreA / sharedMatches : 0,
    averageScoreB: sharedMatches > 0 ? totalScoreB / sharedMatches : 0,
    scoreDiffAB: totalScoreA - totalScoreB,
    recentSharedMatches: shared.slice(-10).reverse(),
  };
}
