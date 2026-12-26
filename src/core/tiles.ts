import {
  FakeJokerTile,
  NumberTile,
  OkeySpec,
  ResolvedTile,
  Rng,
  TILE_COLORS,
  TILE_NUMBERS,
  Tile,
  TileNumber,
} from './types';

export function createFullTileSet(): Tile[] {
  const tiles: Tile[] = [];
  let id = 0;

  for (const copy of [0, 1] as const) {
    for (const color of TILE_COLORS) {
      for (const number of TILE_NUMBERS) {
        tiles.push({
          id: id++,
          kind: 'number',
          color,
          number,
          copy,
        });
      }
    }
  }

  for (const copy of [0, 1] as const) {
    tiles.push({
      id: id++,
      kind: 'fake_joker',
      copy,
    });
  }

  return tiles;
}

export function getOkeySpecFromIndicator(indicator: NumberTile): OkeySpec {
  const nextNumber = (
    indicator.number === 13 ? 1 : indicator.number + 1
  ) as TileNumber;
  return {
    color: indicator.color,
    number: nextNumber,
  };
}

export function isFakeJoker(tile: Tile): tile is FakeJokerTile {
  return tile.kind === 'fake_joker';
}

export function isNumberTile(tile: Tile): tile is NumberTile {
  return tile.kind === 'number';
}

export function isRealOkey(tile: Tile, okeySpec: OkeySpec): boolean {
  return (
    tile.kind === 'number' &&
    tile.color === okeySpec.color &&
    tile.number === okeySpec.number
  );
}

export function isIndicatorMatch(tile: Tile, indicator: NumberTile): boolean {
  return (
    tile.kind === 'number' &&
    tile.color === indicator.color &&
    tile.number === indicator.number &&
    tile.id !== indicator.id
  );
}

export function resolveTile(tile: Tile, okeySpec: OkeySpec): ResolvedTile {
  if (tile.kind === 'fake_joker') {
    return {
      isOkey: false,
      color: okeySpec.color,
      number: okeySpec.number,
      tile,
    };
  }
  if (tile.color === okeySpec.color && tile.number === okeySpec.number) {
    return {
      isOkey: true,
      tile,
    };
  }
  return {
    isOkey: false,
    color: tile.color,
    number: tile.number,
    tile,
  };
}

export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

export interface PreparedDeck {
  readonly indicator: NumberTile;
  readonly okeySpec: OkeySpec;
  readonly drawPile: Tile[];
}

/**
 * Karar #1: Gösterge yalnızca 104 sayılı taş arasından rastgele seçilir;
 * sahte okey gösterge olamaz. Gösterge masada açık kalır, sahte okeyler
 * dahil kalan 105 taş karıştırılıp dağıtılır.
 */
export function prepareDeck(rng: Rng = Math.random): PreparedDeck {
  const allTiles = createFullTileSet();
  const numberedTiles = allTiles.filter(isNumberTile);
  const indicatorIndex = Math.floor(rng() * numberedTiles.length);
  const indicator = numberedTiles[indicatorIndex]!;
  const okeySpec = getOkeySpecFromIndicator(indicator);

  const remaining = allTiles.filter((t) => t.id !== indicator.id);
  const drawPile = shuffle(remaining, rng);

  return {
    indicator,
    okeySpec,
    drawPile,
  };
}
