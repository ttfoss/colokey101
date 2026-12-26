import { resolveTile } from './tiles';
import {
  MeldValidationResult,
  OkeySpec,
  ResolvedMeldSlot,
  TILE_COLORS,
  Tile,
  TileColor,
  TileNumber,
} from './types';

export interface MeldOptions {
  readonly allowWrap12131: boolean;
  readonly ordered?: boolean;
}

export function validateSet(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
): MeldValidationResult {
  if (tiles.length < 3 || tiles.length > 4) {
    return { valid: false, reason: 'Grup 3 veya 4 taştan oluşmalıdır.' };
  }

  const resolved = tiles.map((t) => resolveTile(t, okeySpec));
  const okeys = resolved.filter((r) => r.isOkey);
  const normals = resolved.filter(
    (r): r is Extract<typeof r, { isOkey: false }> => !r.isOkey,
  );

  if (normals.length === 0) {
    return { valid: false, reason: 'Grupta en az bir normal taş olmalıdır.' };
  }

  const targetNumber = normals[0]!.number;
  const usedColors = new Set<TileColor>();

  for (const n of normals) {
    if (n.number !== targetNumber) {
      return { valid: false, reason: 'Gruptaki taşların sayıları aynı olmalıdır.' };
    }
    if (usedColors.has(n.color)) {
      return { valid: false, reason: 'Grupta aynı renkten birden fazla taş olamaz.' };
    }
    usedColors.add(n.color);
  }

  const freeColors = TILE_COLORS.filter((c) => !usedColors.has(c));
  if (okeys.length > freeColors.length) {
    return { valid: false, reason: 'Grup için yeterli boş renk yok.' };
  }

  let freeColorIdx = 0;
  const slots: ResolvedMeldSlot[] = resolved.map((r) => {
    if (r.isOkey) {
      const assignedColor = freeColors[freeColorIdx++]!;
      return {
        tile: r.tile,
        effectiveColor: assignedColor,
        effectiveNumber: targetNumber,
        isWildcard: true,
      };
    }
    return {
      tile: r.tile,
      effectiveColor: r.color,
      effectiveNumber: r.number,
      isWildcard: false,
    };
  });

  return {
    valid: true,
    type: 'set',
    points: targetNumber * tiles.length,
    slots,
  };
}

const runSequenceCache = new Map<string, readonly (readonly TileNumber[])[]>();

function generateCandidateRunSequences(
  length: number,
  allowWrap12131: boolean,
): readonly (readonly TileNumber[])[] {
  if (length < 3 || length > 13) return [];
  const key = `${length}:${allowWrap12131 ? 1 : 0}`;
  const cached = runSequenceCache.get(key);
  if (cached) return cached;

  const sequences: TileNumber[][] = [];

  // Standart doğrusal seriler: start .. start + length - 1
  for (let start = 1; start + length - 1 <= 13; start++) {
    const seq: TileNumber[] = [];
    for (let k = 0; k < length; k++) {
      seq.push((start + k) as TileNumber);
    }
    sequences.push(seq);
  }

  // 12-13-1 döngüsel serileri (1 yalnızca 13'ten sonra sonda olabilir; 13-1-2 daima geçersiz)
  if (allowWrap12131) {
    const start = 14 - (length - 1);
    if (start >= 2 && start <= 12) {
      const seq: TileNumber[] = [];
      for (let n = start; n <= 13; n++) {
        seq.push(n as TileNumber);
      }
      seq.push(1);
      sequences.push(seq);
    }
  }

  runSequenceCache.set(key, sequences);
  return sequences;
}

