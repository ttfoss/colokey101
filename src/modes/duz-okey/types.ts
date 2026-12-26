import { RuleConfig } from '../../config/ruleConfig';
import { NumberTile, OkeySpec, Tile } from '../../core/types';
import { HandRecord, SeatIndex } from '../../match/types';

export type DuzOkeyPhase =
  | 'waiting_draw'
  | 'waiting_discard'
  | 'hand_over'
  | 'match_over';

export type DuzOkeyFinishKind =
  | 'normal'
  | 'okey'
  | 'pairs'
  | 'okey_and_pairs'
  | 'deck_empty';

export interface DuzOkeyHandState {
  readonly handNumber: number;
  readonly dealerSeat: SeatIndex;
  readonly startingSeat: SeatIndex;
  readonly currentSeat: SeatIndex;
  readonly phase: DuzOkeyPhase;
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
  readonly hasActedInHand: readonly [boolean, boolean, boolean, boolean];
  readonly indicatorShownBySeat: SeatIndex | null;
  readonly handScoreDeltas: readonly [number, number, number, number];
  readonly finishTile: Tile | null;
  readonly winnerSeat: SeatIndex | null;
  readonly finishKind: DuzOkeyFinishKind | null;
  readonly winningPartition: readonly (readonly Tile[])[] | null;
}

export interface DuzOkeyMatchState {
  readonly matchId: string;
  readonly config: RuleConfig;
  readonly scores: readonly [number, number, number, number];
  readonly hand: DuzOkeyHandState;
  readonly completedHands: readonly HandRecord[];
  readonly status: 'in_progress' | 'finished';
  readonly winnerSeats: readonly SeatIndex[];
}

export type DuzOkeyAction =
  | { readonly type: 'show_indicator'; readonly seat: SeatIndex }
  | { readonly type: 'draw_from_deck'; readonly seat: SeatIndex }
  | { readonly type: 'draw_from_discard'; readonly seat: SeatIndex }
  | { readonly type: 'discard'; readonly seat: SeatIndex; readonly tileId: number }
  | { readonly type: 'finish'; readonly seat: SeatIndex; readonly tileId: number }
  | { readonly type: 'start_next_hand' };

export type DuzOkeyActionResult =
  | { readonly ok: true; readonly state: DuzOkeyMatchState }
  | {
      readonly ok: false;
      readonly error: string;
      readonly state: DuzOkeyMatchState;
    };
