import { resolveTile, validateMeld, validatePair } from '../core';
import { MeldType, OkeySpec, ResolvedMeldSlot, Tile } from '../core/types';

export const RACK_ROWS = 2;
export const RACK_COLS = 15;
export const RACK_SLOT_COUNT = RACK_ROWS * RACK_COLS;

export type RackSlots = (number | null)[];

export interface RackBlock {
  readonly id: string;
  readonly row: 0 | 1;
  readonly startCol: number;
  readonly endCol: number;
  readonly tileIds: readonly number[];
}

export interface ScannedRackMeld {
  readonly id: string;
  readonly row: 0 | 1;
  readonly startCol: number;
  readonly endCol: number;
  readonly tileIds: readonly number[];
  readonly type: MeldType;
  readonly points: number;
  readonly slots: readonly ResolvedMeldSlot[];
}

export interface ScannedRackPair {
  readonly id: string;
  readonly row: 0 | 1;
  readonly startCol: number;
  readonly tileIds: readonly [number, number];
}

export function createEmptyRackSlots(): RackSlots {
  return Array.from({ length: RACK_SLOT_COUNT }, () => null);
}

export function cloneRackSlots(slots: readonly (number | null)[]): RackSlots {
  return [...slots];
}

/**
 * Eldeki taş kümesi değiştiğinde mevcut dizilimi bozmadan senkronize eder:
 * - Artık elde olmayan taşların yuvalarını boşaltır.
 * - Yeni gelen taşları ilk uygun boş yuvaya yerleştirir.
 */
export function syncRackSlotsWithHand(
  currentSlots: readonly (number | null)[],
  handTiles: readonly Tile[],
): RackSlots {
  const handIdSet = new Set<number>(handTiles.map((t) => t.id));
  const nextSlots: RackSlots = Array.from({ length: RACK_SLOT_COUNT }, (_, i) => {
    const id = currentSlots[i] ?? null;
    return id !== null && handIdSet.has(id) ? id : null;
  });

  const placedIds = new Set<number>();
  for (const id of nextSlots) {
    if (id !== null) placedIds.add(id);
  }

  const missingIds = handTiles
    .map((t) => t.id)
    .filter((id) => !placedIds.has(id));

  let cursor = 0;
  for (const id of missingIds) {
    while (cursor < RACK_SLOT_COUNT && nextSlots[cursor] !== null) {
      cursor++;
    }
    if (cursor < RACK_SLOT_COUNT) {
      nextSlots[cursor] = id;
      cursor++;
    }
  }

  return nextSlots;
}

/**
 * Tek taşı hedef yuvaya taşır; hedef doluysa yer değiştirir.
 */
export function moveTileOnRack(
  slots: readonly (number | null)[],
  fromIndex: number,
  toIndex: number,
): RackSlots {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    fromIndex >= RACK_SLOT_COUNT ||
    toIndex < 0 ||
    toIndex >= RACK_SLOT_COUNT
  ) {
    return cloneRackSlots(slots);
  }

  const tileId = slots[fromIndex];
  if (tileId === null || tileId === undefined) {
    return cloneRackSlots(slots);
  }

  const next = cloneRackSlots(slots);
  const targetTile = next[toIndex] ?? null;

  next[toIndex] = tileId;
  next[fromIndex] = targetTile;
  return next;
}

/**
 * Istakadaki bitişik taş bloklarını satır bazında çıkarır (üst sıra sonu ile
 * alt sıra başı bitişik sayılmaz). Hiçbir geçerlilik veya puan hesabı yapmaz.
 */
export function extractRackBlocks(
  slots: readonly (number | null)[],
): RackBlock[] {
  const blocks: RackBlock[] = [];

  for (let row = 0 as 0 | 1; row < RACK_ROWS; row = (row + 1) as 0 | 1) {
    const rowOffset = row * RACK_COLS;
    let col = 0;

    while (col < RACK_COLS) {
      if ((slots[rowOffset + col] ?? null) === null) {
        col++;
        continue;
      }

      const startCol = col;
      const tileIds: number[] = [];
      while (col < RACK_COLS) {
        const cur = slots[rowOffset + col] ?? null;
        if (cur === null) break;
        tileIds.push(cur);
        col++;
      }

      blocks.push({
        id: `b-r${row}-c${startCol}-${col - 1}`,
        row,
        startCol,
        endCol: col - 1,
        tileIds,
      });
    }
  }

  return blocks;
}

