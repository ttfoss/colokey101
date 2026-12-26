import { describe, expect, it } from 'vitest';
import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  Tile,
  TileColor,
  TileNumber,
  canPartitionIntoMelds,
  canPartitionIntoPairs,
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

    it('12-13-1 düz okeyde (allowWrap12131: true) geçerli, 101de (false) geçersizdir', () => {
      const tiles: Tile[] = [
        numTile('red', 12),
        numTile('red', 13),
        numTile('red', 1),
      ];
      const duzRes = validateRun(tiles, okeySpec, { allowWrap12131: true });
      expect(duzRes.valid).toBe(true);

      const okey101Res = validateRun(tiles, okeySpec, { allowWrap12131: false });
      expect(okey101Res.valid).toBe(false);
    });

    it('13-1-2 her iki modda da geçersizdir', () => {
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

  describe('Çift (Pair) ve El Bölümleme', () => {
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

    it('14 taşlık okeyli, sahte okeyli ve 12-13-1 içeren eli geçerli perlere böler', () => {
      const tiles: Tile[] = [
        // Seri 1: Kırmızı 12-13-1 (3)
        numTile('red', 12),
        numTile('red', 13),
        numTile('red', 1),
        // Seri 2: Mavi 9 - Sahte Okey (Mavi 10) - Mavi 11 - Mavi 12 (4)
        numTile('blue', 9),
        fakeJoker(0),
        numTile('blue', 11),
        numTile('blue', 12),
        // Grup 1: Siyah 4 - Kırmızı 4 - Sarı 4 - Okey (4)
        numTile('black', 4),
        numTile('red', 4),
        numTile('yellow', 4),
        numTile('blue', 10, 0),
        // Seri 3: Siyah 6 - Siyah 7 - Okey (3)
        numTile('black', 6),
        numTile('black', 7),
        numTile('blue', 10, 1),
      ];

      expect(tiles).toHaveLength(14);
      const part = canPartitionIntoMelds(tiles, okeySpec, {
        allowWrap12131: true,
      });
      expect(part).not.toBeNull();
      expect(part!.flat()).toHaveLength(14);

      // allowWrap12131 false ise bu el bölünemez
      const partNoWrap = canPartitionIntoMelds(tiles, okeySpec, {
        allowWrap12131: false,
      });
      expect(partNoWrap).toBeNull();
    });

    it('7 çifti (okey + tek taş ve okey + okey dahil) doğru böler', () => {
      const tiles: Tile[] = [
        numTile('red', 1, 0),
        numTile('red', 1, 1),
        numTile('red', 2, 0),
        numTile('red', 2, 1),
        numTile('black', 3, 0),
        numTile('black', 3, 1),
        numTile('yellow', 4, 0),
        numTile('yellow', 4, 1),
        fakeJoker(0),
        fakeJoker(1),
        numTile('blue', 6, 0), // tekil -> okey1 ile eşleşir
        numTile('blue', 10, 0),
        numTile('black', 9, 0), // tekil -> okey2 ile eşleşir
        numTile('blue', 10, 1),
      ];

      const pairs = canPartitionIntoPairs(tiles, okeySpec);
      expect(pairs).not.toBeNull();
      expect(pairs).toHaveLength(7);
    });
  });
});
