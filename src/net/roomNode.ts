import { chooseOkey101BotAction, extractOkey101BotView } from '../ai';
import { BotCharacter, shuffleBotCharacters } from '../config/bots';
import { RuleConfig, createStandardRuleConfig } from '../config/ruleConfig';
import { Rng } from '../core/types';
import { sha256Hex } from '../core/hash';
import { buildMatchRecord } from '../match/scoring';
import { MatchParticipantInput, MatchRecord, SEATS, SeatIndex } from '../match/types';
import {
  applyOkey101Action,
  createOkey101Match,
  redealOkey101CurrentHand,
  updateOkey101SeatPlayerId,
} from '../modes/okey-101';
import { MatchRecordRepository } from '../storage/matchStore';
import { PlayerProfile, generateUuid } from '../storage/profileStore';
import { RoomSnapshotStorage } from '../storage/roomSnapshotStore';
import {
  detectDeviceType,
  electExecutor,
  isHigherAuthority,
} from './election';
import {
  SnapshotCandidate,
  createReplicatedEnvelope,
  reconcileSnapshots,
  validateRoomSnapshotIntegrity,
} from './integrity';
import { MatchArchiveSyncController } from './matchSync';
import { MeshTransport, TransportStatus, normalizeRoomCode } from './transport';
import {
  BotContinueVote,
  DeviceType,
  MediaBroadcastState,
  NetMessage,
  PeerDescriptor,
  ReplicatedRoomEnvelope,
  RoomCommand,
  RoomCommandResult,
  RoomState,
  SeatSlotState,
  TakeoverRequest,
} from './types';

export const DEFAULT_BOT_VOTE_DELAY_MS = 60_000;
export const DEFAULT_MOLA_DURATION_MS = 60_000;

export interface RoomNodeOptions {
  readonly roomCode: string;
  readonly profile: PlayerProfile;
  readonly initialConfig?: RuleConfig;
  readonly isCreator?: boolean;
  readonly deviceType?: DeviceType;
  readonly transport: MeshTransport;
  readonly snapshotStore: RoomSnapshotStorage;
  readonly matchStore: MatchRecordRepository;
  /** Sağlayıcı URL'si (null = P2P/hesapsız, string = bulut sağlayıcı, undefined = test varsayılanı). */
  readonly providerUrl?: string | null;
  /** P2P maç arşivi eşitlemesini aç/kapat (bulut/P2P izolasyonu için). */
  readonly enableMatchArchiveSync?: boolean;
  readonly rng?: Rng;
  readonly now?: () => number;
  readonly botDelayRangeMs?: readonly [number, number];
  readonly botVoteDelayMs?: number;
  readonly molaDurationMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly heartbeatTimeoutMs?: number;
  readonly proposalTimeoutMs?: number;
  readonly electionGraceMs?: number;
}

interface PendingCommandWaiter {
  readonly resolve: (res: RoomCommandResult) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface QueuedExecutorCommand {
  readonly requestId: string;
  readonly fromPlayerId: string;
  readonly fromPeerId: string | null;
  readonly command: RoomCommand;
}

interface PendingProposalState {
  readonly envelope: ReplicatedRoomEnvelope;
  readonly ackedBy: Set<string>;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly onCommitted: () => void;
  readonly onFailed: (reason: string) => void;
}

interface ActiveElectionState {
  readonly epoch: number;
  readonly expectedPeerIds: Set<string>;
  readonly ackedPeerIds: Set<string>;
  readonly envelopes: Map<string, ReplicatedRoomEnvelope | null>;
  readonly timer: ReturnType<typeof setTimeout>;
}

function createEmptySeat(seat: SeatIndex): SeatSlotState {
  return {
    seat,
    controller: 'empty',
    activePlayerId: null,
    activeDisplayName: `Boş Koltuk ${seat + 1}`,
    startedAsBot: false,
    originalPlayerId: null,
    originalDisplayName: null,
    creditedPlayerId: `empty-${seat}`,
    creditedDisplayName: `Boş Koltuk ${seat + 1}`,
    excludeFromStats: true,
    connected: false,
    disconnectedAtMs: null,
    ready: false,
  };
}

function createHumanSeat(
  seat: SeatIndex,
  playerId: string,
  displayName: string,
  providerUrl?: string | null,
): SeatSlotState {
  return {
    seat,
    controller: 'human',
    activePlayerId: playerId,
    activeDisplayName: displayName,
    startedAsBot: false,
    originalPlayerId: playerId,
    originalDisplayName: displayName,
    creditedPlayerId: playerId,
    creditedDisplayName: displayName,
    excludeFromStats: false,
    connected: true,
    disconnectedAtMs: null,
    ready: false,
    ...(providerUrl !== undefined ? { providerUrl } : {}),
  };
}

/**
 * Odadaki tüm insan koltukları aynı bulut sağlayıcısındaysa o URL'yi döndürür;
 * P2P (hesapsız) veya farklı sağlayıcıdan oyuncu varsa null (karışık/sıralamasız oda) döner.
 */
export function getRoomUniformCloudProvider(state: RoomState): string | null {
  const humanSeats = state.seats.filter(
    (s) => s.controller === 'human' || s.controller === 'temp_bot',
  );
  if (humanSeats.length === 0) return null;
  const firstUrl = humanSeats[0]?.providerUrl?.trim() ?? '';
  if (!firstUrl) return null;
  for (const s of humanSeats) {
    if ((s.providerUrl?.trim() ?? '') !== firstUrl) return null;
  }
  return firstUrl;
}

/**
 * Aynı odada aynı görünen ada sahip P2P oyuncuları varsa `Ad-3b2x` biçiminde ayırt eder.
 */
export function formatRoomSeatDisplayName(
  seat: SeatSlotState,
  allSeats: readonly SeatSlotState[],
): string {
  const baseName = seat.activeDisplayName;
  if (seat.controller !== 'human' || !seat.activePlayerId) return baseName;
  const norm = baseName.trim().toLocaleLowerCase('tr-TR');
  const duplicates = allSeats.filter(
    (s) =>
      s.controller === 'human' &&
      s.activePlayerId !== null &&
      s.activeDisplayName.trim().toLocaleLowerCase('tr-TR') === norm,
  );
  if (duplicates.length <= 1) return baseName;
  const shortHash = sha256Hex(seat.activePlayerId).slice(0, 4);
  return shortHash ? `${baseName}-${shortHash}` : baseName;
}

/**
 * Canlı senkron medya yayınında geçen süreyi hesaba katarak o anki hedef saniyeyi döndürür.
 * Alıcı tarafın `receivedAtMs` yerel zaman damgası varsa onu kullanarak iki cihaz arasındaki
 * sistem saati farklarından tamamen bağımsız çalışır.
 */
export function computeEffectiveMediaPosition(
  state: MediaBroadcastState,
  nowMs: number,
): number {
  if (state.playbackState === 'playing') {
    const refTimeMs =
      typeof state.receivedAtMs === 'number' && Number.isFinite(state.receivedAtMs)
        ? state.receivedAtMs
        : state.updatedAtMs;
    const elapsedSec = Math.max(0, (nowMs - refTimeMs) / 1000);
    return Math.max(0, state.positionSec + elapsedSec);
  }
  return Math.max(0, state.positionSec);
}

function createBotSeat(seat: SeatIndex, bot: BotCharacter): SeatSlotState {
  return {
    seat,
    controller: 'bot',
    activePlayerId: null,
    activeDisplayName: bot.displayName,
    startedAsBot: true,
    originalPlayerId: null,
    originalDisplayName: null,
    creditedPlayerId: bot.playerId,
    creditedDisplayName: bot.displayName,
    excludeFromStats: false,
    connected: true,
    disconnectedAtMs: null,
    ready: true,
  };
}

function getConnectedSeatedHumans(state: RoomState): SeatSlotState[] {
  return state.seats.filter(
    (s) => s.controller === 'human' && s.connected && s.activePlayerId !== null,
  );
}

function getDisconnectedHumanSeats(state: RoomState): SeatSlotState[] {
  return state.seats.filter((s) => s.controller === 'human' && !s.connected);
}

function hasBlockingPause(state: RoomState): boolean {
  if (state.mola.active) return true;
  if (getDisconnectedHumanSeats(state).length > 0) return true;
  return false;
}

function majorityReached(votesCount: number, eligibleCount: number): boolean {
  if (eligibleCount <= 0) return false;
  return votesCount > eligibleCount / 2;
}

function buildCanonicalMatchRecord(
  state: RoomState,
  nowMs: number,
): MatchRecord | null {
  if (!state.match || state.match.status !== 'finished') return null;
  const participants = SEATS.map((seat): MatchParticipantInput => {
    const slot = state.seats[seat];
    return {
      seat,
      creditedPlayerId: slot.creditedPlayerId,
      creditedDisplayName: slot.creditedDisplayName,
      isBot: slot.controller === 'bot',
      startedAsBot: slot.startedAsBot,
      excludeFromStats: slot.excludeFromStats,
    };
  }) as [
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
    MatchParticipantInput,
  ];

  return buildMatchRecord({
    matchId: state.match.matchId,
    playedAt: new Date(nowMs).toISOString(),
    config: state.match.config,
    participants,
    totalScores: state.match.scores,
    hands: state.match.completedHands,
  });
}

export class RoomNode {
  readonly roomCode: string;
  readonly profile: PlayerProfile;
  readonly deviceType: DeviceType;
  private readonly isCreator: boolean;
  private readonly initialConfig: RuleConfig;
  private readonly transport: MeshTransport;
  private readonly snapshotStore: RoomSnapshotStorage;
  private readonly matchStore: MatchRecordRepository;
  private readonly providerUrl: string | null | undefined;
  private readonly enableMatchArchiveSync: boolean;
  private readonly matchSync: MatchArchiveSyncController;
  private readonly rng: Rng;
  private readonly now: () => number;
  private readonly botDelayRangeMs: readonly [number, number];
  private readonly botVoteDelayMs: number;
  private readonly molaDurationMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly proposalTimeoutMs: number;
  private readonly electionGraceMs: number;

  private committedEnvelope: ReplicatedRoomEnvelope | null = null;
  private pendingReceivedEnvelope: ReplicatedRoomEnvelope | null = null;
  private currentEpoch = 1;
  private _isExecutor = false;
  private destroyed = false;
  private autoJoinInFlight = false;
  private intentionallyLeft = false;
  private savedMatchIds = new Set<string>();

  private readonly remoteDescriptors = new Map<string, PeerDescriptor>();
  private readonly peerEnvelopes = new Map<string, ReplicatedRoomEnvelope | null>();
  private readonly lastPongByPeer = new Map<string, number>();

  private readonly commandQueue: QueuedExecutorCommand[] = [];
  private readonly pendingCommandWaiters = new Map<string, PendingCommandWaiter>();
  private pendingProposal: PendingProposalState | null = null;
  private activeElection: ActiveElectionState | null = null;

  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private unsubTransport: Array<() => void> = [];

  private readonly listeners = new Set<() => void>();
  private readonly matchSyncListeners = new Set<(added: number) => void>();
  private readonly mediaListeners = new Set<() => void>();
  private readonly peerMediaStates = new Map<string, MediaBroadcastState>();
  private myMediaState: MediaBroadcastState | null = null;
  private myMediaPublishedAtMs: number | null = null;
  private transportStatus: TransportStatus = 'idle';
  private transportDetail: string | undefined = undefined;

