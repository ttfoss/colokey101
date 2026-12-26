import { RuleConfig } from '../config/ruleConfig';
import {
  isRealOkey,
  resolveTile,
  validateMeld,
} from '../core';
import {
  NumberTile,
  OkeySpec,
  TILE_COLORS,
  Tile,
  TileColor,
} from '../core/types';
import { SeatIndex } from '../match/types';
import {
  Okey101Action,
  Okey101MatchState,
  PlayerOpenStatus,
  TableMeld,
  TablePair,
  TurnDrawSource,
  getRequiredMeldOpenPoints,
  getRequiredPairOpenCount,
  isTileIslekOnTable,
  tryLayoffTilesToMeld,
  tryTakeOkeyFromMeld,
  tryTakeOkeyFromPair,
} from '../modes/okey-101';

export interface Okey101BotView {
  readonly seat: SeatIndex;
  readonly phase: Okey101MatchState['hand']['phase'];
  readonly hand: readonly Tile[];
  readonly indicator: NumberTile;
  readonly okeySpec: OkeySpec;
  readonly drawPileCount: number;
  readonly leftDiscardTop: Tile | null;
  readonly openStatus: readonly [
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
  ];
  readonly myOpenStatus: PlayerOpenStatus;
  readonly tableMelds: readonly TableMeld[];
  readonly tablePairs: readonly TablePair[];
  readonly highestMeldOpen: number | null;
  readonly highestPairOpen: number | null;
  readonly turnDrawSource: TurnDrawSource | null;
  readonly mustUseTileId: number | null;
  readonly usedDiscardTile: boolean;
  readonly openedThisTurn: boolean;
  readonly openingMeetsThreshold: boolean;
  readonly config: RuleConfig;
}

export function extractOkey101BotView(
  state: Okey101MatchState,
  seat: SeatIndex,
): Okey101BotView {
  const leftSeat = ((seat + 3) % 4) as SeatIndex;
  const leftPile = state.hand.discardPiles[leftSeat];
  return {
    seat,
    phase: state.hand.phase,
    hand: state.hand.hands[seat],
    indicator: state.hand.indicator,
    okeySpec: state.hand.okeySpec,
    drawPileCount: state.hand.drawPile.length,
    leftDiscardTop: leftPile.length > 0 ? leftPile[leftPile.length - 1]! : null,
    openStatus: state.hand.openStatus,
    myOpenStatus: state.hand.openStatus[seat],
    tableMelds: state.hand.tableMelds,
    tablePairs: state.hand.tablePairs,
    highestMeldOpen: state.hand.highestMeldOpen,
    highestPairOpen: state.hand.highestPairOpen,
    turnDrawSource: state.hand.turnDrawSource,
    mustUseTileId: state.hand.mustUseTileId,
    usedDiscardTile: state.hand.usedDiscardTile,
    openedThisTurn: state.hand.openedThisTurn,
    openingMeetsThreshold: state.hand.openingMeetsThreshold,
    config: state.config,
  };
}

interface CandidateMeld {
  readonly tileIds: readonly number[];
  readonly points: number;
  readonly usesOkey: number;
}