function matchOrderedRun(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  color: TileColor,
  seq: readonly TileNumber[],
): ResolvedMeldSlot[] | null {
  const slots: ResolvedMeldSlot[] = [];
  for (let i = 0; i < tiles.length; i++) {
    const r = resolveTile(tiles[i]!, okeySpec);
    const expectedNum = seq[i]!;
    if (r.isOkey) {
      slots.push({
        tile: r.tile,
        effectiveColor: color,
        effectiveNumber: expectedNum,
        isWildcard: true,
      });
    } else if (r.number === expectedNum) {
      slots.push({
        tile: r.tile,
        effectiveColor: color,
        effectiveNumber: expectedNum,
        isWildcard: false,
      });
    } else {
      return null;
    }
  }
  return slots;
}

function matchUnorderedRun(
  normals: readonly Extract<ReturnType<typeof resolveTile>, { isOkey: false }>[],
  okeys: readonly Extract<ReturnType<typeof resolveTile>, { isOkey: true }>[],
  color: TileColor,
  seq: readonly TileNumber[],
): ResolvedMeldSlot[] | null {
  const normalByNumber = new Map<TileNumber, Tile>();
  for (const n of normals) {
    normalByNumber.set(n.number, n.tile);
  }

  const seqSet = new Set<TileNumber>(seq);
  for (const n of normals) {
    if (!seqSet.has(n.number)) return null;
  }

  let okeyIdx = 0;
  const slots: ResolvedMeldSlot[] = [];
  for (const num of seq) {
    const normalTile = normalByNumber.get(num);
    if (normalTile) {
      slots.push({
        tile: normalTile,
        effectiveColor: color,
        effectiveNumber: num,
        isWildcard: false,
      });
    } else {
      const okey = okeys[okeyIdx++];
      if (!okey) return null;
      slots.push({
        tile: okey.tile,
        effectiveColor: color,
        effectiveNumber: num,
        isWildcard: true,
      });
    }
  }

  return okeyIdx === okeys.length ? slots : null;
}

export function validateRun(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  options: MeldOptions,
): MeldValidationResult {
  if (tiles.length < 3 || tiles.length > 13) {
    return { valid: false, reason: 'Seri 3 ile 13 taş arasında olmalıdır.' };
  }

  const resolved = tiles.map((t) => resolveTile(t, okeySpec));
  const okeys = resolved.filter(
    (r): r is Extract<typeof r, { isOkey: true }> => r.isOkey,
  );
  const normals = resolved.filter(
    (r): r is Extract<typeof r, { isOkey: false }> => !r.isOkey,
  );

  if (normals.length === 0) {
    return { valid: false, reason: 'Seride en az bir normal taş olmalıdır.' };
  }

  const targetColor = normals[0]!.color;
  const seenNumbers = new Set<TileNumber>();

  for (const n of normals) {
    if (n.color !== targetColor) {
      return { valid: false, reason: 'Serideki taşların rengi aynı olmalıdır.' };
    }
    if (seenNumbers.has(n.number)) {
      return { valid: false, reason: 'Seride aynı sayıdan birden fazla taş olamaz.' };
    }
    seenNumbers.add(n.number);
  }

  const candidates = generateCandidateRunSequences(
    tiles.length,
    options.allowWrap12131,
  );

  let bestSlots: ResolvedMeldSlot[] | null = null;
  let bestPoints = -1;

  for (const seq of candidates) {
    const slots = options.ordered
      ? matchOrderedRun(tiles, okeySpec, targetColor, seq)
      : matchUnorderedRun(normals, okeys, targetColor, seq);
    if (!slots) continue;

    const points = slots.reduce((sum, s) => sum + s.effectiveNumber, 0);
    if (points > bestPoints) {
      bestPoints = points;
      bestSlots = slots;
    }
  }

  if (!bestSlots) {
    return { valid: false, reason: 'Taşlar geçerli bir seri oluşturmuyor.' };
  }

  return {
    valid: true,
    type: 'run',
    points: bestPoints,
    slots: bestSlots,
  };
}

