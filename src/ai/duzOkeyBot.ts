import { RuleConfig } from '../config/ruleConfig';
import {
  isIndicatorMatch,
  isRealOkey,
  resolveTile,
} from '../core';
import { NumberTile, OkeySpec, Tile } from '../core/types';
import { SeatIndex } from '../match/types';
import {
  DuzOkeyAction,
  DuzOkeyMatchState,
  evaluateDuzOkeyFinish,
} from '../modes/duz-okey';

export interface DuzOkeyBotView {
  readonly seat: SeatIndex;
  readonly phase: DuzOkeyMatchState['hand']['phase'];
  readonly hand: readonly Tile[];
  readonly indicator: NumberTile;
  readonly okeySpec: OkeySpec;
  readonly drawPileCount: number;
  readonly leftDiscardTop: Tile | null;
  readonly hasActedInHand: boolean;
  readonly indicatorShownBySeat: SeatIndex | null;
  readonly config: RuleConfig;
}

export function extractDuzOkeyBotView(
  state: DuzOkeyMatchState,
  seat: SeatIndex,
): DuzOkeyBotView {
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
    hasActedInHand: state.hand.hasActedInHand[seat],
    indicatorShownBySeat: state.hand.indicatorShownBySeat,
    config: state.config,
  };
}

function tileSynergyScore(
  tile: Tile,
  hand: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
): number {
  const r = resolveTile(tile, okeySpec);
  if (r.isOkey) return 1000;

  let score = 0;
  let exactDupes = 0;
  let sameNumberColors = new Set<string>();
  let hasMinus1 = false;
  let hasPlus1 = false;
  let hasMinus2 = false;
  let hasPlus2 = false;

  for (const other of hand) {
    if (other.id === tile.id) continue;
    const ro = resolveTile(other, okeySpec);
    if (ro.isOkey) continue;

    if (ro.color === r.color && ro.number === r.number) {
      exactDupes++;
    } else if (ro.number === r.number && ro.color !== r.color) {
      sameNumberColors.add(ro.color);
    } else if (ro.color === r.color) {
      const diff = ro.number - r.number;
      if (diff === -1) hasMinus1 = true;
      if (diff === 1) hasPlus1 = true;
      if (diff === -2) hasMinus2 = true;
      if (diff === 2) hasPlus2 = true;
      if (allowWrap12131) {
        if (r.number === 13 && ro.number === 1) hasPlus1 = true;
        if (r.number === 1 && ro.number === 13) hasMinus1 = true;
      }
    }
  }

  // Seri bağlantıları
  if (hasMinus1 && hasPlus1) score += 28;
  else if (hasMinus1 || hasPlus1) score += 14;
  if (hasMinus2 || hasPlus2) score += 5;

  // Grup bağlantıları
  if (sameNumberColors.size >= 2) score += 26;
  else if (sameNumberColors.size === 1) score += 11;

  // Çift potansiyeli (2 kopya varsa fazlalık kopya seri/grup için biraz daha az değerli)
  if (exactDupes >= 1) score += 6;

  return score;
}

function minOkeysNeededByComponents(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
  allowWrap12131: boolean,
  okeyCount: number,
): number {
  const normals = tiles
    .map((t) => resolveTile(t, okeySpec))
    .filter(
      (r): r is Extract<ReturnType<typeof resolveTile>, { isOkey: false }> =>
        !r.isOkey,
    );
  const n = normals.length;
  const visited = new Uint8Array(n);
  const maxStep = 1 + okeyCount;
  let deficit = 0;

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    let compSize = 0;
    const queue = [i];
    visited[i] = 1;

    while (queue.length > 0) {
      const u = queue.pop()!;
      compSize++;
      const ru = normals[u]!;
      for (let v = 0; v < n; v++) {
        if (visited[v]) continue;
        const rv = normals[v]!;
        let connected = false;
        if (ru.number === rv.number && ru.color !== rv.color) {
          connected = true;
        } else if (ru.color === rv.color && ru.number !== rv.number) {
          const diff = Math.abs(ru.number - rv.number);
          if (diff <= maxStep) connected = true;
          else if (
            allowWrap12131 &&
            ((ru.number === 13 && rv.number === 1) ||
              (ru.number === 1 && rv.number === 13) ||
              (okeyCount > 0 &&
                ((ru.number === 12 && rv.number === 1) ||
                  (ru.number === 1 && rv.number === 12))))
          ) {
            connected = true;
          }
        }
        if (connected) {
          visited[v] = 1;
          queue.push(v);
        }
      }
    }

    if (compSize < 3) {
      deficit += 3 - compSize;
    }
  }

  return deficit;
}