function generateCandidateMelds(
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
): CandidateMeld[] {
  const okeys = hand.filter((t) => isRealOkey(t, okeySpec));
  const normals = hand.filter((t) => !isRealOkey(t, okeySpec));
  const seenKey = new Set<string>();
  const result: CandidateMeld[] = [];

  const pushIfValid = (tiles: Tile[], usesOkey: number) => {
    const key = tiles
      .map((t) => t.id)
      .sort((a, b) => a - b)
      .join(',');
    if (seenKey.has(key)) return;
    const val = validateMeld(tiles, okeySpec, { allowWrap12131 });
    if (val.valid) {
      seenKey.add(key);
      result.push({
        tileIds: val.slots.map((s) => s.tile.id),
        points: val.points,
        usesOkey,
      });
    }
  };

  // 1) Aynı renk seriler (3..7 uzunluk — 8+ zaten 3+5 şeklinde parçalanabilir veya 8'e kadar)
  for (const color of TILE_COLORS) {
    const byNum = new Map<number, Tile[]>();
    for (const t of normals) {
      const r = resolveTile(t, okeySpec);
      if (!r.isOkey && r.color === color) {
        const list = byNum.get(r.number);
        if (list) list.push(t);
        else byNum.set(r.number, [t]);
      }
    }

    for (let start = 1; start <= 13; start++) {
      // Başlangıçta hiç taş yoksa ve okey de yoksa bu start noktasını atla
      if (!byNum.has(start) && okeys.length === 0) continue;
      if (
        !byNum.has(start) &&
        !byNum.has(start + 1) &&
        !(okeys.length >= 2 && byNum.has(start + 2))
      ) {
        continue;
      }

      const chosen: Tile[] = [];
      let okeyUsed = 0;

      for (let len = 1; len <= 13; len++) {
        const rawNum = start + len - 1;
        let num: number;
        if (rawNum <= 13) {
          num = rawNum;
        } else if (allowWrap12131 && rawNum === 14 && len >= 3) {
          num = 1;
        } else {
          break;
        }

        const match = byNum.get(num)?.[0];
        if (match) {
          chosen.push(match);
        } else if (okeyUsed < okeys.length) {
          chosen.push(okeys[okeyUsed++]!);
        } else {
          break;
        }

        if (len >= 3 && okeyUsed < chosen.length) {
          pushIfValid([...chosen], okeyUsed);
        }
        if (num === 1 && rawNum === 14) break;
      }
    }
  }

  // 2) Aynı sayı gruplar (3 veya 4 taş)
  for (let num = 1; num <= 13; num++) {
    const byColor = new Map<TileColor, Tile>();
    for (const t of normals) {
      const r = resolveTile(t, okeySpec);
      if (!r.isOkey && r.number === num && !byColor.has(r.color)) {
        byColor.set(r.color, t);
      }
    }
    const list = Array.from(byColor.values());
    if (list.length === 4) {
      pushIfValid(list, 0);
      for (let skip = 0; skip < 4; skip++) {
        pushIfValid(
          list.filter((_, idx) => idx !== skip),
          0,
        );
      }
    } else if (list.length === 3) {
      pushIfValid(list, 0);
      if (okeys.length >= 1) {
        pushIfValid([...list, okeys[0]!], 1);
      }
    } else if (list.length === 2 && okeys.length >= 1) {
      pushIfValid([...list, okeys[0]!], 1);
      if (okeys.length >= 2) {
        pushIfValid([...list, okeys[0]!, okeys[1]!], 2);
      }
    } else if (list.length === 1 && okeys.length >= 2) {
      pushIfValid([list[0]!, okeys[0]!, okeys[1]!], 2);
    }
  }

  return result;
}

/**
 * Eldeki taşlardan çakışmasız en yüksek puanlı per kombinasyonunu bulur.
 * En az 1 taş elde kalmasını garanti eder (Karar #16b).
 */
