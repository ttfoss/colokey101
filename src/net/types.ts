import { RuleConfig } from '../config/ruleConfig';
import { MatchRecord, SeatIndex } from '../match/types';
import { Okey101Action, Okey101MatchState } from '../modes/okey-101/types';

export type DeviceType = 'desktop' | 'mobile';

export type RoomPhase = 'lobby' | 'playing' | 'paused' | 'finished';

export type SeatControllerKind = 'empty' | 'human' | 'bot' | 'temp_bot';

export type TakeoverCreditMode = 'take_score' | 'keep_original';

export interface SeatSlotState {
  readonly seat: SeatIndex;
  readonly controller: SeatControllerKind;
  /** Şu an koltukta aktif oynayan insanın kimliği (bot/empty ise null). */
  readonly activePlayerId: string | null;
  readonly activeDisplayName: string;
  /** Maç başladığında bu koltuk bota mı aitti? (Madde 21 & 28) */
  readonly startedAsBot: boolean;
  /** Kopan/ayrılan asıl oyuncunun bilgileri (geri dönüş veya puan kredisi için). */
  readonly originalPlayerId: string | null;
  readonly originalDisplayName: string | null;
  /** Maç sonucunun yazılacağı kalıcı oyuncu kimliği ve adı. */
  readonly creditedPlayerId: string;
  readonly creditedDisplayName: string;
  /** Botlar veya baştan bot olan koltuğa sonradan oturanlar için true. */
  readonly excludeFromStats: boolean;
  /** İnsan oyuncu şu an bağlı mı? */
  readonly connected: boolean;
  /** Kopma anı (ms) — 60 sn sonra "Botla devam" oylaması açılır. */
  readonly disconnectedAtMs: number | null;
  /** Lobide hazır mı? */
  readonly ready: boolean;
  /** Oyuncunun bağlı olduğu bulut sağlayıcı URL'si (P2P/hesapsız ise null/undefined). */
  readonly providerUrl?: string | null;
}

export interface BotContinueVote {
  readonly seat: SeatIndex;
  readonly openedAtMs: number;
  readonly yesPlayerIds: readonly string[];
  readonly noPlayerIds: readonly string[];
}

export interface TakeoverRequest {
  readonly requestId: string;
  readonly seat: SeatIndex;
  readonly candidatePlayerId: string;
  readonly candidateDisplayName: string;
  readonly candidatePeerId: string;
  readonly candidateProviderUrl?: string | null;
  readonly requestedAtMs: number;
  readonly approvedPlayerIds: readonly string[];
  readonly rejectedPlayerIds: readonly string[];
  readonly status: 'voting' | 'awaiting_credit_choice';
}

export interface MolaState {
  readonly requestPlayerIds: readonly string[];
  readonly active: boolean;
  readonly endsAtMs: number | null;
  readonly readyPlayerIds: readonly string[];
}

export interface RoomState {
  readonly roomCode: string;
  readonly creatorPlayerId: string;
  readonly executorPlayerId: string;
  readonly config: RuleConfig;
  readonly phase: RoomPhase;
  readonly seats: readonly [
    SeatSlotState,
    SeatSlotState,
    SeatSlotState,
    SeatSlotState,
  ];
  readonly playerJoinOrder: Readonly<Record<string, number>>;
  readonly nextJoinSeq: number;
  readonly match: Okey101MatchState | null;
  readonly finalMatchRecord: MatchRecord | null;
  readonly nextHandReadyPlayerIds: readonly string[];
  readonly botContinueVotes: Readonly<Partial<Record<SeatIndex, BotContinueVote>>>;
  readonly takeoverRequests: readonly TakeoverRequest[];
  readonly mola: MolaState;
  readonly lastNotice: string | null;
}

export interface ReplicatedRoomEnvelope {
  readonly roomCode: string;
  readonly epoch: number;
  readonly version: number;
  readonly executorPlayerId: string;
  readonly stateHash: string;
  readonly roomState: RoomState;
}

export interface PeerDescriptor {
  readonly peerId: string;
  readonly playerId: string;
  readonly displayName: string;
  readonly deviceType: DeviceType;
}