  constructor(options: RoomNodeOptions) {
    this.roomCode = normalizeRoomCode(options.roomCode);
    this.profile = options.profile;
    this.isCreator = options.isCreator ?? false;
    this.initialConfig = options.initialConfig ?? createStandardRuleConfig();
    this.deviceType = options.deviceType ?? detectDeviceType();
    this.transport = options.transport;
    this.snapshotStore = options.snapshotStore;
    this.matchStore = options.matchStore;
    this.providerUrl = options.providerUrl;
    this.enableMatchArchiveSync = options.enableMatchArchiveSync ?? true;
    this.rng = options.rng ?? Math.random;
    this.now = options.now ?? (() => Date.now());
    this.botDelayRangeMs = options.botDelayRangeMs ?? [1000, 1900];
    this.botVoteDelayMs = options.botVoteDelayMs ?? DEFAULT_BOT_VOTE_DELAY_MS;
    this.molaDurationMs = options.molaDurationMs ?? DEFAULT_MOLA_DURATION_MS;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 3000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 12_000;
    this.proposalTimeoutMs = options.proposalTimeoutMs ?? 6000;
    this.electionGraceMs = options.electionGraceMs ?? 120;

    this.matchSync = new MatchArchiveSyncController({
      matchStore: this.matchStore,
      send: (peerId, msg) => this.transport.send(peerId, msg),
      onRecordsMerged: (added) => {
        for (const cb of Array.from(this.matchSyncListeners)) cb(added);
      },
    });
  }

  get peerId(): string {
    return this.transport.peerId;
  }

  /** Test ve protokol denetimi içindir; arayüzde asla gösterilmez (Madde 17). */
  isActiveExecutor(): boolean {
    return this._isExecutor;
  }

  getCurrentEpoch(): number {
    return this.currentEpoch;
  }

  getCommittedEnvelope(): ReplicatedRoomEnvelope | null {
    return this.committedEnvelope;
  }

  getState(): RoomState | null {
    return this.committedEnvelope?.roomState ?? null;
  }

  getTransportStatus(): TransportStatus {
    return this.transportStatus;
  }

  getTransportDetail(): string | undefined {
    return this.transportDetail;
  }

  getConnectedPeerCount(): number {
    return this.transport.getConnectedPeerIds().length;
  }

  getMySeat(): SeatIndex | null {
    const st = this.getState();
    if (!st) return null;
    for (const s of st.seats) {
      if (s.controller === 'human' && s.activePlayerId === this.profile.playerId) {
        return s.seat;
      }
    }
    return null;
  }

  getEligibleTakeoverSeats(): SeatSlotState[] {
    const st = this.getState();
    if (!st || (st.phase !== 'playing' && st.phase !== 'paused')) return [];
    if (this.getMySeat() !== null) return [];
    return st.seats.filter(
      (s) =>
        s.controller === 'temp_bot' ||
        (s.controller === 'human' && !s.connected) ||
        (s.controller === 'bot' && s.startedAsBot),
    );
  }

  isRoomFull(): boolean {
    const st = this.getState();
    if (!st) return false;
    if (this.getMySeat() !== null) return false;
    if (st.phase === 'lobby') {
      return st.seats.every((s) => s.controller !== 'empty');
    }
    if (st.phase === 'playing' || st.phase === 'paused') {
      const canReclaimOwn = st.seats.some(
        (s) =>
          s.originalPlayerId === this.profile.playerId &&
          ((s.controller === 'human' && !s.connected) ||
            s.controller === 'temp_bot'),
      );
      if (canReclaimOwn) return false;
      return this.getEligibleTakeoverSeats().length === 0;
    }
    return false;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  onMatchRecordsSynced(cb: (added: number) => void): () => void {
    this.matchSyncListeners.add(cb);
    return () => this.matchSyncListeners.delete(cb);
  }

  subscribeMedia(cb: () => void): () => void {
    this.mediaListeners.add(cb);
    return () => this.mediaListeners.delete(cb);
  }

  getMediaStates(): ReadonlyMap<string, MediaBroadcastState> {
    return this.peerMediaStates;
  }

  /**
   * Oyun durumundan tamamen bağımsız hafif canlı YouTube senkron yayını gönderir.
   */
  publishMediaState(
    payload: Omit<MediaBroadcastState, 'hostPlayerId' | 'hostDisplayName'>,
  ): void {
    if (this.destroyed) return;
    const state: MediaBroadcastState = {
      ...payload,
      hostPlayerId: this.profile.playerId,
      hostDisplayName: this.profile.displayName,
    };
    if (state.videoId || state.listId) {
      this.myMediaState = state;
      this.myMediaPublishedAtMs = this.now();
      this.peerMediaStates.set(state.hostPlayerId, {
        ...state,
        receivedAtMs: this.myMediaPublishedAtMs,
      });
    } else {
      this.myMediaState = null;
      this.myMediaPublishedAtMs = null;
      this.peerMediaStates.delete(state.hostPlayerId);
    }
    this.transport.broadcast({ type: 'media_sync', state });
    this.emitMediaChange();
  }

  private emitMediaChange(): void {
    for (const cb of Array.from(this.mediaListeners)) cb();
  }

  private emitChange(): void {
    for (const cb of Array.from(this.listeners)) {
      cb();
    }
  }

  private getSelfDescriptor(): PeerDescriptor {
    return {
      peerId: this.transport.peerId,
      playerId: this.profile.playerId,
      displayName: this.profile.displayName,
      deviceType: this.deviceType,
    };
  }

  private getBestLocalEnvelope(): ReplicatedRoomEnvelope | null {
    if (
      this.pendingReceivedEnvelope &&
      validateRoomSnapshotIntegrity(this.pendingReceivedEnvelope).ok
    ) {
      if (
        !this.committedEnvelope ||
        this.pendingReceivedEnvelope.version >= this.committedEnvelope.version
      ) {
        return this.pendingReceivedEnvelope;
      }
    }
    return this.committedEnvelope;
  }

  async start(): Promise<void> {
    if (this.destroyed) return;

    // 1) Yerelde kayıtlı sağlam kopya varsa yükle (Madde 18: herkes düşse bile ilk dönen kurabilir)
    const stored = this.snapshotStore.load(this.roomCode);
    if (stored && validateRoomSnapshotIntegrity(stored).ok) {
      this.committedEnvelope = stored;
      this.currentEpoch = stored.epoch;
    } else if (this.isCreator) {
      const seats: [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState] = [
        createHumanSeat(
          0,
          this.profile.playerId,
          this.profile.displayName,
          this.providerUrl,
        ),
        createEmptySeat(1),
        createEmptySeat(2),
        createEmptySeat(3),
      ];
      const initialState: RoomState = {
        roomCode: this.roomCode,
        creatorPlayerId: this.profile.playerId,
        executorPlayerId: this.profile.playerId,
        config: this.initialConfig,
        phase: 'lobby',
        seats,
        playerJoinOrder: { [this.profile.playerId]: 1 },
        nextJoinSeq: 2,
        match: null,
        finalMatchRecord: null,
        nextHandReadyPlayerIds: [],
        botContinueVotes: {},
        takeoverRequests: [],
        mola: {
          requestPlayerIds: [],
          active: false,
          endsAtMs: null,
          readyPlayerIds: [],
        },
        lastNotice: null,
      };
      const env = createReplicatedEnvelope({
        roomCode: this.roomCode,
        epoch: 1,
        version: 0,
        executorPlayerId: this.profile.playerId,
        roomState: initialState,
      });
      this.committedEnvelope = env;
      this.currentEpoch = 1;
      this.snapshotStore.save(this.roomCode, env);
    }

    // 2) Taşıyıcı olaylarını bağla
    this.unsubTransport = [
      this.transport.onPeerConnected((id) => this.handlePeerConnected(id)),
      this.transport.onPeerDisconnected((id) => this.handlePeerDisconnected(id)),
      this.transport.onMessage((id, msg) => this.handleMessage(id, msg)),
      this.transport.onStatusChange((status, detail) => {
        this.transportStatus = status;
        this.transportDetail = detail;
        this.emitChange();
      }),
    ];

    await this.transport.connect();
    if (this.destroyed) return;

    // 3) Başka bağlı cihaz yoksa ve elimizde durum varsa yürütücü olarak başla
    if (this.transport.getConnectedPeerIds().length === 0 && this.committedEnvelope) {
      this._isExecutor = true;
      const st = this.committedEnvelope.roomState;
      // Herkes düşüp ilk biz döndüysek diğer insan koltuklarını kopuk işaretleyip duraklat
      if (st.phase === 'playing' || st.phase === 'paused') {
        const nowMs = this.now();
        let changed = false;
        const nextSeats = st.seats.map((s) => {
          if (s.controller === 'human' && s.activePlayerId === this.profile.playerId) {
            if (!s.connected) {
              changed = true;
              return { ...s, connected: true, disconnectedAtMs: null };
            }
            return s;
          }
          if (
            s.controller === 'temp_bot' &&
            s.originalPlayerId === this.profile.playerId
          ) {
            changed = true;
            return {
              ...s,
              controller: 'human' as const,
              activePlayerId: this.profile.playerId,
              activeDisplayName: this.profile.displayName,
              connected: true,
              disconnectedAtMs: null,
            };
          }
          if (s.controller === 'human' && s.connected) {
            changed = true;
            return {
              ...s,
              connected: false,
              disconnectedAtMs: s.disconnectedAtMs ?? nowMs,
            };
          }
          return s;
        }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        if (changed || st.executorPlayerId !== this.profile.playerId) {
          this.currentEpoch = this.committedEnvelope.epoch + 1;
          const nextState: RoomState = {
            ...st,
            executorPlayerId: this.profile.playerId,
            seats: nextSeats,
            phase: hasBlockingPause({ ...st, seats: nextSeats }) ? 'paused' : 'playing',
          };
          this.commitNextState(nextState);
        }
      }
      this.scheduleBotIfNeeded();
    }

    this.startTimers();
    this.emitChange();
  }

  private startTimers(): void {
    if (this.tickTimer !== null) clearInterval(this.tickTimer);
    this.tickTimer = setInterval(() => {
      if (!this.destroyed) this.onExecutorTick();
    }, 1000);

    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.destroyed) this.onHeartbeatTick();
    }, this.heartbeatIntervalMs);
  }

  private onHeartbeatTick(): void {
    const nowMs = this.now();
    for (const remoteId of this.transport.getConnectedPeerIds()) {
      const last = this.lastPongByPeer.get(remoteId);
      if (last !== undefined && nowMs - last > this.heartbeatTimeoutMs) {
        if (this.transport.dropPeer) {
          this.transport.dropPeer(remoteId);
        } else {
          this.handlePeerDisconnected(remoteId);
        }
        continue;
      }
      this.transport.send(remoteId, { type: 'ping', sentAtMs: nowMs });
    }
  }

