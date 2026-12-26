import { isRealOkey, resolveTile, validateSet } from '../../core';
import {
  OkeySpec,
  ResolvedMeldSlot,
  TILE_COLORS,
  Tile,
  TileColor,
  TileNumber,
} from '../../core/types';
import { TableMeld, TablePair } from './types';

export type LayoffResult =
  | { readonly valid: true; readonly updatedSlots: readonly ResolvedMeldSlot[] }
  | { readonly valid: false; readonly reason: string };

export type TakeOkeyFromMeldResult =
  | {
      readonly valid: true;
      readonly updatedSlots: readonly ResolvedMeldSlot[];
      readonly takenOkey: Tile;
    }
  | { readonly valid: false; readonly reason: string };

export type TakeOkeyFromPairResult =
  | {
      readonly valid: true;
      readonly updatedTiles: readonly [Tile, Tile];
      readonly takenOkey: Tile;
    }
  | { readonly valid: false; readonly reason: string };

function buildExtendedRunNumbers(
  existingNumbers: readonly TileNumber[],
  leftCount: number,
  rightCount: number,
  allowWrap12131: boolean,
): { leftNumbers: TileNumber[]; rightNumbers: TileNumber[] } | null {
  const totalLen = existingNumbers.length + leftCount + rightCount;
  if (totalLen > 13) return null;

  const used = new Set<TileNumber>(existingNumbers);
  const leftNumbers: TileNumber[] = [];
  let curLeft: number = existingNumbers[0]!;

  for (let i = 0; i < leftCount; i++) {
    const prev = curLeft - 1;
    if (prev < 1) return null;
    const prevNum = prev as TileNumber;
    if (used.has(prevNum)) return null;
    used.add(prevNum);
    leftNumbers.unshift(prevNum);
    curLeft = prev;
  }

  const rightNumbers: TileNumber[] = [];
  let curRight: number = existingNumbers[existingNumbers.length - 1]!;

  for (let i = 0; i < rightCount; i++) {
    // 13-1-2 daima geçersiz; seri 1 ile bitiyorsa (12-13-1) sağdan uzatılamaz.
    if (curRight === 1) return null;
    let nextNum: TileNumber;
    if (curRight < 13) {
      nextNum = (curRight + 1) as TileNumber;
    } else {
      // curRight === 13
      if (!allowWrap12131) return null;
      nextNum = 1;
    }
    if (used.has(nextNum)) return null;
    used.add(nextNum);
    rightNumbers.push(nextNum);
    curRight = nextNum;
  }

  return { leftNumbers, rightNumbers };
}

function tryFillRunExtensionSlots(
  addedTiles: readonly Tile[],
  okeySpec: OkeySpec,
  runColor: TileColor,
  leftNumbers: readonly TileNumber[],
  rightNumbers: readonly TileNumber[],
): { leftSlots: ResolvedMeldSlot[]; rightSlots: ResolvedMeldSlot[] } | null {
  const normals = new Map<TileNumber, Tile>();
  const okeys: Tile[] = [];

  for (const tile of addedTiles) {
    const r = resolveTile(tile, okeySpec);
    if (r.isOkey) {
      okeys.push(tile);
    } else {
      if (r.color !== runColor) return null;
      if (normals.has(r.number)) return null;
      normals.set(r.number, tile);
    }
  }

  const targetSet = new Set<TileNumber>([...leftNumbers, ...rightNumbers]);
  for (const num of normals.keys()) {
    if (!targetSet.has(num)) return null;
  }

  let okeyIdx = 0;
  const mapNumberToSlot = (num: TileNumber): ResolvedMeldSlot | null => {
    const normalTile = normals.get(num);
    if (normalTile) {
      return {
        tile: normalTile,
        effectiveColor: runColor,
        effectiveNumber: num,
        isWildcard: false,
      };
    }
    const okey = okeys[okeyIdx++];
    if (!okey) return null;
    return {
      tile: okey,
      effectiveColor: runColor,
      effectiveNumber: num,
      isWildcard: true,
    };
  };

  const leftSlots: ResolvedMeldSlot[] = [];
  for (const num of leftNumbers) {
    const slot = mapNumberToSlot(num);
    if (!slot) return null;
    leftSlots.push(slot);
  }

  const rightSlots: ResolvedMeldSlot[] = [];
  for (const num of rightNumbers) {
    const slot = mapNumberToSlot(num);
    if (!slot) return null;
    rightSlots.push(slot);
  }

  if (okeyIdx !== okeys.length) return null;
  return { leftSlots, rightSlots };
}