function findBestMeldCombination(
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
  requiredTileId: number | null,
): { melds: readonly (readonly number[])[]; totalPoints: number } | null {
  if (hand.length < 4) return null;

  const candidates = generateCandidateMelds(hand, okeySpec, allowWrap12131);
  if (candidates.length === 0) return null;

  // En yüksek puan / taş oranına göre sırala ve en fazla 45 güçlü adayla hızlı arama yap
  candidates.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    return b.tileIds.length - a.tileIds.length;
  });
  const pool = candidates.slice(0, 28);

  const maxTilesToUse = hand.length - 1;
  let bestPoints = 0;
  let bestMelds: (readonly number[])[] = [];
  let visited = 0;
  const MAX_NODES = 140;

  const used = new Set<number>();
  const current: (readonly number[])[] = [];

  const dfs = (
    startIdx: number,
    usedCount: number,
    points: number,
    hasRequired: boolean,
  ): void => {
    if (visited++ > MAX_NODES) return;

    if (
      current.length > 0 &&
      (requiredTileId === null || hasRequired) &&
      points > bestPoints
    ) {
      bestPoints = points;
      bestMelds = [...current];
    }

    for (let i = startIdx; i < pool.length; i++) {
      const cand = pool[i]!;
      if (usedCount + cand.tileIds.length > maxTilesToUse) continue;

      let conflict = false;
      for (const id of cand.tileIds) {
        if (used.has(id)) {
          conflict = true;
          break;
        }
      }
      if (conflict) continue;

      let includesReq = hasRequired;
      for (const id of cand.tileIds) {
        used.add(id);
        if (id === requiredTileId) includesReq = true;
      }
      current.push(cand.tileIds);

      dfs(i + 1, usedCount + cand.tileIds.length, points + cand.points, includesReq);

      current.pop();
      for (const id of cand.tileIds) used.delete(id);
    }
  };

  dfs(0, 0, 0, requiredTileId === null);

  if (bestMelds.length === 0) return null;
  return { melds: bestMelds, totalPoints: bestPoints };
}

/**
 * Eldeki taşlardan en fazla sayıda çakışmasız çifti bulur (en az 1 taş elde kalır).
 */
function findBestPairs(
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  requiredTileId: number | null,
): [number, number][] {
  if (hand.length < 3) return [];

  const maxPairs = Math.floor((hand.length - 1) / 2);
  const okeys = hand.filter((t) => isRealOkey(t, okeySpec));
  const buckets = new Map<string, Tile[]>();

  for (const tile of hand) {
    const r = resolveTile(tile, okeySpec);
    if (!r.isOkey) {
      const key = `${r.color}:${r.number}`;
      const list = buckets.get(key);
      if (list) list.push(tile);
      else buckets.set(key, [tile]);
    }
  }

  const pairs: [number, number][] = [];
  const singles: Tile[] = [];

  for (const list of buckets.values()) {
    let i = 0;
    while (i + 1 < list.length && pairs.length < maxPairs) {
      pairs.push([list[i]!.id, list[i + 1]!.id]);
      i += 2;
    }
    while (i < list.length) {
      singles.push(list[i]!);
      i++;
    }
  }

  // Eğer requiredTileId tek kaldıysa önce onu okeyle eşle
  singles.sort((a, b) => {
    if (a.id === requiredTileId) return -1;
    if (b.id === requiredTileId) return 1;
    const rA = resolveTile(a, okeySpec);
    const rB = resolveTile(b, okeySpec);
    return (rB.isOkey ? 0 : rB.number) - (rA.isOkey ? 0 : rA.number);
  });

  let okeyIdx = 0;
  for (const s of singles) {
    if (pairs.length >= maxPairs || okeyIdx >= okeys.length) break;
    pairs.push([s.id, okeys[okeyIdx++]!.id]);
  }
  while (pairs.length < maxPairs && okeyIdx + 1 < okeys.length) {
    pairs.push([okeys[okeyIdx]!.id, okeys[okeyIdx + 1]!.id]);
    okeyIdx += 2;
  }

  if (
    requiredTileId !== null &&
    !pairs.some(([a, b]) => a === requiredTileId || b === requiredTileId)
  ) {
    return [];
  }

  return pairs;
}

function getRequiredPointsFromView(view: Okey101BotView): number {
  return getRequiredMeldOpenPoints(
    { highestMeldOpen: view.highestMeldOpen } as Okey101MatchState['hand'],
    view.config,
  );
}

function getRequiredPairsFromView(view: Okey101BotView): number {
  return getRequiredPairOpenCount(
    { highestPairOpen: view.highestPairOpen } as Okey101MatchState['hand'],
    view.config,
  );
}