  private onExecutorTick(): void {
    if (!this._isExecutor || !this.committedEnvelope || this.pendingProposal) return;
    const st = this.committedEnvelope.roomState;
    if (st.phase !== 'paused' && st.phase !== 'playing') return;

    const nowMs = this.now();
    let nextState = st;
    let changed = false;

    // 1) Kopmadan 60 sn sonra "Botla devam" oylamasını aç (Madde 20)
    const nextVotes: Partial<Record<SeatIndex, BotContinueVote>> = {
      ...nextState.botContinueVotes,
    };
    for (const seat of nextState.seats) {
      if (
        seat.controller === 'human' &&
        !seat.connected &&
        seat.disconnectedAtMs !== null &&
        nowMs - seat.disconnectedAtMs >= this.botVoteDelayMs &&
        !nextVotes[seat.seat]
      ) {
        nextVotes[seat.seat] = {
          seat: seat.seat,
          openedAtMs: nowMs,
          yesPlayerIds: [],
          noPlayerIds: [],
        };
        changed = true;
      }
    }
    if (changed) {
      nextState = {
        ...nextState,
        botContinueVotes: nextVotes,
      };
    }

    // 2) Mola süresi dolduysa bitir (Madde 20)
    if (
      nextState.mola.active &&
      nextState.mola.endsAtMs !== null &&
      nowMs >= nextState.mola.endsAtMs
    ) {
      const clearedMola = {
        requestPlayerIds: [],
        active: false,
        endsAtMs: null,
        readyPlayerIds: [],
      };
      const nextPhase = hasBlockingPause({ ...nextState, mola: clearedMola })
        ? 'paused'
        : 'playing';
      nextState = {
        ...nextState,
        mola: clearedMola,
        phase: nextPhase,
        lastNotice: 'Mola sona erdi, oyun devam ediyor.',
      };
      changed = true;
    }

    if (changed) {
      this.commitNextState(nextState);
    }
  }

  /** Mobil ekran kilidi / uygulama değişimi: anında kopma bildirir (Madde 20). */
  notifyVisibilityHidden(): void {
    if (this.destroyed) return;
    const st = this.getState();
    if (!st || (st.phase !== 'playing' && st.phase !== 'paused')) return;
    if (this.getMySeat() === null) return;
    void this.submitCommand({ type: 'presence_away' });
  }

  notifyVisibilityVisible(): void {
    if (this.destroyed) return;
    const st = this.getState();
    if (!st) return;
    void this.submitCommand({
      type: 'presence_back',
      displayName: this.profile.displayName,
    });
  }

  // --- BAĞLANTI & MESAJ YÖNETİMİ ---
  private handlePeerConnected(remotePeerId: string): void {
    if (this.destroyed) return;
    this.lastPongByPeer.set(remotePeerId, this.now());

    this.transport.send(remotePeerId, {
      type: 'hello',
      descriptor: this.getSelfDescriptor(),
      knownPeerIds: this.transport.getConnectedPeerIds(),
      latestEnvelope: this.getBestLocalEnvelope(),
    });

    if (this.enableMatchArchiveSync) {
      void this.matchSync.onPeerConnected(remotePeerId);
    }
    if (this.myMediaState && (this.myMediaState.videoId || this.myMediaState.listId)) {
      const nowMs = this.now();
      const elapsedMs =
        this.myMediaPublishedAtMs !== null
          ? Math.max(0, nowMs - this.myMediaPublishedAtMs)
          : 0;
      const freshPosition =
        this.myMediaState.playbackState === 'playing' && elapsedMs >= 500
          ? this.myMediaState.positionSec + elapsedMs / 1000
          : this.myMediaState.positionSec;
      this.transport.send(remotePeerId, {
        type: 'media_sync',
        state: {
          ...this.myMediaState,
          positionSec: freshPosition,
          updatedAtMs: nowMs,
        },
      });
    }
    this.emitChange();
  }

  private handlePeerDisconnected(remotePeerId: string): void {
    if (this.destroyed) return;
    const desc = this.remoteDescriptors.get(remotePeerId);
    this.remoteDescriptors.delete(remotePeerId);
    this.peerEnvelopes.delete(remotePeerId);
    this.lastPongByPeer.delete(remotePeerId);

    // Bağlı eş kalmadıysa bekleyen onaysız öneriyi kesinleştirme (Madde 18)
    if (
      this.pendingProposal &&
      this.transport.getConnectedPeerIds().length === 0 &&
      this.pendingProposal.ackedBy.size === 0
    ) {
      clearTimeout(this.pendingProposal.timer);
      const failed = this.pendingProposal;
      this.pendingProposal = null;
      failed.onFailed('Diğer cihazların bağlantısı kesildi; hamle kesinleşmedi.');
    }

    if (this.activeElection) {
      this.activeElection.expectedPeerIds.delete(remotePeerId);
      if (this.activeElection.ackedPeerIds.size >= this.activeElection.expectedPeerIds.size) {
        this.finalizeElection();
      }
    }

    const st = this.getState();
    const disconnectedPlayerId = desc?.playerId ?? null;

    if (
      disconnectedPlayerId &&
      this.peerMediaStates.has(disconnectedPlayerId)
    ) {
      this.peerMediaStates.delete(disconnectedPlayerId);
      this.emitMediaChange();
    }

    if (
      st &&
      disconnectedPlayerId &&
      disconnectedPlayerId === st.executorPlayerId &&
      !this._isExecutor
    ) {
      this.maybeStartExecutorElection(disconnectedPlayerId);
    } else if (this._isExecutor && st && disconnectedPlayerId) {
      this.handleSeatedPlayerDisconnectOnExecutor(disconnectedPlayerId);
    }

    this.emitChange();
  }

  private handleSeatedPlayerDisconnectOnExecutor(playerId: string): void {
    const st = this.getState();
    if (!st) return;

    if (st.phase === 'lobby') {
      const idx = st.seats.findIndex(
        (s) => s.controller === 'human' && s.activePlayerId === playerId,
      );
      if (idx === -1) return;
      const nextSeats = st.seats.map((s, i) =>
        i === idx ? createEmptySeat(s.seat) : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
      this.commitNextState({
        ...st,
        seats: nextSeats,
      });
      return;
    }

    if (st.phase === 'playing' || st.phase === 'paused') {
      const seat = st.seats.find(
        (s) =>
          s.controller === 'human' &&
          s.activePlayerId === playerId &&
          s.connected,
      );
      if (!seat) return;

      const nowMs = this.now();
      const nextSeats = st.seats.map((s) =>
        s.seat === seat.seat
          ? { ...s, connected: false, disconnectedAtMs: nowMs }
          : s,
      ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

      this.commitNextState({
        ...st,
        seats: nextSeats,
        phase: 'paused',
        lastNotice: `${seat.activeDisplayName} bağlantısı koptu; oyun durdu.`,
      });
    }
  }

  private handleMessage(remotePeerId: string, msg: NetMessage): void {
    if (this.destroyed) return;
    this.lastPongByPeer.set(remotePeerId, this.now());

    if (
      msg.type === 'match_sync_ids' ||
      msg.type === 'match_sync_request' ||
      msg.type === 'match_sync_records'
    ) {
      void this.matchSync.handleMessage(remotePeerId, msg);
      return;
    }

    if (msg.type === 'media_sync') {
      const s = msg.state;
      if (s && typeof s.hostPlayerId === 'string') {
        if (s.videoId || s.listId) {
          this.peerMediaStates.set(s.hostPlayerId, {
            ...s,
            receivedAtMs: this.now(),
          });
        } else {
          this.peerMediaStates.delete(s.hostPlayerId);
        }
        this.emitMediaChange();
      }
      return;
    }

    switch (msg.type) {
      case 'ping':
        this.transport.send(remotePeerId, {
          type: 'pong',
          sentAtMs: msg.sentAtMs,
        });
        return;

      case 'pong':
        return;

      case 'peer_list':
        for (const id of msg.knownPeerIds) {
          if (id !== this.transport.peerId) {
            this.transport.connectToPeer(id);
          }
        }
        return;

      case 'hello':
        this.handleHello(remotePeerId, msg);
        return;

      case 'command':
        this.handleIncomingCommand(remotePeerId, msg);
        return;

      case 'command_result': {
        const waiter = this.pendingCommandWaiters.get(msg.requestId);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.pendingCommandWaiters.delete(msg.requestId);
          waiter.resolve({
            ok: msg.ok,
            ...(msg.error !== undefined ? { error: msg.error } : {}),
            ...(msg.reverted !== undefined ? { reverted: msg.reverted } : {}),
          });
        }
        return;
      }

      case 'executor_claim':
        this.handleExecutorClaim(remotePeerId, msg);
        return;

      case 'executor_ack':
        this.handleExecutorAck(remotePeerId, msg);
        return;

      case 'executor_reject':
        this.handleExecutorReject(remotePeerId, msg);
        return;

      case 'state_proposal':
        this.handleStateProposal(remotePeerId, msg.envelope);
        return;

      case 'state_ack':
        this.handleStateAck(msg);
        return;

      case 'state_commit':
        this.handleStateCommit(remotePeerId, msg);
        return;

      case 'state_sync_request':
        this.transport.send(remotePeerId, {
          type: 'state_sync_response',
          envelope: this.getBestLocalEnvelope(),
        });
        return;

      case 'state_sync_response':
        this.handleStateSyncResponse(remotePeerId, msg.envelope);
        return;
    }
  }

  private handleHello(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'hello' }>,
  ): void {
    this.remoteDescriptors.set(remotePeerId, msg.descriptor);
    this.peerEnvelopes.set(remotePeerId, msg.latestEnvelope);

    for (const id of msg.knownPeerIds) {
      if (id !== this.transport.peerId) {
        this.transport.connectToPeer(id);
      }
    }

    // Çift yürütücü (split-brain) algılama ve tek yürütücüye indirme (Madde 18 & 21a)
    if (
      this._isExecutor &&
      msg.latestEnvelope &&
      validateRoomSnapshotIntegrity(msg.latestEnvelope).ok &&
      msg.latestEnvelope.executorPlayerId === msg.descriptor.playerId &&
      msg.descriptor.playerId !== this.profile.playerId
    ) {
      const joinOrder =
        this.committedEnvelope?.roomState.playerJoinOrder ??
        msg.latestEnvelope.roomState.playerJoinOrder;
      const remoteWins = isHigherAuthority(
        { epoch: msg.latestEnvelope.epoch, peer: msg.descriptor },
        { epoch: this.currentEpoch, peer: this.getSelfDescriptor() },
        joinOrder,
      );
      if (remoteWins) {
        this.stepDown();
      } else {
        // Biz yetkili kalıyoruz; epoch'u en az karşı tarafın üstüne çıkarıp reddet
        if (this.currentEpoch <= msg.latestEnvelope.epoch) {
          this.currentEpoch = msg.latestEnvelope.epoch + 1;
        }
        this.transport.send(remotePeerId, {
          type: 'executor_reject',
          epoch: this.currentEpoch,
          preferredExecutorPlayerId: this.profile.playerId,
          currentEnvelope: this.committedEnvelope,
        });
      }
    }

    // Kopya bütünlüğü ve uzlaştırma
    this.reconcileWithKnownEnvelopes();

    const st = this.getState();
    if (!st) return;

    // Eğer yürütücüysek ve bağlanan oyuncu kopmuş bir koltuğun asıl oyuncusuysa hemen geri oturt
    if (this._isExecutor) {
      const returningSeat = st.seats.find(
        (s) =>
          s.originalPlayerId === msg.descriptor.playerId &&
          ((s.controller === 'human' && !s.connected) ||
            s.controller === 'temp_bot'),
      );
      if (returningSeat) {
        this.enqueueExecutorCommand({
          requestId: `rejoin-${generateUuid()}`,
          fromPlayerId: msg.descriptor.playerId,
          fromPeerId: remotePeerId,
          command: {
            type: 'presence_back',
            displayName: msg.descriptor.displayName,
          },
        });
      }
    } else {
      this.maybeAutoJoinRoom();
    }

    this.emitChange();
  }