export function validateMeld(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  options: MeldOptions,
): MeldValidationResult {
  const runResult = validateRun(tiles, okeySpec, options);
  const setResult = validateSet(tiles, okeySpec);

  if (runResult.valid && setResult.valid) {
    return runResult.points >= setResult.points ? runResult : setResult;
  }
  if (runResult.valid) return runResult;
  if (setResult.valid) return setResult;

  return { valid: false, reason: 'Geçerli bir seri veya grup değil.' };
}

/**
 * Karar #3: Çift = aynı renk + aynı sayı. Taş + Okey ve Okey + Okey de çift sayılır.
 */
export function validatePair(
  a: Tile,
  b: Tile,
  okeySpec: OkeySpec,
): boolean {
  if (a.id === b.id) return false;
  const rA = resolveTile(a, okeySpec);
  const rB = resolveTile(b, okeySpec);

  if (rA.isOkey || rB.isOkey) return true;
  return rA.color === rB.color && rA.number === rB.number;
}

/**
 * Verilen taş kümesinin tamamının çiftlere bölünüp bölünemediğini kontrol eder.
 * (Düz Okey'de 14 taş = 7 çift, 101'de çift kontrolü için kullanılır.)
 */
export function canPartitionIntoPairs(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
): [Tile, Tile][] | null {
  if (tiles.length === 0 || tiles.length % 2 !== 0) return null;

  const okeys: Tile[] = [];
  const buckets = new Map<string, Tile[]>();

  for (const tile of tiles) {
    const r = resolveTile(tile, okeySpec);
    if (r.isOkey) {
      okeys.push(tile);
    } else {
      const key = `${r.color}:${r.number}`;
      const list = buckets.get(key);
      if (list) list.push(tile);
      else buckets.set(key, [tile]);
    }
  }

  const pairs: [Tile, Tile][] = [];
  const singletons: Tile[] = [];

  for (const list of buckets.values()) {
    let i = 0;
    while (i + 1 < list.length) {
      pairs.push([list[i]!, list[i + 1]!]);
      i += 2;
    }
    if (i < list.length) {
      singletons.push(list[i]!);
    }
  }

  if (singletons.length > okeys.length) return null;
  const remainingOkeys = okeys.length - singletons.length;
  if (remainingOkeys % 2 !== 0) return null;

  let okeyIdx = 0;
  for (const single of singletons) {
    pairs.push([single, okeys[okeyIdx++]!]);
  }
  while (okeyIdx + 1 < okeys.length) {
    pairs.push([okeys[okeyIdx]!, okeys[okeyIdx + 1]!]);
    okeyIdx += 2;
  }

  return pairs;
}

/**
 * Verilen taş kümesinin tamamının geçerli seri ve gruplara bölünüp
 * bölünemediğini kesin (backtracking + memoization) olarak çözer.
 */