interface RowBlockItem {
  readonly preferredCol: number;
  readonly tileIds: readonly number[];
  readonly isNew: boolean;
}

function packRowWithBlocks(
  items: readonly RowBlockItem[],
  minGap: number,
): (number | null)[] | null {
  if (items.length === 0) {
    return Array.from({ length: RACK_COLS }, () => null);
  }

  const totalTiles = items.reduce((sum, b) => sum + b.tileIds.length, 0);
  const totalGaps = Math.max(0, items.length - 1) * minGap;
  if (totalTiles + totalGaps > RACK_COLS) {
    return null;
  }

  // Sol -> sağ preferredCol sırasıyla konumlandır, çakışmaları sağa it
  const starts: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    let start = Math.max(0, Math.min(RACK_COLS - item.tileIds.length, item.preferredCol));
    if (i > 0) {
      const prev = items[i - 1]!;
      const minStart = starts[i - 1]! + prev.tileIds.length + minGap;
      if (start < minStart) start = minStart;
    }
    starts.push(start);
  }

  // Son blok sağdan taştıysa tüm blokları sola sıkıştır (blokları bölmeden)
  const lastIdx = items.length - 1;
  const lastEnd = starts[lastIdx]! + items[lastIdx]!.tileIds.length;
  if (lastEnd > RACK_COLS) {
    starts[lastIdx] = RACK_COLS - items[lastIdx]!.tileIds.length;
    for (let i = lastIdx - 1; i >= 0; i--) {
      const maxStart = starts[i + 1]! - minGap - items[i]!.tileIds.length;
      if (starts[i]! > maxStart) {
        starts[i] = maxStart;
      }
    }
  }

  if (starts[0]! < 0) return null;

  const rowArr: (number | null)[] = Array.from({ length: RACK_COLS }, () => null);
  for (let i = 0; i < items.length; i++) {
    const start = starts[i]!;
    const ids = items[i]!.tileIds;
    for (let k = 0; k < ids.length; k++) {
      rowArr[start + k] = ids[k]!;
    }
  }
  return rowArr;
}

function findBestEmptySpanInRow(
  rowArr: readonly (number | null)[],
  length: number,
  preferredCol: number,
): number | null {
  let bestStart: number | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let start = 0; start + length <= RACK_COLS; start++) {
    let allEmpty = true;
    for (let k = 0; k < length; k++) {
      if (rowArr[start + k] !== null) {
        allEmpty = false;
        break;
      }
    }
    if (!allEmpty) continue;

    // Komşu bloklarla en az 1 boş yuva bırakan konumları kuvvetle tercih et
    const leftTouches = start > 0 && rowArr[start - 1] !== null;
    const rightTouches =
      start + length < RACK_COLS && rowArr[start + length] !== null;
    const touchPenalty = (leftTouches ? 100 : 0) + (rightTouches ? 100 : 0);
    const dist = Math.abs(start - preferredCol);
    const score = touchPenalty + dist;

    if (score < bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }

  return bestStart;
}

function slideRowBlocksToFit(
  rowArr: readonly (number | null)[],
  newTileIds: readonly number[],
  preferredCol: number,
): (number | null)[] | null {
  // Satırdaki mevcut blokları sırasıyla çıkar (bölmeden)
  const existing: RowBlockItem[] = [];
  let col = 0;
  while (col < RACK_COLS) {
    if (rowArr[col] === null) {
      col++;
      continue;
    }
    const startCol = col;
    const ids: number[] = [];
    while (col < RACK_COLS && rowArr[col] !== null) {
      ids.push(rowArr[col]!);
      col++;
    }
    existing.push({ preferredCol: startCol, tileIds: ids, isNew: false });
  }

  const newItem: RowBlockItem = {
    preferredCol,
    tileIds: newTileIds,
    isNew: true,
  };

  const withNew = [...existing, newItem].sort((a, b) => {
    if (a.preferredCol !== b.preferredCol) return a.preferredCol - b.preferredCol;
    if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
    return 0;
  });

  // Önce bloklar arası 1 boşluk koruyarak, sığmazsa boşluksuz (blokları bölmeden) kaydır
  return packRowWithBlocks(withNew, 1) ?? packRowWithBlocks(withNew, 0);
}