export function tryLayoffTilesToMeld(
  meld: TableMeld,
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
  position?: 'start' | 'end',
): LayoffResult {
  if (tiles.length === 0) {
    return { valid: false, reason: 'İşlenecek en az bir taş seçilmelidir.' };
  }

  if (meld.type === 'set') {
    const combinedTiles = [...meld.slots.map((s) => s.tile), ...tiles];
    if (combinedTiles.length > 4) {
      return { valid: false, reason: 'Grup en fazla 4 taştan oluşabilir.' };
    }
    const res = validateSet(combinedTiles, okeySpec);
    if (!res.valid) {
      return { valid: false, reason: res.reason };
    }
    return { valid: true, updatedSlots: res.slots };
  }

  // Seri (run): mevcut slot atamaları korunur, sola ve/veya sağa uzatılır.
  const runColor = meld.slots[0]!.effectiveColor;
  const existingNumbers = meld.slots.map((s) => s.effectiveNumber);
  const count = tiles.length;

  const candidateSplits: [number, number][] = [];
  if (position === 'start') {
    candidateSplits.push([count, 0]);
  } else if (position === 'end') {
    candidateSplits.push([0, count]);
  } else {
    // Önce sağdan uzatma (daha yüksek sayı/puan), sonra soldan, sonra iki uçtan
    candidateSplits.push([0, count]);
    candidateSplits.push([count, 0]);
    for (let left = 1; left < count; left++) {
      candidateSplits.push([left, count - left]);
    }
  }

  for (const [leftCount, rightCount] of candidateSplits) {
    const extNums = buildExtendedRunNumbers(
      existingNumbers,
      leftCount,
      rightCount,
      allowWrap12131,
    );
    if (!extNums) continue;

    const filled = tryFillRunExtensionSlots(
      tiles,
      okeySpec,
      runColor,
      extNums.leftNumbers,
      extNums.rightNumbers,
    );
    if (!filled) continue;

    return {
      valid: true,
      updatedSlots: [...filled.leftSlots, ...meld.slots, ...filled.rightSlots],
    };
  }

  return {
    valid: false,
    reason: 'Seçilen taşlar bu seriye işlenemiyor.',
  };
}

/**
 * Karar #16c:
 * - 3'lü grupta eksik renklerden herhangi birini koymak yeterli (per geçerli kalır).
 * - 4'lü grupta kalan tek eksik renk gerekir.
 * - Seride okey yalnızca yerine geçtiği taşın aynısıyla alınır.
 */
