import { RuleConfig } from '../config/ruleConfig';
import { canonicalStringify, sha256Hex } from '../core/hash';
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
 * Geriye dönük uyumluluk için korunur (ana sıralama artık doğrudan
 * gerçek 101 Okey puanı ve ortalama puana göre — fewer is better — yapılır).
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

export function computeMatchRecordHash(record: MatchRecord): string {
  const { recordHash: _ignored, ...payload } = record;
  return sha256Hex(canonicalStringify(payload));
}

export type MatchRecordIntegrityResult =
  | { readonly ok: true; readonly record: MatchRecord }
  | { readonly ok: false; readonly reason: string };

export interface VerifyMatchRecordOptions {
  readonly requireHands?: boolean;
  readonly requireHash?: boolean;
}

function isValidSeatIndex(value: unknown): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

/**
 * Madde 32: Maç kaydının şema, SHA-256 özet ve matematiksel el-toplam tutarlılığını doğrular.
 * Bozuk, eksik veya içeriği değiştirilmiş kayıtlar reddedilir.
 */
export function verifyMatchRecordIntegrity(
  raw: unknown,
  options?: VerifyMatchRecordOptions,
): MatchRecordIntegrityResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, reason: 'Kayıt nesnesi geçersiz.' };
  }

  const r = raw as Partial<MatchRecord>;
  if (
    typeof r.matchId !== 'string' ||
    r.matchId.trim().length === 0 ||
    typeof r.playedAt !== 'string' ||
    r.playedAt.trim().length === 0 ||
    r.mode !== '101' ||
    typeof r.paired !== 'boolean' ||
    typeof r.config !== 'object' ||
    r.config === null ||
    r.config.mode !== '101' ||
    !Array.isArray(r.players) ||
    r.players.length !== 4 ||
    !Array.isArray(r.hands)
  ) {
    return { ok: false, reason: 'Temel maç kaydı alanları eksik veya geçersiz.' };
  }

  for (let i = 0; i < 4; i++) {
    const p = r.players[i];
    if (
      typeof p !== 'object' ||
      p === null ||
      p.seat !== i ||
      typeof p.playerId !== 'string' ||
      p.playerId.trim().length === 0 ||
      typeof p.displayName !== 'string' ||
      !Number.isFinite(p.totalScore) ||
      !Number.isFinite(p.totalPenalties) ||
      typeof p.isWinner !== 'boolean'
    ) {
      return { ok: false, reason: `${i}. koltuk oyuncu kaydı bozuk.` };
    }
  }

  const normalizedRecord: MatchRecord = {
    ...(r as MatchRecord),
    isRanked:
      typeof r.isRanked === 'boolean'
        ? r.isRanked
        : r.config.okey101?.ranked ?? true,
  };

  // 1) SHA-256 mühür doğrulaması (varsa veya zorunluysa birebir tutmak zorundadır)
  if (options?.requireHash && r.recordHash === undefined) {
    return { ok: false, reason: 'Kayıt özeti (recordHash) eksik.' };
  }
  if (r.recordHash !== undefined) {
    if (typeof r.recordHash !== 'string' || r.recordHash.length !== 64) {
      return { ok: false, reason: 'Kayıt özeti (recordHash) biçimi geçersiz.' };
    }
    const expected = computeMatchRecordHash(r as MatchRecord);
    if (expected !== r.recordHash) {
      return { ok: false, reason: 'Kayıt özeti (SHA-256) tutmuyor.' };
    }
  }

  // 2) El toplamları ile maç toplam puanı ve ceza toplamı tutarlılığı
  if (options?.requireHands && r.hands.length === 0) {
    return { ok: false, reason: 'En az bir el kaydı bulunmalıdır.' };
  }
  if (r.hands.length > 0) {
    const handScoreSums: [number, number, number, number] = [0, 0, 0, 0];
    const handPenaltySums: [number, number, number, number] = [0, 0, 0, 0];

    for (const h of r.hands) {
      if (
        !h ||
        !Array.isArray(h.scoresBySeat) ||
        h.scoresBySeat.length !== 4 ||
        !Array.isArray(h.penalties)
      ) {
        return { ok: false, reason: 'El kaydı yapısı bozuk.' };
      }
      for (const seat of SEATS) {
        const sc = h.scoresBySeat[seat];
        if (typeof sc !== 'number' || !Number.isFinite(sc)) {
          return { ok: false, reason: 'El puanı geçersiz.' };
        }
        handScoreSums[seat] += sc;
      }
      for (const pen of h.penalties) {
        if (
          !pen ||
          (pen.seat !== 0 && pen.seat !== 1 && pen.seat !== 2 && pen.seat !== 3) ||
          typeof pen.points !== 'number' ||
          !Number.isFinite(pen.points)
        ) {
          return { ok: false, reason: 'Ceza kaydı geçersiz.' };
        }
        handPenaltySums[pen.seat] += pen.points;
      }
    }

    for (const seat of SEATS) {
      if (handScoreSums[seat] !== r.players[seat].totalScore) {
        return {
          ok: false,
          reason: `Koltuk ${seat} toplam puanı el toplamlarıyla uyuşmuyor.`,
        };
      }
      if (handPenaltySums[seat] !== r.players[seat].totalPenalties) {
        return {
          ok: false,
          reason: `Koltuk ${seat} ceza toplamı el cezalarıyla uyuşmuyor.`,
        };
      }
    }
  }

  // 3) Eşli takım toplamı ve kazanan tutarlılığı
  if (r.paired) {
    if (!Array.isArray(r.teams) || r.teams.length !== 2) {
      return { ok: false, reason: 'Eşli maçta 2 takım kaydı bulunmalıdır.' };
    }
    const teamTotals: number[] = [];
    const coveredSeats = new Set<number>();
    for (const team of r.teams) {
      if (!team || !Array.isArray(team.seats) || team.seats.length !== 2) {
        return { ok: false, reason: 'Takım koltuk bilgisi bozuk.' };
      }
      const [sA, sB] = team.seats;
      if (
        !isValidSeatIndex(sA) ||
        !isValidSeatIndex(sB) ||
        sA === sB ||
        coveredSeats.has(sA) ||
        coveredSeats.has(sB)
      ) {
        return { ok: false, reason: 'Takım koltuk indeksleri geçersiz veya çakışıyor.' };
      }
      coveredSeats.add(sA);
      coveredSeats.add(sB);
      const expectedTotal = r.players[sA].totalScore + r.players[sB].totalScore;
      if (team.totalScore !== expectedTotal) {
        return { ok: false, reason: 'Takım puanı iki eşin puan toplamıyla uyuşmuyor.' };
      }
      teamTotals.push(team.totalScore);
    }
    if (coveredSeats.size !== 4) {
      return { ok: false, reason: 'Takımlar 4 koltuğun tamamını kapsamalıdır.' };
    }
    const minTeam = Math.min(teamTotals[0]!, teamTotals[1]!);
    for (const team of r.teams) {
      const expectedWin = team.totalScore === minTeam;
      if (team.isWinner !== expectedWin) {
        return { ok: false, reason: 'Takım galibiyet işareti puanla uyuşmuyor.' };
      }
      const [sA, sB] = team.seats;
      if (
        r.players[sA].isWinner !== expectedWin ||
        r.players[sB].isWinner !== expectedWin
      ) {
        return { ok: false, reason: 'Eşli maçta oyuncu galibiyet işareti takımla uyuşmuyor.' };
      }
    }
  } else {
    const minScore = Math.min(...r.players.map((p) => p.totalScore));
    for (const p of r.players) {
      if (p.isWinner !== (p.totalScore === minScore)) {
        return { ok: false, reason: 'Oyuncu galibiyet işareti puanla uyuşmuyor.' };
      }
    }
  }

  return { ok: true, record: normalizedRecord };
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
  const isRanked = config.okey101.ranked ?? true;
  const isBotMatch = participants.some((p) => p.startedAsBot);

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

  const baseRecord: MatchRecord = {
    matchId,
    playedAt,
    mode: '101',
    paired,
    config,
    isRanked,
    isBotMatch,
    players,
    ...(teams ? { teams } : {}),
    hands,
  };

  return {
    ...baseRecord,
    recordHash: computeMatchRecordHash(baseRecord),
  };
}
