import { describe, expect, it } from 'vitest';
import {
  BOT_CHARACTERS,
  STANDARD_OKEY_101_CONFIG,
  createStandardRuleConfig,
  parseRuleConfig,
  serializeRuleConfig,
} from '../src/config';
import {
  MatchParticipantInput,
  buildMatchRecord,
  calculateIndividualNetScores,
  normalizeTeamKey,
  verifyMatchRecordIntegrity,
} from '../src/match';

function makeParticipants(
  withBot = false,
): [
  MatchParticipantInput,
  MatchParticipantInput,
  MatchParticipantInput,
  MatchParticipantInput,
] {
  return [
    {
      seat: 0,
      creditedPlayerId: 'p-ali',
      creditedDisplayName: 'Ali',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 1,
      creditedPlayerId: 'p-veli',
      creditedDisplayName: 'Veli',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 2,
      creditedPlayerId: 'p-ayse',
      creditedDisplayName: 'Ayşe',
      isBot: false,
      startedAsBot: false,
      excludeFromStats: false,
    },
    {
      seat: 3,
      creditedPlayerId: withBot ? 'bot-3' : 'p-fatma',
      creditedDisplayName: withBot ? 'Bot 3' : 'Fatma',
      isBot: withBot,
      startedAsBot: withBot,
      excludeFromStats: withBot,
    },
  ];
}

describe('RuleConfig ve Standart Ayarlar', () => {
  it('standart 101 ayarlarını mode="101" ile doğru üretir', () => {
    const okey101Unpaired = createStandardRuleConfig({ paired: false });
    const okey101Paired = createStandardRuleConfig({ paired: true });
    expect(okey101Unpaired.mode).toBe('101');
    expect(okey101Paired.mode).toBe('101');
    expect(okey101Unpaired.okey101.totalHands).toBe(5);
    expect(okey101Unpaired.okey101.allowWrap12131).toBe(true);
    expect(okey101Unpaired.okey101.pairLayoffEnabled).toBe(true);
    expect(okey101Unpaired.okey101.katlamali).toBe(true);
    expect(okey101Unpaired.okey101.penaltiesEnabled).toBe(true);
    expect(okey101Unpaired.okey101.okeyStolenPenalty).toBe(101);
    expect(okey101Unpaired.okey101.discardTenFoldPenaltyEnabled).toBe(true);
  });

  it('özel ayarlı 101 maçı da eksiksiz maç kaydı üretir', () => {
    const customConfig = {
      ...createStandardRuleConfig(),
      okey101: {
        ...STANDARD_OKEY_101_CONFIG,
        totalHands: 3,
        katlamali: false,
        pairLayoffEnabled: false,
        allowWrap12131: false,
      },
    };
    const record = buildMatchRecord({
      matchId: 'm-custom',
      playedAt: '2026-12-26T10:00:00.000Z',
      config: customConfig,
      participants: makeParticipants(false),
      totalScores: [-101, 150, 200, 250],
      hands: [],
    });
    expect(record.mode).toBe('101');
    expect(record.config).toEqual(customConfig);
    expect(record.isBotMatch).toBe(false);
  });

  it('JSON dışa/içe aktarımında birebir korunur ve geçersiz modu reddeder', () => {
    const cfg = createStandardRuleConfig({ paired: true });
    const json = serializeRuleConfig(cfg);
    expect(parseRuleConfig(json)).toEqual(cfg);
    expect(() => parseRuleConfig(JSON.stringify({ mode: 'duz-okey' }))).toThrow();
  });
});

