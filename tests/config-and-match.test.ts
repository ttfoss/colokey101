import { describe, expect, it } from 'vitest';
import {
  STANDARD_DUZ_OKEY_CONFIG,
  STANDARD_OKEY_101_CONFIG,
  createStandardRuleConfig,
  isStandardRuleConfig,
  parseRuleConfig,
  serializeRuleConfig,
} from '../src/config';
import {
  MatchParticipantInput,
  buildMatchRecord,
  calculateIndividualNetScores,
  normalizeTeamKey,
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
  it('standart Düz Okey ve 101 ayarlarını doğru üretir ve tanır', () => {
    const duz = createStandardRuleConfig('duz-okey');
    expect(isStandardRuleConfig(duz)).toBe(true);
    expect(duz.duzOkey.startingScore).toBe(20);
    expect(duz.duzOkey.allowWrap12131).toBe(true);

    const okey101Unpaired = createStandardRuleConfig('okey-101', {
      paired: false,
    });
    const okey101Paired = createStandardRuleConfig('okey-101', {
      paired: true,
    });
    expect(isStandardRuleConfig(okey101Unpaired)).toBe(true);
    expect(isStandardRuleConfig(okey101Paired)).toBe(true);
    expect(okey101Unpaired.okey101.totalHands).toBe(5);
    expect(okey101Unpaired.okey101.allowWrap12131).toBe(true);
    expect(okey101Unpaired.okey101.pairLayoffEnabled).toBe(true);
    expect(okey101Unpaired.okey101.katlamali).toBe(true);
    expect(okey101Unpaired.okey101.penaltiesEnabled).toBe(true);
    expect(okey101Unpaired.okey101.okeyStolenPenalty).toBe(101);
  });

  it('yalnızca ceza ayarları değiştirildiğinde maç yine sıralamaya girer; diğer kural değişimleri sıralama dışı sayılır (Madde 6)', () => {
    const customPenaltiesOnly = {
      ...createStandardRuleConfig('okey-101'),
      okey101: {
        ...STANDARD_OKEY_101_CONFIG,
        discardOkeyPenalty: 303,
        discardIslekPenalty: 0,
        okeyStolenPenalty: 505,
      },
    };
    expect(isStandardRuleConfig(customPenaltiesOnly)).toBe(true);

    const customDuz = {
      ...createStandardRuleConfig('duz-okey'),
      duzOkey: { ...STANDARD_DUZ_OKEY_CONFIG, startingScore: 30 },
    };
    expect(isStandardRuleConfig(customDuz)).toBe(false);

    const custom101Kat = {
      ...createStandardRuleConfig('okey-101'),
      okey101: { ...STANDARD_OKEY_101_CONFIG, katlamali: false },
    };
    expect(isStandardRuleConfig(custom101Kat)).toBe(false);

    const custom101PairLayoff = {
      ...createStandardRuleConfig('okey-101'),
      okey101: { ...STANDARD_OKEY_101_CONFIG, pairLayoffEnabled: false },
    };
    expect(isStandardRuleConfig(custom101PairLayoff)).toBe(false);

    const custom101Wrap = {
      ...createStandardRuleConfig('okey-101'),
      okey101: { ...STANDARD_OKEY_101_CONFIG, allowWrap12131: false },
    };
    expect(isStandardRuleConfig(custom101Wrap)).toBe(false);
  });

  it('JSON dışa/içe aktarımında birebir korunur', () => {
    const cfg = createStandardRuleConfig('okey-101', { paired: true });
    const json = serializeRuleConfig(cfg);
    expect(parseRuleConfig(json)).toEqual(cfg);
  });
});

describe('Maç Sonucu ve Net Puan Hesaplaması (Karar #26 & #27)', () => {
  it('Ali+Ayşe ile Ayşe+Ali aynı takım anahtarını üretir', () => {
    expect(normalizeTeamKey('p-ali', 'p-ayse')).toBe(
      normalizeTeamKey('p-ayse', 'p-ali'),
    );
  });

  it('Düz Okey bireysel net puanı: kendi puanı - diğer üçünün ortalaması', () => {
    const net = calculateIndividualNetScores('duz-okey', false, [18, 12, 6, 0]);
    // seat 0: 18 - (12+6+0)/3 = 18 - 6 = +12
    expect(net[0]).toBeCloseTo(12);
    // seat 3: 0 - (18+12+6)/3 = 0 - 12 = -12
    expect(net[3]).toBeCloseTo(-12);
    expect(net[0] + net[1] + net[2] + net[3]).toBeCloseTo(0);
  });

  it('101 eşsiz bireysel net puanı: diğer üçünün ortalaması - kendi puanı', () => {
    const net = calculateIndividualNetScores('okey-101', false, [
      -100, 200, 300, 400,
    ]);
    // seat 0: (200+300+400)/3 - (-100) = 300 - (-100) = +400
    expect(net[0]).toBeCloseTo(400);
    // seat 3: (-100+200+300)/3 - 400 = 133.333 - 400 = -266.666
    expect(net[3]).toBeCloseTo(400 / 3 - 400);
    expect(net[0] + net[1] + net[2] + net[3]).toBeCloseTo(0);
  });

  it('101 eşli bireysel ve takım net puanı: iki rakibin ortalaması - kendi puanı; takım = iki eşin toplamı', () => {
    const cfg = createStandardRuleConfig('okey-101', { paired: true });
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

    expect(record.isRanked).toBe(true);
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

  it('botlu standart maç isBotMatch=true ve isRanked=false olur', () => {
    const record = buildMatchRecord({
      matchId: 'm-bot',
      playedAt: '2026-12-26T10:00:00.000Z',
      config: createStandardRuleConfig('duz-okey'),
      participants: makeParticipants(true),
      totalScores: [20, 10, 4, 0],
      hands: [],
    });
    expect(record.isStandardConfig).toBe(true);
    expect(record.isBotMatch).toBe(true);
    expect(record.isRanked).toBe(false);
  });
});
