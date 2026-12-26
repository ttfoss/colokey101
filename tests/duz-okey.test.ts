import { describe, expect, it } from 'vitest';
import {
  STANDARD_DUZ_OKEY_CONFIG,
  createStandardRuleConfig,
} from '../src/config';
import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  Tile,
  TileColor,
  TileNumber,
} from '../src/core';
import {
  DuzOkeyMatchState,
  applyDuzOkeyAction,
  createDuzOkeyMatch,
} from '../src/modes/duz-okey';

let tid = 5000;
function nt(color: TileColor, number: TileNumber, copy: 0 | 1 = 0): NumberTile {
  return { id: tid++, kind: 'number', color, number, copy };
}
function fj(copy: 0 | 1 = 0): FakeJokerTile {
  return { id: tid++, kind: 'fake_joker', copy };
}

function deterministicRng(seedStart = 0.25): () => number {
  let s = seedStart;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function withCustomHand(
  base: DuzOkeyMatchState,
  seat: 0 | 1 | 2 | 3,
  handTiles: Tile[],
  indicator: NumberTile,
  okeySpec: OkeySpec,
  scores?: [number, number, number, number],
  drawPile?: Tile[],
): DuzOkeyMatchState {
  const newHands = base.hand.hands.map((h, i) =>
    i === seat ? handTiles : h,
  ) as unknown as DuzOkeyMatchState['hand']['hands'];
  return {
    ...base,
    scores: scores ?? base.scores,
    hand: {
      ...base.hand,
      currentSeat: seat,
      phase: 'waiting_discard',
      indicator,
      okeySpec,
      hands: newHands,
      drawPile: drawPile ?? base.hand.drawPile,
    },
  };
}

describe('Düz Okey Motoru', () => {
  it('başlangıçta başlayana 15, diğerlerine 14 taş dağıtır ve herkes 20 puanla başlar', () => {
    const state = createDuzOkeyMatch({
      dealerSeat: 0,
      rng: deterministicRng(),
    });

    expect(state.scores).toEqual([20, 20, 20, 20]);
    expect(state.hand.startingSeat).toBe(1);
    expect(state.hand.currentSeat).toBe(1);
    expect(state.hand.phase).toBe('waiting_discard');
    expect(state.hand.hands[1]).toHaveLength(15);
    expect(state.hand.hands[0]).toHaveLength(14);
    expect(state.hand.hands[2]).toHaveLength(14);
    expect(state.hand.hands[3]).toHaveLength(14);
    // 105 taş - (15 + 14 + 14 + 14 = 57) = 48 taş destede
    expect(state.hand.drawPile).toHaveLength(48);
  });

  it('çek-at döngüsü (desteden ve yandan çekme) doğru işler', () => {
    const state0 = createDuzOkeyMatch({
      dealerSeat: 0,
      rng: deterministicRng(),
    });
    const firstDiscardId = state0.hand.hands[1][0]!.id;

    // Başlayan (seat 1) taş atar
    const res1 = applyDuzOkeyAction(state0, {
      type: 'discard',
      seat: 1,
      tileId: firstDiscardId,
    });
    expect(res1.ok).toBe(true);
    expect(res1.state.hand.currentSeat).toBe(2);
    expect(res1.state.hand.phase).toBe('waiting_draw');
    expect(res1.state.hand.discardPiles[1]).toHaveLength(1);

    // Seat 2 yandan (seat 1'in attığını) çeker
    const res2 = applyDuzOkeyAction(res1.state, {
      type: 'draw_from_discard',
      seat: 2,
    });
    expect(res2.ok).toBe(true);
    expect(res2.state.hand.hands[2]).toHaveLength(15);
    expect(res2.state.hand.discardPiles[1]).toHaveLength(0);
    expect(res2.state.hand.phase).toBe('waiting_discard');

    // Seat 2 taş atar, seat 3 desteden çeker
    const res3 = applyDuzOkeyAction(res2.state, {
      type: 'discard',
      seat: 2,
      tileId: res2.state.hand.hands[2][0]!.id,
    });
    const deckBefore = res3.state.hand.drawPile.length;
    const res4 = applyDuzOkeyAction(res3.state, {
      type: 'draw_from_deck',
      seat: 3,
    });
    expect(res4.ok).toBe(true);
    expect(res4.state.hand.drawPile).toHaveLength(deckBefore - 1);
    expect(res4.state.hand.hands[3]).toHaveLength(15);
  });

  it('geçersiz el ile bitiş denemesi reddedilir, taş elde kalır ve ceza yazılmaz (Karar #5)', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('blue', 4);
    const okeySpec: OkeySpec = { color: 'blue', number: 5 };
    const invalidHand: Tile[] = [
      nt('red', 1),
      nt('red', 3),
      nt('red', 5),
      nt('red', 7),
      nt('red', 9),
      nt('black', 2),
      nt('black', 4),
      nt('black', 6),
      nt('black', 8),
      nt('black', 10),
      nt('yellow', 1),
      nt('yellow', 3),
      nt('yellow', 5),
      nt('yellow', 7),
      nt('yellow', 12),
    ];

    const state = withCustomHand(base, 1, invalidHand, indicator, okeySpec);
    const res = applyDuzOkeyAction(state, {
      type: 'finish',
      seat: 1,
      tileId: invalidHand[14]!.id,
    });

    expect(res.ok).toBe(false);
    expect(res.state.scores).toEqual([20, 20, 20, 20]);
    expect(res.state.hand.hands[1]).toHaveLength(15);
    expect(res.state.hand.phase).toBe('waiting_discard');
  });

  it('normal bitiş (12-13-1 ve sahte okeyli perler dahil) diğerlerinden 2 düşürür', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('blue', 4);
    const okeySpec: OkeySpec = { color: 'blue', number: 5 };
    const discardTile = nt('black', 13);

    const winningHand: Tile[] = [
      // Seri 1: Kırmızı 12-13-1 (3)
      nt('red', 12),
      nt('red', 13),
      nt('red', 1),
      // Seri 2: Mavi 4 - Sahte Okey (Mavi 5) - Mavi 6 - Mavi 7 (4)
      nt('blue', 4, 1),
      fj(0),
      nt('blue', 6),
      nt('blue', 7),
      // Grup 1: Siyah 9 - Kırmızı 9 - Sarı 9 - Mavi 9 (4)
      nt('black', 9),
      nt('red', 9),
      nt('yellow', 9),
      nt('blue', 9),
      // Seri 3: Sarı 1-2-3 (3)
      nt('yellow', 1),
      nt('yellow', 2),
      nt('yellow', 3),
      // Bitiş taşı (normal)
      discardTile,
    ];

    const state = withCustomHand(base, 1, winningHand, indicator, okeySpec);
    const res = applyDuzOkeyAction(state, {
      type: 'finish',
      seat: 1,
      tileId: discardTile.id,
    });

    expect(res.ok).toBe(true);
    expect(res.state.hand.finishKind).toBe('normal');
    expect(res.state.hand.winnerSeat).toBe(1);
    expect(res.state.scores).toEqual([18, 20, 18, 18]);
  });

  it('sahte okeyi bitiş taşı olarak atmak okeyle bitiş sayılmaz (normal -2)', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('blue', 4);
    const okeySpec: OkeySpec = { color: 'blue', number: 5 };
    const fakeDiscard = fj(1);

    const winningHand: Tile[] = [
      nt('red', 1),
      nt('red', 2),
      nt('red', 3),
      nt('black', 4),
      nt('black', 5),
      nt('black', 6),
      nt('black', 7),
      nt('yellow', 8),
      nt('yellow', 9),
      nt('yellow', 10),
      nt('yellow', 11),
      nt('red', 7),
      nt('blue', 7),
      nt('yellow', 7),
      fakeDiscard,
    ];

    const state = withCustomHand(base, 1, winningHand, indicator, okeySpec);
    const res = applyDuzOkeyAction(state, {
      type: 'finish',
      seat: 1,
      tileId: fakeDiscard.id,
    });

    expect(res.ok).toBe(true);
    expect(res.state.hand.finishKind).toBe('normal');
    expect(res.state.scores).toEqual([18, 20, 18, 18]);
  });

  it('gerçek okey atarak bitiş diğerlerinden 4 düşürür (elde diğer gerçek okey kullanılırken)', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('red', 10);
    const okeySpec: OkeySpec = { color: 'red', number: 11 };
    const okeyInHand = nt('red', 11, 0);
    const okeyDiscard = nt('red', 11, 1);

    const winningHand: Tile[] = [
      // Seri 1: Mavi 1-2-3 (3)
      nt('blue', 1),
      nt('blue', 2),
      nt('blue', 3),
      // Seri 2: Siyah 5-6-Okey-8 (4)
      nt('black', 5),
      nt('black', 6),
      okeyInHand,
      nt('black', 8),
      // Grup 1: Siyah 12 - Mavi 12 - Sarı 12 - Kırmızı 12 (4)
      nt('black', 12),
      nt('blue', 12),
      nt('yellow', 12),
      nt('red', 12),
      // Seri 3: Sarı 4-5-6 (3)
      nt('yellow', 4),
      nt('yellow', 5),
      nt('yellow', 6),
      // Bitiş taşı: gerçek okey!
      okeyDiscard,
    ];

    const state = withCustomHand(base, 2, winningHand, indicator, okeySpec);
    const res = applyDuzOkeyAction(state, {
      type: 'finish',
      seat: 2,
      tileId: okeyDiscard.id,
    });

    expect(res.ok).toBe(true);
    expect(res.state.hand.finishKind).toBe('okey');
    expect(res.state.scores).toEqual([16, 16, 20, 16]);
  });

  it('7 çiftle bitiş diğerlerinden 4 düşürür; 7 çift + okey atarak bitiş 8 düşürür', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('yellow', 13);
    const okeySpec: OkeySpec = { color: 'yellow', number: 1 };
    const normalDiscard = nt('black', 13);
    const okeyDiscard = nt('yellow', 1, 1);

    const sevenPairs: Tile[] = [
      nt('red', 2, 0),
      nt('red', 2, 1),
      nt('red', 5, 0),
      nt('red', 5, 1),
      nt('blue', 3, 0),
      nt('blue', 3, 1),
      nt('black', 8, 0),
      nt('black', 8, 1),
      nt('yellow', 9, 0),
      nt('yellow', 9, 1),
      fj(0),
      fj(1),
      nt('blue', 12, 0),
      nt('yellow', 1, 0), // gerçek okey ile 7. çift
    ];

    // 1) Normal taş atarak 7 çift bitiş -> -4
    const statePairs = withCustomHand(
      base,
      0,
      [...sevenPairs, normalDiscard],
      indicator,
      okeySpec,
    );
    const resPairs = applyDuzOkeyAction(statePairs, {
      type: 'finish',
      seat: 0,
      tileId: normalDiscard.id,
    });
    expect(resPairs.ok).toBe(true);
    expect(resPairs.state.hand.finishKind).toBe('pairs');
    expect(resPairs.state.scores).toEqual([20, 16, 16, 16]);

    // 2) Gerçek okey atarak 7 çift bitiş -> -8
    const stateOkeyPairs = withCustomHand(
      base,
      0,
      [...sevenPairs, okeyDiscard],
      indicator,
      okeySpec,
    );
    const resOkeyPairs = applyDuzOkeyAction(stateOkeyPairs, {
      type: 'finish',
      seat: 0,
      tileId: okeyDiscard.id,
    });
    expect(resOkeyPairs.ok).toBe(true);
    expect(resOkeyPairs.state.hand.finishKind).toBe('okey_and_pairs');
    expect(resOkeyPairs.state.scores).toEqual([20, 12, 12, 12]);
  });

  it('gösterge gösterme ilk hamleden önce diğerlerinden 1 düşürür; ilk hamleden sonra ve kapalıyken engellenir', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const indicator = nt('red', 6, 0);
    const indicatorCopy = nt('red', 6, 1);
    const okeySpec: OkeySpec = { color: 'red', number: 7 };

    const handWithIndicator = [
      indicatorCopy,
      ...base.hand.hands[1].slice(1),
    ];
    const state = withCustomHand(base, 1, handWithIndicator, indicator, okeySpec);

    const showRes = applyDuzOkeyAction(state, {
      type: 'show_indicator',
      seat: 1,
    });
    expect(showRes.ok).toBe(true);
    expect(showRes.state.scores).toEqual([19, 20, 19, 19]);
    expect(showRes.state.hand.indicatorShownBySeat).toBe(1);

    // İkinci kez gösterilemez
    const secondShow = applyDuzOkeyAction(showRes.state, {
      type: 'show_indicator',
      seat: 1,
    });
    expect(secondShow.ok).toBe(false);

    // Ayardan kapatıldıysa gösterilemez
    const disabledCfg = {
      ...createStandardRuleConfig('duz-okey'),
      duzOkey: { ...STANDARD_DUZ_OKEY_CONFIG, indicatorShowEnabled: false },
    };
    const disabledState = withCustomHand(
      createDuzOkeyMatch({ config: disabledCfg, rng: deterministicRng() }),
      1,
      handWithIndicator,
      indicator,
      okeySpec,
    );
    expect(
      applyDuzOkeyAction(disabledState, { type: 'show_indicator', seat: 1 }).ok,
    ).toBe(false);
  });

  it('deste biterse el berabere biter ve puan değişmez (Karar #6)', () => {
    const base = createDuzOkeyMatch({ rng: deterministicRng() });
    const state = withCustomHand(
      base,
      1,
      [...base.hand.hands[1]],
      base.hand.indicator,
      base.hand.okeySpec,
      [20, 20, 20, 20],
      [], // deste boş
    );

    const res = applyDuzOkeyAction(state, {
      type: 'discard',
      seat: 1,
      tileId: state.hand.hands[1][0]!.id,
    });

    expect(res.ok).toBe(true);
    expect(res.state.hand.phase).toBe('hand_over');
    expect(res.state.hand.finishKind).toBe('deck_empty');
    expect(res.state.hand.winnerSeat).toBeNull();
    expect(res.state.scores).toEqual([20, 20, 20, 20]);
  });

  it('biri 0 veya altına inince maç biter ve en yüksek puan kazanır; özel RuleConfig uygulanır', () => {
    const customConfig = {
      ...createStandardRuleConfig('duz-okey'),
      duzOkey: {
        ...STANDARD_DUZ_OKEY_CONFIG,
        startingScore: 6,
        normalWinPenalty: 3,
      },
    };
    const base = createDuzOkeyMatch({
      config: customConfig,
      rng: deterministicRng(),
    });
    expect(base.scores).toEqual([6, 6, 6, 6]);

    const indicator = nt('blue', 4);
    const okeySpec: OkeySpec = { color: 'blue', number: 5 };
    const discardTile = nt('black', 13);
    const validHand: Tile[] = [
      nt('red', 1),
      nt('red', 2),
      nt('red', 3),
      nt('blue', 6),
      nt('blue', 7),
      nt('blue', 8),
      nt('blue', 9),
      nt('black', 4),
      nt('red', 4),
      nt('yellow', 4),
      nt('yellow', 10),
      nt('yellow', 11),
      nt('yellow', 12),
      nt('yellow', 13),
      discardTile,
    ];

    // 1. el: seat 1 kazanır -> [3, 6, 3, 3], maç devam eder
    const s1 = withCustomHand(base, 1, validHand, indicator, okeySpec);
    const r1 = applyDuzOkeyAction(s1, {
      type: 'finish',
      seat: 1,
      tileId: discardTile.id,
    });
    expect(r1.ok).toBe(true);
    expect(r1.state.status).toBe('in_progress');
    expect(r1.state.hand.phase).toBe('hand_over');
    expect(r1.state.scores).toEqual([3, 6, 3, 3]);

    // 2. eli başlat
    const nextRes = applyDuzOkeyAction(
      r1.state,
      { type: 'start_next_hand' },
      deterministicRng(0.77),
    );
    expect(nextRes.ok).toBe(true);
    expect(nextRes.state.hand.handNumber).toBe(2);

    // 2. el: seat 1 tekrar kazanır -> [0, 6, 0, 0] -> maç biter, kazanan seat 1
    const s2 = withCustomHand(nextRes.state, 1, validHand, indicator, okeySpec);
    const r2 = applyDuzOkeyAction(s2, {
      type: 'finish',
      seat: 1,
      tileId: discardTile.id,
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.status).toBe('finished');
    expect(r2.state.hand.phase).toBe('match_over');
    expect(r2.state.scores).toEqual([0, 6, 0, 0]);
    expect(r2.state.winnerSeats).toEqual([1]);
    expect(r2.state.completedHands).toHaveLength(2);
  });
});