function canUseTileImmediatelyOnTable(
  tile: Tile,
  tableMelds: readonly TableMeld[],
  tablePairs: readonly TablePair[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
): boolean {
  if (isRealOkey(tile, okeySpec)) return false;
  for (const m of tableMelds) {
    if (
      tryLayoffTilesToMeld(m, [tile], okeySpec, allowWrap12131).valid ||
      tryTakeOkeyFromMeld(m, tile, okeySpec).valid
    ) {
      return true;
    }
  }
  for (const p of tablePairs) {
    if (tryTakeOkeyFromPair(p, tile, okeySpec).valid) return true;
  }
  return false;
}

function tileHandKeepScore(
  tile: Tile,
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  isAlreadyOpen: boolean,
): number {
  const r = resolveTile(tile, okeySpec);
  if (r.isOkey) return 10_000;

  let score = 0;
  let sameColorAdj = 0;
  let sameNumberDiffColor = 0;
  let exactDupes = 0;

  for (const other of hand) {
    if (other.id === tile.id) continue;
    const ro = resolveTile(other, okeySpec);
    if (ro.isOkey) continue;

    if (ro.color === r.color && ro.number === r.number) exactDupes++;
    else if (ro.number === r.number && ro.color !== r.color) sameNumberDiffColor++;
    else if (ro.color === r.color && Math.abs(ro.number - r.number) === 1) sameColorAdj++;
  }

  score += sameColorAdj * 14 + sameNumberDiffColor * 12 + exactDupes * 8;

  // Açmış oyuncu yüksek puanlı yalnız taşlardan kurtulmak ister
  if (isAlreadyOpen) {
    score -= r.number * 1.5;
  } else {
    // Açmamış oyuncu 101 barajına ulaşmak için yüksek taşları biraz daha tutar
    score += r.number * 0.4;
  }

  return score;
}

function chooseSafeDiscardTile(view: Okey101BotView): Tile {
  const { hand, tableMelds, tablePairs, okeySpec, config, myOpenStatus } = view;
  const allowWrap = config.okey101.allowWrap12131;

  const safeTiles: Tile[] = [];
  const islekTiles: Tile[] = [];
  const okeyTiles: Tile[] = [];

  for (const tile of hand) {
    if (isRealOkey(tile, okeySpec)) {
      okeyTiles.push(tile);
    } else if (
      isTileIslekOnTable(tile, tableMelds, tablePairs, okeySpec, allowWrap)
    ) {
      islekTiles.push(tile);
    } else {
      safeTiles.push(tile);
    }
  }

  // Öncelik: 1) Ceza yemeyen güvenli taşlar, 2) İşlek taşlar (mecbursa), 3) Gerçek okey (son çare)
  const pool =
    safeTiles.length > 0
      ? safeTiles
      : islekTiles.length > 0
        ? islekTiles
        : okeyTiles;

  const isAlreadyOpen = myOpenStatus !== 'none';
  let bestToDiscard = pool[0]!;
  let lowestKeep = Number.POSITIVE_INFINITY;

  for (const t of pool) {
    const keep = tileHandKeepScore(t, hand, okeySpec, isAlreadyOpen);
    if (keep < lowestKeep) {
      lowestKeep = keep;
      bestToDiscard = t;
    }
  }

  return bestToDiscard;
}

/**
 * 101 Okey botu:
 * - Yalnızca kendi elini ve açık masa bilgisini kullanır.
 * - Açabilir (seri/grup veya çift, katlamalı barajına uyarak), masaya işleyebilir,
 *   per/çiftten okey alabilir ve cezalı taş (okey / işlek) atmaktan kaçınır.
 * - Hiçbir zaman geçersiz hamle üretmez ve asla döngüye girmez.
 */
export function chooseOkey101BotAction(view: Okey101BotView): Okey101Action {
  const {
    seat,
    phase,
    hand,
    okeySpec,
    drawPileCount,
    leftDiscardTop,
    openStatus,
    myOpenStatus,
    tableMelds,
    tablePairs,
    mustUseTileId,
    usedDiscardTile,
    openedThisTurn,
    openingMeetsThreshold,
    config,
  } = view;
  const allowWrap = config.okey101.allowWrap12131;

  // --- 1) ÇEKME AŞAMASI ---
  if (phase === 'waiting_draw') {
    if (leftDiscardTop !== null) {
      const combined = [...hand, leftDiscardTop];

      if (myOpenStatus === 'none') {
        const reqPts = getRequiredPointsFromView(view);
        const meldOpen = findBestMeldCombination(
          combined,
          okeySpec,
          allowWrap,
          leftDiscardTop.id,
        );
        if (meldOpen && meldOpen.totalPoints >= reqPts) {
          return { type: 'draw_from_discard', seat };
        }
        const reqPairs = getRequiredPairsFromView(view);
        const pairOpen = findBestPairs(combined, okeySpec, leftDiscardTop.id);
        if (pairOpen.length >= reqPairs) {
          return { type: 'draw_from_discard', seat };
        }
      } else {
        // Açmış oyuncu: yandan alınan taşı hemen işleyebiliyor / okey alabiliyor / yeni per-çift yapabiliyorsa al
        if (
          canUseTileImmediatelyOnTable(
            leftDiscardTop,
            tableMelds,
            tablePairs,
            okeySpec,
            allowWrap,
          ) &&
          combined.length >= 2
        ) {
          return { type: 'draw_from_discard', seat };
        }
        if (myOpenStatus === 'melds') {
          const extra = findBestMeldCombination(
            combined,
            okeySpec,
            allowWrap,
            leftDiscardTop.id,
          );
          if (extra && extra.melds.length > 0) {
            return { type: 'draw_from_discard', seat };
          }
          // Çift işleme açıksa ve çift açmış biri varsa, yandan alınan taşla çift yapıp işleyebiliriz
          const pairsOpenerSeat = openStatus.findIndex((s) => s === 'pairs');
          if (
            config.okey101.pairLayoffEnabled &&
            pairsOpenerSeat !== -1 &&
            combined.length >= 3
          ) {
            const pairWithDiscard = findBestPairs(
              combined,
              okeySpec,
              leftDiscardTop.id,
            );
            if (pairWithDiscard.length > 0) {
              return { type: 'draw_from_discard', seat };
            }
          }
        } else if (myOpenStatus === 'pairs') {
          const extraPairs = findBestPairs(combined, okeySpec, leftDiscardTop.id);
          if (extraPairs.length > 0) {
            return { type: 'draw_from_discard', seat };
          }
        }
      }
    }

    if (drawPileCount > 0) {
      return { type: 'draw_from_deck', seat };
    }
    return { type: 'draw_from_discard', seat };
  }

  // --- 2) OYNAMA AŞAMASI ---
  // Elde yalnızca 1 taş kaldıysa ve açmışsak hemen bitir
  if (hand.length === 1 && myOpenStatus !== 'none') {
    if (mustUseTileId === null || usedDiscardTile) {
      return { type: 'finish', seat, tileId: hand[0]!.id };
    }
  }

  // A) Henüz açmadıysa açmayı dene
  if (myOpenStatus === 'none') {
    const reqId = mustUseTileId !== null && !usedDiscardTile ? mustUseTileId : null;
    const reqPts = getRequiredPointsFromView(view);
    const meldCombo = findBestMeldCombination(hand, okeySpec, allowWrap, reqId);
    if (meldCombo && meldCombo.totalPoints >= reqPts) {
      return {
        type: 'open_melds',
        seat,
        melds: meldCombo.melds,
      };
    }

    const reqPairs = getRequiredPairsFromView(view);
    const pairCombo = findBestPairs(hand, okeySpec, reqId);
    if (pairCombo.length >= reqPairs) {
      return {
        type: 'open_pairs',
        seat,
        pairs: pairCombo,
      };
    }

    // Yandan almış ama açamamışsa geri bırakıp desteden çek
    if (mustUseTileId !== null && !usedDiscardTile) {
      return { type: 'cancel_discard_draw', seat };
    }

    const discardTile = chooseSafeDiscardTile(view);
    return { type: 'discard', seat, tileId: discardTile.id };
  }

  // B) Açmış oyuncu: önce masadan okey alma (her zaman avantajlı ve döngüsüz)
  const prioritizedHand =
    mustUseTileId !== null && !usedDiscardTile
      ? [...hand].sort((a, b) =>
          a.id === mustUseTileId ? -1 : b.id === mustUseTileId ? 1 : 0,
        )
      : hand;

  for (const tile of prioritizedHand) {
    if (isRealOkey(tile, okeySpec)) continue;
    for (const meld of tableMelds) {
      if (tryTakeOkeyFromMeld(meld, tile, okeySpec).valid) {
        return {
          type: 'take_okey_from_meld',
          seat,
          meldId: meld.id,
          tileId: tile.id,
        };
      }
    }
    for (const pair of tablePairs) {
      if (tryTakeOkeyFromPair(pair, tile, okeySpec).valid) {
        return {
          type: 'take_okey_from_pair',
          seat,
          pairId: pair.id,
          tileId: tile.id,
        };
      }
    }
  }

  // C) Masadaki perlere normal taş işleme (en az 1 taş elde kalmalı)
  if (hand.length >= 2) {
    for (const tile of prioritizedHand) {
      // Döngü riskini sıfırlamak için gerçek okeyi yalnızca bitmek üzereyken (2 taş kalmışken) işle
      if (isRealOkey(tile, okeySpec) && hand.length > 2) continue;

      for (const meld of tableMelds) {
        if (tryLayoffTilesToMeld(meld, [tile], okeySpec, allowWrap).valid) {
          return {
            type: 'layoff_to_meld',
            seat,
            meldId: meld.id,
            tileIds: [tile.id],
          };
        }
      }
    }
  }

  // D) Açış türüne göre yeni per veya yeni çift ekleme (+ çift açanın alanına çift işleme)
  const reqId = mustUseTileId !== null && !usedDiscardTile ? mustUseTileId : null;
  if (myOpenStatus === 'melds') {
    if (hand.length >= 4) {
      const extra = findBestMeldCombination(hand, okeySpec, allowWrap, reqId);
      if (extra && extra.melds.length > 0) {
        return {
          type: 'add_meld',
          seat,
          tileIds: extra.melds[0]!,
        };
      }
    }
    const pairsOpenerSeat = openStatus.findIndex((s) => s === 'pairs');
    if (
      config.okey101.pairLayoffEnabled &&
      pairsOpenerSeat !== -1 &&
      hand.length >= 3
    ) {
      // Gerçek okey harcamadan (veya 3 taş kalmışken) doğal çifti çift açanın alanına işle
      const naturalPairs = findBestPairs(
        hand.filter((t) => !isRealOkey(t, okeySpec) || hand.length <= 3),
        okeySpec,
        reqId,
      );
      if (naturalPairs.length > 0) {
        return {
          type: 'layoff_pair_to_pairs_player',
          seat,
          targetSeat: pairsOpenerSeat as SeatIndex,
          pair: naturalPairs[0]!,
        };
      }
    }
  } else if (myOpenStatus === 'pairs' && hand.length >= 3) {
    const extraPairs = findBestPairs(hand, okeySpec, reqId);
    if (extraPairs.length > 0) {
      return {
        type: 'add_pairs',
        seat,
        pairs: [extraPairs[0]!],
      };
    }
  }

  // E) Güvenlik kontrolleri: yandan alınan taş kullanılmadıysa iptal et; baraj altı açış kaldıysa geri al
  if (mustUseTileId !== null && !usedDiscardTile) {
    return { type: 'cancel_discard_draw', seat };
  }
  if (openedThisTurn && !openingMeetsThreshold && hand.length > 1) {
    return { type: 'revert_turn', seat };
  }

  // F) Ceza yemeden en uygun taşı at (1 taş kaldıysa bitiş)
  if (hand.length === 1) {
    return { type: 'finish', seat, tileId: hand[0]!.id };
  }

  const discardTile = chooseSafeDiscardTile(view);
  return { type: 'discard', seat, tileId: discardTile.id };
}