function canPossiblyPartitionPairs(
  tiles: readonly Tile[],
  okeySpec: OkeySpec,
): boolean {
  let okeys = 0;
  const counts = new Map<string, number>();
  for (const t of tiles) {
    const r = resolveTile(t, okeySpec);
    if (r.isOkey) okeys++;
    else {
      const k = `${r.color}:${r.number}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  let singletons = 0;
  for (const c of counts.values()) {
    if (c % 2 === 1) singletons++;
  }
  return singletons <= okeys;
}

function findBestFinishTileId(
  hand: readonly Tile[],
  indicator: NumberTile,
  okeySpec: OkeySpec,
  config: RuleConfig,
): number | null {
  const allowWrap = config.duzOkey.allowWrap12131;
  const totalOkeys = hand.filter((t) => isRealOkey(t, okeySpec)).length;

  let bestTileId: number | null = null;
  let bestPenalty = -1;

  for (const candidate of hand) {
    const remaining = hand.filter((t) => t.id !== candidate.id);
    const remOkeys = isRealOkey(candidate, okeySpec)
      ? totalOkeys - 1
      : totalOkeys;
    const remPairsPossible = canPossiblyPartitionPairs(remaining, okeySpec);
    const remMeldsPossible =
      remPairsPossible ||
      minOkeysNeededByComponents(remaining, okeySpec, allowWrap, remOkeys) <=
        remOkeys;
    if (!remPairsPossible && !remMeldsPossible) {
      continue;
    }

    const ev = evaluateDuzOkeyFinish(
      hand,
      candidate.id,
      indicator,
      okeySpec,
      config,
    );
    if (ev.valid && ev.penaltyToOthers > bestPenalty) {
      bestPenalty = ev.penaltyToOthers;
      bestTileId = candidate.id;
    }
  }

  return bestTileId;
}

/**
 * Düz Okey botu: yalnızca kendi elini ve masadaki açık bilgiyi kullanır,
 * hiçbir zaman geçersiz hamle üretmez.
 */
export function chooseDuzOkeyBotAction(view: DuzOkeyBotView): DuzOkeyAction {
  const {
    seat,
    phase,
    hand,
    indicator,
    okeySpec,
    drawPileCount,
    leftDiscardTop,
    hasActedInHand,
    indicatorShownBySeat,
    config,
  } = view;

  // 1) İlk hamleden önce gösterge eşimiz varsa göster
  if (
    (phase === 'waiting_draw' || phase === 'waiting_discard') &&
    config.duzOkey.indicatorShowEnabled &&
    !hasActedInHand &&
    indicatorShownBySeat === null &&
    hand.some((t) => isIndicatorMatch(t, indicator))
  ) {
    return { type: 'show_indicator', seat };
  }

  // 2) Çekme aşaması
  if (phase === 'waiting_draw') {
    if (leftDiscardTop !== null) {
      const hypothetical = [...hand, leftDiscardTop];
      // Yandan alınca hemen bitebiliyorsak kesin al
      if (
        findBestFinishTileId(hypothetical, indicator, okeySpec, config) !== null
      ) {
        return { type: 'draw_from_discard', seat };
      }

      // Gerçek okey atılmışsa veya elimizdeki en zayıf taştan çok daha güçlü bir per bağı kuruyorsa al
      const minCurrentSynergy = Math.min(
        ...hand.map((t) =>
          tileSynergyScore(t, hand, okeySpec, config.duzOkey.allowWrap12131),
        ),
      );
      const discardSynergy = tileSynergyScore(
        leftDiscardTop,
        hypothetical,
        okeySpec,
        config.duzOkey.allowWrap12131,
      );
      if (
        isRealOkey(leftDiscardTop, okeySpec) ||
        (discardSynergy >= 26 && discardSynergy >= minCurrentSynergy + 20)
      ) {
        return { type: 'draw_from_discard', seat };
      }
    }

    if (drawPileCount > 0) {
      return { type: 'draw_from_deck', seat };
    }
    return { type: 'draw_from_discard', seat };
  }

  // 3) Atma / Bitiş aşaması
  const finishTileId = findBestFinishTileId(hand, indicator, okeySpec, config);
  if (finishTileId !== null) {
    return { type: 'finish', seat, tileId: finishTileId };
  }

  // En zayıf sinerjiye sahip taşı at (gerçek okey en son tercih)
  let worstTile = hand[0]!;
  let worstScore = Number.POSITIVE_INFINITY;

  for (const tile of hand) {
    const s = tileSynergyScore(
      tile,
      hand,
      okeySpec,
      config.duzOkey.allowWrap12131,
    );
    if (s < worstScore) {
      worstScore = s;
      worstTile = tile;
    }
  }

  return { type: 'discard', seat, tileId: worstTile.id };
}