/**
 * Tek "Diz" düğmesi mantığı:
 * - Oyuncunun sırayla dokunduğu taşları (orderedTileIds) tam seçtiği sırayla
 *   yan yana tek bir blok yapar.
 * - Mümkün olduğunca diğer hiçbir taşın yerini değiştirmez: önce mevcut boş
 *   alana yerleştirir, yer yoksa yalnızca tek satırdaki blokları bölmeden kaydırır.
 * - Per aramaz, önermez, sıralamayı değiştirmez.
 */
export function groupTilesBySelectionOrder(
  slots: readonly (number | null)[],
  orderedTileIds: readonly number[],
): RackSlots {
  const uniqueOrder: number[] = [];
  const selectedSet = new Set<number>();

  for (const id of orderedTileIds) {
    if (!selectedSet.has(id) && slots.includes(id)) {
      selectedSet.add(id);
      uniqueOrder.push(id);
    }
  }

  if (uniqueOrder.length < 2) {
    return cloneRackSlots(slots);
  }

  const firstIdx = slots.indexOf(uniqueOrder[0]!);
  const anchorRow = (firstIdx >= RACK_COLS ? 1 : 0) as 0 | 1;
  const anchorCol = firstIdx % RACK_COLS;
  const otherRow = (anchorRow === 0 ? 1 : 0) as 0 | 1;

  // Yalnızca seçilen taşları eski yuvalarından çıkar; diğer tüm taşlar yerlerinde kalır!
  const stripped = slots.map((id) =>
    id !== null && selectedSet.has(id) ? null : id,
  );
  const rows: [(number | null)[], (number | null)[]] = [
    stripped.slice(0, RACK_COLS),
    stripped.slice(RACK_COLS, RACK_SLOT_COUNT),
  ];

  if (uniqueOrder.length <= RACK_COLS) {
    // 1) Hedef satırda hiçbir başka taşı kıpırdatmadan sığacak boş aralık var mı?
    const directAnchor = findBestEmptySpanInRow(
      rows[anchorRow],
      uniqueOrder.length,
      anchorCol,
    );
    if (directAnchor !== null) {
      const targetRow = [...rows[anchorRow]];
      for (let k = 0; k < uniqueOrder.length; k++) {
        targetRow[directAnchor + k] = uniqueOrder[k]!;
      }
      return anchorRow === 0
        ? [...targetRow, ...rows[1]]
        : [...rows[0], ...targetRow];
    }

    // 2) Diğer satırda hiçbir başka taşı kıpırdatmadan sığacak boş aralık var mı?
    const directOther = findBestEmptySpanInRow(
      rows[otherRow],
      uniqueOrder.length,
      anchorCol,
    );
    if (directOther !== null) {
      const targetRow = [...rows[otherRow]];
      for (let k = 0; k < uniqueOrder.length; k++) {
        targetRow[directOther + k] = uniqueOrder[k]!;
      }
      return otherRow === 0
        ? [...targetRow, ...rows[1]]
        : [...rows[0], ...targetRow];
    }

    // 3) Yalnızca hedef satırdaki blokları bölmeden kaydır (diğer satıra hiç dokunma!)
    const slidAnchor = slideRowBlocksToFit(
      rows[anchorRow],
      uniqueOrder,
      anchorCol,
    );
    if (slidAnchor) {
      return anchorRow === 0
        ? [...slidAnchor, ...rows[1]]
        : [...rows[0], ...slidAnchor];
    }

    // 4) Yalnızca diğer satırdaki blokları bölmeden kaydır (hedef satıra hiç dokunma!)
    const slidOther = slideRowBlocksToFit(
      rows[otherRow],
      uniqueOrder,
      0,
    );
    if (slidOther) {
      return otherRow === 0
        ? [...slidOther, ...rows[1]]
        : [...rows[0], ...slidOther];
    }

    // 5) Nadir durum (ör. 10+ taşlık blok): iki satır arasında blokları bölmeden dengele
    const remainingBlocks = extractRackBlocks(stripped);
    const allBlocks: RowBlockItem[] = [
      { preferredCol: anchorCol, tileIds: uniqueOrder, isNew: true },
      ...remainingBlocks.map((b) => ({
        preferredCol: b.startCol,
        tileIds: b.tileIds,
        isNew: false,
      })),
    ];

    for (const minGap of [1, 0] as const) {
      const r0: RowBlockItem[] = [];
      const r1: RowBlockItem[] = [];
      const rowCost = (list: RowBlockItem[], nextLen: number) =>
        list.reduce((s, b) => s + b.tileIds.length, 0) +
        nextLen +
        list.length * minGap;

      let ok = true;
      for (const blk of allBlocks) {
        const c0 = rowCost(r0, blk.tileIds.length);
        const c1 = rowCost(r1, blk.tileIds.length);
        if (c0 <= RACK_COLS && (c0 <= c1 || c1 > RACK_COLS)) {
          r0.push({ ...blk, preferredCol: c0 - blk.tileIds.length });
        } else if (c1 <= RACK_COLS) {
          r1.push({ ...blk, preferredCol: c1 - blk.tileIds.length });
        } else {
          ok = false;
          break;
        }
      }

      if (ok) {
        const p0 = packRowWithBlocks(r0, minGap);
        const p1 = packRowWithBlocks(r1, minGap);
        if (p0 && p1) {
          return [...p0, ...p1];
        }
      }
    }
  }

  // Son çare (16+ taş tek seferde seçildiyse)
  const fallback = createEmptyRackSlots();
  let idx = 0;
  for (const id of uniqueOrder) {
    if (idx < RACK_SLOT_COUNT) fallback[idx++] = id;
  }
  const remainingBlocks = extractRackBlocks(stripped);
  for (const b of remainingBlocks) {
    if (idx > 0 && idx % RACK_COLS !== 0 && idx < RACK_SLOT_COUNT) idx++;
    for (const id of b.tileIds) {
      while (idx < RACK_SLOT_COUNT && fallback[idx] !== null) idx++;
      if (idx < RACK_SLOT_COUNT) fallback[idx++] = id;
    }
  }
  return fallback;
}

