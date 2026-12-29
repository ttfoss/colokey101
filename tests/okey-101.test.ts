import { describe, expect, it } from 'vitest';
import {
  STANDARD_OKEY_101_CONFIG,
  createStandardRuleConfig,
} from '../src/config';
import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  Tile,
  TileColor,
  TileNumber,
  validateMeld,
} from '../src/core';
import { buildMatchRecord } from '../src/match';
import {
  Okey101MatchState,
  TableMeld,
  TablePair,
  applyOkey101Action,
  buildOkey101HandBreakdown,
  calculateHandTilesScore,
  calculateOkey101HandScores,
  canFinishEldenAfterOpening,
  createOkey101Match,
  getRequiredMeldOpenPoints,
  getRequiredPairOpenCount,
} from '../src/modes/okey-101';

let tid = 10000;
function nt(color: TileColor, number: TileNumber, copy: 0 | 1 = 0): NumberTile {
  return { id: tid++, kind: 'number', color, number, copy };
}
function fj(copy: 0 | 1 = 0): FakeJokerTile {
  return { id: tid++, kind: 'fake_joker', copy };
}

function deterministicRng(seedStart = 0.42): () => number {
  let s = seedStart;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

// Gösterge: Siyah 4 => Gerçek Okey: Siyah 5, Sahte Okey = Siyah 5
const IND = nt('black', 4, 0);
const OKEY_SPEC: OkeySpec = { color: 'black', number: 5 };

function makeTableMeld(
  id: number,
  ownerSeat: 0 | 1 | 2 | 3,
  tiles: Tile[],
  okeySpec: OkeySpec = OKEY_SPEC,
  allowWrap12131 = false,
): TableMeld {
  const res = validateMeld(tiles, okeySpec, { allowWrap12131 });
  if (!res.valid) {
    throw new Error(`Test meld geçersiz: ${res.reason}`);
  }
  return {
    id,
    ownerSeat,
    type: res.type,
    slots: res.slots,
  };
}

function setupCustomState(params: {
  config?: ReturnType<typeof createStandardRuleConfig>;
  currentSeat?: 0 | 1 | 2 | 3;
  phase?: Okey101MatchState['hand']['phase'];
  hands?: [Tile[], Tile[], Tile[], Tile[]];
  drawPile?: Tile[];
  discardPiles?: [Tile[], Tile[], Tile[], Tile[]];
  openStatus?: [
    'none' | 'melds' | 'pairs',
    'none' | 'melds' | 'pairs',
    'none' | 'melds' | 'pairs',
    'none' | 'melds' | 'pairs',
  ];
  tableMelds?: TableMeld[];
  tablePairs?: TablePair[];
  highestMeldOpen?: number | null;
  highestPairOpen?: number | null;
  handNumber?: number;
  scores?: [number, number, number, number];
}): Okey101MatchState {
  const config = params.config ?? createStandardRuleConfig();
  const base = createOkey101Match({
    config,
    dealerSeat: 0,
    rng: deterministicRng(),
  });
  const hands = params.hands ?? [
    [nt('blue', 1), nt('blue', 2)],
    [nt('red', 1), nt('red', 2)],
    [nt('yellow', 1), nt('yellow', 2)],
    [nt('black', 1), nt('black', 2)],
  ];
  const discardPiles = params.discardPiles ?? [[], [], [], []];
  const openStatus = params.openStatus ?? ['none', 'none', 'none', 'none'];
  const tableMelds = params.tableMelds ?? [];
  const tablePairs = params.tablePairs ?? [];
  const nextTableId =
    Math.max(
      0,
      ...tableMelds.map((m) => m.id),
      ...tablePairs.map((p) => p.id),
    ) + 1;

  const currentSeat = params.currentSeat ?? 1;
  const phase = params.phase ?? 'playing';
  const highestMeldOpen = params.highestMeldOpen ?? null;
  const highestPairOpen = params.highestPairOpen ?? null;

  const snap = {
    hands: [[...hands[0]], [...hands[1]], [...hands[2]], [...hands[3]]] as [
      Tile[],
      Tile[],
      Tile[],
      Tile[],
    ],
    discardPiles: [
      [...discardPiles[0]],
      [...discardPiles[1]],
      [...discardPiles[2]],
      [...discardPiles[3]],
    ] as [Tile[], Tile[], Tile[], Tile[]],
    tableMelds: tableMelds.map((m) => ({ ...m, slots: [...m.slots] })),
    tablePairs: tablePairs.map((p) => ({
      ...p,
      tiles: [p.tiles[0], p.tiles[1]] as [Tile, Tile],
    })),
    tilePlacedBySeat: {},
    penalties: [],
    nextTableId,
    openStatus: [...openStatus] as [
      'none' | 'melds' | 'pairs',
      'none' | 'melds' | 'pairs',
      'none' | 'melds' | 'pairs',
      'none' | 'melds' | 'pairs',
    ],
    highestMeldOpen,
    highestPairOpen,
  };

  return {
    ...base,
    scores: params.scores ?? [0, 0, 0, 0],
    hand: {
      ...base.hand,
      handNumber: params.handNumber ?? 1,
      currentSeat,
      phase,
      indicator: IND,
      okeySpec: OKEY_SPEC,
      hands,
      drawPile: params.drawPile ?? [nt('blue', 9), nt('yellow', 9)],
      discardPiles,
      openStatus,
      tableMelds,
      tablePairs,
      tilePlacedBySeat: {},
      nextTableId,
      highestMeldOpen,
      highestPairOpen,
      turnDrawSource: phase === 'playing' ? 'deck' : null,
      cancelledDiscardThisTurn: false,
      mustUseTileId: null,
      usedDiscardTile: false,
      usedDiscardKind: 'none',
      pendingDiscardPenalty: null,
      openedThisTurn: false,
      turnOwnMeldsCount: 0,
      turnOpenedMeldPoints: 0,
      turnOpenedPairsCount: 0,
      openingMeetsThreshold: false,
      postDrawSnapshot: phase === 'playing' ? snap : null,
      preDiscardDrawSnapshot: null,
      penalties: [],
      handScores: [0, 0, 0, 0],
      finishTile: null,
      winnerSeat: null,
      finishKind: null,
    },
  };
}

describe('101 Okey Motoru — Dağıtım ve Temel Akış', () => {
  it('başlayana 22, diğerlerine 21 taş dağıtır; destede 20 taş kalır ve herkes 0 puanla başlar', () => {
    const state = createOkey101Match({
      dealerSeat: 0,
      rng: deterministicRng(),
    });

    expect(state.scores).toEqual([0, 0, 0, 0]);
    expect(state.hand.startingSeat).toBe(1);
    expect(state.hand.currentSeat).toBe(1);
    expect(state.hand.phase).toBe('playing');
    expect(state.hand.hands[1]).toHaveLength(22);
    expect(state.hand.hands[0]).toHaveLength(21);
    expect(state.hand.hands[2]).toHaveLength(21);
    expect(state.hand.hands[3]).toHaveLength(21);
    // 105 - (22 + 21 + 21 + 21 = 85) = 20 taş
    expect(state.hand.drawPile).toHaveLength(20);
    expect(state.config.okey101.allowWrap12131).toBe(true);
    expect(state.config.okey101.pairLayoffEnabled).toBe(true);
    expect(state.config.okey101.katlamali).toBe(true);
    expect(state.config.okey101.totalHands).toBe(
      STANDARD_OKEY_101_CONFIG.totalHands,
    );
  });

  it('standart 101 ayarında 12-13-1 serisini 39 puanla (sondaki 1 = 14) kabul eder, 13-1-2 reddedilir, 13 ile biten seriye 1 işlenir ve işlek sayılır; özel ayarda kapatılabilir', () => {
    const m1 = [nt('red', 12), nt('red', 13), nt('red', 1)]; // 12+13+14 = 39
    const m2 = [nt('blue', 10), nt('blue', 11), nt('blue', 12), nt('blue', 13)]; // 46
    const m3 = [nt('yellow', 11), nt('yellow', 12), nt('yellow', 13)]; // 36
    const extra = nt('black', 2);

    const stdState = setupCustomState({
      hands: [[nt('blue', 1)], [...m1, ...m2, ...m3, extra], [nt('blue', 2)], [nt('blue', 3)]],
    });
    const resStd = applyOkey101Action(stdState, {
      type: 'open_melds',
      seat: 1,
      melds: [
        m1.map((t) => t.id),
        m2.map((t) => t.id),
        m3.map((t) => t.id),
      ],
    });
    expect(resStd.ok).toBe(true);
    // 12+13+14=39 + 46 + 36 = 121 >= 101
    expect(resStd.state.hand.turnOpenedMeldPoints).toBe(121);
    expect(resStd.state.hand.openingMeetsThreshold).toBe(true);

    // 13-1-2 daima geçersiz
    const invalid1312 = [nt('red', 13, 1), nt('red', 1, 1), nt('red', 2, 1)];
    const res1312 = applyOkey101Action(
      setupCustomState({
        hands: [[nt('blue', 1)], [...invalid1312, ...m2, ...m3, extra], [nt('blue', 2)], [nt('blue', 3)]],
      }),
      {
        type: 'open_melds',
        seat: 1,
        melds: [
          invalid1312.map((t) => t.id),
          m2.map((t) => t.id),
          m3.map((t) => t.id),
        ],
      },
    );
    expect(res1312.ok).toBe(false);

    // 13 ile biten seriye 1 işlenebilir ve atılırsa işlek taş cezası yer
    const runEnding13 = makeTableMeld(1, 0, [nt('blue', 11), nt('blue', 12), nt('blue', 13)], OKEY_SPEC, true);
    const blue1a = nt('blue', 1, 0);
    const blue1b = nt('blue', 1, 1);
    const keep = nt('black', 9);
    const stateLayoff = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [runEnding13],
      hands: [[nt('red', 2)], [blue1a, blue1b, keep], [nt('red', 3)], [nt('red', 4)]],
    });
    // Önce atarsa ve sıradaki oyuncu (Seat 2) almadan turunu bitirirse işlek taş cezası (+101) kesinleşir
    const discIslek = applyOkey101Action(stateLayoff, {
      type: 'discard',
      seat: 1,
      tileId: blue1a.id,
    });
    expect(discIslek.ok).toBe(true);
    expect(discIslek.state.hand.penalties).toHaveLength(0); // Sıradakinin turu bitmeden kesinleşmez
    const s2Draw = applyOkey101Action(discIslek.state, { type: 'draw_from_deck', seat: 2 });
    expect(s2Draw.ok).toBe(true);
    const s2Disc = applyOkey101Action(s2Draw.state, {
      type: 'discard',
      seat: 2,
      tileId: s2Draw.state.hand.hands[2][0]!.id,
    });
    expect(s2Disc.ok).toBe(true);
    expect(s2Disc.state.hand.penalties).toHaveLength(1);
    expect(s2Disc.state.hand.penalties[0]!.kind).toBe('discard_islek');
    // İşlerse serinin sonuna eklenir
    const layRes = applyOkey101Action(stateLayoff, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: runEnding13.id,
      tileIds: [blue1a.id],
    });
    expect(layRes.ok).toBe(true);
    expect(layRes.state.hand.tableMelds[0]!.slots).toHaveLength(4);

    // Özel ayarda 12-13-1 kapatılabilir
    const noWrapConfig = {
      ...createStandardRuleConfig(),
      okey101: { ...STANDARD_OKEY_101_CONFIG, allowWrap12131: false },
    };
    const noWrapState = setupCustomState({
      config: noWrapConfig,
      hands: [[nt('blue', 1)], [...m1, ...m2, ...m3, extra], [nt('blue', 2)], [nt('blue', 3)]],
    });
    const resNoWrap = applyOkey101Action(noWrapState, {
      type: 'open_melds',
      seat: 1,
      melds: [
        m1.map((t) => t.id),
        m2.map((t) => t.id),
        m3.map((t) => t.id),
      ],
    });
    expect(resNoWrap.ok).toBe(false);
  });
});