export function canPartitionIntoMelds(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  options: { readonly allowWrap12131: boolean },
): Tile[][] | null {
  if (tiles.length < 3) return null;

  const n = tiles.length;
  const resolved = tiles.map((t) => resolveTile(t, okeySpec));
  const failedMasks = new Set<number>();

  // Bitmask en fazla 30 taş için güvenlidir (Düz Okey: 14, 101: 21)
  if (n > 30) {
    throw new Error('canPartitionIntoMelds en fazla 30 taş destekler.');
  }

  const fullMask = (1 << n) - 1;

  function findCandidateMeldsContaining(
    anchorIdx: number,
    remainingMask: number,
  ): number[] {
    const anchor = resolved[anchorIdx]!;
    if (anchor.isOkey) return [];

    const okeyIndices: number[] = [];
    const sameNumberByColor = new Map<TileColor, number>();
    const sameColorByNumber = new Map<TileNumber, number>();

    for (let i = 0; i < n; i++) {
      if ((remainingMask & (1 << i)) === 0) continue;
      if (i === anchorIdx) continue;
      const r = resolved[i]!;
      if (r.isOkey) {
        okeyIndices.push(i);
      } else {
        if (r.number === anchor.number && r.color !== anchor.color) {
          if (!sameNumberByColor.has(r.color)) {
            sameNumberByColor.set(r.color, i);
          }
        }
        if (r.color === anchor.color && r.number !== anchor.number) {
          if (!sameColorByNumber.has(r.number)) {
            sameColorByNumber.set(r.number, i);
          }
        }
      }
    }

    const candidateMasks = new Set<number>();
    const anchorBit = 1 << anchorIdx;

    // 1) Grup (Set) adayları: boyut 3 veya 4
    const otherColorIndices = Array.from(sameNumberByColor.values());
    const maxNormalPick = Math.min(3, otherColorIndices.length);

    function pickColorCombinations(
      startPos: number,
      targetNormalCount: number,
      currentMask: number,
      pickedCount: number,
    ): void {
      if (pickedCount === targetNormalCount) {
        const totalNormals = 1 + pickedCount;
        for (const setSize of [3, 4]) {
          const neededOkeys = setSize - totalNormals;
          if (neededOkeys >= 0 && neededOkeys <= okeyIndices.length) {
            let mask = currentMask;
            for (let k = 0; k < neededOkeys; k++) {
              mask |= 1 << okeyIndices[k]!;
            }
            candidateMasks.add(mask);
          }
        }
        return;
      }
      for (let idx = startPos; idx < otherColorIndices.length; idx++) {
        pickColorCombinations(
          idx + 1,
          targetNormalCount,
          currentMask | (1 << otherColorIndices[idx]!),
          pickedCount + 1,
        );
      }
    }

    for (let count = 0; count <= maxNormalPick; count++) {
      pickColorCombinations(0, count, anchorBit, 0);
    }

    // 2) Seri (Run) adayları: anchor.number'ı içeren tüm geçerli diziler
    for (let len = 3; len <= 13; len++) {
      const sequences = generateCandidateRunSequences(
        len,
        options.allowWrap12131,
      );
      for (const seq of sequences) {
        if (!seq.includes(anchor.number)) continue;

        let mask = anchorBit;
        let neededOkeys = 0;
        let possible = true;

        for (const num of seq) {
          if (num === anchor.number) continue;
          const idx = sameColorByNumber.get(num);
          if (idx !== undefined) {
            mask |= 1 << idx;
          } else {
            neededOkeys++;
            if (neededOkeys > okeyIndices.length) {
              possible = false;
              break;
            }
          }
        }

        if (possible) {
          for (let k = 0; k < neededOkeys; k++) {
            mask |= 1 << okeyIndices[k]!;
          }
          candidateMasks.add(mask);
        }
      }
    }

    return Array.from(candidateMasks);
  }

  function solve(remainingMask: number): number[] | null {
    if (remainingMask === 0) return [];
    if (failedMasks.has(remainingMask)) return null;

    // Kalan ilk normal (okey olmayan) taşı seç
    let anchorIdx = -1;
    for (let i = 0; i < n; i++) {
      if ((remainingMask & (1 << i)) !== 0 && !resolved[i]!.isOkey) {
        anchorIdx = i;
        break;
      }
    }

    // Yalnızca okey kaldıysa (en fazla 2 okey var) geçerli per oluşturulamaz
    if (anchorIdx === -1) {
      failedMasks.add(remainingMask);
      return null;
    }

    const candidates = findCandidateMeldsContaining(anchorIdx, remainingMask);
    for (const meldMask of candidates) {
      const rest = solve(remainingMask ^ meldMask);
      if (rest !== null) {
        return [meldMask, ...rest];
      }
    }

    failedMasks.add(remainingMask);
    return null;
  }

  const solutionMasks = solve(fullMask);
  if (!solutionMasks) return null;

  return solutionMasks.map((mask) => {
    const group: Tile[] = [];
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        group.push(tiles[i]!);
      }
    }
    return group;
  });
}