export type RoomCommand =
  | {
      readonly type: 'join_room';
      readonly displayName: string;
      readonly peerId: string;
      readonly providerUrl?: string | null;
    }
  | { readonly type: 'leave_room' }
  | { readonly type: 'change_seat'; readonly targetSeat: SeatIndex }
  | { readonly type: 'update_config'; readonly config: RuleConfig }
  | { readonly type: 'set_ready'; readonly ready: boolean }
  | { readonly type: 'return_to_lobby' }
  | { readonly type: 'game_action'; readonly action: Okey101Action }
  | { readonly type: 'ready_next_hand' }
  | { readonly type: 'presence_away' }
  | { readonly type: 'presence_back'; readonly displayName: string }
  | {
      readonly type: 'vote_bot_continue';
      readonly seat: SeatIndex;
      readonly vote: 'yes' | 'no';
    }
  | { readonly type: 'request_mola' }
  | { readonly type: 'ready_from_mola' }
  | {
      readonly type: 'request_takeover';
      readonly seat: SeatIndex;
      readonly displayName: string;
      readonly peerId: string;
      readonly providerUrl?: string | null;
    }
  | {
      readonly type: 'vote_takeover';
      readonly requestId: string;
      readonly approve: boolean;
    }
  | {
      readonly type: 'complete_takeover';
      readonly requestId: string;
      readonly creditMode: TakeoverCreditMode;
    };

export interface MediaBroadcastState {
  readonly hostPlayerId: string;
  readonly hostDisplayName: string;
  /** null ise oyuncu yayını kapattı demektir. */
  readonly videoId: string | null;
  readonly listId: string | null;
  readonly playbackState: 'playing' | 'paused';
  readonly positionSec: number;
  readonly updatedAtMs: number;
  /** Alıcı cihazın bu yayını teslim aldığı yerel zaman damgası (saat farkından etkilenmeyen senkron). */
  readonly receivedAtMs?: number;
}

export interface RoomCommandResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly reverted?: boolean;
}

export type NetMessage =
  | {
      readonly type: 'hello';
      readonly descriptor: PeerDescriptor;
      readonly knownPeerIds: readonly string[];
      readonly latestEnvelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly type: 'peer_list';
      readonly knownPeerIds: readonly string[];
    }
  | { readonly type: 'ping'; readonly sentAtMs: number }
  | { readonly type: 'pong'; readonly sentAtMs: number }
  | {
      readonly type: 'command';
      readonly requestId: string;
      readonly fromPlayerId: string;
      readonly command: RoomCommand;
    }
  | {
      readonly type: 'command_result';
      readonly requestId: string;
      readonly ok: boolean;
      readonly error?: string;
      readonly reverted?: boolean;
    }
  | {
      readonly type: 'executor_claim';
      readonly epoch: number;
      readonly claimant: PeerDescriptor;
      readonly latestEnvelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly type: 'executor_ack';
      readonly epoch: number;
      readonly fromPeerId: string;
      readonly fromPlayerId: string;
      readonly latestEnvelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly type: 'executor_reject';
      readonly epoch: number;
      readonly preferredExecutorPlayerId: string;
      readonly currentEnvelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly type: 'state_proposal';
      readonly envelope: ReplicatedRoomEnvelope;
    }
  | {
      readonly type: 'state_ack';
      readonly epoch: number;
      readonly version: number;
      readonly stateHash: string;
      readonly fromPlayerId: string;
    }
  | {
      readonly type: 'state_commit';
      readonly epoch: number;
      readonly version: number;
      readonly stateHash: string;
    }
  | {
      readonly type: 'state_sync_request';
      readonly reason: string;
    }
  | {
      readonly type: 'state_sync_response';
      readonly envelope: ReplicatedRoomEnvelope | null;
    }
  | {
      readonly type: 'match_sync_ids';
      readonly matchIds: readonly string[];
      readonly digests?: Readonly<Record<string, string>>;
    }
  | {
      readonly type: 'match_sync_request';
      readonly matchIds: readonly string[];
    }
  | {
      readonly type: 'match_sync_records';
      readonly records: readonly MatchRecord[];
    }
  | {
      readonly type: 'media_sync';
      readonly state: MediaBroadcastState;
    };