describe('101 Okey — Açış, Katlamalı ve Çift Açan Kısıtları', () => {
  it('101 barajını geçen seri/grup açışını kabul eder ve standart katlamalıda barajı +1 artırır (135->136, 5 çift->6 çift); çift barajı bağımsızdır', () => {
    const katConfig = createStandardRuleConfig();
    expect(katConfig.okey101.katlamali).toBe(true);

    // Seat 1: 135 puan açar (36 + 36 + 33 + 30 = 135)
    const s1m1 = [nt('red', 11), nt('red', 12), nt('red', 13)]; // 36
    const s1m2 = [nt('blue', 11), nt('blue', 12), nt('blue', 13)]; // 36
    const s1m3 = [nt('yellow', 10), nt('yellow', 11), nt('yellow', 12)]; // 33
    const s1m4 = [nt('black', 9), nt('black', 10), nt('black', 11)]; // 30
    const s1rem1 = nt('black', 1);
    const s1rem2 = nt('black', 2);

    // Seat 2: 135 puanla açmayı dener (katlamalıda 136 gerekir -> tur sonunda reddedilip geri dönmeli)
    const s2m1 = [nt('red', 11, 1), nt('red', 12, 1), nt('red', 13, 1)]; // 36
    const s2m2 = [nt('blue', 11, 1), nt('blue', 12, 1), nt('blue', 13, 1)]; // 36
    const s2m3 = [nt('yellow', 10, 1), nt('yellow', 11, 1), nt('yellow', 12, 1)]; // 33
    const s2m4 = [nt('black', 9, 1), nt('black', 10, 1), nt('black', 11, 1)]; // 30
    const s2rem1 = nt('black', 3);
    const s2rem2 = nt('black', 6);

    // Seat 3: 5 çiftle açar (çift barajı seri barajından bağımsızdır!)
    const s3Pairs: [Tile, Tile][] = [
      [nt('red', 1, 0), nt('red', 1, 1)],
      [nt('red', 2, 0), nt('red', 2, 1)],
      [nt('red', 3, 0), nt('red', 3, 1)],
      [nt('blue', 1, 0), nt('blue', 1, 1)],
      [nt('blue', 2, 0), nt('blue', 2, 1)],
    ];
    const s3rem1 = nt('yellow', 1);
    const s3rem2 = nt('yellow', 2);

    let state = setupCustomState({
      config: katConfig,
      currentSeat: 1,
      hands: [
        [nt('yellow', 7), nt('yellow', 8)],
        [...s1m1, ...s1m2, ...s1m3, ...s1m4, s1rem1, s1rem2],
        [...s2m1, ...s2m2, ...s2m3, ...s2m4, s2rem1, s2rem2],
        [...s3Pairs.flat(), s3rem1, s3rem2],
      ],
      drawPile: [nt('black', 7), nt('black', 8), nt('black', 9)],
    });

    expect(getRequiredMeldOpenPoints(state.hand, katConfig)).toBe(101);
    expect(getRequiredPairOpenCount(state.hand, katConfig)).toBe(5);

    // Seat 1 açar (135 puan) ve atar
    let res = applyOkey101Action(state, {
      type: 'open_melds',
      seat: 1,
      melds: [
        s1m1.map((t) => t.id),
        s1m2.map((t) => t.id),
        s1m3.map((t) => t.id),
        s1m4.map((t) => t.id),
      ],
    });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 1,
      tileId: s1rem1.id,
    });
    expect(res.ok).toBe(true);
    state = res.state;

    // Katlamalı seri barajı artık 136, çift barajı hala 5!
    expect(state.hand.highestMeldOpen).toBe(135);
    expect(getRequiredMeldOpenPoints(state.hand, katConfig)).toBe(136);
    expect(getRequiredPairOpenCount(state.hand, katConfig)).toBe(5);

    // Seat 2 desteden çeker, 135 puan açıp discard dener -> baraj (136) sağlanmadığı için geri alınır
    res = applyOkey101Action(state, { type: 'draw_from_deck', seat: 2 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'open_melds',
      seat: 2,
      melds: [
        s2m1.map((t) => t.id),
        s2m2.map((t) => t.id),
        s2m3.map((t) => t.id),
        s2m4.map((t) => t.id),
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.openingMeetsThreshold).toBe(false);

    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 2,
      tileId: s2rem1.id,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reverted).toBe(true);
    }
    expect(res.state.hand.openStatus[2]).toBe('none');
    expect(res.state.hand.hands[2]).toHaveLength(15); // geri dönmüş (14) + çekilen (1)

    // Seat 2 açmadan taş atar
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 2,
      tileId: s2rem1.id,
    });
    expect(res.ok).toBe(true);

    // Seat 3 desteden çeker ve 5 çiftle açar -> kabul edilir, sonraki çift barajı 6 olur
    res = applyOkey101Action(res.state, { type: 'draw_from_deck', seat: 3 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'open_pairs',
      seat: 3,
      pairs: s3Pairs.map(([a, b]) => [a.id, b.id]),
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.openingMeetsThreshold).toBe(true);

    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 3,
      tileId: s3rem1.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.highestPairOpen).toBe(5);
    expect(getRequiredPairOpenCount(res.state.hand, katConfig)).toBe(6);
    expect(getRequiredMeldOpenPoints(res.state.hand, katConfig)).toBe(136);
  });

  it('çiftle açanın seri/grup peri açma denemesini reddeder; ama yeni çift açabilir, masaya işleyebilir ve okey alabilir', () => {
    const okey1 = nt('black', 5, 0);
    // Masada [K7, M7, Okey] grubu ve [R4, R5, R6] serisi var
    const tableGroup = makeTableMeld(1, 0, [nt('red', 7), nt('blue', 7), okey1]);
    const tableRun = makeTableMeld(2, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);

    const pairs: [Tile, Tile][] = [
      [nt('blue', 1, 0), nt('blue', 1, 1)],
      [nt('blue', 2, 0), nt('blue', 2, 1)],
      [nt('blue', 3, 0), nt('blue', 3, 1)],
      [nt('yellow', 1, 0), nt('yellow', 1, 1)],
      [nt('yellow', 2, 0), nt('yellow', 2, 1)],
    ];
    const extraPair: [Tile, Tile] = [nt('yellow', 3, 0), nt('yellow', 3, 1)];
    const seriAttempt = [nt('black', 8), nt('black', 9), nt('black', 10)];
    const layoffTile = nt('red', 7, 1); // tableRun'a (R4-R5-R6) işlenecek R7
    const okeyReplacer = nt('yellow', 7); // tableGroup'tan (K7,M7,Okey) okey alacak Y7
    const keepDiscard = nt('black', 1);

    let state = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [tableGroup, tableRun],
      hands: [
        [nt('blue', 12)],
        [
          ...pairs.flat(),
          ...extraPair,
          ...seriAttempt,
          layoffTile,
          okeyReplacer,
          keepDiscard,
        ],
        [nt('blue', 13)],
        [nt('yellow', 13)],
      ],
    });

    // 5 çiftle açar
    let res = applyOkey101Action(state, {
      type: 'open_pairs',
      seat: 1,
      pairs: pairs.map(([a, b]) => [a.id, b.id]),
    });
    expect(res.ok).toBe(true);
    state = res.state;

    // Ek test: Çiftle açanın seri/grup peri açma denemesi reddedilir!
    const seriRes = applyOkey101Action(state, {
      type: 'add_meld',
      seat: 1,
      tileIds: seriAttempt.map((t) => t.id),
    });
    expect(seriRes.ok).toBe(false);
    if (!seriRes.ok) {
      expect(seriRes.error).toContain('Çiftle açan');
    }

    // Yeni çift açabilir
    res = applyOkey101Action(state, {
      type: 'add_pairs',
      seat: 1,
      pairs: [[extraPair[0].id, extraPair[1].id]],
    });
    expect(res.ok).toBe(true);
    state = res.state;

    // Açtığı tur dahil masadaki seri/grup perine işleme yapabilir
    res = applyOkey101Action(state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [layoffTile.id],
    });
    expect(res.ok).toBe(true);
    state = res.state;
    expect(state.hand.tableMelds.find((m) => m.id === tableRun.id)!.slots).toHaveLength(4);

    // Açtığı tur dahil masadaki perden okey alabilir
    res = applyOkey101Action(state, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: tableGroup.id,
      tileId: okeyReplacer.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.hands[1].some((t) => t.id === okey1.id)).toBe(true);
  });
});

describe('101 Okey — 0 Taşla Bitiş Reddi (Son Taş Zorunluluğu)', () => {
  it('son taşı işleyerek 0 taşla bitme denemesini reddeder ve açıklayıcı mesaj verir', () => {
    const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
    const lastTile = nt('red', 7);

    const state = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [tableRun],
      hands: [[nt('blue', 1)], [lastTile], [nt('blue', 2)], [nt('blue', 3)]],
    });

    const res = applyOkey101Action(state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [lastTile.id],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('0 taşla bitiş geçersiz');
    }
    expect(res.state.hand.hands[1]).toHaveLength(1);
  });

  it('açış veya yeni per ekleme hamlesi elde 0 taş bırakıyorsa reddeder', () => {
    const m1 = [nt('red', 11), nt('red', 12), nt('red', 13)];
    const m2 = [nt('blue', 11), nt('blue', 12), nt('blue', 13)];
    const m3 = [nt('yellow', 11), nt('yellow', 12), nt('yellow', 13)];

    const state = setupCustomState({
      currentSeat: 1,
      hands: [[nt('blue', 1)], [...m1, ...m2, ...m3], [nt('blue', 2)], [nt('blue', 3)]],
    });

    const res = applyOkey101Action(state, {
      type: 'open_melds',
      seat: 1,
      melds: [
        m1.map((t) => t.id),
        m2.map((t) => t.id),
        m3.map((t) => t.id),
      ],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain('0 taşla bitiş geçersiz');
    }
  });
});