export function tryTakeOkeyFromMeld(
  meld: TableMeld,
  tile: Tile,
  okeySpec: OkeySpec,
  slotIndex?: number,
): TakeOkeyFromMeldResult {
  const resolved = resolveTile(tile, okeySpec);
  if (resolved.isOkey) {
    return {
      valid: false,
      reason: 'Gerçek okey ile perdeki okey değiştirilemez.',
    };
  }

  if (meld.type === 'run') {
    let targetIdx = -1;
    if (slotIndex !== undefined) {
      const slot = meld.slots[slotIndex];
      if (
        slot &&
        slot.isWildcard &&
        slot.effectiveColor === resolved.color &&
        slot.effectiveNumber === resolved.number
      ) {
        targetIdx = slotIndex;
      }
    } else {
      targetIdx = meld.slots.findIndex(
        (s) =>
          s.isWildcard &&
          s.effectiveColor === resolved.color &&
          s.effectiveNumber === resolved.number,
      );
    }

    if (targetIdx === -1) {
      return {
        valid: false,
        reason: 'Bu taş serideki okeyin yerine geçmiyor.',
      };
    }

    const takenOkey = meld.slots[targetIdx]!.tile;
    const updatedSlots = meld.slots.map((s, idx) =>
      idx === targetIdx
        ? {
            tile,
            effectiveColor: resolved.color,
            effectiveNumber: resolved.number,
            isWildcard: false,
          }
        : s,
    );

    return { valid: true, updatedSlots, takenOkey };
  }

  // Grup (set)
  const targetNumber = meld.slots[0]!.effectiveNumber;
  if (resolved.number !== targetNumber) {
    return {
      valid: false,
      reason: 'Taşın sayısı gruptaki sayıyla eşleşmiyor.',
    };
  }

  const fixedColors = new Set<TileColor>();
  for (const s of meld.slots) {
    if (!s.isWildcard) {
      fixedColors.add(s.effectiveColor);
    }
  }

  if (fixedColors.has(resolved.color)) {
    return {
      valid: false,
      reason: 'Bu renk grupta zaten mevcut.',
    };
  }

  let targetIdx = -1;
  if (slotIndex !== undefined) {
    const slot = meld.slots[slotIndex];
    if (slot && slot.isWildcard) {
      targetIdx = slotIndex;
    }
  } else {
    targetIdx = meld.slots.findIndex((s) => s.isWildcard);
  }

  if (targetIdx === -1) {
    return {
      valid: false,
      reason: 'Bu grupta alınabilecek okey yok.',
    };
  }

  const takenOkey = meld.slots[targetIdx]!.tile;
  fixedColors.add(resolved.color);
  const remainingFreeColors = TILE_COLORS.filter((c) => !fixedColors.has(c));
  let freeIdx = 0;

  const updatedSlots: ResolvedMeldSlot[] = meld.slots.map((s, idx) => {
    if (idx === targetIdx) {
      return {
        tile,
        effectiveColor: resolved.color,
        effectiveNumber: targetNumber,
        isWildcard: false,
      };
    }
    if (s.isWildcard) {
      return {
        tile: s.tile,
        effectiveColor: remainingFreeColors[freeIdx++]!,
        effectiveNumber: targetNumber,
        isWildcard: true,
      };
    }
    return s;
  });

  // Son güvenlik doğrulaması: okey alındıktan sonra per geçerli kalmalı.
  const check = validateSet(
    updatedSlots.map((s) => s.tile),
    okeySpec,
  );
  if (!check.valid) {
    return { valid: false, reason: check.reason };
  }

  return { valid: true, updatedSlots, takenOkey };
}

/**
 * Karar #16c: Çiftten okey yalnızca yerine geçtiği taşın aynısıyla alınır.
 */
export function tryTakeOkeyFromPair(
  pair: TablePair,
  tile: Tile,
  okeySpec: OkeySpec,
): TakeOkeyFromPairResult {
  const resolved = resolveTile(tile, okeySpec);
  if (resolved.isOkey) {
    return {
      valid: false,
      reason: 'Gerçek okey ile çiftteki okey değiştirilemez.',
    };
  }

  const r0 = resolveTile(pair.tiles[0], okeySpec);
  const r1 = resolveTile(pair.tiles[1], okeySpec);

  if (r0.isOkey && r1.isOkey) {
    return {
      valid: false,
      reason: 'İki okeyden oluşan çiftten tek taşla okey alınamaz.',
    };
  }
  if (!r0.isOkey && !r1.isOkey) {
    return {
      valid: false,
      reason: 'Bu çiftte alınabilecek okey yok.',
    };
  }

  const normal = r0.isOkey ? (r1 as Extract<typeof r1, { isOkey: false }>) : r0;
  if (resolved.color !== normal.color || resolved.number !== normal.number) {
    return {
      valid: false,
      reason: 'Bu taş çiftteki okeyin yerine geçmiyor.',
    };
  }

  if (r0.isOkey) {
    return {
      valid: true,
      updatedTiles: [tile, pair.tiles[1]],
      takenOkey: pair.tiles[0],
    };
  }
  return {
    valid: true,
    updatedTiles: [pair.tiles[0], tile],
    takenOkey: pair.tiles[1],
  };
}

/**
 * Karar #10: Taş masadaki herhangi bir pere işlenebiliyor veya
 * masadaki per/çiftten okey alabiliyorsa işlek taş sayılır.
 * (Gerçek okey atışı ayrı olarak discard_okey cezası olarak değerlendirilir.)
 */
export function isTileIslekOnTable(
  tile: Tile,
  tableMelds: readonly TableMeld[],
  tablePairs: readonly TablePair[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
): boolean {
  if (isRealOkey(tile, okeySpec)) return false;

  for (const meld of tableMelds) {
    if (
      tryLayoffTilesToMeld(meld, [tile], okeySpec, allowWrap12131).valid ||
      tryTakeOkeyFromMeld(meld, tile, okeySpec).valid
    ) {
      return true;
    }
  }

  for (const pair of tablePairs) {
    if (tryTakeOkeyFromPair(pair, tile, okeySpec).valid) {
      return true;
    }
  }

  return false;
}