/**
 * "Aç" penceresi için ıstakadaki her sırayı soldan sağa okur ve geçerli perleri algılar:
 * - Perler arasında boşluk gerekmez.
 * - Taşların sırası asla değiştirilmez, yan yana olmayan taşlardan per önerilmez.
 * - Boş yuva peri böler, üst ve alt sıra birbirine bağlanmaz.
 * - Birden fazla ayırma mümkünse en çok taşı kullanan, eşitse puanı en yüksek olan seçilir.
 */
export function scanRackMeldsInOrder(
  slots: readonly (number | null)[],
  tilesById: ReadonlyMap<number, Tile>,
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
): ScannedRackMeld[] {
  const blocks = extractRackBlocks(slots);
  const allMelds: ScannedRackMeld[] = [];

  interface DpState {
    readonly tilesUsed: number;
    readonly points: number;
    readonly melds: readonly ScannedRackMeld[];
  }

  for (const block of blocks) {
    const segTiles: Tile[] = [];
    for (const id of block.tileIds) {
      const t = tilesById.get(id);
      if (t) segTiles.push(t);
    }
    const len = segTiles.length;
    if (len < 3) continue;

    const dp: DpState[] = new Array(len + 1);
    dp[len] = { tilesUsed: 0, points: 0, melds: [] };

    for (let i = len - 1; i >= 0; i--) {
      // Seçenek A: i. taşı fazlalık olarak atla
      let best: DpState = dp[i + 1]!;

      // Seçenek B: i..j aralığını geçerli bitişik per olarak al (en az 3 taş)
      for (let j = i + 2; j < len; j++) {
        const slice = segTiles.slice(i, j + 1);
        const val = validateMeld(slice, okeySpec, {
          allowWrap12131,
          ordered: true,
        });
        if (!val.valid) continue;

        const rest = dp[j + 1]!;
        const candTilesUsed = slice.length + rest.tilesUsed;
        const candPoints = val.points + rest.points;

        const isBetter =
          candTilesUsed > best.tilesUsed ||
          (candTilesUsed === best.tilesUsed && candPoints > best.points);

        if (isBetter) {
          const meld: ScannedRackMeld = {
            id: `m-r${block.row}-c${block.startCol + i}-${block.startCol + j}`,
            row: block.row,
            startCol: block.startCol + i,
            endCol: block.startCol + j,
            tileIds: slice.map((t) => t.id),
            type: val.type,
            points: val.points,
            slots: val.slots,
          };
          best = {
            tilesUsed: candTilesUsed,
            points: candPoints,
            melds: [meld, ...rest.melds],
          };
        }
      }

      dp[i] = best;
    }

    allMelds.push(...dp[0]!.melds);
  }

  return allMelds;
}