describe('101 Okey — Barajsız Elden Bitme ve Elden Bitemeyince Geri Alma', () => {
  it('barajsız elden bitme: toplamı 101 altında kendi perleri + masaya işleme + son taş atışı geçerlidir (elden x2)', () => {
    const tableRun = makeTableMeld(1, 0, [nt('blue', 7), nt('blue', 8), nt('blue', 9)]);

    // Seat 1 açmamış; kendi peri 1+2+3 = 6 puan (101'in çok altında!) + 2 işleme + 1 bitiş taşı
    const ownMeld = [nt('red', 1), nt('red', 2), nt('red', 3)];
    const layoff1 = nt('blue', 6);
    const layoff2 = nt('blue', 10);
    const finishTile = nt('yellow', 4);

    let state = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [tableRun],
      hands: [
        [nt('yellow', 10)], // seat 0: açmış, elde 10 puan -> 10 * 2 = 20
        [...ownMeld, layoff1, layoff2, finishTile],
        [nt('black', 9)], // seat 2: açmamış -> 202 * 2 = 404
        [nt('black', 8)], // seat 3: açmamış -> 202 * 2 = 404
      ],
    });

    let res = applyOkey101Action(state, {
      type: 'open_melds',
      seat: 1,
      melds: [ownMeld.map((t) => t.id)],
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.openingMeetsThreshold).toBe(false);

    res = applyOkey101Action(res.state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [layoff1.id, layoff2.id],
    });
    expect(res.ok).toBe(true);

    res = applyOkey101Action(res.state, {
      type: 'finish',
      seat: 1,
      tileId: finishTile.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.phase).toBe('hand_over');
    expect(res.state.hand.finishKind).toBe('elden');
    expect(res.state.hand.winnerSeat).toBe(1);
    expect(res.state.hand.handScores).toEqual([20, -202, 404, 404]);
  });

  it('elden bitemeyince geri alma: baraj altı açış + işleme sonrası el bitmeden discard denenirse tüm hamleler geri alınır', () => {
    const tableRun = makeTableMeld(1, 0, [nt('blue', 7), nt('blue', 8), nt('blue', 9)]);

    const ownMeld = [nt('red', 1), nt('red', 2), nt('red', 3)]; // 6 puan (<101)
    const layoffTile = nt('blue', 10);
    const leftover1 = nt('yellow', 4);
    const leftover2 = nt('yellow', 8);
    const initialHand = [...ownMeld, layoffTile, leftover1, leftover2];

    const state0 = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [tableRun],
      hands: [[nt('yellow', 10)], initialHand, [nt('black', 9)], [nt('black', 8)]],
    });

    // Baraj altı açış + masaya işleme yapar ama elde hâlâ 2 taş kalır
    let res = applyOkey101Action(state0, {
      type: 'open_melds',
      seat: 1,
      melds: [ownMeld.map((t) => t.id)],
    });
    expect(res.ok).toBe(true);

    res = applyOkey101Action(res.state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [layoffTile.id],
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.tableMelds).toHaveLength(2);
    expect(res.state.hand.tableMelds[0]!.slots).toHaveLength(4);

    // El bitmediği halde discard dener -> reddedilir ve tüm tur geri alınır!
    const discardRes = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 1,
      tileId: leftover1.id,
    });
    expect(discardRes.ok).toBe(false);
    if (!discardRes.ok) {
      expect(discardRes.reverted).toBe(true);
    }
    expect(discardRes.state.hand.openStatus[1]).toBe('none');
    expect(discardRes.state.hand.hands[1]).toHaveLength(initialHand.length);
    expect(discardRes.state.hand.tableMelds).toHaveLength(1);
    expect(discardRes.state.hand.tableMelds[0]!.slots).toHaveLength(3);

    // Artık açmamış olarak normal discard yapabilir
    const normalDiscard = applyOkey101Action(discardRes.state, {
      type: 'discard',
      seat: 1,
      tileId: leftover1.id,
    });
    expect(normalDiscard.ok).toBe(true);
    expect(normalDiscard.state.hand.currentSeat).toBe(2);
  });

  it('elden çiftle bitme (10 çift + masaya 1 işleme + 1 atılan = 22) ve okey atılırsa x8', () => {
    const tableRun = makeTableMeld(1, 0, [nt('red', 10), nt('red', 11), nt('red', 12)]);

    const tenPairs: [Tile, Tile][] = [
      [nt('blue', 1, 0), nt('blue', 1, 1)],
      [nt('blue', 2, 0), nt('blue', 2, 1)],
      [nt('blue', 3, 0), nt('blue', 3, 1)],
      [nt('blue', 4, 0), nt('blue', 4, 1)],
      [nt('yellow', 1, 0), nt('yellow', 1, 1)],
      [nt('yellow', 2, 0), nt('yellow', 2, 1)],
      [nt('yellow', 3, 0), nt('yellow', 3, 1)],
      [nt('yellow', 4, 0), nt('yellow', 4, 1)],
      [nt('black', 1, 0), nt('black', 1, 1)],
      [nt('black', 2, 0), nt('black', 2, 1)],
    ];
    const layoffTile = nt('red', 13);
    const finishOkey = nt('black', 5, 0); // gerçek okey

    // 1) Normal taşla bitiş: elden_pairs (x4) -> biten -404, açmayan 808
    const normalFinishTile = nt('black', 9);
    let stateNormal = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [tableRun],
      hands: [
        [nt('red', 5)], // seat 0 açmış (5 puan) -> 5 * 4 = 20
        [...tenPairs.flat(), layoffTile, normalFinishTile],
        [nt('black', 3)], // açmamış -> 808
        [nt('black', 6)], // açmamış -> 808
      ],
    });
    let r = applyOkey101Action(stateNormal, {
      type: 'open_pairs',
      seat: 1,
      pairs: tenPairs.map(([a, b]) => [a.id, b.id]),
    });
    expect(r.ok).toBe(true);
    r = applyOkey101Action(r.state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [layoffTile.id],
    });
    expect(r.ok).toBe(true);
    r = applyOkey101Action(r.state, {
      type: 'finish',
      seat: 1,
      tileId: normalFinishTile.id,
    });
    expect(r.ok).toBe(true);
    expect(r.state.hand.finishKind).toBe('elden_pairs');
    expect(r.state.hand.handScores).toEqual([20, -404, 808, 808]);

    // 2) Gerçek okeyle bitiş: elden_okey_pairs (x8) -> biten -808, açmayan 1616
    let stateOkey = setupCustomState({
      currentSeat: 1,
      openStatus: ['pairs', 'none', 'none', 'none'],
      tableMelds: [tableRun],
      hands: [
        [nt('red', 5)], // seat 0 çift açmış (5 puan) -> 5 * 2 * 8 = 80
        [...tenPairs.flat(), layoffTile, finishOkey],
        [nt('black', 3)], // açmamış -> 1616
        [nt('black', 6)], // açmamış -> 1616
      ],
    });
    r = applyOkey101Action(stateOkey, {
      type: 'open_pairs',
      seat: 1,
      pairs: tenPairs.map(([a, b]) => [a.id, b.id]),
    });
    expect(r.ok).toBe(true);
    r = applyOkey101Action(r.state, {
      type: 'layoff_to_meld',
      seat: 1,
      meldId: tableRun.id,
      tileIds: [layoffTile.id],
    });
    expect(r.ok).toBe(true);
    r = applyOkey101Action(r.state, {
      type: 'finish',
      seat: 1,
      tileId: finishOkey.id,
    });
    expect(r.ok).toBe(true);
    expect(r.state.hand.finishKind).toBe('elden_okey_pairs');
    expect(r.state.hand.handScores).toEqual([80, -808, 1616, 1616]);
    // Bitiş taşı okey olduğu için ceza yazılmaz
    expect(r.state.hand.penalties).toHaveLength(0);
  });
});

describe('101 Okey — Masadan Okey Alma (Grup, Seri, Çift)', () => {
  it('3lü gruptan ([K7, M7, Okey]) eksik iki renkten herhangi biriyle okey alınabilir; açmamış oyuncu alamaz', () => {
    const okey1 = nt('black', 5, 0);
    const group3 = makeTableMeld(1, 0, [nt('red', 7), nt('blue', 7), okey1]);
    const yellow7 = nt('yellow', 7);
    const black7 = nt('black', 7);
    const extra = nt('red', 1);

    // Açmamış oyuncu alamaz
    const unopenedState = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [group3],
      hands: [[nt('red', 2)], [yellow7, extra], [nt('red', 3)], [nt('red', 4)]],
    });
    const denied = applyOkey101Action(unopenedState, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: group3.id,
      tileId: yellow7.id,
    });
    expect(denied.ok).toBe(false);

    // Açmış oyuncu Sarı 7 ile alabilir (validateSet varsayılan olarak okeye Siyah 7 atasa bile!)
    const stateYellow = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [group3],
      hands: [[nt('red', 2)], [yellow7, extra], [nt('red', 3)], [nt('red', 4)]],
    });
    const resYellow = applyOkey101Action(stateYellow, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: group3.id,
      tileId: yellow7.id,
    });
    expect(resYellow.ok).toBe(true);
    expect(resYellow.state.hand.hands[1].some((t) => t.id === okey1.id)).toBe(true);
    expect(resYellow.state.hand.hands[1].some((t) => t.id === yellow7.id)).toBe(false);
    const updatedMeld = resYellow.state.hand.tableMelds[0]!;
    expect(updatedMeld.slots.every((s) => !s.isWildcard)).toBe(true);
    expect(updatedMeld.slots.map((s) => s.effectiveColor).sort()).toEqual([
      'blue',
      'red',
      'yellow',
    ]);

    // Siyah 7 ile de alabilir
    const stateBlack = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [group3],
      hands: [[nt('red', 2)], [black7, extra], [nt('red', 3)], [nt('red', 4)]],
    });
    const resBlack = applyOkey101Action(stateBlack, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: group3.id,
      tileId: black7.id,
    });
    expect(resBlack.ok).toBe(true);
    expect(resBlack.state.hand.hands[1].some((t) => t.id === okey1.id)).toBe(true);

    // Alınan okey o tur kullanılmadan elde tutulabilir (başka taş atılarak tur biter)
    const afterDiscard = applyOkey101Action(resBlack.state, {
      type: 'discard',
      seat: 1,
      tileId: extra.id,
    });
    expect(afterDiscard.ok).toBe(true);
    expect(afterDiscard.state.hand.hands[1].some((t) => t.id === okey1.id)).toBe(
      true,
    );
  });

  it('seride ve çiftte okey yalnızca yerine geçtiği taşın aynısıyla alınır (sahte okey dahil)', () => {
    const okey1 = nt('black', 5, 0);
    const okey2 = nt('black', 5, 1);

    // Seri: [Siyah 4, Okey(=Siyah 5), Siyah 6] -> sahte okey (=Siyah 5) ile alınabilir
    const runWithOkey = makeTableMeld(1, 0, [nt('black', 4, 1), okey1, nt('black', 6)]);
    // Çift: [Kırmızı 8, Okey(=Kırmızı 8)] -> Kırmızı 8 ile alınabilir, Mavi 8 ile alınamaz
    const pairWithOkey: TablePair = {
      id: 2,
      ownerSeat: 0,
      tiles: [nt('red', 8, 0), okey2],
    };

    const fakeJoker = fj(0); // Siyah 5'i temsil eder
    const red8 = nt('red', 8, 1);
    const blue8 = nt('blue', 8, 0);
    const extra = nt('yellow', 1);

    let state = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [runWithOkey],
      tablePairs: [pairWithOkey],
      hands: [
        [nt('yellow', 2)],
        [fakeJoker, red8, blue8, extra],
        [nt('yellow', 3)],
        [nt('yellow', 4)],
      ],
    });

    // Yanlış taşla çiftten alınamaz
    const wrongPair = applyOkey101Action(state, {
      type: 'take_okey_from_pair',
      seat: 1,
      pairId: pairWithOkey.id,
      tileId: blue8.id,
    });
    expect(wrongPair.ok).toBe(false);

    // Doğru taşla (Kırmızı 8) çiftten alınır
    let res = applyOkey101Action(state, {
      type: 'take_okey_from_pair',
      seat: 1,
      pairId: pairWithOkey.id,
      tileId: red8.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.hands[1].some((t) => t.id === okey2.id)).toBe(true);
    state = res.state;

    // Sahte okey ile seriden Siyah 5 yerindeki okey alınır
    res = applyOkey101Action(state, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: runWithOkey.id,
      tileId: fakeJoker.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.hands[1].some((t) => t.id === okey1.id)).toBe(true);
  });
});

describe('101 Okey — Yandan Taş Alma ve Geri Bırakma (Karar #8)', () => {
  it('yandan alınan taş kullanılmadan atılamaz; geri bırakılıp ceza olmadan desteden çekilir', () => {
    const leftDiscard = nt('red', 13);
    const deckTop = nt('yellow', 6);
    const ownMeld1 = [nt('red', 11), nt('red', 12)]; // leftDiscard (red 13) ile 36
    const ownMeld2 = [nt('blue', 10), nt('blue', 11), nt('blue', 12)]; // 33
    const ownMeld3 = [nt('yellow', 10), nt('yellow', 11), nt('yellow', 12)]; // 33 -> toplam 102
    const extra1 = nt('black', 1);
    const extra2 = nt('black', 2);

    const state0 = setupCustomState({
      currentSeat: 1,
      phase: 'waiting_draw',
      discardPiles: [[leftDiscard], [], [], []],
      drawPile: [deckTop, nt('black', 9)],
      hands: [
        [nt('blue', 1)],
        [...ownMeld1, ...ownMeld2, ...ownMeld3, extra1, extra2],
        [nt('blue', 2)],
        [nt('blue', 3)],
      ],
    });

    // 1) Yandan çeker, kullanmadan atmaya çalışır -> reddedilir
    const drawn = applyOkey101Action(state0, {
      type: 'draw_from_discard',
      seat: 1,
    });
    expect(drawn.ok).toBe(true);
    expect(drawn.state.hand.mustUseTileId).toBe(leftDiscard.id);

    const blockedDiscard = applyOkey101Action(drawn.state, {
      type: 'discard',
      seat: 1,
      tileId: extra1.id,
    });
    expect(blockedDiscard.ok).toBe(false);

    // 2) Vazgeçip geri bırakır -> taş soldaki yığına döner, desteden çeker, ceza yok
    const cancelled = applyOkey101Action(drawn.state, {
      type: 'cancel_discard_draw',
      seat: 1,
    });
    expect(cancelled.ok).toBe(true);
    expect(cancelled.state.hand.discardPiles[0]).toHaveLength(1);
    expect(cancelled.state.hand.discardPiles[0][0]!.id).toBe(leftDiscard.id);
    expect(cancelled.state.hand.hands[1].some((t) => t.id === deckTop.id)).toBe(true);
    expect(cancelled.state.hand.penalties).toHaveLength(0);

    // 3) Yandan çekip o taşı kullanarak açarsa discard serbesttir
    const opened = applyOkey101Action(drawn.state, {
      type: 'open_melds',
      seat: 1,
      melds: [
        [...ownMeld1.map((t) => t.id), leftDiscard.id],
        ownMeld2.map((t) => t.id),
        ownMeld3.map((t) => t.id),
      ],
    });
    expect(opened.ok).toBe(true);
    expect(opened.state.hand.usedDiscardTile).toBe(true);

    const afterDiscard = applyOkey101Action(opened.state, {
      type: 'discard',
      seat: 1,
      tileId: extra1.id,
    });
    expect(afterDiscard.ok).toBe(true);
    expect(afterDiscard.state.hand.currentSeat).toBe(2);
  });
});