  private maybeAutoJoinRoom(): void {
    if (
      this._isExecutor ||
      this.autoJoinInFlight ||
      this.intentionallyLeft ||
      this.getMySeat() !== null
    ) {
      return;
    }
    const st = this.getState();
    if (!st) return;

    if (st.phase === 'lobby') {
      if (!st.seats.some((s) => s.controller === 'empty')) {
        return;
      }
      this.autoJoinInFlight = true;
      void this.submitCommand({
        type: 'join_room',
        displayName: this.profile.displayName,
        peerId: this.transport.peerId,
        ...(this.providerUrl !== undefined
          ? { providerUrl: this.providerUrl }
          : {}),
      }).finally(() => {
        this.autoJoinInFlight = false;
      });
    } else if (st.phase === 'playing' || st.phase === 'paused') {
      const isReturning = st.seats.some(
        (s) =>
          s.originalPlayerId === this.profile.playerId &&
          ((s.controller === 'human' && !s.connected) ||
            s.controller === 'temp_bot'),
      );
      if (isReturning) {
        this.autoJoinInFlight = true;
        void this.submitCommand({
          type: 'presence_back',
          displayName: this.profile.displayName,
        }).finally(() => {
          this.autoJoinInFlight = false;
        });
      }
    }
  }

  /**
   * Tüm bilinen yerel + eş kopyalarını Madde 18 kurallarına göre uzlaştırır.
   * Testler ve canlı iyileştirme için doğrudan da çağrılabilir.
   */
  triggerReconciliation(): void {
    if (this.destroyed) return;
    // Yereldeki snapshotStore dışarıdan bozulduysa tekrar oku
    const diskEnv = this.snapshotStore.load(this.roomCode);
    if (diskEnv !== null && !validateRoomSnapshotIntegrity(diskEnv).ok) {
      this.committedEnvelope = diskEnv;
    }
    this.reconcileWithKnownEnvelopes();
  }

  private reconcileWithKnownEnvelopes(): void {
    const candidates: SnapshotCandidate[] = [
      {
        peerId: this.transport.peerId || 'self',
        isExecutor: this._isExecutor,
        envelope: this.getBestLocalEnvelope(),
      },
    ];

    const currentExecId = this.committedEnvelope?.executorPlayerId ?? null;
    for (const [peerId, env] of this.peerEnvelopes.entries()) {
      const desc = this.remoteDescriptors.get(peerId);
      const isExec =
        desc !== undefined &&
        (desc.playerId === currentExecId ||
          (env !== null && env.executorPlayerId === desc.playerId));
      candidates.push({
        peerId,
        isExecutor: isExec,
        envelope: env,
      });
    }

    const res = reconcileSnapshots(candidates);

    if (res.status === 'empty') return;

    if (res.status === 'all_corrupt') {
      // Yalnızca yürütücü (veya bağlı en öncelikli eş) yeni el dağıtır
      const canRecover =
        this._isExecutor || this.isSelfElectedAmongConnected();
      if (canRecover && res.fallbackEnvelope?.roomState.match) {
        this.recoverAllCorruptAndRedeal(res.fallbackEnvelope);
      }
      return;
    }

    // Sağlam kazanan kopya var
    const winner = res.winner;
    const localValid =
      this.committedEnvelope !== null &&
      validateRoomSnapshotIntegrity(this.committedEnvelope).ok;

    const shouldAdopt =
      !localValid ||
      !this.committedEnvelope ||
      winner.version > this.committedEnvelope.version ||
      (winner.version === this.committedEnvelope.version &&
        winner.stateHash !== this.committedEnvelope.stateHash);

    if (shouldAdopt) {
      const prevEpoch = this.currentEpoch;
      this.committedEnvelope = winner;
      this.pendingReceivedEnvelope = null;
      this.currentEpoch = Math.max(prevEpoch, winner.epoch);
      this.snapshotStore.save(this.roomCode, winner);
      this.maybeSaveFinalMatchRecord(winner.roomState);
      if (winner.executorPlayerId !== this.profile.playerId && this._isExecutor) {
        // Yalnızca kazanan daha yüksek epoch'taysa geri çekil
        if (winner.epoch > prevEpoch) {
          this.stepDown();
        }
      }
      this.emitChange();
    }

    // Yürütücü isek bozuk veya eski kopyası olan eşleri anında sağlam kopyayla yenile
    if (this._isExecutor && this.committedEnvelope) {
      const toHeal = new Set([...res.corruptPeerIds, ...res.outdatedPeerIds]);
      toHeal.delete(this.transport.peerId);
      toHeal.delete('self');
      for (const peerId of toHeal) {
        this.transport.send(peerId, {
          type: 'state_sync_response',
          envelope: this.committedEnvelope,
        });
      }
    }
  }

  private recoverAllCorruptAndRedeal(
    fallbackEnvelope: ReplicatedRoomEnvelope,
  ): void {
    const rawState = fallbackEnvelope.roomState;
    if (!rawState.match) return;

    this._isExecutor = true;
    this.currentEpoch = Math.max(this.currentEpoch, fallbackEnvelope.epoch) + 1;

    const redealtMatch = redealOkey101CurrentHand(rawState.match, this.rng);
    const nextState: RoomState = {
      ...rawState,
      executorPlayerId: this.profile.playerId,
      match: redealtMatch,
      finalMatchRecord: null,
      nextHandReadyPlayerIds: [],
      lastNotice:
        'Hiç sağlam kopya bulunamadığı için bu el önceki puanlarla yeniden dağıtıldı.',
    };

    const freshEnv = createReplicatedEnvelope({
      roomCode: this.roomCode,
      epoch: this.currentEpoch,
      version: Math.max(0, fallbackEnvelope.version) + 1,
      executorPlayerId: this.profile.playerId,
      roomState: nextState,
    });

    this.committedEnvelope = freshEnv;
    this.pendingReceivedEnvelope = null;
    this.snapshotStore.save(this.roomCode, freshEnv);

    // Tüm eşlere sağlam kopyayı zorla gönder
    for (const peerId of this.transport.getConnectedPeerIds()) {
      this.peerEnvelopes.set(peerId, freshEnv);
      this.transport.send(peerId, {
        type: 'state_sync_response',
        envelope: freshEnv,
      });
    }

    this.scheduleBotIfNeeded();
    this.emitChange();
  }

  private handleStateSyncResponse(
    remotePeerId: string,
    envelope: ReplicatedRoomEnvelope | null,
  ): void {
    this.peerEnvelopes.set(remotePeerId, envelope);
    if (!envelope || !validateRoomSnapshotIntegrity(envelope).ok) {
      return;
    }

    const localValid =
      this.committedEnvelope !== null &&
      validateRoomSnapshotIntegrity(this.committedEnvelope).ok;

    if (
      !localValid ||
      !this.committedEnvelope ||
      envelope.version > this.committedEnvelope.version ||
      (envelope.version === this.committedEnvelope.version &&
        envelope.epoch >= this.committedEnvelope.epoch &&
        envelope.stateHash !== this.committedEnvelope.stateHash)
    ) {
      this.committedEnvelope = envelope;
      this.pendingReceivedEnvelope = null;
      this.currentEpoch = Math.max(this.currentEpoch, envelope.epoch);
      this.snapshotStore.save(this.roomCode, envelope);
      this.maybeSaveFinalMatchRecord(envelope.roomState);
      this.maybeAutoJoinRoom();
      this.emitChange();
    }
  }

  // --- YÜRÜTÜCÜ SEÇİMİ & SPLİT-BRAIN ENGELLEME ---
  private getConnectedDescriptors(): PeerDescriptor[] {
    return [this.getSelfDescriptor(), ...this.remoteDescriptors.values()];
  }

  private isSelfElectedAmongConnected(): boolean {
    const joinOrder = this.committedEnvelope?.roomState.playerJoinOrder ?? {};
    const elected = electExecutor(this.getConnectedDescriptors(), joinOrder);
    return elected?.playerId === this.profile.playerId;
  }

  private stepDown(): void {
    this._isExecutor = false;
    this.clearBotTimer();
    if (this.pendingProposal) {
      clearTimeout(this.pendingProposal.timer);
      const p = this.pendingProposal;
      this.pendingProposal = null;
      p.onFailed('Yürütücü devredildi.');
    }
    if (this.activeElection) {
      clearTimeout(this.activeElection.timer);
      this.activeElection = null;
    }
    this.commandQueue.length = 0;
  }

  private maybeStartExecutorElection(droppedExecutorPlayerId: string): void {
    if (this._isExecutor || this.activeElection) return;
    const st = this.getState();
    const joinOrder = st?.playerJoinOrder ?? {};
    const connected = this.getConnectedDescriptors().filter(
      (d) => d.playerId !== droppedExecutorPlayerId,
    );
    const elected = electExecutor(connected, joinOrder);
    if (!elected || elected.playerId !== this.profile.playerId) return;

    const nextEpoch = Math.max(this.currentEpoch, this.committedEnvelope?.epoch ?? 0) + 1;
    const expected = new Set(this.transport.getConnectedPeerIds());

    const timer = setTimeout(() => {
      this.finalizeElection();
    }, this.electionGraceMs);

    this.activeElection = {
      epoch: nextEpoch,
      expectedPeerIds: expected,
      ackedPeerIds: new Set(),
      envelopes: new Map([
        [this.transport.peerId, this.getBestLocalEnvelope()],
      ]),
      timer,
    };

    this.transport.broadcast({
      type: 'executor_claim',
      epoch: nextEpoch,
      claimant: this.getSelfDescriptor(),
      latestEnvelope: this.getBestLocalEnvelope(),
    });

    if (expected.size === 0) {
      this.finalizeElection();
    }
  }

