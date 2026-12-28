import { describe, expect, it } from 'vitest';
import { BOT_CHARACTERS, createStandardRuleConfig } from '../src/config';
import {
  HandPenaltyRecord,
  MatchParticipantInput,
  MatchRecord,
  buildMatchRecord,
  normalizeTeamKey,
} from '../src/match';
import {
  buildIndividualLeaderboard,
  buildIndividualScoreSeries,
  buildTeamLeaderboard,
  buildTeamScoreSeries,
  computePlayerHeadToHead,
  computeTeamHeadToHead,
} from '../src/stats';

function makeMatch(params: {
  readonly id: string;
  readonly playedAt: string;
  readonly paired?: boolean;
  readonly ranked?: boolean;
  readonly participants: readonly [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ];
  readonly scores: readonly [number, number, number, number];
  readonly finishKind?: 'normal' | 'okey' | 'pairs' | 'elden';
  readonly winnerSeat?: 0 | 1 | 2 | 3 | null;
  readonly penalties?: readonly HandPenaltyRecord[];
}): MatchRecord {
  const config = createStandardRuleConfig({
    paired: params.paired ?? false,
    ranked: params.ranked ?? true,
  });
  return buildMatchRecord({
    matchId: params.id,
    playedAt: params.playedAt,
    config,
    participants: params.participants,
    totalScores: params.scores,
    hands: [
      {
        handNumber: 1,
        finishKind: params.finishKind ?? 'normal',
        winnerSeat: params.winnerSeat ?? 0,
        scoresBySeat: params.scores,
        penalties: params.penalties ?? [],
      },
    ],
  });
}

function human(
  seat: 0 | 1 | 2 | 3,
  id: string,
  name: string,
  excludeFromStats = false,
): MatchParticipantInput {
  return {
    seat,
    creditedPlayerId: id,
    creditedDisplayName: name,
    isBot: false,
    startedAsBot: false,
    excludeFromStats,
  };
}

function bot(seat: 0 | 1 | 2 | 3, botIdx: 0 | 1 | 2): MatchParticipantInput {
  const b = BOT_CHARACTERS[botIdx]!;
  return {
    seat,
    creditedPlayerId: b.playerId,
    creditedDisplayName: b.displayName,
    isBot: true,
    startedAsBot: true,
    excludeFromStats: false,
  };
}