describe('101 Okey — Cezalar, Puanlama, Çarpanlar, Deste Bitişi ve Eşli Oyun', () => {
  it('işlek taş cezası açmamış oyuncuya da yazılır; gerçek okey atılınca tek +101 yazılır (çifte ceza yok) ve çarpanla çarpılmaz', () => {
    const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
    const islekTile = nt('red', 7);
    const realOkey = nt('black', 5, 0);
    const finishOkey = nt('black', 5, 1);

    let state = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'pairs', 'none'],
      tableMelds: [tableRun],
      hands: [
        [finishOkey], // seat 0: okeyle bitecek (son 1 taşı)
        [islekTile, nt('yellow', 1)], // seat 1: açmamış, işlek atacak (+101)
        [realOkey, nt('yellow', 2)], // seat 2: çift açmış, gerçek okey atacak (+101, çifte değil!)
        [nt('blue', 1), nt('blue', 2)], // seat 3: açmamış
      ],
      drawPile: [nt('yellow', 8), nt('yellow', 9), nt('yellow', 10)],
    });

    // Seat 1 (açmamış) işlek taş (R7) atar -> ceza Seat 2 turu bitince kesinleşir
    let res = applyOkey101Action(state, {
      type: 'discard',
      seat: 1,
      tileId: islekTile.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.penalties).toHaveLength(0);

    // Seat 2 (çift açmış) desteden çeker (R7'yi almaz) ve gerçek okey atar -> Seat 1'e +101 discard_islek, Seat 2'ye +101 discard_okey
    res = applyOkey101Action(res.state, { type: 'draw_from_deck', seat: 2 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 2,
      tileId: realOkey.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.penalties).toHaveLength(2);
    expect(res.state.hand.penalties[0]).toMatchObject({
      seat: 1,
      kind: 'discard_islek',
      points: 101,
    });
    expect(res.state.hand.penalties[1]).toMatchObject({
      seat: 2,
      kind: 'discard_okey',
      points: 101,
    });

    // Seat 3 desteden çeker ve işlek olmayan taş atar
    res = applyOkey101Action(res.state, { type: 'draw_from_deck', seat: 3 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 3,
      tileId: res.state.hand.hands[3][0]!.id,
    });
    expect(res.ok).toBe(true);

    // Seat 0 (elde finishOkey + desteden çekecek -> 2 taş olacak, 1 taş işleyip finishOkey ile bitirsin)
    // Seat 0'ın desteden çekeceği taşı R3 (tableRun'a işlek) yapalım
    const seat0State: Okey101MatchState = {
      ...res.state,
      hand: {
        ...res.state.hand,
        drawPile: [nt('red', 3), nt('yellow', 11)],
      },
    };
    const r3 = seat0State.hand.drawPile[0]!;
    res = applyOkey101Action(seat0State, { type: 'draw_from_deck', seat: 0 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'layoff_to_meld',
      seat: 0,
      meldId: tableRun.id,
      tileIds: [r3.id],
    });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'finish',
      seat: 0,
      tileId: finishOkey.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.finishKind).toBe('okey');

    // Puan kontrolü (okeyle bitiş = x2, cezalar sabit +101!):
    // Seat 0: -101 * 2 = -202
    // Seat 1 (açmamış + 101 ceza): 202 * 2 + 101 = 505
    // Seat 2 (çift açmış, elde Y2 + çekilen Y8 = 10 puan -> 10 * 2 * 2 = 40, + 101 ceza): 141
    // Seat 3 (açmamış, cezasız): 202 * 2 = 404
    expect(res.state.hand.handScores).toEqual([-202, 505, 141, 404]);
  });

  it('elde kalan gerçek okey 101, sahte okey temsil ettiği sayı kadar puan sayılır', () => {
    const config = createStandardRuleConfig();
    const score = calculateHandTilesScore(
      [nt('black', 5, 0), fj(0), nt('red', 10)],
      OKEY_SPEC, // Siyah 5 -> sahte okey = 5 puan
      config,
    );
    expect(score).toBe(101 + 5 + 10);

    // Açmamış oyuncunun elinde gerçek okey olsa bile sabit 202 * çarpan yer (ek +101 yok)
    const handScores = calculateOkey101HandScores({
      hands: [
        [],
        [nt('black', 5, 0), nt('red', 13)], // açmamış
        [nt('black', 5, 1), fj(0)], // çift açmış: (101 + 5) * 2 = 212
        [nt('blue', 10)], // seri açmış: 10
      ],
      openStatus: ['melds', 'none', 'pairs', 'melds'],
      okeySpec: OKEY_SPEC,
      config,
      finishKind: 'normal',
      winnerSeat: 0,
      penalties: [],
    });
    expect(handScores).toEqual([-101, 202, 212, 10]);
  });

  it('deste bittiğinde son taşı çeken atınca el hemen biter (kimse -101 almaz, açmayan 202, çift açan x2)', () => {
    const lastDeckTile = nt('yellow', 7);
    const state = setupCustomState({
      currentSeat: 1,
      phase: 'waiting_draw',
      drawPile: [lastDeckTile],
      openStatus: ['none', 'melds', 'pairs', 'melds'],
      hands: [
        [nt('red', 10)], // seat 0: açmamış -> 202
        [nt('red', 4), nt('blue', 1)], // seat 1: çekip Y7 atar -> elde 5 puan
        [nt('blue', 10)], // seat 2: çift açmış -> 10 * 2 = 20
        [nt('yellow', 12)], // seat 3: açmış -> 12
      ],
    });

    let res = applyOkey101Action(state, { type: 'draw_from_deck', seat: 1 });
    expect(res.ok).toBe(true);
    expect(res.state.hand.drawPile).toHaveLength(0);

    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 1,
      tileId: lastDeckTile.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.phase).toBe('hand_over');
    expect(res.state.hand.finishKind).toBe('deck_empty');
    expect(res.state.hand.winnerSeat).toBeNull();
    expect(res.state.hand.handScores).toEqual([202, 5, 20, 12]);
  });

  it('eşli oyunda (0-2 vs 1-3) biri bitince eşinin taş puanı 0 olur, cezası kalır; her oyuncu işlemek için kendi açmalıdır', () => {
    const pairedConfig = createStandardRuleConfig({ paired: true });
    const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
    const islekForPartner = nt('red', 7);
    const finishTile = nt('blue', 1);

    // Seat 0 (açmış) ve Seat 2 (açmamış — eşi!) aynı takımda.
    // Seat 2, eşi açmış olsa bile kendisi açmadan masaya işleyemez!
    let state = setupCustomState({
      config: pairedConfig,
      currentSeat: 2,
      openStatus: ['melds', 'none', 'none', 'melds'],
      tableMelds: [tableRun],
      hands: [
        [finishTile],
        [nt('yellow', 10)], // rakip (açmamış)
        [islekForPartner, nt('yellow', 13)], // seat 0'ın eşi (açmamış), işlek atıp +101 ceza yiyecek
        [nt('yellow', 8)], // rakip (açmış, elde 8)
      ],
      drawPile: [nt('black', 1), nt('black', 2)],
    });

    const partnerLayoffDenied = applyOkey101Action(state, {
      type: 'layoff_to_meld',
      seat: 2,
      meldId: tableRun.id,
      tileIds: [islekForPartner.id],
    });
    expect(partnerLayoffDenied.ok).toBe(false);

    // Seat 2 işlek atar (+101 ceza yer)
    let res = applyOkey101Action(state, {
      type: 'discard',
      seat: 2,
      tileId: islekForPartner.id,
    });
    expect(res.ok).toBe(true);

    // Seat 3 çeker (black 1) ve black 1'i atar
    res = applyOkey101Action(res.state, { type: 'draw_from_deck', seat: 3 });
    expect(res.ok).toBe(true);
    const drawnBy3 = res.state.hand.hands[3][res.state.hand.hands[3].length - 1]!;
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 3,
      tileId: drawnBy3.id,
    });
    expect(res.ok).toBe(true);

    // Seat 0 elindeki son taşı (desteden R3 çekip işleyip finishTile atarak) bitirsin
    const r3 = nt('red', 3);
    const s0Ready: Okey101MatchState = {
      ...res.state,
      hand: { ...res.state.hand, drawPile: [r3, nt('black', 9)] },
    };
    res = applyOkey101Action(s0Ready, { type: 'draw_from_deck', seat: 0 });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'layoff_to_meld',
      seat: 0,
      meldId: tableRun.id,
      tileIds: [r3.id],
    });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'finish',
      seat: 0,
      tileId: finishTile.id,
    });
    expect(res.ok).toBe(true);

    // Seat 0: -101
    // Seat 1 (rakip, açmamış): 202
    // Seat 2 (eş, açmamış ama taş puanı 0 + 101 ceza): 101
    // Seat 3 (rakip, açmış, elde 8): 8
    expect(res.state.hand.handScores).toEqual([-101, 202, 101, 8]);
  });

  it('toplam el sayısı tamamlanınca maç biter, en düşük puan kazanır ve MatchRecord ile uyumludur', () => {
    const twoHandConfig = {
      ...createStandardRuleConfig(),
      okey101: { ...STANDARD_OKEY_101_CONFIG, totalHands: 2 },
    };

    // 1. el: Seat 1 normal biter
    let state = setupCustomState({
      config: twoHandConfig,
      handNumber: 1,
      currentSeat: 1,
      openStatus: ['none', 'melds', 'melds', 'none'],
      hands: [
        [nt('red', 10)], // 202
        [nt('blue', 1)], // -101
        [nt('yellow', 5)], // 5
        [nt('black', 10)], // 202
      ],
    });

    let res = applyOkey101Action(state, {
      type: 'finish',
      seat: 1,
      tileId: state.hand.hands[1][0]!.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.status).toBe('in_progress');
    expect(res.state.hand.phase).toBe('hand_over');
    expect(res.state.scores).toEqual([202, -101, 5, 202]);

    // 2. eli başlat
    res = applyOkey101Action(res.state, { type: 'start_next_hand' }, deterministicRng(0.77));
    expect(res.ok).toBe(true);
    expect(res.state.hand.handNumber).toBe(2);
    expect(res.state.hand.dealerSeat).toBe(1);
    expect(res.state.hand.startingSeat).toBe(2);

    // 2. elde Seat 2 normal bitsin
    const hand2State: Okey101MatchState = {
      ...res.state,
      hand: {
        ...res.state.hand,
        currentSeat: 2,
        phase: 'playing',
        openStatus: ['none', 'melds', 'melds', 'none'],
        hands: [
          [nt('red', 10)], // 202
          [nt('blue', 10)], // 10
          [nt('yellow', 1)], // -101
          [nt('black', 10)], // 202
        ],
      },
    };

    res = applyOkey101Action(hand2State, {
      type: 'finish',
      seat: 2,
      tileId: hand2State.hand.hands[2][0]!.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.status).toBe('finished');
    expect(res.state.hand.phase).toBe('match_over');
    expect(res.state.completedHands).toHaveLength(2);
    // Toplamlar: [404, -91, -96, 404] -> Seat 2 (-96) kazanır!
    expect(res.state.scores).toEqual([404, -91, -96, 404]);
    expect(res.state.winnerSeats).toEqual([2]);

    // MatchRecord entegrasyonu
    const record = buildMatchRecord({
      matchId: res.state.matchId,
      playedAt: '2026-12-26T13:00:00.000Z',
      config: res.state.config,
      participants: [
        { seat: 0, creditedPlayerId: 'p0', creditedDisplayName: 'A', isBot: false, startedAsBot: false, excludeFromStats: false },
        { seat: 1, creditedPlayerId: 'p1', creditedDisplayName: 'B', isBot: false, startedAsBot: false, excludeFromStats: false },
        { seat: 2, creditedPlayerId: 'p2', creditedDisplayName: 'C', isBot: false, startedAsBot: false, excludeFromStats: false },
        { seat: 3, creditedPlayerId: 'p3', creditedDisplayName: 'D', isBot: false, startedAsBot: false, excludeFromStats: false },
      ],
      totalScores: res.state.scores,
      hands: res.state.completedHands,
    });
    expect(record.mode).toBe('101');
    expect(record.players[2].isWinner).toBe(true);
    expect(record.players[2].netScore).toBeGreaterThan(0);
  });

  it('sahte okey temsil ettiği taş masada işlekse işlek cezası yer; penaltiesEnabled=false iken ceza yazılmaz', () => {
    // OKEY_SPEC = Siyah 5 -> masada [Siyah 2, Siyah 3, Siyah 4] varsa sahte okey (=Siyah 5) işlektir
    const blackRun = makeTableMeld(1, 0, [
      nt('black', 2),
      nt('black', 3),
      nt('black', 4, 1),
    ]);
    const fakeJ = fj(0);

    const stateEnabled = setupCustomState({
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [blackRun],
      hands: [[nt('red', 1)], [fakeJ, nt('red', 2)], [nt('red', 3)], [nt('red', 4)]],
    });
    const res1 = applyOkey101Action(stateEnabled, {
      type: 'discard',
      seat: 1,
      tileId: fakeJ.id,
    });
    expect(res1.ok).toBe(true);
    // Sıradaki (Seat 2) almadan desteden çekip atınca işlek cezası kesinleşir
    const r1Draw = applyOkey101Action(res1.state, { type: 'draw_from_deck', seat: 2 });
    expect(r1Draw.ok).toBe(true);
    const r1Disc = applyOkey101Action(r1Draw.state, {
      type: 'discard',
      seat: 2,
      tileId: r1Draw.state.hand.hands[2][0]!.id,
    });
    expect(r1Disc.ok).toBe(true);
    expect(r1Disc.state.hand.penalties).toHaveLength(1);
    expect(r1Disc.state.hand.penalties[0]).toMatchObject({
      seat: 1,
      kind: 'discard_islek',
      points: 101,
    });

    const noPenaltyConfig = {
      ...createStandardRuleConfig(),
      okey101: { ...STANDARD_OKEY_101_CONFIG, penaltiesEnabled: false },
    };
    const stateDisabled = setupCustomState({
      config: noPenaltyConfig,
      currentSeat: 1,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [blackRun],
      hands: [[nt('red', 1)], [fakeJ, nt('red', 2)], [nt('red', 3)], [nt('red', 4)]],
    });
    const res2 = applyOkey101Action(stateDisabled, {
      type: 'discard',
      seat: 1,
      tileId: fakeJ.id,
    });
    expect(res2.ok).toBe(true);
    const r2Draw = applyOkey101Action(res2.state, { type: 'draw_from_deck', seat: 2 });
    expect(r2Draw.ok).toBe(true);
    const r2Disc = applyOkey101Action(r2Draw.state, {
      type: 'discard',
      seat: 2,
      tileId: r2Draw.state.hand.hands[2][0]!.id,
    });
    expect(r2Disc.ok).toBe(true);
    expect(r2Disc.state.hand.penalties).toHaveLength(0);
  });

  it('çift + okey bitişinde (-404 / 808) ve 1 taş kaldığında discard ile bitiş doğru çalışır', () => {
    const finishOkey = nt('black', 5, 0);
    const state = setupCustomState({
      currentSeat: 1,
      openStatus: ['none', 'pairs', 'melds', 'pairs'],
      hands: [
        [nt('red', 10)], // açmamış -> 202 * 4 = 808
        [finishOkey], // çift açmış + okeyle bitiş -> -101 * 4 = -404
        [nt('yellow', 5)], // seri açmış -> 5 * 4 = 20
        [nt('blue', 3)], // çift açmış -> 3 * 2 * 4 = 24
      ],
    });

    const res = applyOkey101Action(state, {
      type: 'discard',
      seat: 1,
      tileId: finishOkey.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.phase).toBe('hand_over');
    expect(res.state.hand.finishKind).toBe('okey_and_pairs');
    expect(res.state.hand.handScores).toEqual([808, -404, 20, 24]);
  });
});

describe('101 Okey — Yeni Kurallar (Çift İşleme, Okey Çaldırma, Özelleştirilebilir Cezalar, Yandan Geri Bırakma)', () => {
  it('Madde 1: yandan alınan taş geri bırakılınca o tur açılan/işlenen taşlar ele döner, desteden çekilir ve aynı tur tekrar yandan alınamaz', () => {
    const leftDiscard = nt('red', 10);
    const r11 = nt('red', 11);
    const r12 = nt('red', 12);
    const keep1 = nt('blue', 3);
    const deckTile = nt('yellow', 7);
    const tableRun = makeTableMeld(1, 0, [nt('blue', 7), nt('blue', 8), nt('blue', 9)]);

    let state = setupCustomState({
      currentSeat: 1,
      phase: 'waiting_draw',
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [tableRun],
      discardPiles: [[leftDiscard], [], [], []],
      hands: [[nt('red', 1)], [r11, r12, keep1], [nt('red', 2)], [nt('red', 3)]],
      drawPile: [deckTile, nt('yellow', 8)],
    });

    // Yandan çek
    let res = applyOkey101Action(state, { type: 'draw_from_discard', seat: 1 });
    expect(res.ok).toBe(true);
    expect(res.state.hand.turnDrawSource).toBe('discard');

    // Bu tur bir per ekle
    res = applyOkey101Action(res.state, {
      type: 'add_meld',
      seat: 1,
      tileIds: [leftDiscard.id, r11.id, r12.id],
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.tableMelds).toHaveLength(2);

    // Yandan alınan taşı geri bırak -> bu tur açılan per ele döner, leftDiscard sol köşeye döner, desteden çekilir
    res = applyOkey101Action(res.state, { type: 'cancel_discard_draw', seat: 1 });
    expect(res.ok).toBe(true);
    expect(res.state.hand.tableMelds).toHaveLength(1);
    expect(res.state.hand.discardPiles[0]).toHaveLength(1);
    expect(res.state.hand.discardPiles[0]![0]!.id).toBe(leftDiscard.id);
    expect(res.state.hand.hands[1].some((t) => t.id === deckTile.id)).toBe(true);
    expect(res.state.hand.hands[1].some((t) => t.id === leftDiscard.id)).toBe(false);
    expect(res.state.hand.cancelledDiscardThisTurn).toBe(true);

    // Aynı tur tekrar yandan alma reddedilir
    const retry = applyOkey101Action(
      { ...res.state, hand: { ...res.state.hand, phase: 'waiting_draw' } },
      { type: 'draw_from_discard', seat: 1 },
    );
    expect(retry.ok).toBe(false);
  });

  it('Madde 2: seri/grupla açan oyuncu çift açanın alanına çift işleyebilir; yandan alınan taş kullanılmış sayılır, çarpanı değişmez; ayardan kapatılabilir', () => {
    const blue2a = nt('blue', 2, 0);
    const blue2b = nt('blue', 2, 1); // soldan gelecek
    const keep1 = nt('red', 7);
    const keep2 = nt('red', 8);

    // Seat 1 seri açmış, Seat 2 çift açmış
    let state = setupCustomState({
      currentSeat: 1,
      phase: 'waiting_draw',
      openStatus: ['none', 'melds', 'pairs', 'none'],
      discardPiles: [[blue2b], [], [], []],
      hands: [
        [nt('black', 1)],
        [blue2a, keep1, keep2],
        [nt('yellow', 3)],
        [nt('yellow', 4)],
      ],
    });

    let res = applyOkey101Action(state, { type: 'draw_from_discard', seat: 1 });
    expect(res.ok).toBe(true);
    expect(res.state.hand.usedDiscardTile).toBe(false);

    // Mavi 2 + yandan alınan Mavi 2 çiftini Seat 2'nin alanına işle
    res = applyOkey101Action(res.state, {
      type: 'layoff_pair_to_pairs_player',
      seat: 1,
      targetSeat: 2,
      pair: [blue2a.id, blue2b.id],
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.usedDiscardTile).toBe(true);
    expect(res.state.hand.openStatus[1]).toBe('melds'); // Kendi adına çift açmış sayılmaz!
    expect(res.state.hand.tablePairs).toHaveLength(1);
    expect(res.state.hand.tablePairs[0]!.ownerSeat).toBe(2);

    // Artık yandan alınan taş kullanıldığı için discard geçerli
    res = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 1,
      tileId: keep1.id,
    });
    expect(res.ok).toBe(true);

    // El sonunda Seat 1'in çarpanı x1 kalır (çift açan x2 almaz)
    const scores = calculateOkey101HandScores({
      hands: [[nt('black', 1)], [keep2], [], [nt('yellow', 4)]],
      openStatus: ['none', 'melds', 'pairs', 'none'],
      okeySpec: OKEY_SPEC,
      config: createStandardRuleConfig(),
      finishKind: 'normal',
      winnerSeat: 2,
      penalties: [],
    });
    expect(scores[1]).toBe(8); // keep2 = 8, x2 değil!

    // Ayardan çift işleme kapatıldığında reddedilir
    const disabledCfg = {
      ...createStandardRuleConfig(),
      okey101: { ...STANDARD_OKEY_101_CONFIG, pairLayoffEnabled: false },
    };
    const disabledState = setupCustomState({
      config: disabledCfg,
      currentSeat: 1,
      openStatus: ['none', 'melds', 'pairs', 'none'],
      hands: [[nt('black', 1)], [blue2a, blue2b, keep1], [nt('yellow', 3)], [nt('yellow', 4)]],
    });
    const denied = applyOkey101Action(disabledState, {
      type: 'layoff_pair_to_pairs_player',
      seat: 1,
      targetSeat: 2,
      pair: [blue2a.id, blue2b.id],
    });
    expect(denied.ok).toBe(false);
  });

  it('Madde 3 & 4: okey çaldırma cezası okeyi koyana yazılır; kendi veya eşli oyunda eşinin okeyini alana ceza yok; özel ceza tutarları büyümeden ve çarpansız eklenir', () => {
    const okey1 = nt('black', 5, 0);
    const okey2 = nt('black', 5, 1);
    const meldBySeat0 = makeTableMeld(1, 0, [nt('red', 7), nt('blue', 7), okey1]);
    const pairBySeat0: TablePair = {
      id: 2,
      ownerSeat: 0,
      tiles: [nt('yellow', 9), okey2],
    };

    const customPenaltyCfg = {
      ...createStandardRuleConfig(),
      okey101: {
        ...STANDARD_OKEY_101_CONFIG,
        okeyStolenPenalty: 202,
        discardIslekPenalty: 303,
        discardOkeyPenalty: 0, // Kapalı
      },
    };

    // 1) Rakip (Seat 1), Seat 0'ın koyduğu iki okeyi çalıyor -> Seat 0 iki kez sabit +202 alır (büyümez!)
    let state = setupCustomState({
      config: customPenaltyCfg,
      currentSeat: 1,
      openStatus: ['melds', 'melds', 'none', 'none'],
      tableMelds: [meldBySeat0],
      tablePairs: [pairBySeat0],
      hands: [
        [nt('black', 2)],
        [nt('yellow', 7), nt('yellow', 9, 1), nt('black', 3)],
        [nt('black', 6)],
        [nt('black', 8)],
      ],
    });
    state = {
      ...state,
      hand: {
        ...state.hand,
        tilePlacedBySeat: { [okey1.id]: 0, [okey2.id]: 0 },
      },
    };

    let res = applyOkey101Action(state, {
      type: 'take_okey_from_meld',
      seat: 1,
      meldId: meldBySeat0.id,
      tileId: state.hand.hands[1][0]!.id,
    });
    expect(res.ok).toBe(true);
    res = applyOkey101Action(res.state, {
      type: 'take_okey_from_pair',
      seat: 1,
      pairId: pairBySeat0.id,
      tileId: res.state.hand.hands[1].find(
        (t) => t.kind === 'number' && t.color === 'yellow' && t.number === 9,
      )!.id,
    });
    expect(res.ok).toBe(true);
    expect(res.state.hand.penalties).toHaveLength(2);
    expect(res.state.hand.penalties[0]).toMatchObject({
      seat: 0,
      kind: 'okey_stolen',
      points: 202,
    });
    expect(res.state.hand.penalties[1]).toMatchObject({
      seat: 0,
      kind: 'okey_stolen',
      points: 202,
    });

    // Okey atma cezası 0 (kapalı) iken gerçek okey atınca ceza yazılmaz
    const afterOkeyDiscard = applyOkey101Action(res.state, {
      type: 'discard',
      seat: 1,
      tileId: okey1.id,
    });
    expect(afterOkeyDiscard.ok).toBe(true);
    expect(afterOkeyDiscard.state.hand.penalties).toHaveLength(2);

    // El sonu dökümünde her ceza ayrı satırda görünür ve bitiş çarpanından etkilenmez
    const bd = buildOkey101HandBreakdown({
      hands: [[nt('black', 2)], [], [nt('black', 6)], [nt('black', 8)]],
      openStatus: ['melds', 'melds', 'none', 'none'],
      okeySpec: OKEY_SPEC,
      config: customPenaltyCfg,
      finishKind: 'okey', // x2 bitiş çarpanı
      winnerSeat: 1,
      penalties: afterOkeyDiscard.state.hand.penalties,
    });
    const seat0PenaltyLines = bd.bySeat[0].lines.filter((l) =>
      l.label.includes('Okey çaldırdı'),
    );
    expect(seat0PenaltyLines).toHaveLength(2);
    expect(seat0PenaltyLines[0]!.amount).toBe('+202');
    // Seat 0: elde 2 * 2 (okey bitiş çarpanı) = 4 + 202 + 202 = 408
    expect(bd.bySeat[0].totalHandScore).toBe(408);

    // 2) Kendi okeyini geri alana ceza yazılmaz
    const selfTakeState = setupCustomState({
      currentSeat: 0,
      openStatus: ['melds', 'none', 'none', 'none'],
      tableMelds: [meldBySeat0],
      hands: [[nt('yellow', 7), nt('black', 2)], [nt('red', 1)], [nt('red', 2)], [nt('red', 3)]],
    });
    const selfRes = applyOkey101Action(
      {
        ...selfTakeState,
        hand: { ...selfTakeState.hand, tilePlacedBySeat: { [okey1.id]: 0 } },
      },
      {
        type: 'take_okey_from_meld',
        seat: 0,
        meldId: meldBySeat0.id,
        tileId: selfTakeState.hand.hands[0][0]!.id,
      },
    );
    expect(selfRes.ok).toBe(true);
    expect(selfRes.state.hand.penalties).toHaveLength(0);

    // 3) Eşli oyunda eşinin (0 <-> 2) okeyini alana ceza yazılmaz
    const pairedCfg = createStandardRuleConfig({ paired: true });
    const partnerTakeState = setupCustomState({
      config: pairedCfg,
      currentSeat: 2,
      openStatus: ['melds', 'none', 'melds', 'none'],
      tableMelds: [meldBySeat0],
      hands: [[nt('black', 2)], [nt('red', 1)], [nt('yellow', 7), nt('red', 2)], [nt('red', 3)]],
    });
    const partnerRes = applyOkey101Action(
      {
        ...partnerTakeState,
        hand: { ...partnerTakeState.hand, tilePlacedBySeat: { [okey1.id]: 0 } },
      },
      {
        type: 'take_okey_from_meld',
        seat: 2,
        meldId: meldBySeat0.id,
        tileId: partnerTakeState.hand.hands[2][0]!.id,
      },
    );
    expect(partnerRes.ok).toBe(true);
    expect(partnerRes.state.hand.penalties).toHaveLength(0);
  });

  describe('Yandan Alınan Taş Cezası (10 kat / 20 kat ve işlek taş kuralları)', () => {
    it('sıradaki oyuncu attığım 7 ile elini ilk kez açarsa tur bitince atana 7 x 10 = 70 yazılır ve el sonu dökümünde görünür', () => {
      const discarded7 = nt('red', 7);
      // Seat 2'nin elinde R7 + R8 + R9 (24) + M11-12-13 (36) + S10-11-12-13 (46) = 106 puan
      const r8 = nt('red', 8);
      const r9 = nt('red', 9);
      const b11 = nt('blue', 11);
      const b12 = nt('blue', 12);
      const b13 = nt('blue', 13);
      const y10 = nt('yellow', 10);
      const y11 = nt('yellow', 11);
      const y12 = nt('yellow', 12);
      const y13 = nt('yellow', 13);
      const s2Extra = nt('black', 2);

      const state = setupCustomState({
        currentSeat: 1,
        openStatus: ['none', 'none', 'none', 'none'],
        hands: [
          [nt('black', 1)],
          [discarded7, nt('black', 3)],
          [r8, r9, b11, b12, b13, y10, y11, y12, y13, s2Extra],
          [nt('black', 4)],
        ],
      });

      // Seat 1 kırmızı 7 atar -> hemen ceza yazılmaz
      let res = applyOkey101Action(state, {
        type: 'discard',
        seat: 1,
        tileId: discarded7.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(0);

      // Seat 2 yandan 7'yi alır ve onunla ilk kez elini açar
      res = applyOkey101Action(res.state, { type: 'draw_from_discard', seat: 2 });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'open_melds',
        seat: 2,
        melds: [
          [discarded7.id, r8.id, r9.id],
          [b11.id, b12.id, b13.id],
          [y10.id, y11.id, y12.id, y13.id],
        ],
      });
      expect(res.ok).toBe(true);
      // Tur henüz bitmediği için ceza hâlâ kesinleşmedi
      expect(res.state.hand.penalties).toHaveLength(0);

      // Seat 2 taş atıp turunu bitirir -> Seat 1'e 7 x 10 = 70 kesinleşir
      res = applyOkey101Action(res.state, {
        type: 'discard',
        seat: 2,
        tileId: s2Extra.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_opened_melds',
        points: 70,
        tileNumber: 7,
        multiplier: 10,
      });

      const bd = buildOkey101HandBreakdown({
        hands: res.state.hand.hands,
        openStatus: res.state.hand.openStatus,
        okeySpec: OKEY_SPEC,
        config: res.state.config,
        finishKind: 'normal',
        winnerSeat: 2,
        penalties: res.state.hand.penalties,
      });
      const penLine = bd.bySeat[1].lines.find((l) =>
        l.label.includes('Attığın 7 ile açıldı: 7 x 10 = 70'),
      );
      expect(penLine).toBeDefined();
      expect(penLine!.amount).toBe('+70');
    });

    it('sıradaki oyuncu attığım 7 ile çift açarsa atana 7 x 20 = 140 yazılır (çifte ceza olmaz)', () => {
      const discarded7 = nt('red', 7, 0);
      const tableMeld = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
      // R7 masada işlek DE olsa, sıradaki oyuncu onu alıp çift açarsa yalnızca 7 x 20 = 140 yazılır!
      const p1b = nt('red', 7, 1);
      const p2a = nt('blue', 3, 0);
      const p2b = nt('blue', 3, 1);
      const p3a = nt('yellow', 4, 0);
      const p3b = nt('yellow', 4, 1);
      const p4a = nt('black', 6, 0);
      const p4b = nt('black', 6, 1);
      const p5a = nt('blue', 9, 0);
      const p5b = nt('blue', 9, 1);
      const extra = nt('yellow', 1);

      const state = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'none', 'none', 'none'],
        tableMelds: [tableMeld],
        hands: [
          [nt('black', 1)],
          [discarded7, nt('black', 2)],
          [p1b, p2a, p2b, p3a, p3b, p4a, p4b, p5a, p5b, extra],
          [nt('black', 3)],
        ],
      });

      let res = applyOkey101Action(state, {
        type: 'discard',
        seat: 1,
        tileId: discarded7.id,
      });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, { type: 'draw_from_discard', seat: 2 });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'open_pairs',
        seat: 2,
        pairs: [
          [discarded7.id, p1b.id],
          [p2a.id, p2b.id],
          [p3a.id, p3b.id],
          [p4a.id, p4b.id],
          [p5a.id, p5b.id],
        ],
      });
      expect(res.ok).toBe(true);
      // 1 taş kaldı -> discard ile elden çiftle bitirir; önceki atanın cezası da kesinleşir!
      res = applyOkey101Action(res.state, {
        type: 'discard',
        seat: 2,
        tileId: extra.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_opened_pairs',
        points: 140,
        tileNumber: 7,
        multiplier: 20,
      });

      const bd = buildOkey101HandBreakdown({
        hands: res.state.hand.hands,
        openStatus: res.state.hand.openStatus,
        okeySpec: OKEY_SPEC,
        config: res.state.config,
        finishKind: res.state.hand.finishKind!,
        winnerSeat: res.state.hand.winnerSeat,
        penalties: res.state.hand.penalties,
      });
      expect(
        bd.bySeat[1].lines.some(
          (l) => l.label === 'Attığın 7 ile çift açıldı: 7 x 20 = 140' && l.amount === '+140',
        ),
      ).toBe(true);
    });

    it('sıradaki oyuncu attığım işlek taşı alıp masadaki pere işlerse yalnızca sayı x 10 yazılır; almazsa veya alıp geri bırakırsa işlek cezası (101) yazılır', () => {
      const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
      const red7 = nt('red', 7);
      const baseState = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        tableMelds: [tableRun],
        hands: [
          [nt('black', 1)],
          [red7, nt('black', 2)],
          [nt('blue', 1), nt('blue', 2)],
          [nt('black', 3)],
        ],
        drawPile: [nt('yellow', 8), nt('yellow', 9)],
      });

      const afterDisc = applyOkey101Action(baseState, {
        type: 'discard',
        seat: 1,
        tileId: red7.id,
      });
      expect(afterDisc.ok).toBe(true);
      expect(afterDisc.state.hand.penalties).toHaveLength(0);

      // Senaryo A: Seat 2 alıp masaya işler -> yalnızca 7 x 10 = 70 (101 yazılmaz!)
      let resA = applyOkey101Action(afterDisc.state, { type: 'draw_from_discard', seat: 2 });
      expect(resA.ok).toBe(true);
      resA = applyOkey101Action(resA.state, {
        type: 'layoff_to_meld',
        seat: 2,
        meldId: tableRun.id,
        tileIds: [red7.id],
      });
      expect(resA.ok).toBe(true);
      resA = applyOkey101Action(resA.state, {
        type: 'discard',
        seat: 2,
        tileId: resA.state.hand.hands[2][0]!.id,
      });
      expect(resA.ok).toBe(true);
      expect(resA.state.hand.penalties).toHaveLength(1);
      expect(resA.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_laid_off',
        points: 70,
        tileNumber: 7,
        multiplier: 10,
      });

      // Senaryo B: Seat 2 yandan alıp geri bırakır (cancel_discard_draw) -> Seat 1'e 101 discard_islek
      let resB = applyOkey101Action(afterDisc.state, { type: 'draw_from_discard', seat: 2 });
      expect(resB.ok).toBe(true);
      resB = applyOkey101Action(resB.state, { type: 'cancel_discard_draw', seat: 2 });
      expect(resB.ok).toBe(true);
      resB = applyOkey101Action(resB.state, {
        type: 'discard',
        seat: 2,
        tileId: resB.state.hand.hands[2][0]!.id,
      });
      expect(resB.ok).toBe(true);
      expect(resB.state.hand.penalties).toHaveLength(1);
      expect(resB.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_islek',
        points: 101,
      });
    });

    it('el sıradaki oynamadan biterse (son deste taşı atışı) işlek taş cezası hemen yazılır; bitiş taşı ceza almaz', () => {
      const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
      const red7 = nt('red', 7);
      const stateDeckEmpty = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'none', 'none'],
        tableMelds: [tableRun],
        hands: [[nt('black', 1)], [red7, nt('black', 2)], [nt('blue', 1)], [nt('blue', 2)]],
        drawPile: [], // Son taş çekilmiş, bu atışla el hemen biter
      });
      const resDeckEnd = applyOkey101Action(stateDeckEmpty, {
        type: 'discard',
        seat: 1,
        tileId: red7.id,
      });
      expect(resDeckEnd.ok).toBe(true);
      expect(resDeckEnd.state.hand.phase).toBe('hand_over');
      expect(resDeckEnd.state.hand.penalties).toHaveLength(1);
      expect(resDeckEnd.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_islek',
        points: 101,
      });

      // Bitiş taşı olarak işlek taş atıldığında ceza yazılmaz
      const stateFinish = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'none', 'none'],
        tableMelds: [tableRun],
        hands: [[nt('black', 1)], [red7], [nt('blue', 1)], [nt('blue', 2)]],
      });
      const resFinish = applyOkey101Action(stateFinish, {
        type: 'discard',
        seat: 1,
        tileId: red7.id,
      });
      expect(resFinish.ok).toBe(true);
      expect(resFinish.state.hand.phase).toBe('hand_over');
      expect(resFinish.state.hand.penalties).toHaveLength(0);
    });

    it('gerçek okey atma cezası aynen kalır, sıradaki okeyle açsa bile 10 kat uygulanmaz', () => {
      const realOkey = nt('black', 5, 0); // OKEY_SPEC = Siyah 5
      const r11 = nt('red', 11);
      const r12 = nt('red', 12);
      const b10 = nt('blue', 10);
      const b11 = nt('blue', 11);
      const b12 = nt('blue', 12);
      const y10 = nt('yellow', 10);
      const y11 = nt('yellow', 11);
      const y12 = nt('yellow', 12);
      const y13 = nt('yellow', 13);
      const extra = nt('black', 2);

      const state = setupCustomState({
        currentSeat: 1,
        openStatus: ['none', 'none', 'none', 'none'],
        hands: [
          [nt('black', 1)],
          [realOkey, nt('black', 3)],
          [r11, r12, b10, b11, b12, y10, y11, y12, y13, extra],
          [nt('black', 4)],
        ],
      });

      let res = applyOkey101Action(state, {
        type: 'discard',
        seat: 1,
        tileId: realOkey.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_okey',
        points: 101,
      });

      // Seat 2 okeyi alıp onunla açar -> Seat 1'e 10 kat ek ceza YAZILMAZ
      res = applyOkey101Action(res.state, { type: 'draw_from_discard', seat: 2 });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'open_melds',
        seat: 2,
        melds: [
          [r11.id, r12.id, realOkey.id],
          [b10.id, b11.id, b12.id],
          [y10.id, y11.id, y12.id, y13.id],
        ],
      });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'discard',
        seat: 2,
        tileId: extra.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]!.kind).toBe('discard_okey');
    });

    it('sahte okeyde yerine geçtiği taşın sayısı kullanılır (Okey Siyah 5 -> 5 x 10 = 50)', () => {
      const fakeJ = fj(0); // OKEY_SPEC = Siyah 5 -> sayı = 5
      const k6 = nt('black', 6);
      const k7 = nt('black', 7);
      const b11 = nt('blue', 11);
      const b12 = nt('blue', 12);
      const b13 = nt('blue', 13);
      const y11 = nt('yellow', 11);
      const y12 = nt('yellow', 12);
      const y13 = nt('yellow', 13);
      const r10 = nt('red', 10);
      const r11 = nt('red', 11);
      const r12 = nt('red', 12);
      const extra = nt('red', 2);

      const state = setupCustomState({
        currentSeat: 1,
        hands: [
          [nt('red', 1)],
          [fakeJ, nt('red', 3)],
          [k6, k7, b11, b12, b13, y11, y12, y13, r10, r11, r12, extra],
          [nt('red', 4)],
        ],
      });

      let res = applyOkey101Action(state, {
        type: 'discard',
        seat: 1,
        tileId: fakeJ.id,
      });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, { type: 'draw_from_discard', seat: 2 });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'open_melds',
        seat: 2,
        melds: [
          [fakeJ.id, k6.id, k7.id],
          [b11.id, b12.id, b13.id],
          [y11.id, y12.id, y13.id],
          [r10.id, r11.id, r12.id],
        ],
      });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'discard',
        seat: 2,
        tileId: extra.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_opened_melds',
        points: 50,
        tileNumber: 5,
        multiplier: 10,
      });
    });

    it('10 kat kuralı kapalıyken (discardTenFoldPenaltyEnabled=false) işlek taş her durumda ayardaki tutarı yazar', () => {
      const cfgOff = {
        ...createStandardRuleConfig(),
        okey101: {
          ...STANDARD_OKEY_101_CONFIG,
          discardTenFoldPenaltyEnabled: false,
          discardIslekPenalty: 202,
        },
      };
      const tableRun = makeTableMeld(1, 0, [nt('red', 4), nt('red', 5), nt('red', 6)]);
      const red7 = nt('red', 7);
      const state = setupCustomState({
        config: cfgOff,
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        tableMelds: [tableRun],
        hands: [
          [nt('black', 1)],
          [red7, nt('black', 2)],
          [nt('blue', 1), nt('blue', 2)],
          [nt('black', 3)],
        ],
      });

      let res = applyOkey101Action(state, {
        type: 'discard',
        seat: 1,
        tileId: red7.id,
      });
      expect(res.ok).toBe(true);
      // Kapalıyken işlek taş hemen ayardaki 202 puanı yazar
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_islek',
        points: 202,
      });

      // Sıradaki onu alıp işlese bile ek 70 puan yazılmaz
      res = applyOkey101Action(res.state, { type: 'draw_from_discard', seat: 2 });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'layoff_to_meld',
        seat: 2,
        meldId: tableRun.id,
        tileIds: [red7.id],
      });
      expect(res.ok).toBe(true);
      res = applyOkey101Action(res.state, {
        type: 'discard',
        seat: 2,
        tileId: res.state.hand.hands[2][0]!.id,
      });
      expect(res.ok).toBe(true);
      expect(res.state.hand.penalties).toHaveLength(1);
      expect(res.state.hand.penalties[0]!.points).toBe(202);
    });

    it('yandan alınan taş ile perden okey alma, çift işleme ve 12-13-1 işlek 1 taşı cezaları doğru işler', () => {
      // 1) Yandan atılan Sarı 7 ile Seat 0'ın perinden okey alma -> Seat 1'e 7x10=70, Seat 0'a +101 okey_stolen
      const okey1 = nt('black', 5, 0);
      const meldWithOkey = makeTableMeld(1, 0, [nt('red', 7), nt('blue', 7), okey1]);
      const yellow7 = nt('yellow', 7);
      const stateOkeyTake = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        tableMelds: [meldWithOkey],
        hands: [
          [nt('black', 1)],
          [yellow7, nt('black', 2)],
          [nt('blue', 1), nt('blue', 2)],
          [nt('black', 3)],
        ],
      });
      const seededOkeyTake: Okey101MatchState = {
        ...stateOkeyTake,
        hand: { ...stateOkeyTake.hand, tilePlacedBySeat: { [okey1.id]: 0 } },
      };

      let r1 = applyOkey101Action(seededOkeyTake, {
        type: 'discard',
        seat: 1,
        tileId: yellow7.id,
      });
      expect(r1.ok).toBe(true);
      r1 = applyOkey101Action(r1.state, { type: 'draw_from_discard', seat: 2 });
      expect(r1.ok).toBe(true);
      r1 = applyOkey101Action(r1.state, {
        type: 'take_okey_from_meld',
        seat: 2,
        meldId: meldWithOkey.id,
        tileId: yellow7.id,
      });
      expect(r1.ok).toBe(true);
      r1 = applyOkey101Action(r1.state, {
        type: 'discard',
        seat: 2,
        tileId: r1.state.hand.hands[2][0]!.id,
      });
      expect(r1.ok).toBe(true);
      expect(r1.state.hand.penalties).toContainEqual(
        expect.objectContaining({ seat: 0, kind: 'okey_stolen', points: 101 }),
      );
      expect(r1.state.hand.penalties).toContainEqual(
        expect.objectContaining({
          seat: 1,
          kind: 'discard_laid_off',
          points: 70,
          tileNumber: 7,
          multiplier: 10,
        }),
      );

      // 2) Yandan atılan Mavi 9 ile çift açmış oyuncunun alanına çift işleme -> Seat 1'e 9x10=90
      const blue9a = nt('blue', 9, 0);
      const blue9b = nt('blue', 9, 1);
      const statePairLayoff = setupCustomState({
        currentSeat: 1,
        openStatus: ['pairs', 'melds', 'melds', 'none'],
        hands: [
          [nt('black', 1)],
          [blue9a, nt('black', 2)],
          [blue9b, nt('yellow', 2), nt('yellow', 3)],
          [nt('black', 3)],
        ],
      });
      let r2 = applyOkey101Action(statePairLayoff, {
        type: 'discard',
        seat: 1,
        tileId: blue9a.id,
      });
      expect(r2.ok).toBe(true);
      r2 = applyOkey101Action(r2.state, { type: 'draw_from_discard', seat: 2 });
      expect(r2.ok).toBe(true);
      r2 = applyOkey101Action(r2.state, {
        type: 'layoff_pair_to_pairs_player',
        seat: 2,
        targetSeat: 0,
        pair: [blue9a.id, blue9b.id],
      });
      expect(r2.ok).toBe(true);
      r2 = applyOkey101Action(r2.state, {
        type: 'discard',
        seat: 2,
        tileId: r2.state.hand.hands[2][0]!.id,
      });
      expect(r2.ok).toBe(true);
      expect(r2.state.hand.penalties).toHaveLength(1);
      expect(r2.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_laid_off',
        points: 90,
        tileNumber: 9,
        multiplier: 10,
      });

      // 3) 12-13-1 işlek 1 taşı: alınmazsa +101, alınıp işlenirse 1 x 10 = +10
      const run111213 = makeTableMeld(1, 0, [
        nt('red', 11),
        nt('red', 12),
        nt('red', 13),
      ]);
      const red1 = nt('red', 1);
      const stateWrap1 = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        tableMelds: [run111213],
        hands: [
          [nt('black', 1)],
          [red1, nt('black', 2)],
          [nt('yellow', 2), nt('yellow', 3)],
          [nt('black', 3)],
        ],
        drawPile: [nt('blue', 4), nt('blue', 5)],
      });
      const afterDisc1 = applyOkey101Action(stateWrap1, {
        type: 'discard',
        seat: 1,
        tileId: red1.id,
      });
      expect(afterDisc1.ok).toBe(true);

      // 3a) Alınmazsa +101 discard_islek
      let r3a = applyOkey101Action(afterDisc1.state, {
        type: 'draw_from_deck',
        seat: 2,
      });
      r3a = applyOkey101Action(r3a.state, {
        type: 'discard',
        seat: 2,
        tileId: r3a.state.hand.hands[2][0]!.id,
      });
      expect(r3a.ok).toBe(true);
      expect(r3a.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_islek',
        points: 101,
      });

      // 3b) Alınıp 11-12-13'e işlenirse 1 x 10 = +10 discard_laid_off
      let r3b = applyOkey101Action(afterDisc1.state, {
        type: 'draw_from_discard',
        seat: 2,
      });
      r3b = applyOkey101Action(r3b.state, {
        type: 'layoff_to_meld',
        seat: 2,
        meldId: run111213.id,
        tileIds: [red1.id],
      });
      expect(r3b.ok).toBe(true);
      r3b = applyOkey101Action(r3b.state, {
        type: 'discard',
        seat: 2,
        tileId: r3b.state.hand.hands[2][0]!.id,
      });
      expect(r3b.ok).toBe(true);
      expect(r3b.state.hand.penalties).toHaveLength(1);
      expect(r3b.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_laid_off',
        points: 10,
        tileNumber: 1,
        multiplier: 10,
      });
    });

    it('zaten açmış oyuncu yandan taş alıp yeni seri/çift eklerse (add_meld / add_pairs) ayrı çarpanlar uygulanır', () => {
      const customCfg = {
        ...createStandardRuleConfig(),
        okey101: {
          ...STANDARD_OKEY_101_CONFIG,
          discardPickupMeldMultiplier: 15,
          discardPickupPairMultiplier: 25,
        },
      };

      // 1) Zaten seri açmış Seat 2 yandan Sarı 8 alıp kendi yeni seri perini (add_meld) açar -> 8 * 15 = 120
      const y8 = nt('yellow', 8);
      const y9 = nt('yellow', 9);
      const y10 = nt('yellow', 10);
      const stateAddMeld = setupCustomState({
        config: customCfg,
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        hands: [
          [nt('black', 1)],
          [y8, nt('black', 2)],
          [y9, y10, nt('blue', 2)],
          [nt('black', 3)],
        ],
      });
      let rm = applyOkey101Action(stateAddMeld, {
        type: 'discard',
        seat: 1,
        tileId: y8.id,
      });
      expect(rm.ok).toBe(true);
      rm = applyOkey101Action(rm.state, { type: 'draw_from_discard', seat: 2 });
      expect(rm.ok).toBe(true);
      rm = applyOkey101Action(rm.state, {
        type: 'add_meld',
        seat: 2,
        tileIds: [y8.id, y9.id, y10.id],
      });
      expect(rm.ok).toBe(true);
      rm = applyOkey101Action(rm.state, {
        type: 'discard',
        seat: 2,
        tileId: rm.state.hand.hands[2][0]!.id,
      });
      expect(rm.ok).toBe(true);
      expect(rm.state.hand.penalties).toHaveLength(1);
      expect(rm.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_opened_melds',
        points: 120,
        tileNumber: 8,
        multiplier: 15,
      });

      // 2) Zaten çift açmış Seat 2 yandan Kırmızı 6 alıp yeni çift ekler (add_pairs) -> 6 * 25 = 150
      const r6a = nt('red', 6, 0);
      const r6b = nt('red', 6, 1);
      const stateAddPairs = setupCustomState({
        config: customCfg,
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'pairs', 'none'],
        hands: [
          [nt('black', 1)],
          [r6a, nt('black', 2)],
          [r6b, nt('blue', 4)],
          [nt('black', 3)],
        ],
      });
      let rp = applyOkey101Action(stateAddPairs, {
        type: 'discard',
        seat: 1,
        tileId: r6a.id,
      });
      expect(rp.ok).toBe(true);
      rp = applyOkey101Action(rp.state, { type: 'draw_from_discard', seat: 2 });
      expect(rp.ok).toBe(true);
      rp = applyOkey101Action(rp.state, {
        type: 'add_pairs',
        seat: 2,
        pairs: [[r6a.id, r6b.id]],
      });
      expect(rp.ok).toBe(true);
      rp = applyOkey101Action(rp.state, {
        type: 'discard',
        seat: 2,
        tileId: rp.state.hand.hands[2][0]!.id,
      });
      expect(rp.ok).toBe(true);
      expect(rp.state.hand.penalties).toHaveLength(1);
      expect(rp.state.hand.penalties[0]).toMatchObject({
        seat: 1,
        kind: 'discard_opened_pairs',
        points: 150,
        tileNumber: 6,
        multiplier: 25,
      });

      // 3) Seri çarpanı 0 iken yandan seri açmada ceza yazılmaz, çift çarpanı aktif kalır
      const zeroMeldCfg = {
        ...createStandardRuleConfig(),
        okey101: {
          ...STANDARD_OKEY_101_CONFIG,
          discardPickupMeldMultiplier: 0,
          discardPickupPairMultiplier: 20,
        },
      };
      const y3 = nt('yellow', 3);
      const y4 = nt('yellow', 4);
      const y5 = nt('yellow', 5);
      const stateZeroMeld = setupCustomState({
        config: zeroMeldCfg,
        currentSeat: 1,
        openStatus: ['melds', 'melds', 'melds', 'none'],
        hands: [
          [nt('black', 1)],
          [y3, nt('black', 2)],
          [y4, y5, nt('blue', 7)],
          [nt('black', 3)],
        ],
      });
      let rz = applyOkey101Action(stateZeroMeld, {
        type: 'discard',
        seat: 1,
        tileId: y3.id,
      });
      rz = applyOkey101Action(rz.state, { type: 'draw_from_discard', seat: 2 });
      rz = applyOkey101Action(rz.state, {
        type: 'add_meld',
        seat: 2,
        tileIds: [y3.id, y4.id, y5.id],
      });
      rz = applyOkey101Action(rz.state, {
        type: 'discard',
        seat: 2,
        tileId: rz.state.hand.hands[2][0]!.id,
      });
      expect(rz.ok).toBe(true);
      expect(rz.state.hand.penalties).toHaveLength(0);
    });

    it('seri açan oyuncu çift açana okeyli çift işleyince okey çalındığında okey_stolen cezası seri açana yazılır', () => {
      const okey1 = nt('black', 5, 0);
      const red8a = nt('red', 8, 0);
      const red8b = nt('red', 8, 1);

      const state = setupCustomState({
        currentSeat: 1,
        openStatus: ['pairs', 'melds', 'melds', 'none'],
        hands: [
          [nt('black', 1)],
          [red8a, okey1, nt('blue', 1), nt('blue', 2)],
          [red8b, nt('yellow', 2)],
          [nt('black', 3)],
        ],
        drawPile: [nt('yellow', 7), nt('yellow', 8)],
      });

      // Seat 1 (seri açmış) -> Seat 0'a (çift açmış) [red8a, okey1] çiftini işler
      let r = applyOkey101Action(state, {
        type: 'layoff_pair_to_pairs_player',
        seat: 1,
        targetSeat: 0,
        pair: [red8a.id, okey1.id],
      });
      expect(r.ok).toBe(true);
      const pairId = r.state.hand.tablePairs[0]!.id;

      r = applyOkey101Action(r.state, {
        type: 'discard',
        seat: 1,
        tileId: r.state.hand.hands[1][0]!.id,
      });
      expect(r.ok).toBe(true);

      // Seat 2 desteden çekip Seat 0'ın alanındaki o çiftin okeyini red8b ile alır
      r = applyOkey101Action(r.state, { type: 'draw_from_deck', seat: 2 });
      expect(r.ok).toBe(true);
      r = applyOkey101Action(r.state, {
        type: 'take_okey_from_pair',
        seat: 2,
        pairId,
        tileId: red8b.id,
      });
      expect(r.ok).toBe(true);
      // Ceza çiftin sahibi Seat 0'a değil, okeyi oraya koyan Seat 1'e yazılmalı!
      expect(r.state.hand.penalties).toContainEqual(
        expect.objectContaining({
          seat: 1,
          kind: 'okey_stolen',
          points: 101,
        }),
      );
    });

    it('el sonu breakdown ekranında çift açan ve çarpanlı satırlar mükerrer (+29 + +58) yazılmaz, satırlar toplama tam eşittir', () => {
      // Seat 0: normal bitiş (-101), Seat 1: çift açmış elde 29 puan -> tek satır +58
      // Seat 2: açmamış -> +202, Seat 3: seri açmış elde 15 puan + 101 ceza
      const bdNormal = buildOkey101HandBreakdown({
        hands: [
          [],
          [nt('red', 10), nt('blue', 10), nt('yellow', 9)], // 29 puan
          [nt('black', 2)],
          [nt('red', 7), nt('blue', 8)], // 15 puan
        ],
        openStatus: ['melds', 'pairs', 'none', 'melds'],
        okeySpec: OKEY_SPEC,
        config: createStandardRuleConfig(),
        finishKind: 'normal',
        winnerSeat: 0,
        penalties: [
          {
            seat: 3,
            playerId: 'p3',
            kind: 'discard_islek',
            points: 101,
          },
        ],
      });

      // Çift açan Seat 1'de tek bir 29 × 2 = +58 satırı olmalı (+29 ve +58 ikisi birden olmamalı!)
      expect(bdNormal.bySeat[1].totalHandScore).toBe(58);
      expect(bdNormal.bySeat[1].lines).toHaveLength(1);
      expect(bdNormal.bySeat[1].lines[0]!.amount).toBe('29 × 2 = +58');

      // Okeyle bitiş (×2) durumunda: kazanan tek satır -202, çift açan (29 × 4) tek satır +116, açmayan tek satır +404
      const bdOkey = buildOkey101HandBreakdown({
        hands: [
          [],
          [nt('red', 10), nt('blue', 10), nt('yellow', 9)], // 29 puan -> 29 * 2 * 2 = 116
          [nt('black', 2)], // açmamış -> 202 * 2 = 404
          [nt('red', 7), nt('blue', 8)], // 15 puan -> 15 * 2 = 30
        ],
        openStatus: ['melds', 'pairs', 'none', 'melds'],
        okeySpec: OKEY_SPEC,
        config: createStandardRuleConfig(),
        finishKind: 'okey',
        winnerSeat: 0,
        penalties: [],
      });

      expect(bdOkey.bySeat[0].totalHandScore).toBe(-202);
      expect(bdOkey.bySeat[0].lines).toHaveLength(1);
      expect(bdOkey.bySeat[0].lines[0]!.amount).toBe('-101 × 2 = -202');

      expect(bdOkey.bySeat[1].totalHandScore).toBe(116);
      expect(bdOkey.bySeat[1].lines).toHaveLength(1);
      expect(bdOkey.bySeat[1].lines[0]!.amount).toBe('29 × 4 = +116');

      expect(bdOkey.bySeat[2].totalHandScore).toBe(404);
      expect(bdOkey.bySeat[2].lines).toHaveLength(1);
      expect(bdOkey.bySeat[2].lines[0]!.amount).toBe('202 × 2 = +404');

      expect(bdOkey.bySeat[3].totalHandScore).toBe(30);
      expect(bdOkey.bySeat[3].lines).toHaveLength(1);
      expect(bdOkey.bySeat[3].lines[0]!.amount).toBe('15 × 2 = +30');
    });

    it('canFinishEldenAfterOpening: masada rakip peri olsa bile elden bitiş imkânsızsa false, işleyerek 1 taşa inilebiliyorsa true döner', () => {
      const oppRun = makeTableMeld(1, 0, [
        nt('blue', 4),
        nt('blue', 5),
        nt('blue', 6),
      ]);
      const ownSmall = [nt('red', 1), nt('red', 2), nt('red', 3)]; // 6 puan (<101)

      // 1) Rakip açmış olsa bile elde işlenemeyen taşlar kalıyorsa -> elden bitiş İMKÂNSIZ (false)
      const stateImpossible = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'none', 'none', 'none'],
        tableMelds: [oppRun],
        hands: [
          [nt('black', 1)],
          [...ownSmall, nt('yellow', 8), nt('yellow', 11), nt('black', 9)],
          [nt('black', 2)],
          [nt('black', 3)],
        ],
      });
      const open1 = applyOkey101Action(stateImpossible, {
        type: 'open_melds',
        seat: 1,
        melds: [ownSmall.map((t) => t.id)],
      });
      expect(open1.ok).toBe(true);
      expect(open1.state.hand.openingMeetsThreshold).toBe(false);
      expect(canFinishEldenAfterOpening(open1.state, 1)).toBe(false);

      // 2) Kalan taşlar masadaki pere işlenip elde tek atılacak taş kalıyorsa -> elden bitiş MÜMKÜN (true)
      const statePossible = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'none', 'none', 'none'],
        tableMelds: [oppRun],
        hands: [
          [nt('black', 1)],
          [...ownSmall, nt('blue', 7), nt('blue', 8), nt('black', 9)],
          [nt('black', 2)],
          [nt('black', 3)],
        ],
      });
      const open2 = applyOkey101Action(statePossible, {
        type: 'open_melds',
        seat: 1,
        melds: [ownSmall.map((t) => t.id)],
      });
      expect(open2.ok).toBe(true);
      expect(open2.state.hand.openingMeetsThreshold).toBe(false);
      expect(canFinishEldenAfterOpening(open2.state, 1)).toBe(true);
    });

    it('canFinishEldenAfterOpening: okeyi doğru uca yerleştirme (backtracking), okey alıp add_meld ile elden bitme ve kullanılmamış mustUseTileId kontrolü', () => {
      // 1) Backtracking: Masada Kırmızı 3-4-5 var; elde [Okey (Siyah 5), Kırmızı 7, Mavi 9] kaldı.
      // Okey 'start'a konursa (2-3-4-5) Kırmızı 7 işlenemez; 'end'e konursa (3-4-5-Okey(6)) Kırmızı 7 işlenir ve elden biter!
      const redRun = makeTableMeld(1, 0, [
        nt('red', 3),
        nt('red', 4),
        nt('red', 5),
      ]);
      const ownSmall = [nt('yellow', 1), nt('yellow', 2), nt('yellow', 3)];
      const realOkey = nt('black', 5, 0);
      const stateBacktrack = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'none', 'none', 'none'],
        tableMelds: [redRun],
        hands: [
          [nt('black', 1)],
          [...ownSmall, realOkey, nt('red', 7), nt('blue', 9)],
          [nt('black', 2)],
          [nt('black', 3)],
        ],
      });
      const openBt = applyOkey101Action(stateBacktrack, {
        type: 'open_melds',
        seat: 1,
        melds: [ownSmall.map((t) => t.id)],
      });
      expect(openBt.ok).toBe(true);
      expect(openBt.state.hand.openingMeetsThreshold).toBe(false);
      expect(canFinishEldenAfterOpening(openBt.state, 1)).toBe(true);

      // 2) Masadan okey alıp kalan 2 taşla yeni add_meld açarak elden bitme
      const meldWithOkey = makeTableMeld(2, 0, [
        nt('blue', 5),
        nt('black', 5, 1), // gerçek okey (Blue 6 yerine)
        nt('blue', 7),
      ]);
      const ownSmall2 = [nt('red', 1), nt('red', 2), nt('red', 3)];
      const stateTakeAndAdd = setupCustomState({
        currentSeat: 1,
        openStatus: ['melds', 'none', 'none', 'none'],
        tableMelds: [meldWithOkey],
        hands: [
          [nt('black', 1)],
          [
            ...ownSmall2,
            nt('blue', 6), // okeyi alacak
            nt('yellow', 10),
            nt('yellow', 11), // okey ile 10-11-12 add_meld yapacak
            nt('red', 9), // son bitiş taşı
          ],
          [nt('black', 2)],
          [nt('black', 3)],
        ],
      });
      const openTa = applyOkey101Action(stateTakeAndAdd, {
        type: 'open_melds',
        seat: 1,
        melds: [ownSmall2.map((t) => t.id)],
      });
      expect(openTa.ok).toBe(true);
      expect(openTa.state.hand.openingMeetsThreshold).toBe(false);
      expect(canFinishEldenAfterOpening(openTa.state, 1)).toBe(true);

      // 3) Yandan alınan taş (mustUseTileId) kullanılmadan elde tek o taş kalmışsa elden bitiş GEÇERSİZ (false)
      const pickedDiscard = nt('yellow', 13);
      const ownSmall3 = [nt('red', 1), nt('red', 2), nt('red', 3)];
      const stateUnusedDiscard = setupCustomState({
        currentSeat: 1,
        phase: 'waiting_draw',
        openStatus: ['none', 'none', 'none', 'none'],
        discardPiles: [[pickedDiscard], [], [], []],
        hands: [
          [nt('black', 1)],
          [...ownSmall3],
          [nt('black', 2)],
          [nt('black', 3)],
        ],
      });
      const drawnDisc = applyOkey101Action(stateUnusedDiscard, {
        type: 'draw_from_discard',
        seat: 1,
      });
      expect(drawnDisc.ok).toBe(true);
      const openUnused = applyOkey101Action(drawnDisc.state, {
        type: 'open_melds',
        seat: 1,
        melds: [ownSmall3.map((t) => t.id)],
      });
      expect(openUnused.ok).toBe(true);
      expect(openUnused.state.hand.hands[1]).toHaveLength(1);
      expect(openUnused.state.hand.usedDiscardTile).toBe(false);
      expect(canFinishEldenAfterOpening(openUnused.state, 1)).toBe(false);
    });
  });
});