  private handleExecutorClaim(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'executor_claim' }>,
  ): void {
    this.remoteDescriptors.set(remotePeerId, msg.claimant);
    this.peerEnvelopes.set(remotePeerId, msg.latestEnvelope);

    const joinOrder =
      this.committedEnvelope?.roomState.playerJoinOrder ??
      msg.latestEnvelope?.roomState.playerJoinOrder ??
      {};

    // Bağlı eşler içinde daha yüksek öncelikli bir aday var mı?
    const connected = this.getConnectedDescriptors();
    const preferred = electExecutor(connected, joinOrder);

    const selfPriorityHigher =
      this._isExecutor &&
      !isHigherAuthority(
        { epoch: msg.epoch, peer: msg.claimant },
        { epoch: this.currentEpoch, peer: this.getSelfDescriptor() },
        joinOrder,
      );

    if (selfPriorityHigher) {
      this.transport.send(remotePeerId, {
        type: 'executor_reject',
        epoch: this.currentEpoch,
        preferredExecutorPlayerId: this.profile.playerId,
        currentEnvelope: this.committedEnvelope,
      });
      return;
    }

    if (
      msg.epoch < this.currentEpoch ||
      (msg.epoch === this.currentEpoch &&
        preferred &&
        preferred.playerId !== msg.claimant.playerId &&
        !isHigherAuthority(
          { epoch: msg.epoch, peer: msg.claimant },
          { epoch: this.currentEpoch, peer: preferred },
          joinOrder,
        ))
    ) {
      this.transport.send(remotePeerId, {
        type: 'executor_reject',
        epoch: this.currentEpoch,
        preferredExecutorPlayerId: preferred?.playerId ?? this.profile.playerId,
        currentEnvelope: this.committedEnvelope,
      });
      return;
    }

    // Kabul et ve varsa kendi yürütücülüğümüzden geri çekil
    if (this._isExecutor || this.activeElection) {
      this.stepDown();
    }
    this.currentEpoch = msg.epoch;
    this.transport.send(remotePeerId, {
      type: 'executor_ack',
      epoch: msg.epoch,
      fromPeerId: this.transport.peerId,
      fromPlayerId: this.profile.playerId,
      latestEnvelope: this.getBestLocalEnvelope(),
    });
  }

  private handleExecutorAck(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'executor_ack' }>,
  ): void {
    if (!this.activeElection || msg.epoch !== this.activeElection.epoch) return;
    this.activeElection.ackedPeerIds.add(remotePeerId);
    this.activeElection.envelopes.set(remotePeerId, msg.latestEnvelope);
    this.peerEnvelopes.set(remotePeerId, msg.latestEnvelope);

    if (
      this.activeElection.ackedPeerIds.size >=
      this.activeElection.expectedPeerIds.size
    ) {
      this.finalizeElection();
    }
  }

  private handleExecutorReject(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'executor_reject' }>,
  ): void {
    this.peerEnvelopes.set(remotePeerId, msg.currentEnvelope);
    if (msg.epoch >= this.currentEpoch) {
      this.stepDown();
      this.currentEpoch = msg.epoch;
      if (msg.currentEnvelope && validateRoomSnapshotIntegrity(msg.currentEnvelope).ok) {
        this.committedEnvelope = msg.currentEnvelope;
        this.pendingReceivedEnvelope = null;
        this.snapshotStore.save(this.roomCode, msg.currentEnvelope);
      }
      this.emitChange();
    }
  }

  private finalizeElection(): void {
    if (!this.activeElection || this.destroyed) return;
    const election = this.activeElection;
    clearTimeout(election.timer);
    this.activeElection = null;

    this._isExecutor = true;
    this.currentEpoch = election.epoch;

    // Toplanan tüm kopyaları uzlaştır (eski yürütücünün düşmeden hemen önce 1 eşe kopyaladığı V+1 korunur!)
    const candidates: SnapshotCandidate[] = [];
    for (const [peerId, env] of election.envelopes.entries()) {
      candidates.push({
        peerId,
        isExecutor: peerId === this.transport.peerId,
        envelope: env,
      });
    }

    const res = reconcileSnapshots(candidates);
    if (res.status === 'all_corrupt' && res.fallbackEnvelope?.roomState.match) {
      this.recoverAllCorruptAndRedeal(res.fallbackEnvelope);
      return;
    }

    if (res.status === 'resolved') {
      this.committedEnvelope = res.winner;
      this.pendingReceivedEnvelope = null;
      this.snapshotStore.save(this.roomCode, res.winner);
      this.maybeSaveFinalMatchRecord(res.winner.roomState);
    }

    const st = this.getState();
    if (!st) return;

    // Şu an bağlı olmayan insan koltuklarını kopuk işaretle
    const connectedPlayerIds = new Set(
      this.getConnectedDescriptors().map((d) => d.playerId),
    );
    const nowMs = this.now();
    let anyDisconnected = false;
    const nextSeats = st.seats.map((s) => {
      if (
        s.controller === 'human' &&
        s.activePlayerId &&
        !connectedPlayerIds.has(s.activePlayerId)
      ) {
        if (st.phase === 'lobby') {
          return createEmptySeat(s.seat);
        }
        anyDisconnected = true;
        return {
          ...s,
          connected: false,
          disconnectedAtMs: s.disconnectedAtMs ?? nowMs,
        };
      }
      return s;
    }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

    const nextPhase =
      st.phase === 'playing' || st.phase === 'paused'
        ? hasBlockingPause({ ...st, seats: nextSeats })
          ? 'paused'
          : 'playing'
        : st.phase;

    const nextState: RoomState = {
      ...st,
      executorPlayerId: this.profile.playerId,
      seats: nextSeats,
      phase: nextPhase,
      lastNotice: anyDisconnected
        ? 'Oyuncu bağlantısı koptu; oyun durdu.'
        : st.lastNotice,
    };

    this.commitNextState(nextState);
  }

  // --- KOPYALAMA & KESİNLEŞTİRME (MADDE 18) ---
  private commitNextState(
    nextRoomState: RoomState,
    onDone?: (res: RoomCommandResult) => void,
  ): void {
    if (!this._isExecutor || this.destroyed) {
      onDone?.({ ok: false, error: 'Yürütücü aktif değil.' });
      return;
    }

    const nextVersion = (this.committedEnvelope?.version ?? -1) + 1;
    const envelope = createReplicatedEnvelope({
      roomCode: this.roomCode,
      epoch: this.currentEpoch,
      version: nextVersion,
      executorPlayerId: this.profile.playerId,
      roomState: nextRoomState,
    });

    const connectedPeers = this.transport.getConnectedPeerIds();
    if (connectedPeers.length === 0) {
      this.committedEnvelope = envelope;
      this.pendingReceivedEnvelope = null;
      this.snapshotStore.save(this.roomCode, envelope);
      this.maybeSaveFinalMatchRecord(envelope.roomState);
      this.emitChange();
      this.scheduleBotIfNeeded();
      onDone?.({ ok: true });
      this.drainCommandQueue();
      return;
    }

    const timer = setTimeout(() => {
      if (!this.pendingProposal || this.pendingProposal.envelope.version !== envelope.version) {
        return;
      }
      const failed = this.pendingProposal;
      this.pendingProposal = null;
      failed.onFailed('Diğer cihazdan kopya onayı alınamadı; hamle kesinleşmedi.');
      this.drainCommandQueue();
    }, this.proposalTimeoutMs);

    this.pendingProposal = {
      envelope,
      ackedBy: new Set<string>(),
      timer,
      onCommitted: () => {
        onDone?.({ ok: true });
      },
      onFailed: (reason) => {
        onDone?.({ ok: false, error: reason });
      },
    };

    this.transport.broadcast({
      type: 'state_proposal',
      envelope,
    });
  }

  private handleStateProposal(
    remotePeerId: string,
    envelope: ReplicatedRoomEnvelope,
  ): void {
    const check = validateRoomSnapshotIntegrity(envelope);
    if (!check.ok) {
      // Bozuk kopya kesinlikle kabul edilmez ve onaylanmaz!
      this.transport.send(remotePeerId, {
        type: 'state_sync_request',
        reason: check.reason,
      });
      return;
    }

    const senderDesc = this.remoteDescriptors.get(remotePeerId);
    const joinOrder =
      this.committedEnvelope?.roomState.playerJoinOrder ??
      envelope.roomState.playerJoinOrder;

    // Eski epoch'tan gelen yetkisiz öneriyi reddet
    if (envelope.epoch < this.currentEpoch) {
      this.transport.send(remotePeerId, {
        type: 'executor_reject',
        epoch: this.currentEpoch,
        preferredExecutorPlayerId:
          this.committedEnvelope?.executorPlayerId ?? this.profile.playerId,
        currentEnvelope: this.committedEnvelope,
      });
      return;
    }

    if (this._isExecutor && envelope.executorPlayerId !== this.profile.playerId) {
      const incomingPeer = senderDesc ?? {
        playerId: envelope.executorPlayerId,
        deviceType: 'desktop' as DeviceType,
      };
      if (
        isHigherAuthority(
          { epoch: envelope.epoch, peer: incomingPeer },
          { epoch: this.currentEpoch, peer: this.getSelfDescriptor() },
          joinOrder,
        )
      ) {
        this.stepDown();
      } else {
        this.transport.send(remotePeerId, {
          type: 'executor_reject',
          epoch: this.currentEpoch,
          preferredExecutorPlayerId: this.profile.playerId,
          currentEnvelope: this.committedEnvelope,
        });
        return;
      }
    }

    this.currentEpoch = Math.max(this.currentEpoch, envelope.epoch);
    this.pendingReceivedEnvelope = envelope;
    this.peerEnvelopes.set(remotePeerId, envelope);
    // Öneri yerelde hemen saklanır (yürütücü commit öncesi düşse bile V+1 kaybolmaz)
    this.snapshotStore.save(this.roomCode, envelope);

    this.transport.send(remotePeerId, {
      type: 'state_ack',
      epoch: envelope.epoch,
      version: envelope.version,
      stateHash: envelope.stateHash,
      fromPlayerId: this.profile.playerId,
    });
  }

  private handleStateAck(msg: Extract<NetMessage, { type: 'state_ack' }>): void {
    if (!this._isExecutor || !this.pendingProposal) return;
    const p = this.pendingProposal;
    if (
      msg.epoch !== p.envelope.epoch ||
      msg.version !== p.envelope.version ||
      msg.stateHash !== p.envelope.stateHash
    ) {
      return;
    }

    p.ackedBy.add(msg.fromPlayerId);
    // Madde 18: Bağlı başka cihaz varsa en az 1 diğer cihaza kopyalanınca kesinleşir!
    if (p.ackedBy.size >= 1) {
      clearTimeout(p.timer);
      this.pendingProposal = null;
      this.committedEnvelope = p.envelope;
      this.pendingReceivedEnvelope = null;
      this.snapshotStore.save(this.roomCode, p.envelope);
      this.maybeSaveFinalMatchRecord(p.envelope.roomState);

      this.transport.broadcast({
        type: 'state_commit',
        epoch: p.envelope.epoch,
        version: p.envelope.version,
        stateHash: p.envelope.stateHash,
      });

      this.emitChange();
      p.onCommitted();
      this.scheduleBotIfNeeded();
      this.drainCommandQueue();
    }
  }

  private handleStateCommit(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'state_commit' }>,
  ): void {
    if (msg.epoch < this.currentEpoch) return;

    if (
      this.pendingReceivedEnvelope &&
      this.pendingReceivedEnvelope.epoch === msg.epoch &&
      this.pendingReceivedEnvelope.version === msg.version &&
      this.pendingReceivedEnvelope.stateHash === msg.stateHash
    ) {
      this.committedEnvelope = this.pendingReceivedEnvelope;
      this.pendingReceivedEnvelope = null;
      this.currentEpoch = msg.epoch;
      this.snapshotStore.save(this.roomCode, this.committedEnvelope);
      this.maybeSaveFinalMatchRecord(this.committedEnvelope.roomState);
      if (!this._isExecutor) {
        this.maybeAutoJoinRoom();
      }
      this.emitChange();
      return;
    }

    if (
      !this.committedEnvelope ||
      this.committedEnvelope.version < msg.version ||
      this.committedEnvelope.stateHash !== msg.stateHash
    ) {
      this.transport.send(remotePeerId, {
        type: 'state_sync_request',
        reason: 'missing_commit_envelope',
      });
    }
  }

  // --- KOMUT İLETİMİ & YÜRÜTÜCÜ İŞLEME ---
  submitCommand(command: RoomCommand): Promise<RoomCommandResult> {
    if (this.destroyed) {
      return Promise.resolve({ ok: false, error: 'Oda bağlantısı kapalı.' });
    }
    if (command.type === 'leave_room') {
      this.intentionallyLeft = true;
    }

    const requestId = `cmd-${generateUuid()}`;

    if (this._isExecutor) {
      return new Promise<RoomCommandResult>((resolve) => {
        const timer = setTimeout(() => {
          this.pendingCommandWaiters.delete(requestId);
          resolve({ ok: false, error: 'Hamle zaman aşımına uğradı.' });
        }, this.proposalTimeoutMs + 2000);

        this.pendingCommandWaiters.set(requestId, { resolve, timer });
        this.enqueueExecutorCommand({
          requestId,
          fromPlayerId: this.profile.playerId,
          fromPeerId: null,
          command,
        });
      });
    }

    const execPeerId = this.findExecutorPeerId();
    if (!execPeerId) {
      return Promise.resolve({
        ok: false,
        error: 'Oda bağlantısı henüz hazır değil.',
      });
    }

    return new Promise<RoomCommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingCommandWaiters.delete(requestId);
        resolve({ ok: false, error: 'Hamle yanıtı alınamadı.' });
      }, this.proposalTimeoutMs + 2500);

      this.pendingCommandWaiters.set(requestId, { resolve, timer });
      const sent = this.transport.send(execPeerId, {
        type: 'command',
        requestId,
        fromPlayerId: this.profile.playerId,
        command,
      });
      if (!sent) {
        clearTimeout(timer);
        this.pendingCommandWaiters.delete(requestId);
        resolve({ ok: false, error: 'Hamle gönderilemedi.' });
      }
    });
  }

  private findExecutorPeerId(): string | null {
    const execPlayerId = this.committedEnvelope?.executorPlayerId ?? null;
    if (execPlayerId) {
      for (const [peerId, desc] of this.remoteDescriptors.entries()) {
        if (desc.playerId === execPlayerId) return peerId;
      }
    }
    // Henüz envelope yoksa bağlı ilk eşe yolla
    const peers = this.transport.getConnectedPeerIds();
    return peers[0] ?? null;
  }

  private handleIncomingCommand(
    remotePeerId: string,
    msg: Extract<NetMessage, { type: 'command' }>,
  ): void {
    if (!this._isExecutor) {
      this.transport.send(remotePeerId, {
        type: 'command_result',
        requestId: msg.requestId,
        ok: false,
        error: 'Yürütücü değişti, lütfen tekrar deneyin.',
      });
      return;
    }

    this.enqueueExecutorCommand({
      requestId: msg.requestId,
      fromPlayerId: msg.fromPlayerId,
      fromPeerId: remotePeerId,
      command: msg.command,
    });
  }

  private enqueueExecutorCommand(item: QueuedExecutorCommand): void {
    this.commandQueue.push(item);
    this.drainCommandQueue();
  }

  private drainCommandQueue(): void {
    if (!this._isExecutor || this.pendingProposal || this.commandQueue.length === 0) {
      return;
    }
    const next = this.commandQueue.shift()!;
    this.executeCommandOnExecutor(next);
  }

  private replyCommand(item: QueuedExecutorCommand, res: RoomCommandResult): void {
    if (item.fromPeerId) {
      this.transport.send(item.fromPeerId, {
        type: 'command_result',
        requestId: item.requestId,
        ok: res.ok,
        ...(res.error !== undefined ? { error: res.error } : {}),
        ...(res.reverted !== undefined ? { reverted: res.reverted } : {}),
      });
    } else {
      const waiter = this.pendingCommandWaiters.get(item.requestId);
      if (waiter) {
        clearTimeout(waiter.timer);
        this.pendingCommandWaiters.delete(item.requestId);
        waiter.resolve(res);
      }
    }
  }

  private executeCommandOnExecutor(item: QueuedExecutorCommand): void {
    const st = this.getState();
    if (!st) {
      this.replyCommand(item, { ok: false, error: 'Oda durumu bulunamadı.' });
      this.drainCommandQueue();
      return;
    }

    const res = this.applyCommandPure(st, item.fromPlayerId, item.command);
    if (!res.ok) {
      // Baraj tutmayan açışta revert edilmiş durum varsa replike et, aksi halde yalnızca hata dön
      if (res.reverted && res.nextState) {
        this.commitNextState(res.nextState, () => {
          this.replyCommand(item, {
            ok: false,
            error: res.error,
            reverted: true,
          });
        });
      } else {
        this.replyCommand(item, { ok: false, error: res.error });
        this.drainCommandQueue();
      }
      return;
    }

    if (!res.nextState) {
      this.replyCommand(item, { ok: true });
      this.drainCommandQueue();
      return;
    }

    this.commitNextState(res.nextState, (commitRes) => {
      this.replyCommand(item, commitRes);
    });
  }

  private applyCommandPure(
    st: RoomState,
    actorPlayerId: string,
    cmd: RoomCommand,
  ):
    | { readonly ok: true; readonly nextState: RoomState | null }
    | {
        readonly ok: false;
        readonly error: string;
        readonly reverted?: boolean;
        readonly nextState?: RoomState;
      } {
    const nowMs = this.now();

    // Giriş sırası kaydını koru
    const ensureJoinOrder = (
      state: RoomState,
      playerId: string,
    ): RoomState => {
      if (state.playerJoinOrder[playerId] !== undefined) return state;
      return {
        ...state,
        playerJoinOrder: {
          ...state.playerJoinOrder,
          [playerId]: state.nextJoinSeq,
        },
        nextJoinSeq: state.nextJoinSeq + 1,
      };
    };

    switch (cmd.type) {
      case 'join_room': {
        const withOrder = ensureJoinOrder(st, actorPlayerId);
        // Zaten oturuyorsa adını/bağlantısını güncelle
        const existingIdx = withOrder.seats.findIndex(
          (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
        );
        if (existingIdx !== -1) {
          const nextSeats = withOrder.seats.map((s, i) =>
            i === existingIdx
              ? {
                  ...s,
                  activeDisplayName: cmd.displayName,
                  originalDisplayName:
                    s.originalPlayerId === actorPlayerId
                      ? cmd.displayName
                      : s.originalDisplayName,
                  creditedDisplayName:
                    s.creditedPlayerId === actorPlayerId
                      ? cmd.displayName
                      : s.creditedDisplayName,
                  connected: true,
                  disconnectedAtMs: null,
                  ...(cmd.providerUrl !== undefined
                    ? { providerUrl: cmd.providerUrl }
                    : {}),
                }
              : s,
          ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
          return {
            ok: true,
            nextState: {
              ...withOrder,
              seats: nextSeats,
            },
          };
        }

        if (withOrder.phase !== 'lobby') {
          // Kopmuş/geçici botlu kendi koltuğuna dönüyorsa
          const ownSeat = withOrder.seats.find(
            (s) =>
              s.originalPlayerId === actorPlayerId &&
              ((s.controller === 'human' && !s.connected) ||
                s.controller === 'temp_bot'),
          );
          if (ownSeat) {
            return this.applyCommandPure(withOrder, actorPlayerId, {
              type: 'presence_back',
              displayName: cmd.displayName,
            });
          }
          return { ok: false, error: 'Oyun devam ediyor; koltuk devralma isteği gönderin.' };
        }

        const emptyIdx = withOrder.seats.findIndex((s) => s.controller === 'empty');
        if (emptyIdx === -1) {
          return { ok: false, error: 'Masa dolu.' };
        }

        const nextSeats = withOrder.seats.map((s, i) =>
          i === emptyIdx
            ? createHumanSeat(
                s.seat,
                actorPlayerId,
                cmd.displayName,
                cmd.providerUrl,
              )
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        return {
          ok: true,
          nextState: {
            ...withOrder,
            seats: nextSeats,
          },
        };
      }

      case 'leave_room': {
        const seatIdx = st.seats.findIndex(
          (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
        );
        if (seatIdx === -1) return { ok: true, nextState: null };

        if (st.phase === 'lobby') {
          const nextSeats = st.seats.map((s, i) =>
            i === seatIdx ? createEmptySeat(s.seat) : s,
          ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
          return { ok: true, nextState: { ...st, seats: nextSeats } };
        }

        if (st.phase === 'playing' || st.phase === 'paused') {
          const seat = st.seats[seatIdx]!;
          const nextSeats = st.seats.map((s, i) =>
            i === seatIdx
              ? { ...s, connected: false, disconnectedAtMs: nowMs }
              : s,
          ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];
          return {
            ok: true,
            nextState: {
              ...st,
              seats: nextSeats,
              phase: 'paused',
              lastNotice: `${seat.activeDisplayName} masadan ayrıldı; oyun durdu.`,
            },
          };
        }
        return { ok: true, nextState: null };
      }

      case 'change_seat': {
        if (st.phase !== 'lobby') {
          return { ok: false, error: 'Oyun başladıktan sonra koltuk değiştirilemez.' };
        }
        const currentIdx = st.seats.findIndex(
          (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
        );
        if (currentIdx === -1) {
          return { ok: false, error: 'Önce masaya oturmalısınız.' };
        }
        if (st.seats[cmd.targetSeat].controller !== 'empty') {
          return { ok: false, error: 'Hedef koltuk dolu.' };
        }
        const mine = st.seats[currentIdx]!;
        const nextSeats = st.seats.map((s) => {
          if (s.seat === currentIdx) return createEmptySeat(s.seat);
          if (s.seat === cmd.targetSeat) {
            return {
              ...createHumanSeat(
                cmd.targetSeat,
                actorPlayerId,
                mine.activeDisplayName,
                mine.providerUrl,
              ),
              ready: false,
            };
          }
          return s;
        }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        return { ok: true, nextState: { ...st, seats: nextSeats } };
      }

      case 'update_config': {
        if (st.phase !== 'lobby') {
          return { ok: false, error: 'Oyun başladı; kurallar kilitli.' };
        }
        if (actorPlayerId !== st.creatorPlayerId) {
          return { ok: false, error: 'Kuralları yalnızca odayı kuran değiştirebilir.' };
        }
        // Kurallar değişince tüm oyuncuların hazır durumu sıfırlanır
        const nextSeats = st.seats.map((s) =>
          s.controller === 'human' ? { ...s, ready: false } : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        return {
          ok: true,
          nextState: {
            ...st,
            config: cmd.config,
            seats: nextSeats,
          },
        };
      }

      case 'set_ready': {
        if (st.phase !== 'lobby') {
          return { ok: false, error: 'Oyun zaten başladı.' };
        }
        const idx = st.seats.findIndex(
          (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
        );
        if (idx === -1) {
          return { ok: false, error: 'Koltukta değilsiniz.' };
        }

        const updatedSeats = st.seats.map((s, i) =>
          i === idx ? { ...s, ready: cmd.ready } : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        const seatedHumans = updatedSeats.filter((s) => s.controller === 'human');
        const allReady =
          seatedHumans.length >= 1 && seatedHumans.every((s) => s.ready);

        if (!allReady) {
          return {
            ok: true,
            nextState: {
              ...st,
              seats: updatedSeats,
            },
          };
        }

        // Herkes hazır: boş koltuklara 3 özel bot karakterini rastgele sırayla oturt
        const shuffledBots = shuffleBotCharacters(this.rng);
        let botCursor = 0;
        const finalSeats = updatedSeats.map((s) =>
          s.controller === 'empty'
            ? createBotSeat(
                s.seat,
                shuffledBots[botCursor++ % shuffledBots.length]!,
              )
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        const seatPlayerIds = finalSeats.map(
          (s) => s.creditedPlayerId,
        ) as [string, string, string, string];
        const randomDealer = Math.floor(this.rng() * 4) as SeatIndex;

        const match = createOkey101Match({
          matchId: generateUuid(),
          config: st.config,
          dealerSeat: randomDealer,
          seatPlayerIds,
          rng: this.rng,
        });

        return {
          ok: true,
          nextState: {
            ...st,
            phase: 'playing',
            seats: finalSeats,
            match,
            finalMatchRecord: null,
            nextHandReadyPlayerIds: [],
            botContinueVotes: {},
            takeoverRequests: [],
            mola: {
              requestPlayerIds: [],
              active: false,
              endsAtMs: null,
              readyPlayerIds: [],
            },
            lastNotice: null,
          },
        };
      }

      case 'return_to_lobby': {
        if (st.phase !== 'finished') {
          return { ok: false, error: 'Maç bitmeden lobiye dönülemez.' };
        }
        const nextSeats = st.seats.map((s) => {
          if (s.controller === 'human' && s.activePlayerId && s.connected) {
            return createHumanSeat(
              s.seat,
              s.activePlayerId,
              s.activeDisplayName,
              s.providerUrl,
            );
          }
          return createEmptySeat(s.seat);
        }) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        return {
          ok: true,
          nextState: {
            ...st,
            phase: 'lobby',
            seats: nextSeats,
            match: null,
            finalMatchRecord: null,
            nextHandReadyPlayerIds: [],
            botContinueVotes: {},
            takeoverRequests: [],
            mola: {
              requestPlayerIds: [],
              active: false,
              endsAtMs: null,
              readyPlayerIds: [],
            },
            lastNotice: null,
          },
        };
      }

      case 'game_action': {
        if (st.phase !== 'playing' || !st.match) {
          return {
            ok: false,
            error:
              st.phase === 'paused'
                ? 'Oyun şu an duraklatıldı.'
                : 'Aktif maç bulunmuyor.',
          };
        }
        if (cmd.action.type === 'start_next_hand') {
          return { ok: false, error: 'Sonraki el için hazır bildirimi kullanın.' };
        }

        const seatSlot = st.seats[cmd.action.seat];
        if (
          seatSlot.controller !== 'human' ||
          seatSlot.activePlayerId !== actorPlayerId ||
          !seatSlot.connected
        ) {
          return { ok: false, error: 'Bu koltuk adına hamle yapamazsınız.' };
        }

        const actionRes = applyOkey101Action(st.match, cmd.action, this.rng);
        if (!actionRes.ok) {
          if (actionRes.reverted) {
            return {
              ok: false,
              error: actionRes.error,
              reverted: true,
              nextState: {
                ...st,
                match: actionRes.state,
              },
            };
          }
          return { ok: false, error: actionRes.error };
        }

        let nextState: RoomState = {
          ...st,
          match: actionRes.state,
          lastNotice: null,
        };

        if (actionRes.state.status === 'finished') {
          const record = buildCanonicalMatchRecord(nextState, nowMs);
          nextState = {
            ...nextState,
            phase: 'finished',
            finalMatchRecord: record,
          };
        }

        return { ok: true, nextState };
      }

      case 'ready_next_hand': {
        if (st.phase !== 'playing' || !st.match || st.match.hand.phase !== 'hand_over') {
          return { ok: false, error: 'Şu an yeni el başlatma aşamasında değil.' };
        }
        const mySeat = st.seats.find(
          (s) =>
            s.controller === 'human' &&
            s.activePlayerId === actorPlayerId &&
            s.connected,
        );
        if (!mySeat) {
          return { ok: false, error: 'Koltukta değilsiniz.' };
        }

        const nextReady = Array.from(
          new Set([...st.nextHandReadyPlayerIds, actorPlayerId]),
        );
        const connectedHumans = getConnectedSeatedHumans(st);
        const allReady = connectedHumans.every(
          (s) => s.activePlayerId !== null && nextReady.includes(s.activePlayerId),
        );

        if (!allReady) {
          return {
            ok: true,
            nextState: {
              ...st,
              nextHandReadyPlayerIds: nextReady,
            },
          };
        }

        const nextHandRes = applyOkey101Action(
          st.match,
          { type: 'start_next_hand' },
          this.rng,
        );
        if (!nextHandRes.ok) {
          return { ok: false, error: nextHandRes.error };
        }

        return {
          ok: true,
          nextState: {
            ...st,
            match: nextHandRes.state,
            nextHandReadyPlayerIds: [],
            lastNotice: null,
          },
        };
      }

      case 'presence_away': {
        if (st.phase !== 'playing' && st.phase !== 'paused') {
          return { ok: true, nextState: null };
        }
        const seat = st.seats.find(
          (s) =>
            s.controller === 'human' &&
            s.activePlayerId === actorPlayerId &&
            s.connected,
        );
        if (!seat) return { ok: true, nextState: null };

        const nextSeats = st.seats.map((s) =>
          s.seat === seat.seat
            ? { ...s, connected: false, disconnectedAtMs: nowMs }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        return {
          ok: true,
          nextState: {
            ...st,
            seats: nextSeats,
            phase: 'paused',
            lastNotice: `${seat.activeDisplayName} ayrıldı; oyun durdu.`,
          },
        };
      }

      case 'presence_back': {
        const withOrder = ensureJoinOrder(st, actorPlayerId);
        if (withOrder.phase !== 'playing' && withOrder.phase !== 'paused') {
          return { ok: true, nextState: null };
        }

        // Asıl oyuncunun kopmuş veya geçici bota verilmiş koltuğunu geri ver (Madde 20 & 21)
        const targetSeat = withOrder.seats.find(
          (s) =>
            s.originalPlayerId === actorPlayerId &&
            ((s.controller === 'human' && !s.connected) ||
              s.controller === 'temp_bot'),
        );
        if (!targetSeat) {
          // Zaten başkası koltuğa oturduysa geri alamaz (Madde 21)
          return { ok: true, nextState: null };
        }

        const nextSeats = withOrder.seats.map((s) =>
          s.seat === targetSeat.seat
            ? {
                ...s,
                controller: 'human' as const,
                activePlayerId: actorPlayerId,
                activeDisplayName: cmd.displayName || s.originalDisplayName || s.activeDisplayName,
                connected: true,
                disconnectedAtMs: null,
              }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        const nextVotes = { ...withOrder.botContinueVotes };
        delete nextVotes[targetSeat.seat];

        // Bu koltuk için açık devralma isteği varsa kapat
        const nextTakeovers = withOrder.takeoverRequests.filter(
          (r) => r.seat !== targetSeat.seat,
        );

        const candidate: RoomState = {
          ...withOrder,
          seats: nextSeats,
          botContinueVotes: nextVotes,
          takeoverRequests: nextTakeovers,
        };
        const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';

        return {
          ok: true,
          nextState: {
            ...candidate,
            phase: nextPhase,
            lastNotice: `${cmd.displayName} koltuğuna döndü.`,
          },
        };
      }

      case 'vote_bot_continue': {
        if (st.phase !== 'paused' && st.phase !== 'playing') {
          return { ok: false, error: 'Aktif oyun yok.' };
        }
        const voteObj = st.botContinueVotes[cmd.seat];
        if (!voteObj) {
          return { ok: false, error: 'Bu koltuk için botla devam oylaması henüz açılmadı.' };
        }
        const targetSeat = st.seats[cmd.seat];
        if (targetSeat.controller !== 'human' || targetSeat.connected) {
          return { ok: false, error: 'Bu koltuk artık bot oylamasına açık değil.' };
        }

        const eligible = getConnectedSeatedHumans(st).filter(
          (s) => s.seat !== cmd.seat,
        );
        if (!eligible.some((s) => s.activePlayerId === actorPlayerId)) {
          return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular oy kullanabilir.' };
        }

        const yesIds = voteObj.yesPlayerIds.filter((id) => id !== actorPlayerId);
        const noIds = voteObj.noPlayerIds.filter((id) => id !== actorPlayerId);
        if (cmd.vote === 'yes') yesIds.push(actorPlayerId);
        else noIds.push(actorPlayerId);

        if (majorityReached(yesIds.length, eligible.length)) {
          // Geçici bot oturur; startedAsBot = false ve creditedPlayerId = originalPlayerId korunur!
          const nextSeats = st.seats.map((s) =>
            s.seat === cmd.seat
              ? {
                  ...s,
                  controller: 'temp_bot' as const,
                  activePlayerId: null,
                  activeDisplayName: `Bot (${s.originalDisplayName ?? s.creditedDisplayName})`,
                  connected: true,
                }
              : s,
          ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

          const nextVotes = { ...st.botContinueVotes };
          delete nextVotes[cmd.seat];

          const candidate: RoomState = {
            ...st,
            seats: nextSeats,
            botContinueVotes: nextVotes,
          };
          const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';

          return {
            ok: true,
            nextState: {
              ...candidate,
              phase: nextPhase,
              lastNotice: `${targetSeat.activeDisplayName} yerine geçici bot geçti.`,
            },
          };
        }

        return {
          ok: true,
          nextState: {
            ...st,
            botContinueVotes: {
              ...st.botContinueVotes,
              [cmd.seat]: {
                ...voteObj,
                yesPlayerIds: yesIds,
                noPlayerIds: noIds,
              },
            },
          },
        };
      }

      case 'request_mola': {
        if (st.phase !== 'playing' && st.phase !== 'paused') {
          return { ok: false, error: 'Mola yalnızca oyun sırasında istenebilir.' };
        }
        if (st.mola.active) {
          return { ok: false, error: 'Mola zaten aktif.' };
        }
        const connectedHumans = getConnectedSeatedHumans(st);
        if (!connectedHumans.some((s) => s.activePlayerId === actorPlayerId)) {
          return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular mola isteyebilir.' };
        }

        const reqs = Array.from(
          new Set([...st.mola.requestPlayerIds, actorPlayerId]),
        );
        // Madde 20: En az 2 insan isterse 1 dk mola; tek insan varsa kendi isteği yeterlidir.
        const threshold = connectedHumans.length <= 1 ? 1 : 2;

        if (reqs.length >= threshold) {
          return {
            ok: true,
            nextState: {
              ...st,
              phase: 'paused',
              mola: {
                requestPlayerIds: [],
                active: true,
                endsAtMs: nowMs + this.molaDurationMs,
                readyPlayerIds: [],
              },
              lastNotice: '1 dakikalık mola başladı.',
            },
          };
        }

        return {
          ok: true,
          nextState: {
            ...st,
            mola: {
              ...st.mola,
              requestPlayerIds: reqs,
            },
          },
        };
      }

      case 'ready_from_mola': {
        if (!st.mola.active) {
          return { ok: false, error: 'Aktif mola yok.' };
        }
        const connectedHumans = getConnectedSeatedHumans(st);
        if (!connectedHumans.some((s) => s.activePlayerId === actorPlayerId)) {
          return { ok: false, error: 'Yalnızca bağlı oyuncular hazır verebilir.' };
        }

        const readyIds = Array.from(
          new Set([...st.mola.readyPlayerIds, actorPlayerId]),
        );
        const allReady = connectedHumans.every(
          (s) => s.activePlayerId !== null && readyIds.includes(s.activePlayerId),
        );

        if (allReady) {
          const clearedMola = {
            requestPlayerIds: [],
            active: false,
            endsAtMs: null,
            readyPlayerIds: [],
          };
          const nextPhase = hasBlockingPause({ ...st, mola: clearedMola })
            ? 'paused'
            : 'playing';
          return {
            ok: true,
            nextState: {
              ...st,
              mola: clearedMola,
              phase: nextPhase,
              lastNotice: 'Herkes hazır; mola erken bitti.',
            },
          };
        }

        return {
          ok: true,
          nextState: {
            ...st,
            mola: {
              ...st.mola,
              readyPlayerIds: readyIds,
            },
          },
        };
      }

      case 'request_takeover': {
        const withOrder = ensureJoinOrder(st, actorPlayerId);
        if (withOrder.phase !== 'playing' && withOrder.phase !== 'paused') {
          return { ok: false, error: 'Aktif maç bulunmuyor.' };
        }

        // Madde 21: Maçta zaten oturan biri ikinci bir koltuğu alamaz.
        const alreadySeated = withOrder.seats.some(
          (s) => s.controller === 'human' && s.activePlayerId === actorPlayerId,
        );
        if (alreadySeated) {
          return { ok: false, error: 'Maçta zaten oturan biri ikinci koltuğu alamaz.' };
        }

        const targetSeat = withOrder.seats[cmd.seat];
        const eligibleSeat =
          targetSeat.controller === 'temp_bot' ||
          (targetSeat.controller === 'human' && !targetSeat.connected) ||
          (targetSeat.controller === 'bot' && targetSeat.startedAsBot);

        if (!eligibleSeat) {
          return { ok: false, error: 'Masa dolu veya bu koltuk devralmaya uygun değil.' };
        }

        const dup = withOrder.takeoverRequests.find(
          (r) =>
            r.candidatePlayerId === actorPlayerId && r.seat === cmd.seat,
        );
        if (dup) {
          return { ok: true, nextState: null };
        }

        const req: TakeoverRequest = {
          requestId: `tk-${generateUuid()}`,
          seat: cmd.seat,
          candidatePlayerId: actorPlayerId,
          candidateDisplayName: cmd.displayName,
          candidatePeerId: cmd.peerId,
          requestedAtMs: nowMs,
          approvedPlayerIds: [],
          rejectedPlayerIds: [],
          status: 'voting',
        };

        return {
          ok: true,
          nextState: {
            ...withOrder,
            takeoverRequests: [...withOrder.takeoverRequests, req],
            lastNotice: `${cmd.displayName}, ${cmd.seat + 1}. koltuğu devralmak istiyor.`,
          },
        };
      }

      case 'vote_takeover': {
        const reqIdx = st.takeoverRequests.findIndex(
          (r) => r.requestId === cmd.requestId,
        );
        if (reqIdx === -1) {
          return { ok: false, error: 'Devralma isteği bulunamadı.' };
        }
        const req = st.takeoverRequests[reqIdx]!;
        if (req.status !== 'voting') {
          return { ok: false, error: 'Bu istek zaten onaylandı.' };
        }

        const eligible = getConnectedSeatedHumans(st);
        if (!eligible.some((s) => s.activePlayerId === actorPlayerId)) {
          return { ok: false, error: 'Yalnızca oyundaki bağlı oyuncular oy kullanabilir.' };
        }

        const approved = req.approvedPlayerIds.filter((id) => id !== actorPlayerId);
        const rejected = req.rejectedPlayerIds.filter((id) => id !== actorPlayerId);
        if (cmd.approve) approved.push(actorPlayerId);
        else rejected.push(actorPlayerId);

        // Reddetme çoğunluğa ulaştıysa isteği kaldır
        if (majorityReached(rejected.length, eligible.length)) {
          return {
            ok: true,
            nextState: {
              ...st,
              takeoverRequests: st.takeoverRequests.filter(
                (r) => r.requestId !== req.requestId,
              ),
              lastNotice: `${req.candidateDisplayName} devralma isteği reddedildi.`,
            },
          };
        }

        // Onay çoğunluğa ulaştıysa
        if (majorityReached(approved.length, eligible.length)) {
          const targetSeat = st.seats[req.seat];

          // Baştan bota ait koltuk: hemen oturur, istatistiğe yazılmaz (Madde 21 & 28)
          if (targetSeat.startedAsBot) {
            const nextSeats = st.seats.map((s) =>
              s.seat === req.seat
                ? {
                    ...s,
                    controller: 'human' as const,
                    activePlayerId: req.candidatePlayerId,
                    activeDisplayName: req.candidateDisplayName,
                    originalPlayerId: req.candidatePlayerId,
                    originalDisplayName: req.candidateDisplayName,
                    creditedPlayerId: req.candidatePlayerId,
                    creditedDisplayName: req.candidateDisplayName,
                    startedAsBot: true,
                    excludeFromStats: true,
                    connected: true,
                    disconnectedAtMs: null,
                  }
                : s,
            ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

            const nextRequests = st.takeoverRequests.filter(
              (r) => r.seat !== req.seat,
            );
            return {
              ok: true,
              nextState: {
                ...st,
                seats: nextSeats,
                takeoverRequests: nextRequests,
                lastNotice: `${req.candidateDisplayName} bot koltuğuna oturdu (istatistik dışı).`,
              },
            };
          }

          // İnsan koltuğu: aday (a) puanı devral / (b) devralma seçimi yapar
          const nextRequests = st.takeoverRequests.map((r) =>
            r.requestId === req.requestId
              ? {
                  ...r,
                  approvedPlayerIds: approved,
                  rejectedPlayerIds: rejected,
                  status: 'awaiting_credit_choice' as const,
                }
              : r,
          );
          return {
            ok: true,
            nextState: {
              ...st,
              takeoverRequests: nextRequests,
              lastNotice: `${req.candidateDisplayName} için çoğunluk onayı verildi; puan seçimi bekleniyor.`,
            },
          };
        }

        const nextRequests = st.takeoverRequests.map((r) =>
          r.requestId === req.requestId
            ? {
                ...r,
                approvedPlayerIds: approved,
                rejectedPlayerIds: rejected,
              }
            : r,
        );
        return {
          ok: true,
          nextState: {
            ...st,
            takeoverRequests: nextRequests,
          },
        };
      }

      case 'complete_takeover': {
        const req = st.takeoverRequests.find(
          (r) => r.requestId === cmd.requestId,
        );
        if (!req || req.status !== 'awaiting_credit_choice') {
          return { ok: false, error: 'Onaylanmış devralma isteği bulunamadı.' };
        }
        if (req.candidatePlayerId !== actorPlayerId) {
          return { ok: false, error: 'Bu seçimi yalnızca koltuğu devralan oyuncu yapabilir.' };
        }

        const targetSeat = st.seats[req.seat];
        const takeScore = cmd.creditMode === 'take_score';

        const nextCreditedId = takeScore
          ? req.candidatePlayerId
          : targetSeat.creditedPlayerId;
        const nextCreditedName = takeScore
          ? req.candidateDisplayName
          : targetSeat.creditedDisplayName;

        const nextSeats = st.seats.map((s) =>
          s.seat === req.seat
            ? {
                ...s,
                controller: 'human' as const,
                activePlayerId: req.candidatePlayerId,
                activeDisplayName: req.candidateDisplayName,
                // Asıl oyuncu artık bu koltuğu ancak tekrar boşalırsa geri alabilir (Madde 21)
                originalPlayerId: req.candidatePlayerId,
                originalDisplayName: req.candidateDisplayName,
                creditedPlayerId: nextCreditedId,
                creditedDisplayName: nextCreditedName,
                startedAsBot: false,
                excludeFromStats: false,
                connected: true,
                disconnectedAtMs: null,
              }
            : s,
        ) as [SeatSlotState, SeatSlotState, SeatSlotState, SeatSlotState];

        let nextMatch = st.match;
        if (nextMatch && takeScore) {
          nextMatch = updateOkey101SeatPlayerId(
            nextMatch,
            req.seat,
            req.candidatePlayerId,
          );
        }

        const nextVotes = { ...st.botContinueVotes };
        delete nextVotes[req.seat];

        const nextRequests = st.takeoverRequests.filter(
          (r) => r.seat !== req.seat,
        );

        const candidate: RoomState = {
          ...st,
          seats: nextSeats,
          match: nextMatch,
          botContinueVotes: nextVotes,
          takeoverRequests: nextRequests,
        };
        const nextPhase = hasBlockingPause(candidate) ? 'paused' : 'playing';

        return {
          ok: true,
          nextState: {
            ...candidate,
            phase: nextPhase,
            lastNotice: takeScore
              ? `${req.candidateDisplayName} koltuğu puanıyla devraldı.`
              : `${req.candidateDisplayName} yalnızca oynamak üzere koltuğa oturdu.`,
          },
        };
      }
    }
  }

  // --- BOT ÇALIŞTIRICI (YALNIZCA YÜRÜTÜCÜ, 1-2 SN GECİKME) ---
  private clearBotTimer(): void {
    if (this.botTimer !== null) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  private scheduleBotIfNeeded(): void {
    this.clearBotTimer();
    if (!this._isExecutor || this.destroyed || this.pendingProposal) return;
    const st = this.getState();
    if (!st || st.phase !== 'playing' || !st.match) return;
    const h = st.match.hand;
    if (h.phase !== 'waiting_draw' && h.phase !== 'playing') return;

    const currentSlot = st.seats[h.currentSeat];
    if (currentSlot.controller !== 'bot' && currentSlot.controller !== 'temp_bot') {
      return;
    }

    const [minMs, maxMs] = this.botDelayRangeMs;
    const delay =
      minMs + Math.floor(this.rng() * Math.max(1, maxMs - minMs + 1));

    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      this.executeBotStep();
    }, delay);
  }

  private executeBotStep(): void {
    if (!this._isExecutor || this.destroyed || this.pendingProposal) return;
    const st = this.getState();
    if (!st || st.phase !== 'playing' || !st.match) return;
    const h = st.match.hand;
    if (h.phase !== 'waiting_draw' && h.phase !== 'playing') return;

    const seat = h.currentSeat;
    const slot = st.seats[seat];
    if (slot.controller !== 'bot' && slot.controller !== 'temp_bot') return;

    const view = extractOkey101BotView(st.match, seat);
    const action = chooseOkey101BotAction(view);
    const res = applyOkey101Action(st.match, action, this.rng);
    if (!res.ok) return;

    let nextState: RoomState = {
      ...st,
      match: res.state,
    };

    if (res.state.status === 'finished') {
      const record = buildCanonicalMatchRecord(nextState, this.now());
      nextState = {
        ...nextState,
        phase: 'finished',
        finalMatchRecord: record,
      };
    }

    this.commitNextState(nextState);
  }

  private maybeSaveFinalMatchRecord(state: RoomState): void {
    const rec = state.finalMatchRecord;
    if (!rec) return;
    if (this.savedMatchIds.has(rec.matchId)) return;
    this.savedMatchIds.add(rec.matchId);
    // Sağlayıcı açıkça verilmişse (uygulama modu): yalnızca tüm insanlar aynı bulut sağlayıcısındaysa ve Kapışma ise kaydedilir
    if (this.providerUrl !== undefined) {
      const uniform = getRoomUniformCloudProvider(state);
      if (!this.providerUrl || uniform !== this.providerUrl || !rec.isRanked) {
        return;
      }
    }
    void this.matchStore.saveMatchRecord(rec);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearBotTimer();
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pendingProposal) {
      clearTimeout(this.pendingProposal.timer);
      this.pendingProposal = null;
    }
    if (this.activeElection) {
      clearTimeout(this.activeElection.timer);
      this.activeElection = null;
    }
    for (const waiter of this.pendingCommandWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.resolve({ ok: false, error: 'Oda kapatıldı.' });
    }
    this.pendingCommandWaiters.clear();
    for (const unsub of this.unsubTransport) unsub();
    this.unsubTransport = [];
    this.transport.disconnect();
  }
}