describe('Maç Sonucu ve Net Puan Hesaplaması (Karar #26 & #27)', () => {
  it('Ali+Ayşe ile Ayşe+Ali aynı takım anahtarını üretir', () => {
    expect(normalizeTeamKey('p-ali', 'p-ayse')).toBe(
      normalizeTeamKey('p-ayse', 'p-ali'),
    );
  });

  it('101 eşsiz bireysel net puanı: diğer üçünün ortalaması - kendi puanı', () => {
    const net = calculateIndividualNetScores(false, [-100, 200, 300, 400]);
    // seat 0: (200+300+400)/3 - (-100) = 300 - (-100) = +400
    expect(net[0]).toBeCloseTo(400);
    // seat 3: (-100+200+300)/3 - 400 = 133.333 - 400 = -266.666
    expect(net[3]).toBeCloseTo(400 / 3 - 400);
    expect(net[0] + net[1] + net[2] + net[3]).toBeCloseTo(0);
  });

  it('101 eşli bireysel ve takım net puanı: iki rakibin ortalaması - kendi puanı; takım = iki eşin toplamı', () => {
    const cfg = createStandardRuleConfig({ paired: true });
    // Takım 0-2: Ali (-101), Ayşe (0) -> toplam -101
    // Takım 1-3: Veli (202), Fatma (100) -> toplam 302
    const record = buildMatchRecord({
      matchId: 'm-1',
      playedAt: '2026-12-26T10:00:00.000Z',
      config: cfg,
      participants: makeParticipants(false),
      totalScores: [-101, 202, 0, 100],
      hands: [],
    });

    expect(record.mode).toBe('101');
    expect(record.isBotMatch).toBe(false);

    // Ali: rakip ort = (202+100)/2 = 151 -> 151 - (-101) = +252
    expect(record.players[0].netScore).toBeCloseTo(252);
    // Ayşe: 151 - 0 = +151
    expect(record.players[2].netScore).toBeCloseTo(151);

    expect(record.teams).toBeDefined();
    const team02 = record.teams![0];
    const team13 = record.teams![1];

    expect(team02.totalScore).toBe(-101);
    expect(team02.netScore).toBeCloseTo(252 + 151);
    expect(team02.isWinner).toBe(true);

    expect(team13.totalScore).toBe(302);
    expect(team13.netScore).toBeCloseTo(-(252 + 151));
    expect(team13.isWinner).toBe(false);
  });

  it('botlu 101 maçı mode="101", isBotMatch=true olur ve 3 özel bot karakteri tanımlıdır', () => {
    const record = buildMatchRecord({
      matchId: 'm-bot',
      playedAt: '2026-12-26T10:00:00.000Z',
      config: createStandardRuleConfig(),
      participants: makeParticipants(true),
      totalScores: [-101, 200, 150, 300],
      hands: [],
    });
    expect(record.mode).toBe('101');
    expect(record.isBotMatch).toBe(true);
    expect(record.isRanked).toBe(true);
    expect(record.recordHash).toHaveLength(64);
    expect(verifyMatchRecordIntegrity(record).ok).toBe(true);
    expect(BOT_CHARACTERS.map((b) => b.displayName)).toEqual([
      'Polat Perimdar',
      'Joker Ziya',
      'Gösterge Necmi',
    ]);
  });

  it('verifyMatchRecordIntegrity bozuk SHA-256 özeti ve el-toplam uyuşmazlığını reddeder', () => {
    const cfg = createStandardRuleConfig({ ranked: true });
    const record = buildMatchRecord({
      matchId: 'm-integrity',
      playedAt: '2026-12-28T01:00:00.000Z',
      config: cfg,
      participants: makeParticipants(false),
      totalScores: [-101, 150, 200, 250],
      hands: [
        {
          handNumber: 1,
          finishKind: 'normal',
          winnerSeat: 0,
          scoresBySeat: [-101, 150, 200, 250],
          penalties: [],
        },
      ],
    });

    expect(verifyMatchRecordIntegrity(record).ok).toBe(true);

    // 1) İçerik değiştirilince recordHash tutmaz -> reddedilir
    const tamperedHash = {
      ...record,
      players: [
        { ...record.players[0], totalScore: -999 },
        record.players[1],
        record.players[2],
        record.players[3],
      ] as typeof record.players,
    };
    expect(verifyMatchRecordIntegrity(tamperedHash).ok).toBe(false);

    // 2) recordHash silinse bile el toplamı ile oyuncu toplamı uyuşmazsa reddedilir!
    const { recordHash: _stripped, ...withoutHash } = tamperedHash;
    expect(verifyMatchRecordIntegrity(withoutHash).ok).toBe(false);

    // 3) requireHands / requireHash ile boş el listesi veya eksik hash reddedilir
    const emptyHandsRec = buildMatchRecord({
      matchId: 'm-empty-hands',
      playedAt: '2026-12-28T01:00:00.000Z',
      config: cfg,
      participants: makeParticipants(false),
      totalScores: [-101, 150, 200, 250],
      hands: [],
    });
    expect(
      verifyMatchRecordIntegrity(emptyHandsRec, {
        requireHands: true,
        requireHash: true,
      }).ok,
    ).toBe(false);

    // 4) Eşli kayıtta sınır dışı koltuk indeksi fırlatmadan reddedilir ve oyuncu isWinner tutarlılığı kontrol edilir
    const pairedRec = buildMatchRecord({
      matchId: 'm-paired-check',
      playedAt: '2026-12-28T01:00:00.000Z',
      config: createStandardRuleConfig({ paired: true }),
      participants: makeParticipants(false),
      totalScores: [-101, 200, 0, 100],
      hands: [
        {
          handNumber: 1,
          finishKind: 'normal',
          winnerSeat: 0,
          scoresBySeat: [-101, 200, 0, 100],
          penalties: [],
        },
      ],
    });
    const badTeamSeats = {
      ...pairedRec,
      recordHash: undefined,
      teams: [
        { ...pairedRec.teams![0], seats: [0, 99] },
        pairedRec.teams![1],
      ],
    };
    expect(verifyMatchRecordIntegrity(badTeamSeats).ok).toBe(false);

    const mismatchedPlayerWin = {
      ...pairedRec,
      recordHash: undefined,
      players: [
        { ...pairedRec.players[0], isWinner: false },
        pairedRec.players[1],
        pairedRec.players[2],
        pairedRec.players[3],
      ],
    };
    expect(verifyMatchRecordIntegrity(mismatchedPlayerWin).ok).toBe(false);
  });

  it('parseRuleConfig sınır dışı veya yanlış tipteki alanları reddeder', () => {
    expect(() =>
      parseRuleConfig(
        JSON.stringify({ mode: '101', okey101: { totalHands: 0 } }),
      ),
    ).toThrow();
    expect(() =>
      parseRuleConfig(
        JSON.stringify({ mode: '101', okey101: { handSize: 30 } }),
      ),
    ).toThrow();
    expect(() =>
      parseRuleConfig(
        JSON.stringify({ mode: '101', okey101: { winScore: 100 } }),
      ),
    ).toThrow();
    expect(() =>
      parseRuleConfig(
        JSON.stringify({ mode: '101', okey101: { katlamali: 'evet' } }),
      ),
    ).toThrow();
  });
});
