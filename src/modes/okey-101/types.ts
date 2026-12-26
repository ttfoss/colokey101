import { RuleConfig } from '../../config/ruleConfig';
import {
  MeldType,
  NumberTile,
  OkeySpec,
  ResolvedMeldSlot,
  Tile,
} from '../../core/types';
import {
  FinishKind,
  HandPenaltyRecord,
  HandRecord,
  SeatIndex,
} from '../../match/types';

export type Okey101Phase =
  | 'waiting_draw'
  | 'playing'
  | 'hand_over'
  | 'match_over';

export type PlayerOpenStatus = 'none' | 'melds' | 'pairs';

export type TurnDrawSource = 'initial' | 'deck' | 'discard';

export type DiscardTileUsageKind =
  | 'none'
  | 'opened_melds'
  | 'opened_pairs'
  | 'laid_off';

export interface PendingDiscardPenalty {
  readonly discarderSeat: SeatIndex;
  readonly tileId: number;
  readonly tileNumber: number;
  readonly wasIslekOnTable: boolean;
}

export interface TableMeld {
  readonly id: number;
  readonly ownerSeat: SeatIndex;
  readonly type: MeldType;
  readonly slots: readonly ResolvedMeldSlot[];
}

export interface TablePair {
  readonly id: number;
  readonly ownerSeat: SeatIndex;
  readonly tiles: readonly [Tile, Tile];
}

export interface Okey101TurnSnapshot {
  readonly hands: readonly [
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
  ];
  readonly discardPiles: readonly [
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
  ];
  readonly tableMelds: readonly TableMeld[];
  readonly tablePairs: readonly TablePair[];
  readonly tilePlacedBySeat: Readonly<Record<number, SeatIndex>>;
  readonly penalties: readonly HandPenaltyRecord[];
  readonly nextTableId: number;
  readonly openStatus: readonly [
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
  ];
  readonly highestMeldOpen: number | null;
  readonly highestPairOpen: number | null;
}

export interface Okey101HandState {
  readonly handNumber: number;
  readonly dealerSeat: SeatIndex;
  readonly startingSeat: SeatIndex;
  readonly currentSeat: SeatIndex;
  readonly phase: Okey101Phase;
  readonly indicator: NumberTile;
  readonly okeySpec: OkeySpec;
  readonly drawPile: readonly Tile[];
  readonly discardPiles: readonly [
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
  ];
  readonly hands: readonly [
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
    readonly Tile[],
  ];
  readonly openStatus: readonly [
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
    PlayerOpenStatus,
  ];
  readonly tableMelds: readonly TableMeld[];
  readonly tablePairs: readonly TablePair[];
  readonly tilePlacedBySeat: Readonly<Record<number, SeatIndex>>;
  readonly nextTableId: number;
  readonly highestMeldOpen: number | null;
  readonly highestPairOpen: number | null;
  readonly turnDrawSource: TurnDrawSource | null;
  readonly cancelledDiscardThisTurn: boolean;
  readonly mustUseTileId: number | null;
  readonly usedDiscardTile: boolean;
  readonly usedDiscardKind: DiscardTileUsageKind;
  readonly pendingDiscardPenalty: PendingDiscardPenalty | null;
  readonly openedThisTurn: boolean;
  readonly turnOwnMeldsCount: number;
  readonly turnOpenedMeldPoints: number;
  readonly turnOpenedPairsCount: number;
  readonly openingMeetsThreshold: boolean;
  readonly postDrawSnapshot: Okey101TurnSnapshot | null;
  readonly preDiscardDrawSnapshot: Okey101TurnSnapshot | null;
  readonly penalties: readonly HandPenaltyRecord[];
  readonly handScores: readonly [number, number, number, number];
  readonly finishTile: Tile | null;
  readonly winnerSeat: SeatIndex | null;
  readonly finishKind: FinishKind | null;
}

export interface Okey101MatchState {
  readonly matchId: string;
  readonly config: RuleConfig;
  readonly seatPlayerIds: readonly [string, string, string, string];
  readonly scores: readonly [number, number, number, number];
  readonly hand: Okey101HandState;
  readonly completedHands: readonly HandRecord[];
  readonly status: 'in_progress' | 'finished';
  readonly winnerSeats: readonly SeatIndex[];
}

export type Okey101Action =
  | { readonly type: 'draw_from_deck'; readonly seat: SeatIndex }
  | { readonly type: 'draw_from_discard'; readonly seat: SeatIndex }
  | { readonly type: 'cancel_discard_draw'; readonly seat: SeatIndex }
  | { readonly type: 'revert_turn'; readonly seat: SeatIndex }
  | {
      readonly type: 'open_melds';
      readonly seat: SeatIndex;
      readonly melds: readonly (readonly number[])[];
      readonly ordered?: boolean;
    }
  | {
      readonly type: 'open_pairs';
      readonly seat: SeatIndex;
      readonly pairs: readonly (readonly [number, number])[];
    }
  | {
      readonly type: 'add_meld';
      readonly seat: SeatIndex;
      readonly tileIds: readonly number[];
      readonly ordered?: boolean;
    }
  | {
      readonly type: 'add_pairs';
      readonly seat: SeatIndex;
      readonly pairs: readonly (readonly [number, number])[];
    }
  | {
      readonly type: 'layoff_to_meld';
      readonly seat: SeatIndex;
      readonly meldId: number;
      readonly tileIds: readonly number[];
      readonly position?: 'start' | 'end';
    }
  | {
      readonly type: 'layoff_pair_to_pairs_player';
      readonly seat: SeatIndex;
      readonly targetSeat: SeatIndex;
      readonly pair: readonly [number, number];
    }
  | {
      readonly type: 'take_okey_from_meld';
      readonly seat: SeatIndex;
      readonly meldId: number;
      readonly tileId: number;
      readonly slotIndex?: number;
    }
  | {
      readonly type: 'take_okey_from_pair';
      readonly seat: SeatIndex;
      readonly pairId: number;
      readonly tileId: number;
    }
  | { readonly type: 'discard'; readonly seat: SeatIndex; readonly tileId: number }
  | { readonly type: 'finish'; readonly seat: SeatIndex; readonly tileId: number }
  | { readonly type: 'start_next_hand' };

export type Okey101ActionResult =
  | { readonly ok: true; readonly state: Okey101MatchState }
  | {
      readonly ok: false;
      readonly error: string;
      readonly state: Okey101MatchState;
      readonly reverted?: boolean;
    };