describe('Aşama 5: colokey101 Ortalama Puan Sıralaması (Fewer is Better), Karşılaşma ve Puan Serisi', () => {
  it('ortalama puana göre az puan daha iyi sıralar (Ben -101/1=-101 > Sen 400/2=200), Isınma hariç, bot karakterler dahil', () => {
    const m1 = makeMatch({
      id: 'm1',
      playedAt: '2026-12-28T01:00:00.000Z',
      ranked: true,
      participants: [
        human(0, 'p-ben', 'Ben'),
        human(1, 'p-sen', 'Sen'),
        bot(2, 0), // Polat Perimdar
        bot(3, 1), // Joker Ziya
      ],
      scores: [-101, 150, 80, 220],
      finishKind: 'okey',
      winnerSeat: 0,
      penalties: [
        {
          seat: 1,
          playerId: 'p-sen',
          kind: 'discard_islek',
          points: 101,
        },
      ],
    });

    const m2 = makeMatch({
      id: 'm2',
      playedAt: '2026-12-28T02:00:00.000Z',
      ranked: true,
      participants: [
        human(0, 'p-sen', 'Sen (Yeni Ad)'),
        bot(1, 0), // Polat Perimdar
        bot(2, 1), // Joker Ziya
        bot(3, 2), // Gösterge Necmi
      ],
      scores: [250, 20, 100, -101],
      finishKind: 'elden',
      winnerSeat: 3,
    });

    // Isınma maçı sıralamaya kesinlikle girmemeli!
    const warmup = makeMatch({
      id: 'm-warmup',
      playedAt: '2026-12-28T03:00:00.000Z',
      ranked: false,
      participants: [
        human(0, 'p-sen', 'Sen (Yeni Ad)'),
        bot(1, 0),
        bot(2, 1),
        bot(3, 2),
      ],
      scores: [-808, 400, 400, 400],
      winnerSeat: 0,
    });

    const board = buildIndividualLeaderboard([m1, m2, warmup]);

    // Ben: -101 / 1 = -101 (1. veya Gösterge Necmi ile eşit)
    // Gösterge Necmi: -101 / 1 = -101
    // Polat Perimdar: (80+20)/2 = 50
    // Joker Ziya: (220+100)/2 = 160
    // Sen: (150+250)/2 = 200 (Isınma -808 dahil edilmedi!)
    const ben = board.find((r) => r.playerId === 'p-ben')!;
    const sen = board.find((r) => r.playerId === 'p-sen')!;
    const polat = board.find((r) => r.playerId === BOT_CHARACTERS[0].playerId)!;
    const necmi = board.find((r) => r.playerId === BOT_CHARACTERS[2].playerId)!;

    expect(ben.totalScore).toBe(-101);
    expect(ben.matches).toBe(1);
    expect(ben.averageScore).toBe(-101);
    expect(ben.finishCounts.okey).toBe(1);

    expect(sen.displayName).toBe('Sen (Yeni Ad)');
    expect(sen.totalScore).toBe(400);
    expect(sen.matches).toBe(2);
    expect(sen.averageScore).toBe(200);
    expect(sen.bestMatchScore).toBe(150);
    expect(sen.worstMatchScore).toBe(250);
    expect(sen.totalPenalties).toBe(101);
    expect(sen.penaltyCount).toBe(1);

    expect(polat.isBot).toBe(true);
    expect(polat.displayName).toBe('Polat Perimdar');
    expect(polat.averageScore).toBe(50);

    expect(necmi.isBot).toBe(true);
    expect(necmi.displayName).toBe('Gösterge Necmi');
    expect(necmi.finishCounts.elden).toBe(1);

    // Sıralama: -101'ler en üstte, sonra Polat (50), Joker Ziya (160), Sen (200)
    expect(board[0]!.averageScore).toBe(-101);
    expect(board[2]!.playerId).toBe(BOT_CHARACTERS[0].playerId);
    expect(board[4]!.playerId).toBe('p-sen');
  });

  it('excludeFromStats=true oyuncu sıralamaya girmez; eşli/eşsiz filtre ve takım tablosu Ali+Ayşe=Ayşe+Ali çalışır', () => {
    const paired1 = makeMatch({
      id: 'p1',
      playedAt: '2026-12-28T01:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'veli', 'Veli'),
        human(2, 'ayse', 'Ayşe'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [-101, 120, 0, 180], // Ali+Ayşe = -101, Veli+Fatma = 300
    });

    // Ali ve Ayşe koltukları ters (2 ve 0) -> aynı teamKey altında birleşmeli
    const paired2 = makeMatch({
      id: 'p2',
      playedAt: '2026-12-28T02:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ayse', 'Ayşe'),
        human(1, 'fatma', 'Fatma'),
        human(2, 'ali', 'Ali'),
        human(3, 'veli', 'Veli'),
      ],
      scores: [60, -101, 41, 0], // Ali+Ayşe = 101, Veli+Fatma = -101
    });

    const unpairedWithExcluded = makeMatch({
      id: 'u1',
      playedAt: '2026-12-28T03:00:00.000Z',
      paired: false,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'veli', 'Veli'),
        human(2, 'ayse', 'Ayşe'),
        human(3, 'late-joiner', 'Bot Yerine Oturan', true),
      ],
      scores: [50, -101, 100, 200],
    });

    const allBoard = buildIndividualLeaderboard([paired1, paired2, unpairedWithExcluded]);
    expect(allBoard.some((r) => r.playerId === 'late-joiner')).toBe(false);

    const pairedOnly = buildIndividualLeaderboard([paired1, paired2, unpairedWithExcluded], {
      filter: 'paired',
    });
    expect(pairedOnly.find((r) => r.playerId === 'ali')?.matches).toBe(2);

    const unpairedOnly = buildIndividualLeaderboard([paired1, paired2, unpairedWithExcluded], {
      filter: 'unpaired',
    });
    expect(unpairedOnly.find((r) => r.playerId === 'ali')?.matches).toBe(1);

    const teams = buildTeamLeaderboard([paired1, paired2, unpairedWithExcluded]);
    expect(teams).toHaveLength(2);
    const aliAyse = teams.find((t) => t.teamKey === normalizeTeamKey('ali', 'ayse'))!;
    const veliFatma = teams.find((t) => t.teamKey === normalizeTeamKey('veli', 'fatma'))!;
    expect(aliAyse.matches).toBe(2);
    expect(aliAyse.totalScore).toBe(0); // -101 + 101
    expect(aliAyse.averageScore).toBe(0);
    expect(veliFatma.totalScore).toBe(199); // 300 + (-101)
    expect(veliFatma.averageScore).toBeCloseTo(99.5);
    // Az ortalama puanlı takım (Ali+Ayşe = 0) 1. sırada!
    expect(teams[0]!.teamKey).toBe(aliAyse.teamKey);
  });

  it('karşılaşma ekranı: eş oldukları maçları oyuncu karşılaşmasından hariç tutar, rakip maçlarını doğru sayar', () => {
    const asTeammates = makeMatch({
      id: 'tm1',
      playedAt: '2026-12-28T01:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'veli', 'Veli'),
        human(2, 'ayse', 'Ayşe'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [-101, 200, 0, 150],
    });

    const asOpponentsUnpaired = makeMatch({
      id: 'op1',
      playedAt: '2026-12-28T02:00:00.000Z',
      paired: false,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'ayse', 'Ayşe'),
        human(2, 'veli', 'Veli'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [40, 120, 200, 250],
    });

    const asOpponentsPaired = makeMatch({
      id: 'op2',
      playedAt: '2026-12-28T03:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'ayse', 'Ayşe'),
        human(2, 'veli', 'Veli'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [150, -101, 100, 50], // Ali+Veli=250 vs Ayşe+Fatma=-51 -> Ayşe kazanır
    });

    const h2hPlayer = computePlayerHeadToHead(
      [asTeammates, asOpponentsUnpaired, asOpponentsPaired],
      'ali',
      'ayse',
    );
    // tm1 (eş oldukları maç) HARİÇ tutuldu -> yalnızca 2 ortak rakip maçı!
    expect(h2hPlayer.sharedMatches).toBe(2);
    expect(h2hPlayer.winsA).toBe(1); // op1'de Ali (40 < 120)
    expect(h2hPlayer.winsB).toBe(1); // op2'de Ayşe'nin takımı (-51 < 250)
    expect(h2hPlayer.totalScoreA).toBe(190); // 40 + 150
    expect(h2hPlayer.totalScoreB).toBe(19); // 120 + (-101)
    expect(h2hPlayer.scoreDiffAB).toBe(171); // Pozitif -> Ayşe daha az puanla önde

    const h2hTeam = computeTeamHeadToHead(
      [asTeammates],
      normalizeTeamKey('ali', 'ayse'),
      normalizeTeamKey('veli', 'fatma'),
    );
    expect(h2hTeam.sharedMatches).toBe(1);
    expect(h2hTeam.winsA).toBe(1);
    expect(h2hTeam.scoreDiffAB).toBe(-451); // -101 - 350 = -451 (Ali+Ayşe 451 puan daha az!)
  });

  it('puan serisi maç maç kümülatif toplam ve ortalama puanı doğru üretir', () => {
    const m1 = makeMatch({
      id: 's1',
      playedAt: '2026-12-28T01:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'veli', 'Veli'),
        human(2, 'ayse', 'Ayşe'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [-100, 200, 50, 100],
    });
    const m2 = makeMatch({
      id: 's2',
      playedAt: '2026-12-28T02:00:00.000Z',
      paired: true,
      participants: [
        human(0, 'ali', 'Ali'),
        human(1, 'veli', 'Veli'),
        human(2, 'ayse', 'Ayşe'),
        human(3, 'fatma', 'Fatma'),
      ],
      scores: [300, 100, 0, 50],
    });

    const indSeries = buildIndividualScoreSeries([m2, m1]); // Sırasız verilse bile kronolojik dizer
    const aliSeries = indSeries.find((s) => s.id === 'ali')!;
    expect(aliSeries.points).toHaveLength(2);
    expect(aliSeries.points[0]!.runningAverage).toBe(-100);
    expect(aliSeries.points[1]!.cumulativeTotal).toBe(200);
    expect(aliSeries.points[1]!.runningAverage).toBe(100);

    const teamSeries = buildTeamScoreSeries([m1, m2]);
    const aliAyse = teamSeries.find((s) => s.id === normalizeTeamKey('ali', 'ayse'))!;
    expect(aliAyse.points[0]!.runningAverage).toBe(-50); // -100 + 50
    expect(aliAyse.points[1]!.cumulativeTotal).toBe(250); // -50 + 300
    expect(aliAyse.points[1]!.runningAverage).toBe(125);
  });
});
