import { describe, expect, it } from 'vitest';
import {
  chooseOkey101BotAction,
  extractOkey101BotView,
} from '../src/ai';
import { createStandardRuleConfig } from '../src/config';
import { Tile } from '../src/core/types';
import { SeatIndex } from '../src/match/types';
import {
  Okey101MatchState,
  applyOkey101Action,
  createOkey101Match,
} from '../src/modes/okey-101';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function assertAll106TilesPresentOnce(tiles: readonly Tile[], context: string): void {
  if (tiles.length !== 106) {
    throw new Error(`${context}: toplam taş sayısı 106 olmalı (gelen: ${tiles.length})`);
  }
  const seen = new Uint8Array(106);
  for (let i = 0; i < 106; i++) {
    const id = tiles[i]!.id;
    if (id < 0 || id > 105) {
      throw new Error(`${context}: geçersiz taş kimliği ${id}`);
    }
    if (seen[id] !== 0) {
      throw new Error(`${context}: çift taş kimliği ${id}`);
    }
    seen[id] = 1;
  }
}

function collectOkey101Tiles(state: Okey101MatchState): Tile[] {
  const h = state.hand;
  const all: Tile[] = [
    h.indicator,
    ...h.drawPile,
    ...h.hands[0],
    ...h.hands[1],
    ...h.hands[2],
    ...h.hands[3],
    ...h.discardPiles[0],
    ...h.discardPiles[1],
    ...h.discardPiles[2],
    ...h.discardPiles[3],
  ];
  for (const m of h.tableMelds) {
    for (const s of m.slots) all.push(s.tile);
  }
  for (const p of h.tablePairs) {
    all.push(p.tiles[0], p.tiles[1]);
  }
  if (h.finishTile) all.push(h.finishTile);
  return all;
}

