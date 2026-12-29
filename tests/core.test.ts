import { describe, expect, it } from 'vitest';
import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  Tile,
  TileColor,
  TileNumber,
  createFullTileSet,
  getOkeySpecFromIndicator,
  isFakeJoker,
  isRealOkey,
  prepareDeck,
  resolveTile,
  validateMeld,
  validatePair,
  validateRun,
  validateSet,
} from '../src/core';

let nextTestId = 1000;
function numTile(
  color: TileColor,
  number: TileNumber,
  copy: 0 | 1 = 0,
): NumberTile {
  return { id: nextTestId++, kind: 'number', color, number, copy };
}

function fakeJoker(copy: 0 | 1 = 0): FakeJokerTile {
  return { id: nextTestId++, kind: 'fake_joker', copy };
}

describe('Ortak Taş Mantığı (core)', () => {
  it('106 taş üretir: 104 sayılı taş + 2 sahte okey, benzersiz kimliklerle', () => {
    const tiles = createFullTileSet();
    expect(tiles).toHaveLength(106);
    const ids = new Set(tiles.map((t) => t.id));
    expect(ids.size).toBe(106);
    expect(tiles.filter(isFakeJoker)).toHaveLength(2);
    expect(tiles.filter((t) => t.kind === 'number')).toHaveLength(104);
  });

  it('gösterge yalnızca 104 sayılı taş arasından seçilir, sahte okey olamaz ve kalan 105 taş destededir', () => {
    for (let k = 0; k < 20; k++) {
      let seed = k * 0.049 + 0.001;
      const rng = () => {
        const val = seed % 1;
        seed += 0.137;
        return val;
      };
      const deck = prepareDeck(rng);
      expect(deck.indicator.kind).toBe('number');
      expect(deck.drawPile).toHaveLength(105);
      expect(deck.drawPile.some((t) => t.id === deck.indicator.id)).toBe(false);
      expect(deck.drawPile.filter(isFakeJoker)).toHaveLength(2);
    }
  });

  it('gösterge 13 ise okey aynı rengin 1 sayısı olur', () => {
    const indicator = numTile('red', 13);
    expect(getOkeySpecFromIndicator(indicator)).toEqual({
      color: 'red',
      number: 1,
    });
  });

  it('sahte okey, okeyin gerçek yüz değerini alır; gerçek okey wildcard olarak çözülür', () => {
    const okeySpec: OkeySpec = { color: 'blue', number: 7 };
    const realOkey = numTile('blue', 7);
    const fake = fakeJoker(0);

    expect(isRealOkey(realOkey, okeySpec)).toBe(true);
    expect(isRealOkey(fake, okeySpec)).toBe(false);

    expect(resolveTile(realOkey, okeySpec).isOkey).toBe(true);
    const resolvedFake = resolveTile(fake, okeySpec);
    expect(resolvedFake.isOkey).toBe(false);
    if (!resolvedFake.isOkey) {
      expect(resolvedFake.color).toBe('blue');
      expect(resolvedFake.number).toBe(7);
    }
  });

  describe('Seri (Run) ve Grup (Set) doğrulama', () => {
    const okeySpec: OkeySpec = { color: 'yellow', number: 5 };

    it('12-13-1 allowWrap12131 açıkken geçerli ve 39 puan (sondaki 1 = 14), kapalıyken geçersizdir', () => {
      const tiles: Tile[] = [
        numTile('red', 12),
        numTile('red', 13),
        numTile('red', 1),
      ];
      const wrapOnRes = validateRun(tiles, okeySpec, { allowWrap12131: true });
      expect(wrapOnRes.valid).toBe(true);
      if (wrapOnRes.valid) {
        expect(wrapOnRes.points).toBe(39);
      }

      // 10-11-12-13-1 = 10 + 11 + 12 + 13 + 14 = 60
      const longWrap = validateRun(
        [
          numTile('blue', 10),
          numTile('blue', 11),
          numTile('blue', 12),
          numTile('blue', 13),
          numTile('blue', 1),
        ],
        okeySpec,
        { allowWrap12131: true },
      );
      expect(longWrap.valid).toBe(true);
      if (longWrap.valid) {
        expect(longWrap.points).toBe(60);
      }

      // 1-2-3 normal seride baştaki 1 yine 1 puan sayılır
      const lowRun = validateRun(
        [numTile('red', 1), numTile('red', 2), numTile('red', 3)],
        okeySpec,
        { allowWrap12131: true },
      );
      expect(lowRun.valid).toBe(true);
      if (lowRun.valid) {
        expect(lowRun.points).toBe(6);
      }

      // Sıralı doğrulamada [12, 13, Okey] = 12-13-1 (39), [Okey, 12, 13] = 11-12-13 (36)
      const okey = numTile('yellow', 5, 0);
      const wrapWithOkey = validateRun(
        [numTile('red', 12), numTile('red', 13), okey],
        okeySpec,
        { allowWrap12131: true, ordered: true },
      );
      expect(wrapWithOkey.valid).toBe(true);
      if (wrapWithOkey.valid) {
        expect(wrapWithOkey.points).toBe(39);
      }
      const noWrapWithOkey = validateRun(
        [okey, numTile('red', 12), numTile('red', 13)],
        okeySpec,
        { allowWrap12131: true, ordered: true },
      );
      expect(noWrapWithOkey.valid).toBe(true);
      if (noWrapWithOkey.valid) {
        expect(noWrapWithOkey.points).toBe(36);
      }

      const wrapOffRes = validateRun(tiles, okeySpec, { allowWrap12131: false });
      expect(wrapOffRes.valid).toBe(false);
    });

    it('13-1-2 her durumda geçersizdir', () => {
      const tiles: Tile[] = [
        numTile('black', 13),
        numTile('black', 1),
        numTile('black', 2),
      ];
      expect(
        validateRun(tiles, okeySpec, { allowWrap12131: true }).valid,
      ).toBe(false);
      expect(
        validateRun(tiles, okeySpec, { allowWrap12131: false }).valid,
      ).toBe(false);
    });

    it('bir perde iki gerçek okey kullanılabilir (seri ve grup)', () => {
      const okey1 = numTile('yellow', 5, 0);
      const okey2 = numTile('yellow', 5, 1);

      const runRes = validateRun(
        [numTile('red', 8), okey1, okey2, numTile('red', 11)],
        okeySpec,
        { allowWrap12131: false },
      );
      expect(runRes.valid).toBe(true);
      if (runRes.valid) {
        expect(runRes.points).toBe(8 + 9 + 10 + 11);
      }

      const setRes = validateSet([numTile('black', 9), okey1, okey2], okeySpec);
      expect(setRes.valid).toBe(true);
      if (setRes.valid) {
        expect(setRes.points).toBe(27);
      }
    });

    it('sahte okey, okeyin yerine geçtiği taş gibi seri ve grupta kullanılır', () => {
      const fake = fakeJoker(0);
      const runRes = validateRun(
        [numTile('yellow', 4), fake, numTile('yellow', 6)],
        okeySpec,
        { allowWrap12131: false },
      );
      expect(runRes.valid).toBe(true);
      if (runRes.valid) {
        expect(runRes.points).toBe(4 + 5 + 6);
      }

      const setRes = validateSet(
        [numTile('black', 5), numTile('red', 5), fake],
        okeySpec,
      );
      expect(setRes.valid).toBe(true);
      if (setRes.valid) {
        expect(setRes.points).toBe(15);
      }
    });

    it('grupta aynı renk tekrarı reddedilir', () => {
      const res = validateSet(
        [numTile('red', 7, 0), numTile('red', 7, 1), numTile('blue', 7)],
        okeySpec,
      );
      expect(res.valid).toBe(false);
    });

    it('validateMeld hem seri hem grup olabilen 2 okeyli perlerde en yüksek puanlıyı seçer', () => {
      const okey1 = numTile('yellow', 5, 0);
      const okey2 = numTile('yellow', 5, 1);
      const res = validateMeld([numTile('red', 10), okey1, okey2], okeySpec, {
        allowWrap12131: false,
      });
      // Seri: 10-11-12 = 33 > Grup: 10-10-10 = 30
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.type).toBe('run');
        expect(res.points).toBe(33);
      }
    });
  });

  describe('Çift (Pair) Doğrulama', () => {
    const okeySpec: OkeySpec = { color: 'blue', number: 10 };

    it('aynı renk+sayı, taş+okey, okey+okey ve sahte okey çiftlerini doğrular', () => {
      const okey1 = numTile('blue', 10, 0);
      const okey2 = numTile('blue', 10, 1);
      const fake1 = fakeJoker(0);
      const fake2 = fakeJoker(1);

      expect(
        validatePair(numTile('red', 4, 0), numTile('red', 4, 1), okeySpec),
      ).toBe(true);
      expect(
        validatePair(numTile('red', 4, 0), numTile('black', 4, 0), okeySpec),
      ).toBe(false);
      expect(validatePair(numTile('red', 4, 0), okey1, okeySpec)).toBe(true);
      expect(validatePair(okey1, okey2, okeySpec)).toBe(true);
      expect(validatePair(fake1, fake2, okeySpec)).toBe(true);
      expect(validatePair(fake1, okey1, okeySpec)).toBe(true);
    });
  });
});
