export type TileColor = 'black' | 'blue' | 'red' | 'yellow';

export const TILE_COLORS: readonly TileColor[] = [
  'black',
  'blue',
  'red',
  'yellow',
] as const;

export type TileNumber =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13;

export const TILE_NUMBERS: readonly TileNumber[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
] as const;

export interface NumberTile {
  readonly id: number;
  readonly kind: 'number';
  readonly color: TileColor;
  readonly number: TileNumber;
  readonly copy: 0 | 1;
}

export interface FakeJokerTile {
  readonly id: number;
  readonly kind: 'fake_joker';
  readonly copy: 0 | 1;
}

export type Tile = NumberTile | FakeJokerTile;

export interface OkeySpec {
  readonly color: TileColor;
  readonly number: TileNumber;
}

export type ResolvedTile =
  | {
      readonly isOkey: true;
      readonly tile: Tile;
    }
  | {
      readonly isOkey: false;
      readonly color: TileColor;
      readonly number: TileNumber;
      readonly tile: Tile;
    };

export type MeldType = 'run' | 'set';

export interface ResolvedMeldSlot {
  readonly tile: Tile;
  readonly effectiveColor: TileColor;
  readonly effectiveNumber: TileNumber;
  readonly isWildcard: boolean;
}

export type MeldValidationResult =
  | {
      readonly valid: true;
      readonly type: MeldType;
      readonly points: number;
      readonly slots: readonly ResolvedMeldSlot[];
    }
  | {
      readonly valid: false;
      readonly reason: string;
    };

export type Rng = () => number;