/**
 * "Aç" penceresi (Çift aç) için ıstakadaki her sırayı soldan sağa okur:
 * - Çiftler arasında boşluk gerekmez (boşluksuz 11 çift algılanır).
 * - Taş sırası değiştirilmez, boş yuva böler, üst ve alt sıra bağlanmaz.
 * - Birden fazla ayırma mümkünse en çok çifti (en çok taşı), eşitse yüksek değerliyi seçer.
 */
export function scanRackPairsInOrder(
  slots: readonly (number | null)[],
  tilesById: ReadonlyMap<number, Tile>,
  okeySpec: OkeySpec,
): ScannedRackPair[] {
  const blocks = extractRackBlocks(slots);
  const allPairs: ScannedRackPair[] = [];

  interface PairDpState {
    readonly pairCount: number;
    readonly valueSum: number;
    readonly pairs: readonly ScannedRackPair[];
  }

  const pairScore = (a: Tile, b: Tile): number => {
    const rA = resolveTile(a, okeySpec);
    const rB = resolveTile(b, okeySpec);
    const vA = rA.isOkey ? 14 : rA.number;
    const vB = rB.isOkey ? 14 : rB.number;
    return vA + vB;
  };

  for (const block of blocks) {
    const segTiles: Tile[] = [];
    for (const id of block.tileIds) {
      const t = tilesById.get(id);
      if (t) segTiles.push(t);
    }
    const len = segTiles.length;
    if (len < 2) continue;

    const dp: PairDpState[] = new Array(len + 1);
    dp[len] = { pairCount: 0, valueSum: 0, pairs: [] };

    for (let i = len - 1; i >= 0; i--) {
      let best: PairDpState = dp[i + 1]!;

      if (i + 1 < len) {
        const tA = segTiles[i]!;
        const tB = segTiles[i + 1]!;
        if (validatePair(tA, tB, okeySpec)) {
          const rest = dp[i + 2]!;
          const candCount = 1 + rest.pairCount;
          const candValue = pairScore(tA, tB) + rest.valueSum;

          if (
            candCount > best.pairCount ||
            (candCount === best.pairCount && candValue > best.valueSum)
          ) {
            const pair: ScannedRackPair = {
              id: `p-r${block.row}-c${block.startCol + i}`,
              row: block.row,
              startCol: block.startCol + i,
              tileIds: [tA.id, tB.id],
            };
            best = {
              pairCount: candCount,
              valueSum: candValue,
              pairs: [pair, ...rest.pairs],
            };
          }
        }
      }

      dp[i] = best;
    }

    allPairs.push(...dp[0]!.pairs);
  }

  return allPairs;
}