describe('Bot Arayüzsüz 200 El Dayanıklılık ve Taş Korunum Testleri', () => {
  it('101 Okey: 200 botlu el takılmadan, geçersiz hamle yapmadan, açma/işleme/ceza kaçınma ile ve her taş tam bir kez var olarak biter', () => {
    let handsWithOpens = 0;
    let handsWithLayoffs = 0;
    let totalPenalties = 0;
    let totalDiscards = 0;

    for (let handIdx = 0; handIdx < 200; handIdx++) {
      const paired = handIdx % 4 === 0;
      const config = createStandardRuleConfig({ paired });
      const rng = createSeededRng(50_000 + handIdx * 53);

      let state = createOkey101Match({
        config,
        dealerSeat: (handIdx % 4) as SeatIndex,
        rng,
      });

      assertAll106TilesPresentOnce(
        collectOkey101Tiles(state),
        `101 El #${handIdx} başı`,
      );

      let steps = 0;
      const MAX_STEPS = 500;
      let sawLayoff = false;

      while (
        state.hand.phase !== 'hand_over' &&
        state.hand.phase !== 'match_over'
      ) {
        steps++;
        expect(
          steps <= MAX_STEPS,
          `101 El #${handIdx} ${MAX_STEPS} adımda takıldı`,
        ).toBe(true);

        const seat = state.hand.currentSeat;
        const view = extractOkey101BotView(state, seat);
        const action = chooseOkey101BotAction(view);
        if (action.type === 'layoff_to_meld') sawLayoff = true;
        if (action.type === 'discard') totalDiscards++;

        const res = applyOkey101Action(state, action, rng);
        expect(
          res.ok,
          `101 El #${handIdx} adım ${steps}: bot geçersiz hamle (${action.type}) -> ${!res.ok ? res.error : ''}`,
        ).toBe(true);
        state = res.state;

        assertAll106TilesPresentOnce(
          collectOkey101Tiles(state),
          `101 El #${handIdx} adım ${steps}`,
        );
      }

      if (state.hand.openStatus.some((s) => s !== 'none')) handsWithOpens++;
      if (sawLayoff) handsWithLayoffs++;
      totalPenalties += state.hand.penalties.length;
    }

    // 101 botları gerçekten açabilmeli, işleyebilmeli ve kaçınılabilir cezalardan yüksek oranda kaçınmalı
    expect(handsWithOpens).toBeGreaterThan(20);
    expect(handsWithLayoffs).toBeGreaterThan(0);
    expect(totalPenalties / Math.max(1, totalDiscards)).toBeLessThan(0.08);
  }, 20_000);

  it('101 botu 10 kat / 20 kat kuralını hesaba katar: açmamış sıradakine yüksek canlı taş yerine düşük taş atar, mecbursa düşük sayılı işlek taşı seçer', () => {
    const config = createStandardRuleConfig();
    const okeySpec = { color: 'black' as const, number: 5 as const };
    const indicator = {
      id: 0,
      kind: 'number' as const,
      color: 'black' as const,
      number: 4 as const,
      copy: 0 as const,
    };

    // Durum 1: Sıradaki oyuncu (seat 2) açmamış; botun elinde yalnız Kırmızı 2 ve Mavi 13 var (ikisi de işlek değil)
    // Bot zaten açmış bile olsa, sıradaki açmadığı için 13 atıp 130/260 riskine girmek yerine 2 atmalıdır!
    const lowTile = {
      id: 10,
      kind: 'number' as const,
      color: 'red' as const,
      number: 2 as const,
      copy: 0 as const,
    };
    const highTile = {
      id: 11,
      kind: 'number' as const,
      color: 'blue' as const,
      number: 13 as const,
      copy: 0 as const,
    };
    const action1 = chooseOkey101BotAction({
      seat: 1,
      phase: 'playing',
      hand: [lowTile, highTile],
      indicator,
      okeySpec,
      drawPileCount: 20,
      leftDiscardTop: null,
      discardPiles: [[], [], [], []],
      openStatus: ['melds', 'melds', 'none', 'none'],
      myOpenStatus: 'melds',
      tableMelds: [],
      tablePairs: [],
      highestMeldOpen: 101,
      highestPairOpen: null,
      turnDrawSource: 'deck',
      mustUseTileId: null,
      usedDiscardTile: false,
      openedThisTurn: false,
      openingMeetsThreshold: false,
      config,
    });
    expect(action1).toEqual({ type: 'discard', seat: 1, tileId: lowTile.id });

    // Durum 2: Botun elinde yalnızca 2 işlek taş var (Kırmızı 1 ve Mavi 13).
    // 10 kat kuralı açıkken 13x10=130 yerine 1x10=10 riskli Kırmızı 1'i atmalıdır!
    const islekLow = {
      id: 20,
      kind: 'number' as const,
      color: 'red' as const,
      number: 1 as const,
      copy: 0 as const,
    };
    const islekHigh = {
      id: 21,
      kind: 'number' as const,
      color: 'blue' as const,
      number: 13 as const,
      copy: 0 as const,
    };
    const action2 = chooseOkey101BotAction({
      seat: 1,
      phase: 'playing',
      hand: [islekLow, islekHigh],
      indicator,
      okeySpec,
      drawPileCount: 20,
      leftDiscardTop: null,
      discardPiles: [[], [], [], []],
      openStatus: ['melds', 'none', 'melds', 'melds'],
      myOpenStatus: 'none',
      tableMelds: [
        {
          id: 1,
          ownerSeat: 0,
          type: 'run',
          slots: [
            {
              tile: { id: 30, kind: 'number', color: 'red', number: 2, copy: 0 },
              effectiveColor: 'red',
              effectiveNumber: 2,
              isWildcard: false,
            },
            {
              tile: { id: 31, kind: 'number', color: 'red', number: 3, copy: 0 },
              effectiveColor: 'red',
              effectiveNumber: 3,
              isWildcard: false,
            },
            {
              tile: { id: 32, kind: 'number', color: 'red', number: 4, copy: 0 },
              effectiveColor: 'red',
              effectiveNumber: 4,
              isWildcard: false,
            },
          ],
        },
        {
          id: 2,
          ownerSeat: 0,
          type: 'run',
          slots: [
            {
              tile: { id: 33, kind: 'number', color: 'blue', number: 10, copy: 0 },
              effectiveColor: 'blue',
              effectiveNumber: 10,
              isWildcard: false,
            },
            {
              tile: { id: 34, kind: 'number', color: 'blue', number: 11, copy: 0 },
              effectiveColor: 'blue',
              effectiveNumber: 11,
              isWildcard: false,
            },
            {
              tile: { id: 35, kind: 'number', color: 'blue', number: 12, copy: 0 },
              effectiveColor: 'blue',
              effectiveNumber: 12,
              isWildcard: false,
            },
          ],
        },
      ],
      tablePairs: [],
      highestMeldOpen: 101,
      highestPairOpen: null,
      turnDrawSource: 'deck',
      mustUseTileId: null,
      usedDiscardTile: false,
      openedThisTurn: false,
      openingMeetsThreshold: false,
      config,
    });
    expect(action2).toEqual({ type: 'discard', seat: 1, tileId: islekLow.id });
  });

  it('101 botu aynı taşın 2. kopyasıyla (requiredTileId) hem seri hem grup kurabilir ve baraj altı doğrudan elden bitişi yakalar', () => {
    const config = createStandardRuleConfig();
    const okeySpec = { color: 'black' as const, number: 5 as const };
    const indicator = {
      id: 0,
      kind: 'number' as const,
      color: 'black' as const,
      number: 4 as const,
      copy: 0 as const,
    };

    // 1) Çift kopya testi: Botun elinde Kırmızı 10 (copy 0) zaten Kırmızı 10-11-12-13 serisinde (46 puan)
    // ve Mavi 10 + Siyah 10 + Sarı 10 grubu/diğer perler ile birlikte yandan gelen Kırmızı 10 (copy 1) alınınca
    // 46 + 40 + 30 = 116 (>=101) açabiliyor!
    const r10Copy0 = { id: 100, kind: 'number' as const, color: 'red' as const, number: 10 as const, copy: 0 as const };
    const r10Copy1 = { id: 101, kind: 'number' as const, color: 'red' as const, number: 10 as const, copy: 1 as const };
    const handDup = [
      r10Copy0,
      { id: 102, kind: 'number' as const, color: 'red' as const, number: 11 as const, copy: 0 as const },
      { id: 103, kind: 'number' as const, color: 'red' as const, number: 12 as const, copy: 0 as const },
      { id: 104, kind: 'number' as const, color: 'red' as const, number: 13 as const, copy: 0 as const },
      { id: 105, kind: 'number' as const, color: 'blue' as const, number: 10 as const, copy: 0 as const },
      { id: 106, kind: 'number' as const, color: 'black' as const, number: 10 as const, copy: 0 as const },
      { id: 107, kind: 'number' as const, color: 'yellow' as const, number: 10 as const, copy: 0 as const },
      { id: 108, kind: 'number' as const, color: 'blue' as const, number: 7 as const, copy: 0 as const },
      { id: 109, kind: 'number' as const, color: 'blue' as const, number: 8 as const, copy: 0 as const },
      { id: 110, kind: 'number' as const, color: 'blue' as const, number: 9 as const, copy: 0 as const },
      { id: 111, kind: 'number' as const, color: 'yellow' as const, number: 2 as const, copy: 0 as const },
    ];

    // Yandan gelen Kırmızı 10 (copy 1) ile 46 + 40 + 24 = 110 >= 101 -> yandan çekmeli!
    const drawAct = chooseOkey101BotAction({
      seat: 1,
      phase: 'waiting_draw',
      hand: handDup,
      indicator,
      okeySpec,
      drawPileCount: 20,
      leftDiscardTop: r10Copy1,
      discardPiles: [[r10Copy1], [], [], []],
      openStatus: ['none', 'none', 'none', 'none'],
      myOpenStatus: 'none',
      tableMelds: [],
      tablePairs: [],
      highestMeldOpen: null,
      highestPairOpen: null,
      turnDrawSource: null,
      mustUseTileId: null,
      usedDiscardTile: false,
      openedThisTurn: false,
      openingMeetsThreshold: false,
      config,
    });
    expect(drawAct).toEqual({ type: 'draw_from_discard', seat: 1 });

    // Çektikten sonra Kırmızı 10 (copy 1)'i mutlaka içeren bir open_melds üretmeli!
    const openAct = chooseOkey101BotAction({
      seat: 1,
      phase: 'playing',
      hand: [...handDup, r10Copy1],
      indicator,
      okeySpec,
      drawPileCount: 20,
      leftDiscardTop: null,
      discardPiles: [[], [], [], []],
      openStatus: ['none', 'none', 'none', 'none'],
      myOpenStatus: 'none',
      tableMelds: [],
      tablePairs: [],
      highestMeldOpen: null,
      highestPairOpen: null,
      turnDrawSource: 'discard',
      mustUseTileId: r10Copy1.id,
      usedDiscardTile: false,
      openedThisTurn: false,
      openingMeetsThreshold: false,
      config,
    });
    expect(openAct.type).toBe('open_melds');
    if (openAct.type === 'open_melds') {
      expect(openAct.melds.flat()).toContain(r10Copy1.id);
    }

    // 2) Baraj altı doğrudan elden bitiş: toplam 12 puan (<101) ama elde 1 taş bırakıp elden bitiyor!
    const eldenHand = [
      { id: 201, kind: 'number' as const, color: 'red' as const, number: 1 as const, copy: 0 as const },
      { id: 202, kind: 'number' as const, color: 'red' as const, number: 2 as const, copy: 0 as const },
      { id: 203, kind: 'number' as const, color: 'red' as const, number: 3 as const, copy: 0 as const },
      { id: 204, kind: 'number' as const, color: 'blue' as const, number: 1 as const, copy: 0 as const },
      { id: 205, kind: 'number' as const, color: 'blue' as const, number: 2 as const, copy: 0 as const },
      { id: 206, kind: 'number' as const, color: 'blue' as const, number: 3 as const, copy: 0 as const },
      { id: 207, kind: 'number' as const, color: 'yellow' as const, number: 9 as const, copy: 0 as const },
    ];
    const eldenAct = chooseOkey101BotAction({
      seat: 1,
      phase: 'playing',
      hand: eldenHand,
      indicator,
      okeySpec,
      drawPileCount: 20,
      leftDiscardTop: null,
      discardPiles: [[], [], [], []],
      openStatus: ['none', 'none', 'none', 'none'],
      myOpenStatus: 'none',
      tableMelds: [],
      tablePairs: [],
      highestMeldOpen: null,
      highestPairOpen: null,
      turnDrawSource: 'deck',
      mustUseTileId: null,
      usedDiscardTile: false,
      openedThisTurn: false,
      openingMeetsThreshold: false,
      config,
    });
    expect(eldenAct.type).toBe('open_melds');
    if (eldenAct.type === 'open_melds') {
      expect(eldenAct.melds.flat()).toHaveLength(6);
    }
  });
});
