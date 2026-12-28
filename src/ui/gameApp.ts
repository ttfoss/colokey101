import { chooseOkey101BotAction, extractOkey101BotView } from '../ai';
import {
  BotCharacter,
  RuleConfig,
  shuffleBotCharacters,
} from '../config';
import { OkeySpec, Tile } from '../core/types';
import { buildMatchRecord } from '../match/scoring';
import {
  MatchParticipantInput,
  MatchRecord,
  SEATS,
  SeatIndex,
  TEAM_SEAT_PAIRS,
} from '../match/types';
import {
  Okey101Action,
  Okey101MatchState,
  PlayerOpenStatus,
  TableMeld,
  TablePair,
  applyOkey101Action,
  buildOkey101HandBreakdown,
  canFinishEldenAfterOpening,
  createOkey101Match,
  getRequiredMeldOpenPoints,
  getRequiredPairOpenCount,
  tryLayoffTilesToMeld,
  tryTakeOkeyFromMeld,
} from '../modes/okey-101';
import {
  PeerJsMeshTransport,
  RoomNode,
  RoomState,
  TakeoverCreditMode,
  formatRoomSeatDisplayName,
  generateRoomCode,
  normalizeRoomCode,
} from '../net';
import {
  CloudSession,
  CloudSyncClient,
  LocalRoomSnapshotStore,
  MatchRecordRepository,
  PlayerProfile,
  clearCloudSession,
  createDefaultMatchStore,
  createProviderMatchStore,
  ensurePlayerProfile,
  fetchCloudTurnIceServers,
  formatProviderShortLabel,
  generateUuid,
  loadCloudSession,
  loadSavedProviderInput,
  probeProvider,
  saveCloudSession,
  savePlayerProfile,
  saveProviderInput,
  updatePlayerDisplayName,
} from '../storage';
import { installBackGuard } from './backGuard';
import { renderLobbyView } from './lobbyView';
import {
  RACK_COLS,
  RACK_ROWS,
  RackSlots,
  cloneRackSlots,
  createEmptyRackSlots,
  groupTilesBySelectionOrder,
  moveTileOnRack,
  scanRackMeldsInOrder,
  scanRackPairsInOrder,
  syncRackSlotsWithHand,
} from './rackLogic';
import { renderSettingsModal } from './settingsModal';
import {
  UiPreferences,
  loadLastRuleConfig,
  loadUiPreferences,
  saveLastRuleConfig,
  saveUiPreferences,
} from './settingsStore';
import { playTurnChime, unlockTurnAudio } from './sound';
import { StageController, createFixedStage } from './stage';
import { createInitialStatsModalState, renderStatsModal } from './statsModal';
import { computeAutoFitTileSize } from './tableLayout';
import { createTileElement } from './tileView';
import { createYouTubePopupController } from './youtubePopup';

const DICE_SVG = `
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <circle cx="8.5" cy="8.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="8.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="8.5" cy="15.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="15.5" r="1.4" fill="currentColor" stroke="none" />
  </svg>
`;

const PERLER_ICON_SVG = `
  <svg viewBox="0 0 36 26" width="34" height="24" fill="none" aria-hidden="true">
    <!-- Üst sıra: 3 adet 3'lü per -->
    <g>
      <rect x="1.5" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="3" cy="8.8" r="0.85" fill="#BF2600" />
      <rect x="4.9" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="6.4" cy="8.8" r="0.85" fill="#BF2600" />
      <rect x="8.3" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="9.8" cy="8.8" r="0.85" fill="#BF2600" />
    </g>
    <g>
      <rect x="13.1" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="14.6" cy="8.8" r="0.85" fill="#0049F2" />
      <rect x="16.5" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="18" cy="8.8" r="0.85" fill="#0049F2" />
      <rect x="19.9" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="21.4" cy="8.8" r="0.85" fill="#0049F2" />
    </g>
    <g>
      <rect x="24.7" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="26.2" cy="8.8" r="0.85" fill="#000000" />
      <rect x="28.1" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="29.6" cy="8.8" r="0.85" fill="#BF2600" />
      <rect x="31.5" y="4" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="33" cy="8.8" r="0.85" fill="#0049F2" />
    </g>
    <!-- Alt sıra: 2 adet 3'lü per -->
    <g>
      <rect x="6.5" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="8" cy="19.3" r="0.85" fill="#000000" />
      <rect x="9.9" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="11.4" cy="19.3" r="0.85" fill="#000000" />
      <rect x="13.3" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="14.8" cy="19.3" r="0.85" fill="#000000" />
    </g>
    <g>
      <rect x="19.7" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="21.2" cy="19.3" r="0.85" fill="#D99B00" />
      <rect x="23.1" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="24.6" cy="19.3" r="0.85" fill="#D99B00" />
      <rect x="26.5" y="14.5" width="3" height="7" rx="0.8" fill="#FBF3DC" />
      <circle cx="28" cy="19.3" r="0.85" fill="#D99B00" />
    </g>
  </svg>
`;

const EYE_SVG = `
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
`;

const EYE_OFF_SVG = `
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
`;

function createPasswordField(opts: {
  readonly id: string;
  readonly name: string;
  readonly placeholder: string;
  readonly autocomplete: string;
  readonly inputClassName?: string;
}): {
  readonly wrapper: HTMLDivElement;
  readonly input: HTMLInputElement;
  readonly toggleBtn: HTMLButtonElement;
} {
  const wrapper = document.createElement('div');
  wrapper.className = 'password-field';

  const input = document.createElement('input');
  input.type = 'password';
  input.id = opts.id;
  input.name = opts.name;
  input.className = opts.inputClassName ?? 'settings-text-input';
  input.placeholder = opts.placeholder;
  input.maxLength = 64;
  input.autocomplete = opts.autocomplete as AutoFill;

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'password-field__toggle';
  toggleBtn.tabIndex = -1;
  toggleBtn.setAttribute('aria-label', 'Şifreyi göster');
  toggleBtn.title = 'Şifreyi göster';
  toggleBtn.innerHTML = EYE_SVG;
  toggleBtn.addEventListener('click', () => {
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    toggleBtn.innerHTML = showing ? EYE_SVG : EYE_OFF_SVG;
    toggleBtn.setAttribute(
      'aria-label',
      showing ? 'Şifreyi göster' : 'Şifreyi gizle',
    );
    toggleBtn.title = showing ? 'Şifreyi göster' : 'Şifreyi gizle';
  });

  wrapper.appendChild(input);
  wrapper.appendChild(toggleBtn);
  return { wrapper, input, toggleBtn };
}

type ActiveModal =
  | null
  | 'open'
  | 'scores'
  | 'settings'
  | 'confirm-exit'
  | 'profile'
  | 'first-name'
  | 'stats';

interface AmbiguousLayoffState {
  readonly meldId: number;
  readonly tileId: number;
}

export function mountOkeyApp(mountTarget: HTMLElement): () => void {
  const stageCtrl: StageController = createFixedStage(mountTarget);

  // Ayrılmış sahne katmanları: başkalarının hamleleri ıstaka DOM'unu, YouTube oynatıcısını ve sürüklemeyi asla bozmaz
  const tableLayer = document.createElement('div');
  tableLayer.className = 'stage-table-layer';
  const rackLayer = document.createElement('div');
  rackLayer.className = 'stage-rack-layer';
  const mediaLayer = document.createElement('div');
  mediaLayer.className = 'stage-media-layer';
  const overlayLayer = document.createElement('div');
  overlayLayer.className = 'stage-overlay-layer';
  const dragLayer = document.createElement('div');
  dragLayer.className = 'stage-drag-layer';
  let mountedScreenMode: 'none' | 'lobby' | 'game' = 'none';

  const ytPopup = createYouTubePopupController({
    layer: mediaLayer,
    clientToStage: stageCtrl.clientToStage,
    onDrawDeck: () => {
      const m = getActiveMatch();
      if (
        m &&
        !isGamePaused() &&
        m.hand.currentSeat === getMySeat() &&
        m.hand.phase === 'waiting_draw'
      ) {
        dispatchHumanDraw('deck');
      }
    },
    onPublishMedia: (payload) => {
      roomNode?.publishMediaState(payload);
    },
    onNotify: (msg) => showNotice(msg),
    onStateChange: () => {
      if (screen === 'game' && mountedScreenMode === 'game') {
        renderTableLayer();
      }
    },
  });

  const urlParams = new URLSearchParams(window.location.search);
  const quickStartParam = urlParams.get('start') === '1';
  const initialRoomParam = normalizeRoomCode(urlParams.get('room') ?? '');
  const initialServerParam = urlParams.get('server')?.trim() ?? '';

  if (initialServerParam) {
    saveProviderInput(initialServerParam);
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('server');
      window.history.replaceState(
        window.history.state,
        '',
        `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`,
      );
    } catch {
      // Kısıtlı ortam
    }
  }

  let prefs: UiPreferences = loadUiPreferences();
  let cloudSession: CloudSession | null = loadCloudSession();
  let cloudClient: CloudSyncClient | null = cloudSession
    ? new CloudSyncClient({ baseUrl: cloudSession.serverUrl })
    : null;
  let providerInputDraft =
    initialServerParam ||
    (cloudSession ? formatProviderShortLabel(cloudSession.serverUrl) : '') ||
    loadSavedProviderInput();

  let profile: PlayerProfile = ensurePlayerProfile({
    defaultName: prefs.playerName,
    markChosen: quickStartParam,
  });
  if (cloudSession) {
    profile = {
      playerId: cloudSession.playerId,
      displayName: cloudSession.displayName,
      createdAt: cloudSession.createdAt,
      nameChosen: true,
    };
    savePlayerProfile(profile);
  }
  if (prefs.playerName !== profile.displayName) {
    prefs = { ...prefs, playerName: profile.displayName };
    saveUiPreferences(prefs);
  }

  let config: RuleConfig = loadLastRuleConfig();
  let matchStore: MatchRecordRepository = cloudSession
    ? createProviderMatchStore(cloudSession.serverUrl)
    : createDefaultMatchStore();
  const snapshotStore = new LocalRoomSnapshotStore();
  let savedMatchCount = 0;
  let cachedMatchRecords: MatchRecord[] = [];
  const statsModalState = createInitialStatsModalState();

  const refreshMatchCount = (): void => {
    if (!cloudSession) {
      cachedMatchRecords = [];
      savedMatchCount = 0;
      return;
    }
    const activeStore = matchStore;
    void activeStore
      .getAllMatchRecords()
      .then((list) => {
        if (activeStore !== matchStore) return;
        cachedMatchRecords = list;
        if (list.length !== savedMatchCount || activeModal === 'stats') {
          savedMatchCount = list.length;
          if (screen === 'lobby' || activeModal === 'profile' || activeModal === 'stats') {
            render();
          }
        }
      })
      .catch(() => {
        // Sessizce yoksay
      });
  };
  refreshMatchCount();

  const applyCloudSession = (session: CloudSession): void => {
    const serverChanged = cloudSession?.serverUrl !== session.serverUrl;
    cloudSession = session;
    cloudClient = new CloudSyncClient({ baseUrl: session.serverUrl });
    saveCloudSession(session);
    providerInputDraft = formatProviderShortLabel(session.serverUrl);
    saveProviderInput(providerInputDraft);
    if (serverChanged) {
      matchStore = createProviderMatchStore(session.serverUrl);
      cachedMatchRecords = [];
      savedMatchCount = 0;
    }
    profile = {
      playerId: session.playerId,
      displayName: session.displayName,
      createdAt: session.createdAt,
      nameChosen: true,
    };
    savePlayerProfile(profile);
    prefs = { ...prefs, playerName: profile.displayName };
    saveUiPreferences(prefs);
    refreshMatchCount();
  };

  const runCloudSync = (): void => {
    if (!cloudSession || !cloudClient || !cloudClient.isConfigured()) return;
    const activeToken = cloudSession.token;
    const activeClient = cloudClient;
    const activeStore = matchStore;
    void activeClient
      .syncMatches(activeToken, activeStore)
      .then((res) => {
        if (activeStore !== matchStore) return;
        if (res.unauthorized) {
          cloudSession = null;
          cloudClient = null;
          clearCloudSession();
          matchStore = createDefaultMatchStore();
          cachedMatchRecords = [];
          savedMatchCount = 0;
          showNotice('Oturumun yenilenmesi gerekiyor. Profil ekranından tekrar giriş yapabilirsin.');
          render();
          return;
        }
        if (res.ok && res.downloaded > 0) {
          refreshMatchCount();
        }
      })
      .catch(() => {
        // Çevrimdışıysa sessizce yerel devam eder
      });
  };

  if (cloudSession && cloudClient?.isConfigured()) {
    runCloudSync();
  }

  const openStatsModal = (): void => {
    if (!cloudSession) {
      authView = 'choose';
      activeModal = 'first-name';
      showNotice('Sıralama için bir bulut sağlayıcıya giriş yapmalısın.');
      render();
      return;
    }
    activeModal = 'stats';
    render();
    refreshMatchCount();
    runCloudSync();
  };

  // Tek cihaz vs çok oyunculu durum
  let screen: 'lobby' | 'game' = 'lobby';
  let soloMatch: Okey101MatchState | null = null;
  let soloBotSeats: [BotCharacter, BotCharacter, BotCharacter] =
    shuffleBotCharacters();
  let savedSoloMatchIds = new Set<string>();

  let roomNode: RoomNode | null = null;
  let roomUnsub: (() => void) | null = null;
  let roomSyncUnsub: (() => void) | null = null;
  let roomMediaUnsub: (() => void) | null = null;
  let connectingRoomCode: string | null = null;
  let connectingStartedAtMs: number | null = null;
  let connectingTicker: number | null = null;
  let connectingAttemptSeq = 0;
  let lastMpHandNumber: number | null = null;
  let lastMpHandSignature = '';
  let lastMpRoomNotice: string | null = null;
  let pauseCountdownTimer: number | null = null;

  // Istaka durumu (yerel; başkasının hamlesi bozmaz, başarısız açışta/geri bırakmada korunur)
  let rackSlots: RackSlots = createEmptyRackSlots();
  let turnStartRackSlots: RackSlots | null = null;
  let selectedTileIds: number[] = [];

  // Katmanlar (geri tuşu yalnızca en üsttekini kapatır)
  let menuOpen = false;
  let votesOpen = false;
  let meldPanelSeat: SeatIndex | null = null;
  let activeModal: ActiveModal =
    (!profile.nameChosen && !quickStartParam) ||
    (initialServerParam.length > 0 && !cloudSession && !quickStartParam)
      ? 'first-name'
      : null;
  let authView: 'choose' | 'login' | 'register' | 'p2p' =
    initialServerParam.length > 0 && !cloudSession ? 'login' : 'choose';
  let settingsAdvancedOpen = false;
  let openModalMode: 'melds' | 'pairs' = 'melds';
  let uncheckedOpenIds = new Set<string>();
  let ambiguousLayoff: AmbiguousLayoffState | null = null;

  // Bildirim & Solo Bot zamanlayıcı (arka plan sekmesinde tarayıcı kısma/duraklatmasına karşı Web Worker zamanlayıcısı)
  let noticeMessage: string | null = null;
  let noticeTimer: number | null = null;
  let botTimer: number | null = null;
  let botWorkerTimerId: number | null = null;
  let nextWorkerTimerSeq = 1;
  let lastNotifiedTurnKey = '';

  let bgTimerWorker: Worker | null = null;
  let bgTimerWorkerUrl: string | null = null;
  const bgTimerCallbacks = new Map<number, () => void>();
  try {
    if (typeof Worker === 'function' && typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const code = `const timers = new Map();
self.onmessage = (e) => {
  const { cmd, id, ms } = e.data;
  if (cmd === 'set') {
    const t = setTimeout(() => { timers.delete(id); self.postMessage(id); }, ms);
    timers.set(id, t);
  } else if (cmd === 'clear') {
    const t = timers.get(id);
    if (t !== undefined) { clearTimeout(t); timers.delete(id); }
  }
};`;
      bgTimerWorkerUrl = URL.createObjectURL(
        new Blob([code], { type: 'application/javascript' }),
      );
      bgTimerWorker = new Worker(bgTimerWorkerUrl);
      bgTimerWorker.onmessage = (ev: MessageEvent<number>) => {
        const cb = bgTimerCallbacks.get(ev.data);
        if (cb) {
          bgTimerCallbacks.delete(ev.data);
          cb();
        }
      };
    }
  } catch {
    bgTimerWorker = null;
  }

  // Pointer Events sürükleme (HTML5 DnD kullanılmaz)
  let dragState: {
    pointerId: number;
    fromSlotIndex: number;
    tile: Tile;
    dragPairTileIds: readonly [number, number] | null;
    startX: number;
    startY: number;
    isDragging: boolean;
    ghostEl: HTMLDivElement | null;
    hoverSlotIndex: number | null;
    hoverDropZone: 'discard' | 'return-discard' | null;
    hoverPanelTarget: string | null;
    hoverPanelPairSeat: SeatIndex | null;
  } | null = null;

  // --- AKTİF MAÇ & PERSPEKTİF YARDIMCILARI ---
  const isMultiplayer = (): boolean => roomNode !== null;

  const getRoomState = (): RoomState | null => roomNode?.getState() ?? null;

  const getActiveMatch = (): Okey101MatchState | null => {
    if (roomNode) return roomNode.getState()?.match ?? null;
    return soloMatch;
  };

  const getActiveConfig = (): RuleConfig => {
    const rs = getRoomState();
    return rs ? rs.config : config;
  };

  const getMySeat = (): SeatIndex => {
    if (roomNode) {
      return roomNode.getMySeat() ?? 0;
    }
    return 0;
  };

  const getPerspectiveSeats = (): {
    readonly bottom: SeatIndex;
    readonly right: SeatIndex;
    readonly top: SeatIndex;
    readonly left: SeatIndex;
  } => {
    const bottom = getMySeat();
    return {
      bottom,
      right: ((bottom + 1) % 4) as SeatIndex,
      top: ((bottom + 2) % 4) as SeatIndex,
      left: ((bottom + 3) % 4) as SeatIndex,
    };
  };

  const isGamePaused = (): boolean => {
    const rs = getRoomState();
    return rs !== null && rs.phase === 'paused';
  };

  const getSeatName = (seat: SeatIndex): string => {
    const rs = getRoomState();
    if (rs) {
      return formatRoomSeatDisplayName(rs.seats[seat], rs.seats);
    }
    if (seat === 0) return profile.displayName || 'Sen';
    return soloBotSeats[seat - 1]?.displayName ?? `Bot ${seat}`;
  };

  const showNotice = (msg: string): void => {
    noticeMessage = msg;
    if (noticeTimer !== null) window.clearTimeout(noticeTimer);
    renderNotice();
    noticeTimer = window.setTimeout(() => {
      noticeMessage = null;
      noticeTimer = null;
      renderNotice();
    }, 3400);
  };

  const clearBotTimer = (): void => {
    if (botTimer !== null) {
      window.clearTimeout(botTimer);
      botTimer = null;
    }
    if (botWorkerTimerId !== null) {
      bgTimerCallbacks.delete(botWorkerTimerId);
      try {
        bgTimerWorker?.postMessage({ cmd: 'clear', id: botWorkerTimerId });
      } catch {
        // Sessizce yoksay
      }
      botWorkerTimerId = null;
    }
  };

  const clearPauseCountdownTimer = (): void => {
    if (pauseCountdownTimer !== null) {
      window.clearInterval(pauseCountdownTimer);
      pauseCountdownTimer = null;
    }
  };

  const syncPauseCountdownTimer = (): void => {
    const rs = getRoomState();
    const shouldTick = screen === 'game' && rs !== null && rs.phase === 'paused';
    if (shouldTick && pauseCountdownTimer === null) {
      pauseCountdownTimer = window.setInterval(() => {
        if (screen === 'game' && isGamePaused()) {
          renderTableAndOverlaysOnly();
        } else {
          clearPauseCountdownTimer();
        }
      }, 1000);
    } else if (!shouldTick) {
      clearPauseCountdownTimer();
    }
  };

  const getHumanHand = (): readonly Tile[] => {
    const m = getActiveMatch();
    if (!m) return [];
    return m.hand.hands[getMySeat()];
  };

  const getHumanTileMap = (): Map<number, Tile> => {
    const map = new Map<number, Tile>();
    for (const t of getHumanHand()) map.set(t.id, t);
    return map;
  };

  const getCurrentOkeySpec = (): OkeySpec | null => {
    const m = getActiveMatch();
    if (!m) return null;
    return m.hand.okeySpec;
  };

  const syncRackAfterStateChange = (resetArrangement = false): void => {
    const hand = getHumanHand();
    if (resetArrangement) {
      rackSlots = createEmptyRackSlots();
      turnStartRackSlots = null;
      selectedTileIds = [];
      const half = Math.ceil(hand.length / 2);
      hand.forEach((tile, i) => {
        if (i < half && i < RACK_COLS) {
          rackSlots[i] = tile.id;
        } else {
          const col = i - half;
          if (col < RACK_COLS) rackSlots[RACK_COLS + col] = tile.id;
        }
      });
    } else {
      rackSlots = syncRackSlotsWithHand(rackSlots, hand);
      const validIds = new Set(hand.map((t) => t.id));
      selectedTileIds = selectedTileIds.filter((id) => validIds.has(id));
    }
  };

  const captureTurnStartRackIfUnset = (): void => {
    if (turnStartRackSlots === null) {
      turnStartRackSlots = cloneRackSlots(rackSlots);
    }
  };

  const restoreRackAfterRevert = (): void => {
    if (turnStartRackSlots !== null) {
      rackSlots = syncRackSlotsWithHand(turnStartRackSlots, getHumanHand());
      turnStartRackSlots = null;
      const validIds = new Set(getHumanHand().map((t) => t.id));
      selectedTileIds = selectedTileIds.filter((id) => validIds.has(id));
    } else {
      syncRackAfterStateChange(false);
    }
  };

  const updateTabTitleForTurn = (isMyTurnNow: boolean): void => {
    try {
      const hidden =
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden';
      document.title =
        isMyTurnNow && hidden ? '▶ Sıra Sende! — colokey101' : 'colokey101';
    } catch {
      // Kısıtlı ortam
    }
  };

  const checkTurnChime = (): void => {
    const m = getActiveMatch();
    if (!m || isGamePaused()) {
      updateTabTitleForTurn(false);
      return;
    }
    const h = m.hand;
    const mySeat = getMySeat();
    if (h.phase === 'hand_over' || h.phase === 'match_over') {
      updateTabTitleForTurn(false);
      return;
    }
    const isMyTurn = h.currentSeat === mySeat;
    updateTabTitleForTurn(isMyTurn);
    const key = `${h.handNumber}:${h.currentSeat}:${h.phase}`;
    if (key !== lastNotifiedTurnKey) {
      lastNotifiedTurnKey = key;
      if (
        isMyTurn &&
        (h.phase === 'waiting_draw' ||
          (h.handNumber >= 1 &&
            h.startingSeat === mySeat &&
            h.phase === 'playing'))
      ) {
        playTurnChime(prefs.soundEnabled);
      }
    }
  };

  // --- URL YÖNETİMİ (ODA LİNKİ BACKGUARD İLE UYUMLU) ---
  const setRoomCodeInUrl = (roomCode: string | null): void => {
    try {
      const url = new URL(window.location.href);
      if (roomCode) {
        url.searchParams.set('room', roomCode);
        url.searchParams.delete('start');
      } else {
        url.searchParams.delete('room');
      }
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    } catch {
      // Kısıtlı test ortamında sessizce yoksay
    }
  };

  // --- ÇOK OYUNCULU ODA YAŞAM DÖNGÜSÜ ---
  const clearConnectingTicker = (): void => {
    if (connectingTicker !== null) {
      window.clearInterval(connectingTicker);
      connectingTicker = null;
    }
  };

  const teardownRoom = (notifyLeave = false): void => {
    clearPauseCountdownTimer();
    clearConnectingTicker();
    connectingAttemptSeq++;
    if (roomNode && notifyLeave) {
      void roomNode.submitCommand({ type: 'leave_room' });
    }
    if (roomUnsub) {
      roomUnsub();
      roomUnsub = null;
    }
    if (roomSyncUnsub) {
      roomSyncUnsub();
      roomSyncUnsub = null;
    }
    if (roomMediaUnsub) {
      roomMediaUnsub();
      roomMediaUnsub = null;
    }
    if (roomNode) {
      roomNode.destroy();
      roomNode = null;
    }
    connectingRoomCode = null;
    connectingStartedAtMs = null;
    lastMpHandNumber = null;
    lastMpHandSignature = '';
    lastMpRoomNotice = null;
    votesOpen = false;
    setRoomCodeInUrl(null);
  };

  const handleRoomStateUpdated = (): void => {
    if (!roomNode) return;
    const rs = roomNode.getState();
    if (!rs) {
      render();
      return;
    }
    clearConnectingTicker();
    connectingStartedAtMs = null;

    if (rs.lastNotice && rs.lastNotice !== lastMpRoomNotice) {
      lastMpRoomNotice = rs.lastNotice;
      showNotice(rs.lastNotice);
    }

    const mySeat = roomNode.getMySeat();
    const shouldShowGame =
      mySeat !== null &&
      rs.match !== null &&
      (rs.phase === 'playing' || rs.phase === 'paused' || rs.phase === 'finished');

    if (!shouldShowGame) {
      if (screen !== 'lobby') {
        cancelActiveDrag();
        screen = 'lobby';
        meldPanelSeat = null;
        ambiguousLayoff = null;
        votesOpen = false;
      }
      syncPauseCountdownTimer();
      render();
      return;
    }

    const m = rs.match!;
    const hand = m.hand.hands[mySeat];
    const handSig = `${m.hand.handNumber}:${hand.map((t) => t.id).sort((a, b) => a - b).join(',')}`;
    const wasLobby = screen !== 'game';
    const handNumberChanged = lastMpHandNumber !== m.hand.handNumber;
    const handTilesChanged = handSig !== lastMpHandSignature;
    const ended = m.hand.phase === 'hand_over' || m.hand.phase === 'match_over';

    screen = 'game';
    lastMpHandNumber = m.hand.handNumber;
    lastMpHandSignature = handSig;

    if (ended) {
      cancelActiveDrag();
      meldPanelSeat = null;
      ambiguousLayoff = null;
      if (activeModal === 'open') activeModal = null;
      if (m.hand.phase === 'match_over') {
        refreshMatchCount();
        runCloudSync();
      }
    }

    if (wasLobby || handNumberChanged) {
      syncRackAfterStateChange(true);
      checkTurnChime();
      syncPauseCountdownTimer();
      render();
      return;
    }

    if (handTilesChanged) {
      syncRackAfterStateChange(false);
      checkTurnChime();
      syncPauseCountdownTimer();
      render();
      return;
    }

    // Başkasının hamlesinde ıstaka DOM'u ve aktif sürükleme kesinlikle kesilmez!
    checkTurnChime();
    syncPauseCountdownTimer();
    renderTableAndOverlaysOnly();
  };

  const connectToRoom = (code: string, isCreator: boolean): void => {
    const clean = normalizeRoomCode(code);
    if (clean.length < 4) {
      showNotice('Geçerli bir oda kodu girin.');
      return;
    }
    clearBotTimer();
    soloMatch = null;
    teardownRoom(false);

    const attemptSeq = ++connectingAttemptSeq;
    connectingRoomCode = clean;
    connectingStartedAtMs = Date.now();
    setRoomCodeInUrl(clean);

    connectingTicker = window.setInterval(() => {
      if (!connectingRoomCode || getRoomState()) {
        clearConnectingTicker();
        return;
      }
      if (screen === 'lobby') {
        render();
      }
    }, 1000);

    render();

    const startWithIce = (extraIceServers: RTCIceServer[]): void => {
      if (attemptSeq !== connectingAttemptSeq) return;

      const transport = new PeerJsMeshTransport({
        roomCode: clean,
        ...(extraIceServers.length > 0 ? { extraIceServers } : {}),
      });
      const node = new RoomNode({
        roomCode: clean,
        profile,
        initialConfig: config,
        isCreator,
        transport,
        snapshotStore,
        matchStore,
        providerUrl: cloudSession?.serverUrl ?? null,
        enableMatchArchiveSync: false,
      });

      roomNode = node;
      roomUnsub = node.subscribe(() => handleRoomStateUpdated());
      roomSyncUnsub = node.onMatchRecordsSynced((added) => {
        refreshMatchCount();
        showNotice(`${added} maç kaydı eşler arası senkronize edildi.`);
      });
      roomMediaUnsub = node.subscribeMedia(() => {
        ytPopup.handleRemoteMediaStates(node.getMediaStates());
        if (screen === 'game' && mountedScreenMode === 'game') {
          renderTableLayer();
        }
      });

      render();
      void node.start().catch((err: unknown) => {
        if (attemptSeq !== connectingAttemptSeq) return;
        const msg =
          err instanceof Error ? err.message : 'Odaya bağlanılamadı.';
        showNotice(msg);
        teardownRoom(false);
        screen = 'lobby';
        render();
      });
    };

    if (cloudSession) {
      void fetchCloudTurnIceServers(
        cloudSession.serverUrl,
        cloudSession.token,
      ).then((turnServers) => {
        startWithIce(turnServers);
      });
    } else {
      startWithIce([]);
    }
  };

  // --- TEK CİHAZ (SOLO) MAÇ YÖNETİMİ ---
  const maybeSaveSoloMatchRecord = (m: Okey101MatchState): void => {
    if (m.status !== 'finished' || savedSoloMatchIds.has(m.matchId)) return;
    savedSoloMatchIds.add(m.matchId);
    // P2P (hesapsız) modda sıralama/kayıt tutulmaz; yalnızca bulut oturumunda Kapışma maçı kaydedilir
    if (!cloudSession || !m.config.okey101.ranked) return;

    const participants: [
      MatchParticipantInput,
      MatchParticipantInput,
      MatchParticipantInput,
      MatchParticipantInput,
    ] = [
      {
        seat: 0,
        creditedPlayerId: profile.playerId,
        creditedDisplayName: profile.displayName,
        isBot: false,
        startedAsBot: false,
        excludeFromStats: false,
      },
      {
        seat: 1,
        creditedPlayerId: soloBotSeats[0].playerId,
        creditedDisplayName: soloBotSeats[0].displayName,
        isBot: true,
        startedAsBot: true,
        excludeFromStats: false,
      },
      {
        seat: 2,
        creditedPlayerId: soloBotSeats[1].playerId,
        creditedDisplayName: soloBotSeats[1].displayName,
        isBot: true,
        startedAsBot: true,
        excludeFromStats: false,
      },
      {
        seat: 3,
        creditedPlayerId: soloBotSeats[2].playerId,
        creditedDisplayName: soloBotSeats[2].displayName,
        isBot: true,
        startedAsBot: true,
        excludeFromStats: false,
      },
    ];

    const record = buildMatchRecord({
      matchId: m.matchId,
      playedAt: new Date().toISOString(),
      config: m.config,
      participants,
      totalScores: m.scores,
      hands: m.completedHands,
    });

    const activeStore = matchStore;
    const activeClient = cloudClient;
    const activeToken = cloudSession.token;
    void activeStore.saveMatchRecord(record).then(() => {
      refreshMatchCount();
      if (activeClient && activeClient.isConfigured()) {
        void activeClient
          .uploadMatch(activeToken, record)
          .then(() => runCloudSync());
      }
    });
  };

  const scheduleSoloBotIfNeeded = (): void => {
    clearBotTimer();
    if (isMultiplayer() || screen !== 'game' || !soloMatch) return;
    const h = soloMatch.hand;
    if (h.phase === 'hand_over' || h.phase === 'match_over') return;
    if (h.currentSeat === 0) return;

    // Karar #22: Bot hamleleri 1-2 saniye bekler (arka plan sekmesinde de durmaz)
    const delayMs = 1000 + Math.floor(Math.random() * 900);
    if (bgTimerWorker) {
      const id = nextWorkerTimerSeq++;
      botWorkerTimerId = id;
      bgTimerCallbacks.set(id, () => {
        if (botWorkerTimerId === id) botWorkerTimerId = null;
        executeSoloBotStep();
      });
      bgTimerWorker.postMessage({ cmd: 'set', id, ms: delayMs });
    } else {
      botTimer = window.setTimeout(() => {
        botTimer = null;
        executeSoloBotStep();
      }, delayMs);
    }
  };

  const executeSoloBotStep = (): void => {
    if (isMultiplayer() || screen !== 'game' || !soloMatch) return;
    const h = soloMatch.hand;
    if (h.phase === 'hand_over' || h.phase === 'match_over') return;
    if (h.currentSeat === 0) return;

    const seat = h.currentSeat;
    const view = extractOkey101BotView(soloMatch, seat);
    const action = chooseOkey101BotAction(view);
    const res = applyOkey101Action(soloMatch, action);
    if (res.ok) {
      soloMatch = res.state;
      const ended =
        soloMatch.hand.phase === 'hand_over' ||
        soloMatch.hand.phase === 'match_over';
      if (ended) {
        cancelActiveDrag();
        meldPanelSeat = null;
        ambiguousLayoff = null;
        activeModal = null;
        maybeSaveSoloMatchRecord(soloMatch);
      }
      checkTurnChime();
      // Başkasının hamlesinde ıstaka DOM'u ve sürükleme katmanı yeniden çizilmez!
      renderTableAndOverlaysOnly();
      scheduleSoloBotIfNeeded();
    }
  };

  const startNewSoloMatch = (): void => {
    teardownRoom(false);
    clearBotTimer();
    const randomDealer = Math.floor(Math.random() * 4) as SeatIndex;
    lastNotifiedTurnKey = '';
    meldPanelSeat = null;
    ambiguousLayoff = null;
    activeModal = null;
    menuOpen = false;
    votesOpen = false;

    soloBotSeats = shuffleBotCharacters();

    soloMatch = createOkey101Match({
      config,
      dealerSeat: randomDealer,
      seatPlayerIds: [
        profile.playerId,
        soloBotSeats[0].playerId,
        soloBotSeats[1].playerId,
        soloBotSeats[2].playerId,
      ],
    });

    screen = 'game';
    syncRackAfterStateChange(true);
    checkTurnChime();
    render();
    scheduleSoloBotIfNeeded();
  };

  const startNextHand = (): void => {
    if (roomNode) {
      void roomNode.submitCommand({ type: 'ready_next_hand' }).then((res) => {
        if (!res.ok && res.error) showNotice(res.error);
      });
      return;
    }

    if (!soloMatch) return;
    clearBotTimer();
    meldPanelSeat = null;
    ambiguousLayoff = null;
    activeModal = null;
    lastNotifiedTurnKey = '';

    const res = applyOkey101Action(soloMatch, { type: 'start_next_hand' });
    if (res.ok) {
      soloMatch = res.state;
      syncRackAfterStateChange(true);
      checkTurnChime();
      render();
      scheduleSoloBotIfNeeded();
    }
  };

  // --- ORTAK HAMLE İLETİCİ (SOLO VE ÇOK OYUNCULU) ---
  const dispatchGameAction = (
    action: Okey101Action,
    opts?: {
      readonly onSuccess?: () => void;
      readonly onError?: (err: string, reverted?: boolean) => void;
    },
  ): void => {
    if (isGamePaused()) {
      showNotice('Oyun şu an duraklatıldı.');
      return;
    }

    if (roomNode) {
      void roomNode
        .submitCommand({ type: 'game_action', action })
        .then((res) => {
          if (!res.ok) {
            if (res.reverted) {
              restoreRackAfterRevert();
              showNotice('Baraj tutmuyor');
            } else {
              const msg = res.error ?? 'Hamle yapılamadı.';
              if (opts?.onError) opts.onError(msg, res.reverted);
              else showNotice(msg);
            }
            render();
            return;
          }
          opts?.onSuccess?.();
        });
      return;
    }

    if (!soloMatch) return;
    const res = applyOkey101Action(soloMatch, action);
    if (!res.ok) {
      soloMatch = res.state;
      if (res.reverted) {
        restoreRackAfterRevert();
      } else {
        syncRackAfterStateChange(false);
      }
      if (opts?.onError) {
        opts.onError(res.error, res.reverted);
      } else {
        showNotice(res.reverted ? 'Baraj tutmuyor' : res.error);
      }
      render();
      return;
    }

    soloMatch = res.state;
    opts?.onSuccess?.();
    syncRackAfterStateChange(false);
    if (
      soloMatch.hand.phase === 'hand_over' ||
      soloMatch.hand.phase === 'match_over'
    ) {
      meldPanelSeat = null;
      maybeSaveSoloMatchRecord(soloMatch);
    }
    checkTurnChime();
    render();
    scheduleSoloBotIfNeeded();
  };

  // --- MOTOR HAMLE YARDIMCILARI ---
  const dispatchHumanDraw = (source: 'deck' | 'discard'): void => {
    const mySeat = getMySeat();
    dispatchGameAction(
      {
        type: source === 'deck' ? 'draw_from_deck' : 'draw_from_discard',
        seat: mySeat,
      },
      {
        onSuccess: () => {
          turnStartRackSlots = null;
        },
      },
    );
  };

  const dispatchHumanDiscard = (tileId: number): void => {
    const mySeat = getMySeat();
    dispatchGameAction(
      {
        type: 'discard',
        seat: mySeat,
        tileId,
      },
      {
        onSuccess: () => {
          turnStartRackSlots = null;
          selectedTileIds = [];
          ambiguousLayoff = null;
        },
      },
    );
  };

  const dispatchHumanPanelDrop = (
    tileId: number,
    targetKey: string,
    clickedWildcardSlot = false,
  ): void => {
    const m = getActiveMatch();
    if (!m) return;
    if (isGamePaused()) {
      showNotice('Oyun şu an duraklatıldı.');
      return;
    }
    const mySeat = getMySeat();
    const h = m.hand;
    if (h.currentSeat !== mySeat || h.phase !== 'playing') {
      showNotice('İşleme yapmak için sıranızda taş çekmiş olmalısınız.');
      return;
    }

    const tile = h.hands[mySeat].find((t) => t.id === tileId);
    if (!tile) return;

    const [kind, idStr] = targetKey.split('-');
    const targetId = Number(idStr);
    if (!Number.isInteger(targetId)) return;

    if (kind === 'pair') {
      captureTurnStartRackIfUnset();
      dispatchGameAction(
        {
          type: 'take_okey_from_pair',
          seat: mySeat,
          pairId: targetId,
          tileId,
        },
        {
          onSuccess: () => {
            selectedTileIds = [];
            ambiguousLayoff = null;
          },
        },
      );
      return;
    }

    if (kind === 'meld') {
      const meld = h.tableMelds.find((tm) => tm.id === targetId);
      if (!meld) return;

      const allowWrap = m.config.okey101.allowWrap12131;
      const canTakeOkey = tryTakeOkeyFromMeld(meld, tile, h.okeySpec).valid;
      const startOk =
        meld.type === 'run' &&
        tryLayoffTilesToMeld(meld, [tile], h.okeySpec, allowWrap, 'start').valid;
      const endOk =
        meld.type === 'run' &&
        tryLayoffTilesToMeld(meld, [tile], h.okeySpec, allowWrap, 'end').valid;
      const setOk =
        meld.type === 'set' &&
        tryLayoffTilesToMeld(meld, [tile], h.okeySpec, allowWrap).valid;

      if (
        canTakeOkey &&
        (clickedWildcardSlot || (!startOk && !endOk && !setOk) || meld.type === 'run')
      ) {
        captureTurnStartRackIfUnset();
        dispatchGameAction(
          {
            type: 'take_okey_from_meld',
            seat: mySeat,
            meldId: meld.id,
            tileId,
          },
          {
            onSuccess: () => {
              selectedTileIds = [];
              ambiguousLayoff = null;
            },
          },
        );
        return;
      }

      if (meld.type === 'run' && startOk && endOk) {
        ambiguousLayoff = { meldId: meld.id, tileId };
        render();
        return;
      }

      const position: 'start' | 'end' | undefined =
        meld.type === 'run'
          ? startOk
            ? 'start'
            : endOk
              ? 'end'
              : undefined
          : undefined;

      captureTurnStartRackIfUnset();
      dispatchGameAction(
        {
          type: 'layoff_to_meld',
          seat: mySeat,
          meldId: meld.id,
          tileIds: [tileId],
          ...(position ? { position } : {}),
        },
        {
          onSuccess: () => {
            selectedTileIds = [];
            ambiguousLayoff = null;
          },
        },
      );
    }
  };

  const executeAmbiguousLayoff = (position: 'start' | 'end'): void => {
    if (!getActiveMatch() || !ambiguousLayoff) return;
    const { meldId, tileId } = ambiguousLayoff;
    ambiguousLayoff = null;
    captureTurnStartRackIfUnset();
    dispatchGameAction(
      {
        type: 'layoff_to_meld',
        seat: getMySeat(),
        meldId,
        tileIds: [tileId],
        position,
      },
      {
        onSuccess: () => {
          selectedTileIds = [];
        },
      },
    );
  };

  const dispatchReturnLeftDiscard = (tileId: number): void => {
    const m = getActiveMatch();
    if (!m) return;
    const mySeat = getMySeat();
    const h = m.hand;
    if (
      h.currentSeat !== mySeat ||
      h.phase !== 'playing' ||
      h.turnDrawSource !== 'discard'
    ) {
      showNotice('Desteden çekilen taş geri bırakılamaz.');
      return;
    }
    if (h.mustUseTileId !== null && tileId !== h.mustUseTileId) {
      showNotice('Yalnızca yandan aldığınız taşı geri bırakabilirsiniz.');
      return;
    }
    dispatchGameAction(
      {
        type: 'cancel_discard_draw',
        seat: mySeat,
      },
      {
        onSuccess: () => {
          ambiguousLayoff = null;
          selectedTileIds = [];
          restoreRackAfterRevert();
          showNotice('Yandan alınan taş geri bırakıldı, desteden çekildi.');
        },
      },
    );
  };

  const dispatchLayoffPairToPairsPlayer = (
    targetSeat: SeatIndex,
    pair: readonly [number, number],
  ): void => {
    const m = getActiveMatch();
    if (!m) return;
    const mySeat = getMySeat();
    const h = m.hand;
    if (h.currentSeat !== mySeat || h.phase !== 'playing') {
      showNotice('Çift işlemek için sıranızda taş çekmiş olmalısınız.');
      return;
    }
    captureTurnStartRackIfUnset();
    dispatchGameAction(
      {
        type: 'layoff_pair_to_pairs_player',
        seat: mySeat,
        targetSeat,
        pair,
      },
      {
        onSuccess: () => {
          selectedTileIds = [];
          ambiguousLayoff = null;
        },
      },
    );
  };

  // --- HISTORY API GERİ TUŞU KORUMASI ---
  const backGuard = installBackGuard({
    shouldWarnOnUnload: () => screen === 'game' || roomNode !== null,
    onBack: () => {
      if (activeModal !== null && activeModal !== 'first-name') {
        activeModal = null;
        render();
        return true;
      }
      if (votesOpen) {
        votesOpen = false;
        render();
        return true;
      }
      if (menuOpen) {
        menuOpen = false;
        render();
        return true;
      }
      if (ambiguousLayoff !== null) {
        ambiguousLayoff = null;
        render();
        return true;
      }
      if (meldPanelSeat !== null) {
        meldPanelSeat = null;
        render();
        return true;
      }
      return false;
    },
  });

  // --- SEKME DEĞİŞİMİ OYUNU DURDURMAZ; YALNIZCA KOPMA/KAPATMA DURDURUR ---
  const handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') {
      updateTabTitleForTurn(false);
      roomNode?.notifyVisibilityVisible();
    }
  };
  const handlePageHide = (): void => {
    roomNode?.notifyVisibilityHidden();
  };
  const handleOnline = (): void => {
    runCloudSync();
  };
  const handleFirstUserGesture = (): void => {
    unlockTurnAudio();
  };
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('online', handleOnline);
  window.addEventListener('pointerdown', handleFirstUserGesture);
  window.addEventListener('keydown', handleFirstUserGesture);

  // --- POINTER EVENTS SÜRÜKLEME (ÖLÇEKLİ SAHNEDE DOĞRU KONUM) ---
  const findSlotIndexAtPoint = (clientX: number, clientY: number): number | null => {
    const slots = rackLayer.querySelectorAll<HTMLElement>('.rack-slot');
    for (const slotEl of slots) {
      const rect = slotEl.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        const idx = Number(slotEl.dataset.slotIndex);
        return Number.isInteger(idx) ? idx : null;
      }
    }
    return null;
  };

  const findPanelTargetAtPoint = (
    clientX: number,
    clientY: number,
  ): string | null => {
    const items = overlayLayer.querySelectorAll<HTMLElement>('.panel-meld-item');
    for (const el of items) {
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return el.dataset.panelTarget ?? null;
      }
    }
    return null;
  };

  const findPanelPairAreaSeatAtPoint = (
    clientX: number,
    clientY: number,
  ): SeatIndex | null => {
    const body = overlayLayer.querySelector<HTMLElement>(
      '.meld-panel__body[data-panel-pair-seat]',
    );
    if (!body) return null;
    const rect = body.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      const s = Number(body.dataset.panelPairSeat);
      if (s === 0 || s === 1 || s === 2 || s === 3) return s;
    }
    return null;
  };

  const findDropZoneAtPoint = (
    clientX: number,
    clientY: number,
  ): 'discard' | 'return-discard' | null => {
    for (const zoneName of ['return-discard', 'discard'] as const) {
      const el = tableLayer.querySelector<HTMLElement>(
        `[data-drop-zone="${zoneName}"]`,
      );
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return zoneName;
      }
    }
    return null;
  };

  const clearDragVisuals = (): void => {
    if (dragState?.ghostEl) dragState.ghostEl.remove();
    dragLayer.innerHTML = '';
    rackLayer
      .querySelectorAll('.rack-slot--drop-hover')
      .forEach((el) => el.classList.remove('rack-slot--drop-hover'));
    rackLayer
      .querySelectorAll('.tile--dragging-source')
      .forEach((el) => el.classList.remove('tile--dragging-source'));
    tableLayer
      .querySelectorAll('.is-hovered')
      .forEach((el) => el.classList.remove('is-hovered'));
    overlayLayer
      .querySelectorAll('.is-hovered')
      .forEach((el) => el.classList.remove('is-hovered'));
  };

  const cancelActiveDrag = (): void => {
    if (!dragState) return;
    dragState = null;
    clearDragVisuals();
  };

  const handleGlobalPointerMove = (e: PointerEvent): void => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const okeySpec = getCurrentOkeySpec();
    if (!okeySpec) return;

    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.isDragging && Math.hypot(dx, dy) < 6) return;

    if (!dragState.isDragging) {
      dragState.isDragging = true;
      selectedTileIds = [];
      ambiguousLayoff = null;

      rackLayer
        .querySelector(`.rack-slot[data-slot-index="${dragState.fromSlotIndex}"] .tile`)
        ?.classList.add('tile--dragging-source');

      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.appendChild(
        createTileElement({
          tile: dragState.tile,
          okeySpec,
          labelMode: prefs.labelMode,
          size: 'rack',
        }),
      );
      dragLayer.appendChild(ghost);
      dragState.ghostEl = ghost;
    }

    const pos = stageCtrl.clientToStage(e.clientX, e.clientY);
    if (dragState.ghostEl) {
      dragState.ghostEl.style.left = `${pos.x}px`;
      dragState.ghostEl.style.top = `${pos.y}px`;
    }

    const panelPairSeat =
      meldPanelSeat !== null && dragState.dragPairTileIds !== null
        ? findPanelPairAreaSeatAtPoint(e.clientX, e.clientY)
        : null;
    const panelTarget =
      meldPanelSeat !== null && panelPairSeat === null
        ? findPanelTargetAtPoint(e.clientX, e.clientY)
        : null;
    const slotIdx =
      panelTarget === null && panelPairSeat === null
        ? findSlotIndexAtPoint(e.clientX, e.clientY)
        : null;
    const dropZone =
      panelTarget === null &&
      panelPairSeat === null &&
      slotIdx === null &&
      meldPanelSeat === null
        ? findDropZoneAtPoint(e.clientX, e.clientY)
        : null;

    if (dragState.hoverSlotIndex !== slotIdx) {
      if (dragState.hoverSlotIndex !== null) {
        rackLayer
          .querySelector(`.rack-slot[data-slot-index="${dragState.hoverSlotIndex}"]`)
          ?.classList.remove('rack-slot--drop-hover');
      }
      if (slotIdx !== null) {
        rackLayer
          .querySelector(`.rack-slot[data-slot-index="${slotIdx}"]`)
          ?.classList.add('rack-slot--drop-hover');
      }
      dragState.hoverSlotIndex = slotIdx;
    }

    if (dragState.hoverPanelTarget !== panelTarget) {
      if (dragState.hoverPanelTarget !== null) {
        overlayLayer
          .querySelector(
            `.panel-meld-item[data-panel-target="${dragState.hoverPanelTarget}"]`,
          )
          ?.classList.remove('is-hovered');
      }
      if (panelTarget !== null) {
        overlayLayer
          .querySelector(`.panel-meld-item[data-panel-target="${panelTarget}"]`)
          ?.classList.add('is-hovered');
      }
      dragState.hoverPanelTarget = panelTarget;
    }

    if (dragState.hoverPanelPairSeat !== panelPairSeat) {
      overlayLayer
        .querySelector('.meld-panel__body[data-panel-pair-seat]')
        ?.classList.toggle('is-hovered', panelPairSeat !== null);
      dragState.hoverPanelPairSeat = panelPairSeat;
    }

    if (dragState.hoverDropZone !== dropZone) {
      if (dragState.hoverDropZone !== null) {
        tableLayer
          .querySelector(`[data-drop-zone="${dragState.hoverDropZone}"]`)
          ?.classList.remove('is-hovered');
      }
      if (dropZone !== null) {
        tableLayer
          .querySelector(`[data-drop-zone="${dropZone}"]`)
          ?.classList.add('is-hovered');
      }
      dragState.hoverDropZone = dropZone;
    }
  };

  const handleGlobalPointerUp = (e: PointerEvent): void => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const finished = dragState;
    dragState = null;

    clearDragVisuals();

    if (!finished.isDragging) {
      const id = finished.tile.id;
      if (selectedTileIds.includes(id)) {
        selectedTileIds = selectedTileIds.filter((x) => x !== id);
      } else {
        selectedTileIds = [...selectedTileIds, id];
      }
      ambiguousLayoff = null;
      render();
      return;
    }

    if (
      finished.hoverPanelPairSeat !== null &&
      finished.dragPairTileIds !== null
    ) {
      dispatchLayoffPairToPairsPlayer(
        finished.hoverPanelPairSeat,
        finished.dragPairTileIds,
      );
      return;
    }

    if (finished.hoverPanelTarget !== null) {
      dispatchHumanPanelDrop(finished.tile.id, finished.hoverPanelTarget, false);
      return;
    }

    if (
      finished.hoverSlotIndex !== null &&
      finished.hoverSlotIndex !== finished.fromSlotIndex
    ) {
      rackSlots = moveTileOnRack(
        rackSlots,
        finished.fromSlotIndex,
        finished.hoverSlotIndex,
      );
      renderRackLayer();
      return;
    }

    if (finished.hoverDropZone === 'return-discard') {
      dispatchReturnLeftDiscard(finished.tile.id);
      return;
    }

    if (finished.hoverDropZone === 'discard') {
      dispatchHumanDiscard(finished.tile.id);
      return;
    }
  };

  const handleGlobalPointerCancel = (e: PointerEvent): void => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    cancelActiveDrag();
  };

  window.addEventListener('pointermove', handleGlobalPointerMove);
  window.addEventListener('pointerup', handleGlobalPointerUp);
  window.addEventListener('pointercancel', handleGlobalPointerCancel);
  window.addEventListener('blur', cancelActiveDrag);

  let noticeEl: HTMLDivElement | null = null;
  const renderNotice = (): void => {
    if (!noticeEl) return;
    noticeEl.classList.toggle('is-visible', noticeMessage !== null);
    noticeEl.textContent = noticeMessage ? `▲ ${noticeMessage}` : '';
  };

  // --- RAKİP ISTAKALARI (SOL, ÜST, SAĞ KENARDA İNCE AHŞAP ŞERİT) ---
  const renderOpponentRackStrip = (
    seat: SeatIndex,
    position: 'top' | 'left' | 'right',
  ): HTMLElement => {
    const m = getActiveMatch()!;
    const h = m.hand;
    const isActive =
      !isGamePaused() &&
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === seat;
    const isStarter = h.startingSeat === seat;
    const count = h.hands[seat].length;
    const rs = getRoomState();
    const isDisconnected =
      rs !== null &&
      rs.seats[seat].controller === 'human' &&
      !rs.seats[seat].connected;

    const strip = document.createElement('div');
    strip.className = `opp-rack opp-rack--${position}${isActive ? ' opp-rack--active' : ''}`;

    const label = document.createElement('div');
    label.className = 'opp-rack__label';
    label.innerHTML = `
      ${isActive ? '<span class="opp-rack__arrow">▶</span>' : ''}
      <span>${getSeatName(seat)}${isDisconnected ? ' (Koptu)' : ''}</span>
      <span class="opp-rack__score" title="Oda puanı">${m.scores[seat]}p</span>
      <span class="opp-rack__count" title="Elindeki taş sayısı">${count}</span>
      ${isStarter ? `<span class="opp-rack__dice" title="Eli başlatan">${DICE_SVG}</span>` : ''}
    `;

    const seatPlayerId = rs?.seats[seat].activePlayerId ?? null;
    const remoteMedia =
      seatPlayerId && roomNode
        ? roomNode.getMediaStates().get(seatPlayerId)
        : undefined;
    if (remoteMedia && (remoteMedia.videoId || remoteMedia.listId)) {
      const isFollowing = ytPopup.getFollowingHostId() === seatPlayerId;
      const watchBtn = document.createElement('button');
      watchBtn.type = 'button';
      watchBtn.className = `opp-rack__watch-btn${isFollowing ? ' opp-rack__watch-btn--active' : ''}`;
      watchBtn.title = isFollowing
        ? `${getSeatName(seat)} ile senkron izleniyor`
        : `${getSeatName(seat)} ile birlikte izle`;
      watchBtn.setAttribute(
        'aria-label',
        `${getSeatName(seat)} ile birlikte izle`,
      );
      watchBtn.textContent = '▶';
      watchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ytPopup.followRemote(remoteMedia);
      });
      label.appendChild(watchBtn);
    }

    strip.appendChild(label);
    return strip;
  };

  // --- KÖŞE ATILAN TAŞLAR (İSİMSİZ, YALNIZCA ATILAN TAŞ) ---
  const renderCornerDiscard = (
    seat: SeatIndex,
    cornerClass: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right',
  ): HTMLElement => {
    const m = getActiveMatch()!;
    const h = m.hand;
    const pSeats = getPerspectiveSeats();
    const pile = h.discardPiles[seat];
    const topTile = pile.length > 0 ? pile[pile.length - 1]! : null;
    const okeySpec = h.okeySpec;

    const paused = isGamePaused();
    const isMyDrawPhase =
      !paused && h.currentSeat === pSeats.bottom && h.phase === 'waiting_draw';
    const isMyDiscardPhase =
      !paused && h.currentSeat === pSeats.bottom && h.phase === 'playing';

    const slot = document.createElement('div');
    slot.className = `corner-discard corner-discard--${cornerClass}`;

    if (seat === pSeats.bottom) {
      slot.dataset.dropZone = 'discard';
      const showDropStyle =
        isMyDiscardPhase && (topTile === null || selectedTileIds.length === 1);
      if (showDropStyle) {
        slot.classList.add('corner-discard--drop');
      } else if (!topTile) {
        slot.classList.add('corner-discard--empty');
      }
      if (topTile) {
        slot.appendChild(
          createTileElement({
            tile: topTile,
            okeySpec,
            labelMode: prefs.labelMode,
            size: 'corner',
          }),
        );
      } else if (showDropStyle) {
        slot.innerHTML = `<span class="corner-discard__hint">Buraya at</span>`;
      }
      slot.addEventListener('click', () => {
        if (selectedTileIds.length === 1) {
          dispatchHumanDiscard(selectedTileIds[0]!);
        }
      });
    } else if (seat === pSeats.left) {
      const canReturnLeftDiscard =
        !paused &&
        h.currentSeat === pSeats.bottom &&
        h.phase === 'playing' &&
        h.turnDrawSource === 'discard';

      if (canReturnLeftDiscard) {
        slot.dataset.dropZone = 'return-discard';
        const selectedMustUse =
          selectedTileIds.length === 1 &&
          selectedTileIds[0] === h.mustUseTileId;
        slot.classList.add('corner-discard--drop');
        if (topTile && !selectedMustUse) {
          slot.appendChild(
            createTileElement({
              tile: topTile,
              okeySpec,
              labelMode: prefs.labelMode,
              size: 'corner',
            }),
          );
        } else {
          slot.innerHTML = `<span class="corner-discard__hint">Geri bırak</span>`;
        }
        slot.addEventListener('click', () => {
          if (selectedTileIds.length === 1) {
            dispatchReturnLeftDiscard(selectedTileIds[0]!);
          }
        });
      } else if (topTile) {
        slot.classList.add('corner-discard--pickup');
        if (isMyDrawPhase) {
          slot.classList.add('corner-discard--drop');
        }
        slot.appendChild(
          createTileElement({
            tile: topTile,
            okeySpec,
            labelMode: prefs.labelMode,
            size: 'corner',
          }),
        );
        slot.addEventListener('click', () => {
          if (isMyDrawPhase) {
            dispatchHumanDraw('discard');
          }
        });
      } else {
        slot.classList.add('corner-discard--empty');
      }
    } else {
      if (topTile) {
        slot.appendChild(
          createTileElement({
            tile: topTile,
            okeySpec,
            labelMode: prefs.labelMode,
            size: 'corner',
          }),
        );
      } else {
        slot.classList.add('corner-discard--empty');
      }
    }

    return slot;
  };

  // --- 101 MASA PER ALANLARI (YALNIZCA GÖRÜNTÜ, 48px -> 32px OTOMATİK) ---
  const renderTableMeldZone = (
    seat: SeatIndex,
    side: 'top' | 'bottom' | 'left' | 'right',
    innerWidth: number,
    innerHeight: number,
  ): HTMLElement => {
    const zone = document.createElement('div');
    zone.className = `meld-zone meld-zone--${side}`;
    const m = getActiveMatch();
    if (!m) {
      zone.classList.add('meld-zone--empty');
      return zone;
    }

    const h = m.hand;
    const seatMelds = h.tableMelds.filter((tm) => tm.ownerSeat === seat);
    const seatPairs = h.tablePairs.filter((pr) => pr.ownerSeat === seat);

    const groups: readonly (readonly Tile[])[] = [
      ...seatMelds.map((tm) => tm.slots.map((s) => s.tile)),
      ...seatPairs.map((pr) => pr.tiles),
    ];

    if (groups.length === 0) {
      zone.classList.add('meld-zone--empty');
      return zone;
    }

    zone.setAttribute('role', 'button');
    zone.setAttribute('tabindex', '0');
    zone.setAttribute('aria-label', `${getSeatName(seat)} perlerini aç`);

    const fit = computeAutoFitTileSize({
      innerWidth,
      innerHeight,
      groupSizes: groups.map((g) => g.length),
      maxTileWidth: 48,
      minTileWidth: 32,
    });

    const inner = document.createElement('div');
    inner.className = 'meld-zone__inner';
    inner.style.gap = `${fit.groupGapY}px ${fit.groupGapX}px`;

    for (const groupTiles of groups) {
      const cluster = document.createElement('div');
      cluster.className = 'table-meld-cluster';
      cluster.style.gap = fit.tileWidth >= 40 ? '2px' : '1px';
      for (const tile of groupTiles) {
        cluster.appendChild(
          createTileElement({
            tile,
            okeySpec: h.okeySpec,
            labelMode: prefs.labelMode,
            size: 'table',
            customWidthPx: fit.tileWidth,
          }),
        );
      }
      inner.appendChild(cluster);
    }

    const openTab = (): void => {
      meldPanelSeat = seat;
      ambiguousLayoff = null;
      render();
    };
    zone.addEventListener('click', openTab);
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openTab();
      }
    });

    zone.appendChild(inner);
    return zone;
  };

  // --- 101 PER PANELİ ---
  const getTabStatusLabel = (seat: SeatIndex, status: PlayerOpenStatus): string => {
    if (status === 'melds') return 'Açtı';
    if (status === 'pairs') return 'Çift açtı';
    return seat === getMySeat() ? 'Açmadınız' : 'Açmadı';
  };

  const renderMeldPanel = (): HTMLElement | null => {
    const m = getActiveMatch();
    if (!m || meldPanelSeat === null) {
      return null;
    }

    const h = m.hand;
    const activeSeat = meldPanelSeat;
    const pSeats = getPerspectiveSeats();

    const panel = document.createElement('section');
    panel.className = 'meld-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Açılan Perler Paneli');

    const head = document.createElement('div');
    head.className = 'meld-panel__head';

    const tabs = document.createElement('div');
    tabs.className = 'meld-panel__tabs';
    tabs.setAttribute('role', 'tablist');

    for (const s of [pSeats.left, pSeats.top, pSeats.right, pSeats.bottom]) {
      const count =
        h.tableMelds
          .filter((tm) => tm.ownerSeat === s)
          .reduce((sum, tm) => sum + tm.slots.length, 0) +
        h.tablePairs.filter((pr) => pr.ownerSeat === s).length * 2;
      const statusText = getTabStatusLabel(s, h.openStatus[s]);

      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('aria-selected', s === activeSeat ? 'true' : 'false');
      tabBtn.className = `meld-panel__tab${s === activeSeat ? ' meld-panel__tab--active' : ''}`;
      tabBtn.innerHTML = `
        <span>${getSeatName(s)}</span>
        <span class="meld-panel__tab-meta">${count} taş · ${statusText}</span>
      `;
      tabBtn.addEventListener('click', () => {
        meldPanelSeat = s;
        ambiguousLayoff = null;
        render();
      });
      tabs.appendChild(tabBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Kapat';
    closeBtn.addEventListener('click', () => {
      meldPanelSeat = null;
      ambiguousLayoff = null;
      render();
    });

    head.appendChild(tabs);
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const body = document.createElement('div');
    body.className = 'meld-panel__body';
    body.setAttribute('role', 'tabpanel');

    if (h.openStatus[activeSeat] === 'pairs') {
      body.dataset.panelPairSeat = String(activeSeat);
      body.addEventListener('click', () => {
        if (selectedTileIds.length === 2) {
          dispatchLayoffPairToPairsPlayer(activeSeat, [
            selectedTileIds[0]!,
            selectedTileIds[1]!,
          ]);
        }
      });
    }

    const seatMelds: TableMeld[] = h.tableMelds.filter(
      (tm) => tm.ownerSeat === activeSeat,
    );
    const seatPairs: TablePair[] = h.tablePairs.filter(
      (pr) => pr.ownerSeat === activeSeat,
    );

    const groupSizes: number[] = [
      ...seatMelds.map((tm) => tm.slots.length),
      ...seatPairs.map(() => 2),
    ];

    if (groupSizes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'meld-panel__empty';
      empty.textContent =
        activeSeat === pSeats.bottom
          ? 'Henüz açmadınız.'
          : `${getSeatName(activeSeat)} henüz açmadı.`;
      body.appendChild(empty);
    } else {
      const fit = computeAutoFitTileSize({
        innerWidth: 1180,
        innerHeight: 376,
        groupSizes,
        maxTileWidth: 82,
        minTileWidth: 34,
      });

      const meldsWrap = document.createElement('div');
      meldsWrap.className = 'meld-panel__melds';
      meldsWrap.style.gap = `${Math.max(10, fit.groupGapY + 4)}px ${Math.max(12, fit.groupGapX + 6)}px`;

      for (const meld of seatMelds) {
        const isAmbiguous =
          ambiguousLayoff !== null && ambiguousLayoff.meldId === meld.id;

        const container = document.createElement('div');
        container.className = 'panel-meld-wrapper';

        if (isAmbiguous) {
          const leftBtn = document.createElement('button');
          leftBtn.type = 'button';
          leftBtn.className = 'btn btn--primary btn--layoff-side';
          leftBtn.textContent = '◀ İşle';
          leftBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            executeAmbiguousLayoff('start');
          });
          container.appendChild(leftBtn);
        }

        const item = document.createElement('div');
        item.className = 'panel-meld-item';
        item.dataset.panelTarget = `meld-${meld.id}`;

        meld.slots.forEach((slot) => {
          const tileEl = createTileElement({
            tile: slot.tile,
            okeySpec: h.okeySpec,
            labelMode: prefs.labelMode,
            size: 'table',
            customWidthPx: fit.tileWidth,
          });
          tileEl.addEventListener('click', (e) => {
            if (selectedTileIds.length === 1) {
              e.stopPropagation();
              dispatchHumanPanelDrop(
                selectedTileIds[0]!,
                `meld-${meld.id}`,
                slot.isWildcard,
              );
            }
          });
          item.appendChild(tileEl);
        });

        item.addEventListener('click', () => {
          if (selectedTileIds.length === 1) {
            dispatchHumanPanelDrop(selectedTileIds[0]!, `meld-${meld.id}`, false);
          }
        });

        container.appendChild(item);

        if (isAmbiguous) {
          const rightBtn = document.createElement('button');
          rightBtn.type = 'button';
          rightBtn.className = 'btn btn--primary btn--layoff-side';
          rightBtn.textContent = 'İşle ▶';
          rightBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            executeAmbiguousLayoff('end');
          });
          container.appendChild(rightBtn);
        }

        meldsWrap.appendChild(container);
      }

      for (const pair of seatPairs) {
        const item = document.createElement('div');
        item.className = 'panel-meld-item';
        item.dataset.panelTarget = `pair-${pair.id}`;
        for (const tile of pair.tiles) {
          item.appendChild(
            createTileElement({
              tile,
              okeySpec: h.okeySpec,
              labelMode: prefs.labelMode,
              size: 'table',
              customWidthPx: fit.tileWidth,
            }),
          );
        }
        item.addEventListener('click', (e) => {
          if (selectedTileIds.length === 1) {
            e.stopPropagation();
            dispatchHumanPanelDrop(selectedTileIds[0]!, `pair-${pair.id}`, true);
          } else if (
            selectedTileIds.length === 2 &&
            h.openStatus[activeSeat] === 'pairs'
          ) {
            e.stopPropagation();
            dispatchLayoffPairToPairsPlayer(activeSeat, [
              selectedTileIds[0]!,
              selectedTileIds[1]!,
            ]);
          }
        });
        meldsWrap.appendChild(item);
      }

      body.appendChild(meldsWrap);
    }

    panel.appendChild(body);
    return panel;
  };

  // --- OYLAMALAR & MOLA PENCERESİ (AÇILIR MENÜDEN AÇILIR, YALNIZCA ÇOK OYUNCULU, MADDE 20-21) ---
  const getActiveVotesBadgeCount = (): number => {
    const rs = getRoomState();
    if (!roomNode || !rs || rs.phase === 'lobby' || rs.phase === 'finished') {
      return 0;
    }
    const activeBotVotes = Object.values(rs.botContinueVotes).filter(
      (v): v is NonNullable<typeof v> => v !== undefined,
    );
    const pendingTakeovers = rs.takeoverRequests.filter(
      (r) => r.status === 'voting',
    );
    return (
      activeBotVotes.length +
      pendingTakeovers.length +
      (rs.mola.active || rs.mola.requestPlayerIds.length > 0 ? 1 : 0)
    );
  };

  const renderVotesPopover = (): HTMLElement | null => {
    const rs = getRoomState();
    if (
      !votesOpen ||
      !roomNode ||
      !rs ||
      rs.phase === 'lobby' ||
      rs.phase === 'finished'
    ) {
      return null;
    }

    const pendingTakeovers = rs.takeoverRequests.filter(
      (r) => r.status === 'voting',
    );

    const pop = document.createElement('div');
    pop.className = 'votes-popover';
    pop.addEventListener('click', (e) => e.stopPropagation());

    // 1) Mola bölümü
    const molaSec = document.createElement('div');
    molaSec.className = 'votes-popover__section';
    molaSec.innerHTML = `<div class="votes-popover__title">Mola (1 Dakika)</div>`;
    const molaRow = document.createElement('div');
    molaRow.className = 'votes-popover__row';
    const connectedHumans = rs.seats.filter(
      (s) => s.controller === 'human' && s.connected,
    ).length;
    const molaThreshold = connectedHumans <= 1 ? 1 : 2;

    if (rs.mola.active) {
      const remSec = Math.max(
        0,
        Math.ceil(((rs.mola.endsAtMs ?? Date.now()) - Date.now()) / 1000),
      );
      const alreadyReady = rs.mola.readyPlayerIds.includes(profile.playerId);
      molaRow.innerHTML = `<span>Mola sürüyor (${remSec} sn) · Hazır: ${rs.mola.readyPlayerIds.length}/${connectedHumans}</span>`;
      const readyBtn = document.createElement('button');
      readyBtn.type = 'button';
      readyBtn.className = 'btn btn--sm btn--primary';
      readyBtn.textContent = alreadyReady ? 'Hazırsın' : 'Hazır';
      readyBtn.disabled = alreadyReady;
      readyBtn.addEventListener('click', () => {
        void roomNode?.submitCommand({ type: 'ready_from_mola' });
      });
      molaRow.appendChild(readyBtn);
    } else {
      const requested = rs.mola.requestPlayerIds.includes(profile.playerId);
      molaRow.innerHTML = `<span>İstek: ${rs.mola.requestPlayerIds.length}/${molaThreshold}</span>`;
      const reqBtn = document.createElement('button');
      reqBtn.type = 'button';
      reqBtn.className = 'btn btn--sm';
      reqBtn.textContent = requested ? 'İstendi' : 'Mola İste';
      reqBtn.disabled = requested;
      reqBtn.addEventListener('click', () => {
        void roomNode?.submitCommand({ type: 'request_mola' });
      });
      molaRow.appendChild(reqBtn);
    }
    molaSec.appendChild(molaRow);
    pop.appendChild(molaSec);

    // 2) Kopan oyuncular / Botla devam
    const disconnectedSeats = rs.seats.filter(
      (s) => s.controller === 'human' && !s.connected,
    );
    if (disconnectedSeats.length > 0) {
      const discSec = document.createElement('div');
      discSec.className = 'votes-popover__section';
      discSec.innerHTML = `<div class="votes-popover__title">Botla Devam Oylaması</div>`;
      for (const s of disconnectedSeats) {
        const vote = rs.botContinueVotes[s.seat];
        const row = document.createElement('div');
        row.className = 'votes-popover__row';
        if (!vote) {
          const elapsed = Math.floor(
            (Date.now() - (s.disconnectedAtMs ?? Date.now())) / 1000,
          );
          const left = Math.max(0, 60 - elapsed);
          row.innerHTML = `<span>${s.activeDisplayName} koptu</span><small>Oylama ${left} sn sonra</small>`;
        } else {
          row.innerHTML = `<span>${s.activeDisplayName} (Evet: ${vote.yesPlayerIds.length}, Hayır: ${vote.noPlayerIds.length})</span>`;
          const btns = document.createElement('div');
          btns.className = 'votes-popover__btns';
          const yesBtn = document.createElement('button');
          yesBtn.type = 'button';
          yesBtn.className = 'btn btn--sm btn--primary';
          yesBtn.textContent = 'Botla devam';
          yesBtn.addEventListener('click', () => {
            void roomNode?.submitCommand({
              type: 'vote_bot_continue',
              seat: s.seat,
              vote: 'yes',
            });
          });
          const noBtn = document.createElement('button');
          noBtn.type = 'button';
          noBtn.className = 'btn btn--sm';
          noBtn.textContent = 'Bekle';
          noBtn.addEventListener('click', () => {
            void roomNode?.submitCommand({
              type: 'vote_bot_continue',
              seat: s.seat,
              vote: 'no',
            });
          });
          btns.appendChild(yesBtn);
          btns.appendChild(noBtn);
          row.appendChild(btns);
        }
        discSec.appendChild(row);
      }
      pop.appendChild(discSec);
    }

    // 3) Koltuk devralma istekleri
    if (pendingTakeovers.length > 0) {
      const tkSec = document.createElement('div');
      tkSec.className = 'votes-popover__section';
      tkSec.innerHTML = `<div class="votes-popover__title">Koltuk Devralma İstekleri</div>`;
      for (const req of pendingTakeovers) {
        const row = document.createElement('div');
        row.className = 'votes-popover__row';
        row.innerHTML = `<span>${req.candidateDisplayName} → ${req.seat + 1}. Koltuk (${req.approvedPlayerIds.length}/${connectedHumans})</span>`;
        const btns = document.createElement('div');
        btns.className = 'votes-popover__btns';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'btn btn--sm btn--primary';
        okBtn.textContent = 'Onayla';
        okBtn.addEventListener('click', () => {
          void roomNode?.submitCommand({
            type: 'vote_takeover',
            requestId: req.requestId,
            approve: true,
          });
        });
        const rejBtn = document.createElement('button');
        rejBtn.type = 'button';
        rejBtn.className = 'btn btn--sm';
        rejBtn.textContent = 'Reddet';
        rejBtn.addEventListener('click', () => {
          void roomNode?.submitCommand({
            type: 'vote_takeover',
            requestId: req.requestId,
            approve: false,
          });
        });
        btns.appendChild(okBtn);
        btns.appendChild(rejBtn);
        row.appendChild(btns);
        tkSec.appendChild(row);
      }
      pop.appendChild(tkSec);
    }

    return pop;
  };

  // --- KOMPAKT DURAKLATMA / MOLA ŞERİDİ ---
  const renderPausePill = (): HTMLElement | null => {
    const rs = getRoomState();
    if (!roomNode || !rs || rs.phase !== 'paused') return null;

    const pill = document.createElement('div');
    pill.className = 'pause-pill';

    if (rs.mola.active) {
      const remSec = Math.max(
        0,
        Math.ceil(((rs.mola.endsAtMs ?? Date.now()) - Date.now()) / 1000),
      );
      const connectedHumans = rs.seats.filter(
        (s) => s.controller === 'human' && s.connected,
      ).length;
      const alreadyReady = rs.mola.readyPlayerIds.includes(profile.playerId);
      const txt = document.createElement('span');
      txt.textContent = `⏸ Mola — ${remSec} sn (Hazır: ${rs.mola.readyPlayerIds.length}/${connectedHumans})`;
      pill.appendChild(txt);

      const readyBtn = document.createElement('button');
      readyBtn.type = 'button';
      readyBtn.className = 'btn btn--sm btn--primary';
      readyBtn.textContent = alreadyReady ? 'Hazırsın' : 'Hazır';
      readyBtn.disabled = alreadyReady;
      readyBtn.addEventListener('click', () => {
        void roomNode?.submitCommand({ type: 'ready_from_mola' });
      });
      pill.appendChild(readyBtn);
      return pill;
    }

    const disc = rs.seats.filter((s) => s.controller === 'human' && !s.connected);
    const names = disc.map((s) => s.activeDisplayName).join(', ');
    const txt = document.createElement('span');
    txt.textContent = `⏸ Oyun durdu — ${names} bekleniyor`;
    pill.appendChild(txt);

    const hasOpenVote = disc.some((s) => rs.botContinueVotes[s.seat] !== undefined);
    if (hasOpenVote) {
      const voteBtn = document.createElement('button');
      voteBtn.type = 'button';
      voteBtn.className = 'btn btn--sm btn--primary';
      voteBtn.textContent = 'Botla devam oyla';
      voteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        votesOpen = true;
        renderTableAndOverlaysOnly();
      });
      pill.appendChild(voteBtn);
    }

    return pill;
  };

  // --- MASA YÜZEYİ ---
  const renderTableFelt = (): HTMLElement => {
    const felt = document.createElement('main');
    felt.className = 'table-felt';
    const m = getActiveMatch()!;
    const h = m.hand;
    const activeCfg = getActiveConfig();
    const pSeats = getPerspectiveSeats();

    // 3 rakibin ince ahşap ıstaka şeritleri (perspektife göre)
    felt.appendChild(renderOpponentRackStrip(pSeats.top, 'top'));
    felt.appendChild(renderOpponentRackStrip(pSeats.left, 'left'));
    felt.appendChild(renderOpponentRackStrip(pSeats.right, 'right'));

    // 4 köşede yalnızca atılan taşlar (perspektife göre)
    felt.appendChild(renderCornerDiscard(pSeats.top, 'top-left'));
    felt.appendChild(renderCornerDiscard(pSeats.right, 'top-right'));
    felt.appendChild(renderCornerDiscard(pSeats.left, 'bottom-left'));
    felt.appendChild(renderCornerDiscard(pSeats.bottom, 'bottom-right'));

    // Sessiz sağ üst menü
    const votesBadgeCount = getActiveVotesBadgeCount();
    const activeMpRoom = getRoomState();
    const canVoteInRoom =
      roomNode !== null &&
      activeMpRoom !== null &&
      activeMpRoom.phase !== 'lobby' &&
      activeMpRoom.phase !== 'finished';

    const menuWrap = document.createElement('div');
    menuWrap.className = 'corner-menu-wrap';

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'corner-menu-btn';
    menuBtn.setAttribute('aria-label', 'Menü');
    menuBtn.innerHTML = `☰${votesBadgeCount > 0 ? `<span class="corner-votes-badge">${votesBadgeCount}</span>` : ''}`;
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      votesOpen = false;
      renderTableAndOverlaysOnly();
    });

    const dropdown = document.createElement('div');
    dropdown.className = `menu-dropdown${menuOpen ? ' is-open' : ''}`;

    const addItem = (label: string, sub: string, onClick: () => void) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-dropdown__item';
      btn.innerHTML = `<span>${label}</span><span class="menu-dropdown__sub">${sub}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        menuOpen = false;
        onClick();
      });
      dropdown.appendChild(btn);
    };

    addItem('Puan tablosu', `El ${h.handNumber}/${activeCfg.okey101.totalHands}`, () => {
      activeModal = 'scores';
      render();
    });
    if (cloudSession) {
      addItem('Sıralama', formatProviderShortLabel(cloudSession.serverUrl), () => {
        openStatsModal();
      });
    }
    if (canVoteInRoom) {
      addItem(
        'Oylamalar',
        votesBadgeCount > 0 ? `${votesBadgeCount} aktif` : 'Mola / Oy',
        () => {
          votesOpen = true;
          renderTableAndOverlaysOnly();
        },
      );
    }
    addItem('Ayarlar', 'Kilitli', () => {
      settingsAdvancedOpen = false;
      activeModal = 'settings';
      render();
    });
    if (isMultiplayer()) {
      const rs = getRoomState();
      if (rs) {
        addItem('Oda linki', rs.roomCode, () => {
          copyCurrentRoomLink();
        });
      }
    }
    addItem(isMultiplayer() ? 'Odadan çık' : 'Masadan çık', '↩', () => {
      activeModal = 'confirm-exit';
      render();
    });

    menuWrap.appendChild(menuBtn);
    menuWrap.appendChild(dropdown);
    const votesPopover = renderVotesPopover();
    if (votesPopover) {
      menuWrap.appendChild(votesPopover);
    }
    felt.appendChild(menuWrap);

    // Sağ üst menü altında Açılan Perler kısa yol düğmesi (5 adet 3'lü per simgesi)
    const meldsWrap = document.createElement('div');
    meldsWrap.className = 'corner-melds-wrap';
    const meldsBtn = document.createElement('button');
    meldsBtn.type = 'button';
    meldsBtn.className = 'corner-melds-btn';
    meldsBtn.setAttribute('aria-label', 'Açılan Perler');
    meldsBtn.title = 'Açılan Perler';
    meldsBtn.innerHTML = PERLER_ICON_SVG;
    meldsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = false;
      votesOpen = false;
      meldPanelSeat = pSeats.bottom;
      renderTableAndOverlaysOnly();
    });
    meldsWrap.appendChild(meldsBtn);
    felt.appendChild(meldsWrap);

    // 101'de 4 yönlü açılan per alanları (perspektife göre)
    felt.appendChild(renderTableMeldZone(pSeats.top, 'top', 748, 142));
    felt.appendChild(renderTableMeldZone(pSeats.bottom, 'bottom', 748, 146));
    felt.appendChild(renderTableMeldZone(pSeats.left, 'left', 274, 214));
    felt.appendChild(renderTableMeldZone(pSeats.right, 'right', 274, 214));

    // Merkez: Deste + Gösterge + güncel açma limiti
    const center = document.createElement('div');
    center.className = 'table-center';

    const centerTiles = document.createElement('div');
    centerTiles.className = 'table-center__tiles';

    const isMyDrawPhase =
      !isGamePaused() &&
      h.currentSeat === pSeats.bottom &&
      h.phase === 'waiting_draw';

    const deckBtn = document.createElement('button');
    deckBtn.type = 'button';
    deckBtn.className = `deck-stack${isMyDrawPhase ? ' deck-stack--can-draw' : ''}`;
    deckBtn.setAttribute('aria-label', `Deste (${h.drawPile.length} taş)`);
    deckBtn.innerHTML = `<span class="deck-stack__count">${h.drawPile.length}</span>`;
    deckBtn.addEventListener('click', () => {
      if (isMyDrawPhase) {
        dispatchHumanDraw('deck');
      }
    });

    const indicatorEl = createTileElement({
      tile: h.indicator,
      okeySpec: h.okeySpec,
      labelMode: prefs.labelMode,
      size: 'center',
    });

    const ytBtn = document.createElement('button');
    ytBtn.type = 'button';
    ytBtn.className = `center-yt-btn${ytPopup.isOpen() || ytPopup.isPlaying() ? ' center-yt-btn--active' : ''}`;
    ytBtn.setAttribute('aria-label', 'YouTube video veya müzik aç');
    ytBtn.title = 'YouTube video / müzik penceresi';
    ytBtn.textContent = '▶';
    ytBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      ytPopup.toggle();
    });

    centerTiles.appendChild(deckBtn);
    centerTiles.appendChild(ytBtn);
    centerTiles.appendChild(indicatorEl);

    center.appendChild(centerTiles);

    const reqPts = getRequiredMeldOpenPoints(m.hand, m.config);
    const reqPairs = getRequiredPairOpenCount(m.hand, m.config);
    const limitEl = document.createElement('div');
    limitEl.className = 'table-center__limit';
    limitEl.textContent = `Açma ${reqPts} · Çift ${reqPairs}`;
    center.appendChild(limitEl);

    if (!activeCfg.okey101.ranked) {
      const warmup = document.createElement('div');
      warmup.className = 'table-center__unranked';
      warmup.textContent = 'Isınma';
      center.appendChild(warmup);
    }

    felt.appendChild(center);

    // Duraklatma / Mola kompakt şeridi
    const pausePill = renderPausePill();
    if (pausePill) {
      felt.appendChild(pausePill);
    }

    // Sol alt: "Diz"
    const leftControls = document.createElement('div');
    leftControls.className = 'table-controls-left';

    const dizBtn = document.createElement('button');
    dizBtn.type = 'button';
    dizBtn.className = 'btn';
    dizBtn.textContent =
      selectedTileIds.length >= 2 ? `Diz (${selectedTileIds.length})` : 'Diz';
    dizBtn.disabled = selectedTileIds.length < 2;
    dizBtn.addEventListener('click', () => {
      if (selectedTileIds.length < 2) return;
      rackSlots = groupTilesBySelectionOrder(rackSlots, selectedTileIds);
      selectedTileIds = [];
      render();
    });
    leftControls.appendChild(dizBtn);
    felt.appendChild(leftControls);

    // Sağ alt: sıra bendeyken taş çektikten sonra "Aç" hep görünür
    if (
      !isGamePaused() &&
      h.currentSeat === pSeats.bottom &&
      h.phase === 'playing'
    ) {
      const rightControls = document.createElement('div');
      rightControls.className = 'table-controls-right';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn--primary';
      openBtn.textContent = 'Aç';
      openBtn.addEventListener('click', () => {
        const curMatch = getActiveMatch();
        if (!curMatch) return;
        const myStatus = curMatch.hand.openStatus[getMySeat()];
        openModalMode = myStatus === 'pairs' ? 'pairs' : 'melds';
        uncheckedOpenIds = new Set<string>();
        activeModal = 'open';
        render();
      });

      rightControls.appendChild(openBtn);
      felt.appendChild(rightControls);
    }

    return felt;
  };

  // --- BENİM ISTAKAM (2x15, 80px taşlar + kenarda adım, zar, sıra oku) ---
  const renderRack = (): HTMLElement => {
    const m = getActiveMatch()!;
    const h = m.hand;
    const mySeat = getMySeat();
    const isMyTurn =
      !isGamePaused() &&
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === mySeat;
    const isStarter = h.startingSeat === mySeat;
    const tileMap = getHumanTileMap();

    const wrap = document.createElement('section');
    wrap.className = 'rack-area';

    const board = document.createElement('div');
    board.className = `rack-board${isMyTurn ? ' rack-board--my-turn' : ''}`;

    const selfTag = document.createElement('div');
    selfTag.className = `self-rack-tag${isMyTurn ? ' self-rack-tag--active' : ''}`;
    selfTag.innerHTML = `
      ${isMyTurn ? '<span class="self-rack-tag__arrow">▶</span>' : ''}
      <span>${getSeatName(mySeat)}</span>
      <span class="self-rack-tag__score" title="Oda puanı">${m.scores[mySeat]}p</span>
      <span class="self-rack-tag__count" title="Elindeki taş sayısı">${h.hands[mySeat].length}</span>
      ${isStarter ? `<span class="self-rack-tag__dice" title="Eli başlatan">${DICE_SVG}</span>` : ''}
    `;
    board.appendChild(selfTag);

    const showOrderBadges = selectedTileIds.length >= 2;
    const singleSelectedSlotIdx =
      selectedTileIds.length === 1 ? rackSlots.indexOf(selectedTileIds[0]!) : -1;

    for (let row = 0 as 0 | 1; row < RACK_ROWS; row = (row + 1) as 0 | 1) {
      const rowEl = document.createElement('div');
      rowEl.className = 'rack-row';

      for (let col = 0; col < RACK_COLS; col++) {
        const slotIndex = row * RACK_COLS + col;
        const tileId = rackSlots[slotIndex] ?? null;

        const slotEl = document.createElement('div');
        slotEl.className = 'rack-slot';
        slotEl.dataset.slotIndex = String(slotIndex);

        if (singleSelectedSlotIdx !== -1 && tileId === null) {
          slotEl.classList.add('rack-slot--drop-active');
        }

        if (tileId !== null) {
          const tile = tileMap.get(tileId);
          if (tile) {
            const selIdx = selectedTileIds.indexOf(tileId);
            const tileEl = createTileElement({
              tile,
              okeySpec: h.okeySpec,
              labelMode: prefs.labelMode,
              size: 'rack',
              selected: selIdx !== -1,
              selectionOrder: showOrderBadges && selIdx !== -1 ? selIdx + 1 : null,
              interactive: true,
            });
            tileEl.addEventListener('pointerdown', (e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.preventDefault();
              const dragPairTileIds: readonly [number, number] | null =
                meldPanelSeat !== null &&
                selectedTileIds.length === 2 &&
                selectedTileIds.includes(tile.id)
                  ? [selectedTileIds[0]!, selectedTileIds[1]!]
                  : null;
              dragState = {
                pointerId: e.pointerId,
                fromSlotIndex: slotIndex,
                tile,
                dragPairTileIds,
                startX: e.clientX,
                startY: e.clientY,
                isDragging: false,
                ghostEl: null,
                hoverSlotIndex: slotIndex,
                hoverDropZone: null,
                hoverPanelTarget: null,
                hoverPanelPairSeat: null,
              };
            });
            slotEl.appendChild(tileEl);
          }
        } else {
          slotEl.addEventListener('click', () => {
            if (singleSelectedSlotIdx !== -1) {
              rackSlots = moveTileOnRack(rackSlots, singleSelectedSlotIdx, slotIndex);
              selectedTileIds = [];
              renderRackLayer();
            }
          });
        }

        rowEl.appendChild(slotEl);
      }

      board.appendChild(rowEl);
    }

    wrap.appendChild(board);
    return wrap;
  };

  // --- "AÇ" PENCERESİ ---
  const renderOpenModal = (): HTMLElement | null => {
    const state101 = getActiveMatch();
    if (!state101) return null;
    const h = state101.hand;
    const mySeat = getMySeat();
    const myStatus = h.openStatus[mySeat];
    const tileMap = getHumanTileMap();

    const scannedMelds = scanRackMeldsInOrder(
      rackSlots,
      tileMap,
      h.okeySpec,
      state101.config.okey101.allowWrap12131,
    );
    const scannedPairs = scanRackPairsInOrder(rackSlots, tileMap, h.okeySpec);

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        activeModal = null;
        render();
      }
    });

    const card = document.createElement('div');
    card.className = 'modal-card';

    const head = document.createElement('div');
    head.className = 'modal-card__head';

    const modeTabs = document.createElement('div');
    modeTabs.className = 'open-mode-tabs';

    if (myStatus !== 'pairs') {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = `meld-panel__tab${openModalMode === 'melds' ? ' meld-panel__tab--active' : ''}`;
      mBtn.textContent = myStatus === 'melds' ? 'Per ekle' : 'Per aç';
      mBtn.addEventListener('click', () => {
        openModalMode = 'melds';
        uncheckedOpenIds = new Set<string>();
        render();
      });
      modeTabs.appendChild(mBtn);
    }

    if (myStatus !== 'melds') {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = `meld-panel__tab${openModalMode === 'pairs' ? ' meld-panel__tab--active' : ''}`;
      pBtn.textContent = myStatus === 'pairs' ? 'Çift ekle' : 'Çift aç';
      pBtn.addEventListener('click', () => {
        openModalMode = 'pairs';
        uncheckedOpenIds = new Set<string>();
        render();
      });
      modeTabs.appendChild(pBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Kapat';
    closeBtn.addEventListener('click', () => {
      activeModal = null;
      render();
    });

    head.appendChild(modeTabs);
    head.appendChild(closeBtn);
    card.appendChild(head);

    const list = document.createElement('div');
    list.className = 'open-block-list';

    if (openModalMode === 'melds') {
      if (scannedMelds.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'open-empty-msg';
        empty.textContent = 'Istakada yan yana geçerli per bulunamadı.';
        list.appendChild(empty);
      } else {
        for (const meld of scannedMelds) {
          const row = document.createElement('label');
          row.className = 'open-block-row';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = !uncheckedOpenIds.has(meld.id);
          cb.addEventListener('change', () => {
            if (cb.checked) uncheckedOpenIds.delete(meld.id);
            else uncheckedOpenIds.add(meld.id);
            render();
          });

          const tilesWrap = document.createElement('div');
          tilesWrap.className = 'open-block-row__tiles';
          for (const id of meld.tileIds) {
            const tile = tileMap.get(id);
            if (!tile) continue;
            tilesWrap.appendChild(
              createTileElement({
                tile,
                okeySpec: h.okeySpec,
                labelMode: prefs.labelMode,
                size: 'corner',
              }),
            );
          }
          row.appendChild(cb);
          row.appendChild(tilesWrap);
          list.appendChild(row);
        }
      }
    } else {
      if (scannedPairs.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'open-empty-msg';
        empty.textContent = 'Istakada yan yana geçerli çift bulunamadı.';
        list.appendChild(empty);
      } else {
        for (const pair of scannedPairs) {
          const row = document.createElement('label');
          row.className = 'open-block-row';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = !uncheckedOpenIds.has(pair.id);
          cb.addEventListener('change', () => {
            if (cb.checked) uncheckedOpenIds.delete(pair.id);
            else uncheckedOpenIds.add(pair.id);
            render();
          });

          const tilesWrap = document.createElement('div');
          tilesWrap.className = 'open-block-row__tiles';
          for (const id of pair.tileIds) {
            const tile = tileMap.get(id);
            if (!tile) continue;
            tilesWrap.appendChild(
              createTileElement({
                tile,
                okeySpec: h.okeySpec,
                labelMode: prefs.labelMode,
                size: 'corner',
              }),
            );
          }
          row.appendChild(cb);
          row.appendChild(tilesWrap);
          list.appendChild(row);
        }
      }
    }

    card.appendChild(list);

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const selectedMelds = scannedMelds.filter((m) => !uncheckedOpenIds.has(m.id));
    const selectedPairs = scannedPairs.filter((p) => !uncheckedOpenIds.has(p.id));
    const hasSelection =
      openModalMode === 'melds'
        ? selectedMelds.length > 0
        : selectedPairs.length > 0;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn btn--primary';
    confirmBtn.textContent =
      openModalMode === 'melds'
        ? myStatus === 'melds'
          ? 'Seçilen Perleri Ekle'
          : 'Per Aç'
        : myStatus === 'pairs'
          ? 'Seçilen Çiftleri Ekle'
          : 'Çift Aç';
    confirmBtn.disabled = !hasSelection;
    confirmBtn.addEventListener('click', () => {
      const curMatch = getActiveMatch();
      if (!curMatch) return;

      const preMoveRack = cloneRackSlots(rackSlots);
      captureTurnStartRackIfUnset();

      if (openModalMode === 'melds') {
        if (myStatus === 'none') {
          const action: Okey101Action = {
            type: 'open_melds',
            seat: mySeat,
            melds: selectedMelds.map((m) => m.tileIds),
            ordered: true,
          };
          // Yerel ön-doğrulama: baraj tutmuyorsa mevcut ıstaka dizilimi bozulmadan iptal edilir
          const preview = applyOkey101Action(curMatch, action);
          if (!preview.ok) {
            rackSlots = preMoveRack;
            showNotice(
              preview.error.includes('Geçersiz per')
                ? 'Geçersiz per var'
                : preview.error,
            );
            return;
          }
          const canPotentiallyElden = canFinishEldenAfterOpening(
            preview.state,
            mySeat,
          );
          if (!preview.state.hand.openingMeetsThreshold && !canPotentiallyElden) {
            rackSlots = preMoveRack;
            turnStartRackSlots = null;
            activeModal = null;
            showNotice('Baraj tutmuyor');
            render();
            return;
          }

          activeModal = null;
          selectedTileIds = [];
          dispatchGameAction(action);
          return;
        }

        // Per ekleme (birden fazla per seçildiyse sırayla)
        activeModal = null;
        selectedTileIds = [];
        if (roomNode) {
          void (async () => {
            for (const m of selectedMelds) {
              const res = await roomNode!.submitCommand({
                type: 'game_action',
                action: {
                  type: 'add_meld',
                  seat: mySeat,
                  tileIds: m.tileIds,
                  ordered: true,
                },
              });
              if (!res.ok) {
                rackSlots = preMoveRack;
                showNotice(
                  res.error?.includes('Geçersiz per')
                    ? 'Geçersiz per var'
                    : res.error ?? 'Per eklenemedi.',
                );
                render();
                return;
              }
            }
          })();
        } else if (soloMatch) {
          let cur = soloMatch;
          for (const m of selectedMelds) {
            const res = applyOkey101Action(cur, {
              type: 'add_meld',
              seat: mySeat,
              tileIds: m.tileIds,
              ordered: true,
            });
            if (!res.ok) {
              rackSlots = preMoveRack;
              showNotice(
                res.error.includes('Geçersiz per')
                  ? 'Geçersiz per var'
                  : res.error,
              );
              return;
            }
            cur = res.state;
          }
          soloMatch = cur;
          syncRackAfterStateChange(false);
          render();
        }
        return;
      }

      // Çift aç / Çift ekle
      if (myStatus === 'none') {
        const action: Okey101Action = {
          type: 'open_pairs',
          seat: mySeat,
          pairs: selectedPairs.map((p) => p.tileIds),
        };
        const preview = applyOkey101Action(curMatch, action);
        if (!preview.ok) {
          rackSlots = preMoveRack;
          showNotice(
            preview.error.includes('geçerli bir çift')
              ? 'Geçersiz per var'
              : preview.error,
          );
          return;
        }
        const canPotentiallyElden = canFinishEldenAfterOpening(
          preview.state,
          mySeat,
        );
        if (!preview.state.hand.openingMeetsThreshold && !canPotentiallyElden) {
          rackSlots = preMoveRack;
          turnStartRackSlots = null;
          activeModal = null;
          showNotice('Baraj tutmuyor');
          render();
          return;
        }
        activeModal = null;
        selectedTileIds = [];
        dispatchGameAction(action);
      } else {
        activeModal = null;
        selectedTileIds = [];
        dispatchGameAction(
          {
            type: 'add_pairs',
            seat: mySeat,
            pairs: selectedPairs.map((p) => p.tileIds),
          },
          {
            onError: (err) => {
              rackSlots = preMoveRack;
              showNotice(
                err.includes('geçerli bir çift') ? 'Geçersiz per var' : err,
              );
            },
          },
        );
      }
    });

    actions.appendChild(confirmBtn);
    card.appendChild(actions);
    backdrop.appendChild(card);
    return backdrop;
  };

  // --- EL SONU / MAÇ SONU SATIR SATIR AÇIKLAMA EKRANI ---
  const renderHandOrMatchOverModal = (): HTMLElement | null => {
    const s = getActiveMatch();
    if (!s) return null;
    const h = s.hand;
    if (h.phase !== 'hand_over' && h.phase !== 'match_over') return null;

    const isMatchOver = h.phase === 'match_over';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--breakdown';

    const bd = buildOkey101HandBreakdown({
      hands: s.hand.hands,
      openStatus: s.hand.openStatus,
      okeySpec: s.hand.okeySpec,
      config: s.config,
      finishKind: s.hand.finishKind ?? 'deck_empty',
      winnerSeat: s.hand.winnerSeat,
      penalties: s.hand.penalties,
    });

    const winnerName =
      s.hand.winnerSeat !== null ? getSeatName(s.hand.winnerSeat) : null;
    const head = document.createElement('div');
    head.className = 'modal-card__head';
    head.innerHTML = `
      <div>
        <h2 class="modal-card__title">
          ${isMatchOver ? 'Maç Bitti' : `${s.hand.handNumber}. El Sonu`} — ${bd.finishLabel}
        </h2>
        <div class="breakdown-sub">
          ${winnerName ? `Eli bitiren: <strong>${winnerName}</strong>` : 'Deste bittiği için el kapandı'}
          ${bd.finishMultiplier > 1 ? ` · Bitiş çarpanı: <strong>×${bd.finishMultiplier}</strong>` : ''}
          ${isMatchOver ? ' · ✓ Maç kaydedildi' : ''}
        </div>
      </div>
    `;
    card.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'breakdown-grid';

    for (const seat of SEATS) {
      const sb = bd.bySeat[seat];
      const isMatchWinner = isMatchOver && s.winnerSeats.includes(seat);
      const box = document.createElement('div');
      box.className = `breakdown-seat${isMatchWinner ? ' breakdown-seat--winner' : ''}`;
      box.innerHTML = `
        <div class="breakdown-seat__head">
          <strong>${isMatchWinner ? '★ ' : ''}${getSeatName(seat)}</strong>
          <span>Toplam: <strong>${s.scores[seat]}</strong></span>
        </div>
        <ul class="breakdown-lines">
          ${sb.lines
            .map(
              (ln) =>
                `<li><span>${ln.label}</span><strong>${ln.amount}</strong></li>`,
            )
            .join('')}
        </ul>
        <div class="breakdown-seat__total">
          <span>Bu el</span>
          <strong>${sb.totalHandScore > 0 ? `+${sb.totalHandScore}` : sb.totalHandScore}</strong>
        </div>
      `;
      grid.appendChild(box);
    }
    card.appendChild(grid);

    if (s.config.okey101.paired) {
      const teamBar = document.createElement('div');
      teamBar.className = 'breakdown-teams';
      TEAM_SEAT_PAIRS.forEach(([a, b], idx) => {
        const total = s.scores[a] + s.scores[b];
        const isWin = isMatchOver && s.winnerSeats.includes(a);
        const item = document.createElement('div');
        item.className = `breakdown-team${isWin ? ' breakdown-team--winner' : ''}`;
        item.innerHTML = `
          <span>${isWin ? '★ ' : ''}Takım ${idx + 1}: ${getSeatName(a)} + ${getSeatName(b)}</span>
          <strong>${total}</strong>
        `;
        teamBar.appendChild(item);
      });
      card.appendChild(teamBar);
    }

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    if (isMatchOver) {
      if (roomNode) {
        const backLobbyBtn = document.createElement('button');
        backLobbyBtn.type = 'button';
        backLobbyBtn.className = 'btn btn--primary';
        backLobbyBtn.textContent = 'Oda Lobisine Dön';
        backLobbyBtn.addEventListener('click', () => {
          void roomNode?.submitCommand({ type: 'return_to_lobby' });
        });

        const leaveBtn = document.createElement('button');
        leaveBtn.type = 'button';
        leaveBtn.className = 'btn';
        leaveBtn.textContent = 'Odadan Ayrıl';
        leaveBtn.addEventListener('click', () => {
          teardownRoom(true);
          screen = 'lobby';
          render();
        });

        actions.appendChild(leaveBtn);
        actions.appendChild(backLobbyBtn);
      } else {
        const lobbyBtn = document.createElement('button');
        lobbyBtn.type = 'button';
        lobbyBtn.className = 'btn';
        lobbyBtn.textContent = 'Lobiye Dön';
        lobbyBtn.addEventListener('click', () => {
          clearBotTimer();
          soloMatch = null;
          screen = 'lobby';
          render();
        });

        const rematchBtn = document.createElement('button');
        rematchBtn.type = 'button';
        rematchBtn.className = 'btn btn--primary';
        rematchBtn.textContent = 'Yeni Maç';
        rematchBtn.addEventListener('click', startNewSoloMatch);

        actions.appendChild(lobbyBtn);
        actions.appendChild(rematchBtn);
      }
    } else {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'btn btn--primary';
      const rs = getRoomState();
      if (rs) {
        const connectedHumans = rs.seats.filter(
          (sl) => sl.controller === 'human' && sl.connected,
        ).length;
        const alreadyReady = rs.nextHandReadyPlayerIds.includes(profile.playerId);
        nextBtn.textContent = alreadyReady
          ? `Diğerleri bekleniyor (${rs.nextHandReadyPlayerIds.length}/${connectedHumans})`
          : `Sonraki El (${rs.nextHandReadyPlayerIds.length}/${connectedHumans})`;
        nextBtn.disabled = alreadyReady;
      } else {
        nextBtn.textContent = 'Sonraki El';
      }
      nextBtn.addEventListener('click', startNextHand);
      actions.appendChild(nextBtn);
    }

    card.appendChild(actions);
    backdrop.appendChild(card);
    return backdrop;
  };

  // --- 3 SEÇENEKLİ İLK GİRİŞ / SAĞLAYICI BAĞLANTISI & PROFİL EKRANI ---
  const renderFirstNameModal = (): HTMLElement => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    if (profile.nameChosen) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          activeModal = null;
          render();
        }
      });
    }

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--confirm modal-card--auth';

    // 1) ANA SEÇİM: Hesap Oluştur / Giriş Yap / P2P Oyna
    if (authView === 'choose') {
      card.innerHTML = `
        <h2 class="modal-confirm__title">colokey101</h2>
        <div class="modal-confirm__desc">
          Nasıl devam etmek istersin?
        </div>
      `;

      const choices = document.createElement('div');
      choices.className = 'auth-choice-list';

      const regChoice = document.createElement('button');
      regChoice.type = 'button';
      regChoice.className = 'btn btn--primary modal-confirm-btn';
      regChoice.textContent = 'Hesap Oluştur';
      regChoice.addEventListener('click', () => {
        authView = 'register';
        render();
      });

      const loginChoice = document.createElement('button');
      loginChoice.type = 'button';
      loginChoice.className = 'btn modal-confirm-btn';
      loginChoice.textContent = 'Giriş Yap';
      loginChoice.addEventListener('click', () => {
        authView = 'login';
        render();
      });

      const p2pChoice = document.createElement('button');
      p2pChoice.type = 'button';
      p2pChoice.className = 'btn modal-confirm-btn';
      p2pChoice.textContent = 'P2P Oyna';
      p2pChoice.addEventListener('click', () => {
        authView = 'p2p';
        render();
      });

      choices.appendChild(regChoice);
      choices.appendChild(loginChoice);
      choices.appendChild(p2pChoice);
      card.appendChild(choices);

      if (profile.nameChosen) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'btn btn--sm auth-local-btn';
        closeBtn.textContent = 'Kapat';
        closeBtn.addEventListener('click', () => {
          activeModal = null;
          render();
        });
        card.appendChild(closeBtn);
      }

      backdrop.appendChild(card);
      return backdrop;
    }

    // 2) P2P OYNA (HESAPSIZ — YALNIZCA KULLANICI ADI)
    if (authView === 'p2p') {
      card.innerHTML = `
        <h2 class="modal-confirm__title">P2P Oyna</h2>
        <div class="modal-confirm__desc">
          Hesapsız serbest oyun (sıralama yalnızca bulut hesaplarında aktiftir).
        </div>
      `;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'settings-text-input modal-confirm__input';
      input.placeholder = 'Kullanıcı adın (ör. Veli)';
      input.maxLength = 18;
      input.value =
        profile.displayName === 'Sen' || profile.displayName === 'Oyuncu'
          ? ''
          : profile.displayName;
      card.appendChild(input);

      const actions = document.createElement('div');
      actions.className = 'modal-confirm-actions';

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'btn modal-confirm-btn';
      backBtn.textContent = '← Geri';
      backBtn.addEventListener('click', () => {
        authView = 'choose';
        render();
      });

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'btn btn--primary modal-confirm-btn';
      startBtn.textContent = 'Başla';
      startBtn.addEventListener('click', () => {
        const clean = input.value.trim() || 'Oyuncu';
        if (cloudSession) {
          cloudSession = null;
          cloudClient = null;
          clearCloudSession();
          matchStore = createDefaultMatchStore();
          cachedMatchRecords = [];
          savedMatchCount = 0;
          profile = {
            playerId: generateUuid(),
            displayName: clean,
            createdAt: new Date().toISOString(),
            nameChosen: true,
          };
          savePlayerProfile(profile);
        } else {
          profile = updatePlayerDisplayName(clean);
        }
        prefs = { ...prefs, playerName: profile.displayName };
        saveUiPreferences(prefs);
        activeModal = null;
        render();
        if (initialRoomParam && !roomNode) {
          connectToRoom(initialRoomParam, false);
        }
      });

      actions.appendChild(backBtn);
      actions.appendChild(startBtn);
      card.appendChild(actions);
      backdrop.appendChild(card);
      return backdrop;
    }

    // 3) HESAP OLUŞTUR / GİRİŞ YAP (SAĞLAYICI -> [KAYIT PAROLASI] -> AD -> ŞİFRE)
    const isRegister = authView === 'register';

    const topRow = document.createElement('div');
    topRow.className = 'auth-header-row';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn--sm';
    backBtn.textContent = '← Geri';
    backBtn.addEventListener('click', () => {
      authView = 'choose';
      render();
    });

    const title = document.createElement('h2');
    title.className = 'modal-confirm__title';
    title.textContent = isRegister ? 'Hesap Oluştur' : 'Giriş Yap';

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'btn btn--sm';
    switchBtn.textContent = isRegister ? 'Giriş Yap' : 'Hesap Oluştur';
    switchBtn.addEventListener('click', () => {
      authView = isRegister ? 'login' : 'register';
      render();
    });

    topRow.appendChild(backBtn);
    topRow.appendChild(title);
    topRow.appendChild(switchBtn);
    card.appendChild(topRow);

    // Proton Pass uyumu: form gönderiminde ve sağlayıcı sorgusunda DOM yerinde güncellenir
    const form = document.createElement('form');
    form.className = 'auth-form';
    form.method = 'post';
    form.action = '#';

    // 1. Alan: Sağlayıcı (kısa subdomain adı veya tam URL)
    const providerInput = document.createElement('input');
    providerInput.type = 'text';
    providerInput.id = 'colokey-provider';
    providerInput.name = 'provider';
    providerInput.className = 'settings-text-input modal-confirm__input';
    providerInput.placeholder = 'Sağlayıcı (ör. velitegin veya tam adres)';
    providerInput.maxLength = 140;
    providerInput.autocomplete = 'off';
    providerInput.spellcheck = false;
    providerInput.value = providerInputDraft;
    providerInput.setAttribute('data-1p-ignore', 'true');
    providerInput.setAttribute('data-lpignore', 'true');
    providerInput.setAttribute('data-bwignore', 'true');
    providerInput.setAttribute('data-protonpass-ignore', 'true');
    form.appendChild(providerInput);

    const providerStatusEl = document.createElement('div');
    providerStatusEl.className = 'auth-provider-status';
    providerStatusEl.style.display = 'none';
    form.appendChild(providerStatusEl);

    // 2. Alan (yalnızca Kayıt Ol'da ve sunucu istiyorsa görünür): Kayıt Parolası (açık metin)
    let regSecretInput: HTMLInputElement | null = null;
    if (isRegister) {
      regSecretInput = document.createElement('input');
      regSecretInput.type = 'text';
      regSecretInput.id = 'colokey-invite-code';
      regSecretInput.name = 'invite-code';
      regSecretInput.className = 'settings-text-input modal-confirm__input';
      regSecretInput.placeholder = 'Kayıt parolası';
      regSecretInput.maxLength = 64;
      regSecretInput.autocomplete = 'off';
      regSecretInput.spellcheck = false;
      regSecretInput.style.display = 'none';
      regSecretInput.setAttribute('data-1p-ignore', 'true');
      regSecretInput.setAttribute('data-lpignore', 'true');
      regSecretInput.setAttribute('data-bwignore', 'true');
      regSecretInput.setAttribute('data-protonpass-ignore', 'true');
      form.appendChild(regSecretInput);
    }

    // 3. Alan: Kullanıcı Adı
    const userInput = document.createElement('input');
    userInput.type = 'text';
    userInput.id = 'colokey-username';
    userInput.name = 'username';
    userInput.className = 'settings-text-input modal-confirm__input';
    userInput.placeholder = 'Kullanıcı adı (ör. Veli)';
    userInput.maxLength = 18;
    userInput.autocomplete = 'username';
    userInput.required = true;
    form.appendChild(userInput);

    // 4. Alan: Şifre (+ Kayıt Ol'da tekrar)
    const passField = createPasswordField({
      id: 'colokey-password',
      name: 'password',
      placeholder: 'Şifre (en az 4 karakter)',
      autocomplete: isRegister ? 'new-password' : 'current-password',
      inputClassName: 'settings-text-input modal-confirm__input',
    });
    passField.input.required = true;
    form.appendChild(passField.wrapper);

    let confirmPassField: ReturnType<typeof createPasswordField> | null = null;
    if (isRegister) {
      confirmPassField = createPasswordField({
        id: 'colokey-confirm-password',
        name: 'confirm-password',
        placeholder: 'Şifre (tekrar)',
        autocomplete: 'new-password',
        inputClassName: 'settings-text-input modal-confirm__input',
      });
      confirmPassField.input.required = true;
      form.appendChild(confirmPassField.wrapper);
    }

    const errEl = document.createElement('div');
    errEl.className = 'auth-error';
    errEl.style.display = 'none';
    form.appendChild(errEl);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'btn btn--primary modal-confirm-btn';
    submitBtn.textContent = isRegister ? 'Hesap Oluştur' : 'Giriş Yap';
    form.appendChild(submitBtn);

    let resolvedServerUrl: string | null = null;
    let resolvedRequiresSecret = false;
    let lastProbedRaw = '';
    let probeSeq = 0;
    let probeDebounce: number | null = null;
    let busy = false;

    const setFormError = (msg: string | null) => {
      if (msg) {
        errEl.textContent = `▲ ${msg}`;
        errEl.style.display = 'block';
      } else {
        errEl.textContent = '';
        errEl.style.display = 'none';
      }
    };

    const setProviderStatus = (
      kind: 'none' | 'loading' | 'ok' | 'err',
      text = '',
    ) => {
      providerStatusEl.className = `auth-provider-status${
        kind === 'ok'
          ? ' auth-provider-status--ok'
          : kind === 'err'
            ? ' auth-provider-status--err'
            : ''
      }`;
      providerStatusEl.textContent = text;
      providerStatusEl.style.display = kind === 'none' ? 'none' : 'block';
    };

    const runProviderProbe = async (raw: string): Promise<string | null> => {
      const clean = raw.trim();
      providerInputDraft = clean;
      if (!clean) {
        resolvedServerUrl = null;
        resolvedRequiresSecret = false;
        lastProbedRaw = '';
        setProviderStatus('none');
        if (regSecretInput) regSecretInput.style.display = 'none';
        return null;
      }
      if (clean === lastProbedRaw && resolvedServerUrl) {
        return resolvedServerUrl;
      }
      const seq = ++probeSeq;
      resolvedServerUrl = null;
      setProviderStatus('loading', 'Sağlayıcı sorgulanıyor…');
      const res = await probeProvider(clean);
      if (seq !== probeSeq) return resolvedServerUrl;
      lastProbedRaw = clean;
      if (!res.ok) {
        resolvedServerUrl = null;
        resolvedRequiresSecret = false;
        if (regSecretInput) regSecretInput.style.display = 'none';
        setProviderStatus('err', `▲ ${res.error}`);
        return null;
      }
      resolvedServerUrl = res.serverUrl;
      resolvedRequiresSecret = res.requiresRegisterSecret;
      saveProviderInput(clean);
      setProviderStatus(
        'ok',
        `✓ Sağlayıcı bulundu: ${res.label}${res.requiresRegisterSecret && isRegister ? ' (Kayıt parolası gerekli)' : ''}`,
      );
      if (regSecretInput) {
        regSecretInput.style.display = res.requiresRegisterSecret
          ? 'block'
          : 'none';
      }
      return res.serverUrl;
    };

    providerInput.addEventListener('input', () => {
      const val = providerInput.value.trim();
      providerInputDraft = val;
      resolvedServerUrl = null;
      if (probeDebounce !== null) window.clearTimeout(probeDebounce);
      if (!val) {
        setProviderStatus('none');
        if (regSecretInput) regSecretInput.style.display = 'none';
        return;
      }
      probeDebounce = window.setTimeout(() => {
        probeDebounce = null;
        void runProviderProbe(providerInput.value);
      }, 450);
    });

    providerInput.addEventListener('blur', () => {
      if (probeDebounce !== null) {
        window.clearTimeout(probeDebounce);
        probeDebounce = null;
      }
      if (providerInput.value.trim()) {
        void runProviderProbe(providerInput.value);
      }
    });

    if (providerInputDraft.trim().length > 0) {
      void runProviderProbe(providerInputDraft);
    }

    const setFormBusy = (isBusy: boolean) => {
      busy = isBusy;
      submitBtn.disabled = isBusy;
      submitBtn.textContent = isBusy
        ? 'Bekleniyor…'
        : isRegister
          ? 'Hesap Oluştur'
          : 'Giriş Yap';
      backBtn.disabled = isBusy;
      switchBtn.disabled = isBusy;
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (busy) return;
      if (probeDebounce !== null) {
        window.clearTimeout(probeDebounce);
        probeDebounce = null;
      }

      void (async () => {
        const rawProv = providerInput.value.trim();
        if (!rawProv) {
          setFormError('Lütfen bir sağlayıcı adı veya tam adresi girin.');
          return;
        }

        setFormError(null);
        setFormBusy(true);

        const targetUrl =
          resolvedServerUrl && rawProv === lastProbedRaw
            ? resolvedServerUrl
            : await runProviderProbe(rawProv);

        if (!targetUrl) {
          setFormBusy(false);
          setFormError(
            'Sağlayıcı bulunamadı. Lütfen sağlayıcının tam adresini girin.',
          );
          return;
        }

        const username = userInput.value.trim();
        const password = passField.input.value;
        const confirmPassword = confirmPassField?.input.value ?? '';
        const registerSecret = regSecretInput?.value.trim() ?? '';

        if (isRegister && resolvedRequiresSecret && !registerSecret) {
          setFormBusy(false);
          setFormError('Bu sağlayıcı için kayıt parolası gereklidir.');
          return;
        }
        if (username.length < 2) {
          setFormBusy(false);
          setFormError('Kullanıcı adı en az 2 karakter olmalıdır.');
          return;
        }
        if (password.length < 4) {
          setFormBusy(false);
          setFormError('Şifre en az 4 karakter olmalıdır.');
          return;
        }
        if (isRegister && password !== confirmPassword) {
          setFormBusy(false);
          setFormError('Şifreler eşleşmiyor.');
          return;
        }

        const client = new CloudSyncClient({ baseUrl: targetUrl });
        const res = isRegister
          ? await client.register({ username, password, registerSecret })
          : await client.login({ username, password });

        setFormBusy(false);
        if (!res.ok) {
          setFormError(res.error);
          return;
        }

        applyCloudSession(res.session);
        activeModal = null;
        showNotice(`Hoş geldin, ${res.session.displayName}!`);
        runCloudSync();
        render();
        if (initialRoomParam && !roomNode) {
          connectToRoom(initialRoomParam, false);
        }
      })();
    });

    card.appendChild(form);
    backdrop.appendChild(card);
    return backdrop;
  };

  const renderProfileModal = (): HTMLElement => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        activeModal = null;
        render();
      }
    });

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--narrow';

    const head = document.createElement('div');
    head.className = 'modal-card__head';
    head.innerHTML = `<h2 class="modal-card__title">${
      cloudSession ? 'Profil' : 'P2P Profili'
    }</h2>`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn';
    closeBtn.textContent = 'Kapat';
    closeBtn.addEventListener('click', () => {
      activeModal = null;
      render();
    });
    head.appendChild(closeBtn);
    card.appendChild(head);

    const meta = document.createElement('div');
    meta.className = 'profile-meta-row';
    if (cloudSession) {
      const provLabel = formatProviderShortLabel(cloudSession.serverUrl);
      meta.innerHTML = `
        <span>Hesap: <strong>${cloudSession.displayName}</strong> <span class="account-badge">${provLabel}</span></span>
        <strong>${savedMatchCount} kayıtlı maç</strong>
      `;
    } else {
      meta.innerHTML = `
        <span>Mod: <strong>P2P (Hesapsız · Sıralamasız)</strong></span>
        <strong>${profile.displayName}</strong>
      `;
    }
    card.appendChild(meta);

    if (cloudSession) {
      // Şifre değiştirme bölümü
      const pwSection = document.createElement('div');
      pwSection.className = 'settings-section';
      pwSection.innerHTML = `<div class="settings-section__title">Şifre Değiştir</div>`;

      const pwRow = document.createElement('div');
      pwRow.className = 'profile-password-row';

      const curPwField = createPasswordField({
        id: 'colokey-current-password',
        name: 'current-password',
        placeholder: 'Mevcut şifre',
        autocomplete: 'current-password',
      });

      const newPwField = createPasswordField({
        id: 'colokey-new-password',
        name: 'new-password',
        placeholder: 'Yeni şifre (en az 4 karakter)',
        autocomplete: 'new-password',
      });

      const changePwBtn = document.createElement('button');
      changePwBtn.type = 'button';
      changePwBtn.className = 'btn btn--primary';
      changePwBtn.textContent = 'Şifreyi Değiştir';
      changePwBtn.addEventListener('click', () => {
        if (!cloudSession || !cloudClient) return;
        const currentPassword = curPwField.input.value;
        const newPassword = newPwField.input.value;
        if (currentPassword.length < 4 || newPassword.length < 4) {
          showNotice('Mevcut ve yeni şifre en az 4 karakter olmalıdır.');
          return;
        }
        changePwBtn.disabled = true;
        void cloudClient
          .changePassword(cloudSession.token, { currentPassword, newPassword })
          .then((res) => {
            changePwBtn.disabled = false;
            if (!res.ok) {
              showNotice(res.error);
              return;
            }
            applyCloudSession(res.session);
            curPwField.input.value = '';
            newPwField.input.value = '';
            showNotice('Şifren başarıyla güncellendi.');
          });
      });

      pwRow.appendChild(curPwField.wrapper);
      pwRow.appendChild(newPwField.wrapper);
      pwRow.appendChild(changePwBtn);
      pwSection.appendChild(pwRow);
      card.appendChild(pwSection);

      const acctActions = document.createElement('div');
      acctActions.className = 'profile-actions-grid';

      const switchProvBtn = document.createElement('button');
      switchProvBtn.type = 'button';
      switchProvBtn.className = 'btn';
      switchProvBtn.textContent = 'Sağlayıcı / Hesap Değiştir';
      switchProvBtn.addEventListener('click', () => {
        authView = 'login';
        activeModal = 'first-name';
        render();
      });

      const logoutBtn = document.createElement('button');
      logoutBtn.type = 'button';
      logoutBtn.className = 'btn';
      logoutBtn.textContent = 'Çıkış Yap (P2P Moda Geç)';
      logoutBtn.addEventListener('click', () => {
        cloudSession = null;
        cloudClient = null;
        clearCloudSession();
        matchStore = createDefaultMatchStore();
        cachedMatchRecords = [];
        savedMatchCount = 0;
        profile = {
          playerId: generateUuid(),
          displayName: 'Oyuncu',
          createdAt: new Date().toISOString(),
          nameChosen: true,
        };
        savePlayerProfile(profile);
        prefs = { ...prefs, playerName: profile.displayName };
        saveUiPreferences(prefs);
        showNotice('Hesaptan çıkış yapıldı (P2P mod).');
        render();
      });

      acctActions.appendChild(switchProvBtn);
      acctActions.appendChild(logoutBtn);
      card.appendChild(acctActions);
    } else {
      const nameRow = document.createElement('div');
      nameRow.className = 'lobby-join-row';
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'settings-text-input';
      nameInput.maxLength = 18;
      nameInput.value = profile.displayName;
      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn btn--primary';
      renameBtn.textContent = 'Adı Kaydet';
      renameBtn.addEventListener('click', () => {
        profile = updatePlayerDisplayName(nameInput.value);
        prefs = { ...prefs, playerName: profile.displayName };
        saveUiPreferences(prefs);
        showNotice(`Oyuncu adı "${profile.displayName}" olarak kaydedildi.`);
        render();
      });
      nameRow.appendChild(nameInput);
      nameRow.appendChild(renameBtn);
      card.appendChild(nameRow);

      const signInBtn = document.createElement('button');
      signInBtn.type = 'button';
      signInBtn.className = 'btn btn--primary';
      signInBtn.textContent = 'Bulut Sağlayıcıya Giriş Yap / Hesap Oluştur';
      signInBtn.addEventListener('click', () => {
        authView = 'choose';
        activeModal = 'first-name';
        render();
      });
      card.appendChild(signInBtn);
    }

    backdrop.appendChild(card);
    return backdrop;
  };

  // --- MENÜ PENCERELERİ (PUAN TABLOSU, AYARLAR, ÇIKIŞ ONAYI) ---
  const renderActiveModal = (): HTMLElement | null => {
    if (activeModal === 'first-name') {
      return renderFirstNameModal();
    }

    if (activeModal === 'profile') {
      return renderProfileModal();
    }

    if (activeModal === 'stats') {
      return renderStatsModal({
        records: cachedMatchRecords,
        state: statsModalState,
        providerLabel: cloudSession
          ? formatProviderShortLabel(cloudSession.serverUrl)
          : null,
        onStateChange: () => render(),
        onClose: () => {
          activeModal = null;
          render();
        },
      });
    }

    if (activeModal === 'settings') {
      const rs = getRoomState();
      const locked =
        screen === 'game' ||
        (rs !== null &&
          (rs.phase !== 'lobby' || rs.creatorPlayerId !== profile.playerId));
      return renderSettingsModal({
        config: getActiveConfig(),
        prefs,
        locked,
        advancedOpen: settingsAdvancedOpen,
        onToggleAdvanced: () => {
          settingsAdvancedOpen = !settingsAdvancedOpen;
          render();
        },
        onConfigChange: (next) => {
          config = next;
          saveLastRuleConfig(config);
          if (roomNode && rs && rs.phase === 'lobby' && rs.creatorPlayerId === profile.playerId) {
            void roomNode.submitCommand({ type: 'update_config', config: next });
          } else {
            render();
          }
        },
        onPrefsChange: (next) => {
          prefs = next;
          saveUiPreferences(prefs);
          render();
        },
        onClose: () => {
          settingsAdvancedOpen = false;
          activeModal = null;
          render();
        },
        onNotify: showNotice,
      });
    }

    if (activeModal === 'open') {
      return renderOpenModal();
    }

    const activeMatch = getActiveMatch();
    if (activeModal === 'scores' && activeMatch) {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          activeModal = null;
          render();
        }
      });

      const card = document.createElement('div');
      card.className = 'modal-card';

      const head = document.createElement('div');
      head.className = 'modal-card__head';
      head.innerHTML = `<h2 class="modal-card__title">Puan Tablosu</h2>`;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn';
      closeBtn.textContent = 'Kapat';
      closeBtn.addEventListener('click', () => {
        activeModal = null;
        render();
      });
      head.appendChild(closeBtn);
      card.appendChild(head);

      const table = document.createElement('table');
      table.className = 'score-table';
      const hands = activeMatch.completedHands;
      table.innerHTML = `
        <thead>
          <tr>
            <th>El</th>
            ${SEATS.map((s) => `<th>${getSeatName(s)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${
            hands.length === 0
              ? `<tr><td colspan="5">Henüz tamamlanan el yok.</td></tr>`
              : hands
                  .map(
                    (hr) => `
                  <tr>
                    <td>${hr.handNumber}. El</td>
                    ${SEATS.map((s) => `<td>${hr.scoresBySeat[s]}</td>`).join('')}
                  </tr>
                `,
                  )
                  .join('')
          }
          <tr class="score-table__total-row">
            <td><strong>Toplam</strong></td>
            ${SEATS.map((s) => `<td><strong>${activeMatch.scores[s]}</strong></td>`).join('')}
          </tr>
        </tbody>
      `;
      card.appendChild(table);
      backdrop.appendChild(card);
      return backdrop;
    }

    if (activeModal === 'confirm-exit') {
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          activeModal = null;
          render();
        }
      });

      const card = document.createElement('div');
      card.className = 'modal-card modal-card--confirm';
      card.innerHTML = `
        <h2 class="modal-confirm__title">${isMultiplayer() ? 'Odadan Çıkış' : 'Masadan Çıkış'}</h2>
        <div class="modal-confirm__desc">${
          isMultiplayer()
            ? 'Odadan çıkıp ana lobiye dönmek istediğine emin misin?'
            : 'Oyundan çıkıp lobiye dönmek istediğine emin misin?'
        }</div>
      `;

      const actions = document.createElement('div');
      actions.className = 'modal-confirm-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn modal-confirm-btn';
      cancelBtn.textContent = 'Kal';
      cancelBtn.addEventListener('click', () => {
        activeModal = null;
        render();
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn--primary modal-confirm-btn';
      okBtn.textContent = 'Çık';
      okBtn.addEventListener('click', () => {
        clearBotTimer();
        soloMatch = null;
        teardownRoom(true);
        activeModal = null;
        meldPanelSeat = null;
        ambiguousLayoff = null;
        menuOpen = false;
        votesOpen = false;
        screen = 'lobby';
        render();
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      card.appendChild(actions);
      backdrop.appendChild(card);
      return backdrop;
    }

    return null;
  };

  const copyCurrentRoomLink = (): void => {
    const rs = getRoomState();
    const code = rs?.roomCode ?? connectingRoomCode;
    if (!code) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', code);
      url.searchParams.delete('start');
      const link = url.toString();
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        void navigator.clipboard.writeText(link).then(
          () => showNotice(`Oda linki kopyalandı (${code}).`),
          () => showNotice(`Oda kodu: ${code}`),
        );
      } else {
        showNotice(`Oda kodu: ${code}`);
      }
    } catch {
      showNotice(`Oda kodu: ${code}`);
    }
  };

  const handleStageClick = (): void => {
    let changed = false;
    if (menuOpen) {
      menuOpen = false;
      changed = true;
    }
    if (votesOpen) {
      votesOpen = false;
      changed = true;
    }
    if (changed) {
      renderTableAndOverlaysOnly();
    }
  };
  stageCtrl.stage.addEventListener('click', handleStageClick);

  const ensureOverlayNotice = (): void => {
    noticeEl = document.createElement('div');
    noticeEl.className = 'notice-banner';
    noticeEl.setAttribute('role', 'status');
    renderNotice();
    overlayLayer.appendChild(noticeEl);
  };

  const renderOverlayLayer = (): void => {
    overlayLayer.innerHTML = '';
    ensureOverlayNotice();

    if (screen === 'game') {
      // Per paneli overlay katmanında çizilir: video oynatıcının üstünde, ıstaka görünür/kullanılabilir kalır
      const panel = renderMeldPanel();
      if (panel) {
        overlayLayer.appendChild(panel);
      }

      const endOverlay = renderHandOrMatchOverModal();
      if (endOverlay) {
        overlayLayer.appendChild(endOverlay);
      }
    }

    const modal = renderActiveModal();
    if (modal) {
      overlayLayer.appendChild(modal);
    }
  };

  const renderTableLayer = (): void => {
    tableLayer.innerHTML = '';
    const m = getActiveMatch();
    if (screen === 'game' && m) {
      tableLayer.appendChild(renderTableFelt());
      const h = m.hand;
      const mySeat = getMySeat();
      ytPopup.updateHud({
        deckCount: h.drawPile.length,
        canDrawDeck:
          !isGamePaused() &&
          h.currentSeat === mySeat &&
          h.phase === 'waiting_draw',
        indicator: h.indicator,
        labelMode: prefs.labelMode,
        requiredPoints: getRequiredMeldOpenPoints(h, m.config),
        requiredPairs: getRequiredPairOpenCount(h, m.config),
      });
    } else {
      ytPopup.updateHud(null);
    }
  };

  const renderRackLayer = (): void => {
    rackLayer.innerHTML = '';
    if (screen === 'game' && getActiveMatch()) {
      rackLayer.appendChild(renderRack());
    }
  };

  /**
   * Başkası hamle yaptığında ıstaka DOM'unu yeniden çizmeden yalnızca
   * sıra çerçevesi ve isim etiketini yerinde günceller (sürükleme kesilmez!).
   */
  const updateRackTurnIndicatorInPlace = (): void => {
    const m = getActiveMatch();
    if (!m) return;
    const h = m.hand;
    const mySeat = getMySeat();
    const isMyTurn =
      !isGamePaused() &&
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === mySeat;
    const isStarter = h.startingSeat === mySeat;

    const board = rackLayer.querySelector('.rack-board');
    if (board) {
      board.classList.toggle('rack-board--my-turn', isMyTurn);
    }
    const selfTag = rackLayer.querySelector('.self-rack-tag');
    if (selfTag) {
      selfTag.classList.toggle('self-rack-tag--active', isMyTurn);
      selfTag.innerHTML = `
        ${isMyTurn ? '<span class="self-rack-tag__arrow">▶</span>' : ''}
        <span>${getSeatName(mySeat)}</span>
        <span class="self-rack-tag__score" title="Oda puanı">${m.scores[mySeat]}p</span>
        <span class="self-rack-tag__count" title="Elindeki taş sayısı">${h.hands[mySeat].length}</span>
        ${isStarter ? `<span class="self-rack-tag__dice" title="Eli başlatan">${DICE_SVG}</span>` : ''}
      `;
    }
  };

  const renderTableAndOverlaysOnly = (): void => {
    if (screen !== 'game' || !getActiveMatch()) {
      render();
      return;
    }
    stageCtrl.setLayoutMode('fixed-game');
    if (mountedScreenMode !== 'game') {
      render();
      return;
    }
    renderTableLayer();
    updateRackTurnIndicatorInPlace();
    renderOverlayLayer();
  };

  const render = (): void => {
    const activeMatch = getActiveMatch();
    if (screen === 'lobby' || !activeMatch) {
      stageCtrl.setLayoutMode('fluid-menu');
      cancelActiveDrag();
      ytPopup.close();
      mountedScreenMode = 'lobby';
      stageCtrl.stage.innerHTML = '';
      const currentRoomState = getRoomState();
      const elapsedSec =
        connectingStartedAtMs !== null
          ? Math.max(0, Math.floor((Date.now() - connectingStartedAtMs) / 1000))
          : 0;
      const transportStatus = roomNode?.getTransportStatus() ?? 'connecting';
      const transportDetail = roomNode?.getTransportDetail();
      const isIceFailed = Boolean(transportDetail?.startsWith('ice_failed:'));
      let connectingStatusText: string | null = null;
      let connectingHintText: string | null = null;
      if (connectingRoomCode && !currentRoomState) {
        if (transportStatus === 'open') {
          connectingStatusText = `Oda <strong>${connectingRoomCode}</strong>: Sinyal sunucusu hazır, odadaki cihazlarla doğrudan bağlantı kuruluyor… (${elapsedSec} sn)`;
        } else {
          connectingStatusText = `Oda <strong>${connectingRoomCode}</strong>: Sinyal sunucusuna bağlanılıyor… (${elapsedSec} sn)`;
        }
        if (isIceFailed || elapsedSec >= 8) {
          connectingHintText =
            '▲ Bağlantı gecikti. Tarayıcınızda VPN (özellikle Opera VPN) veya katı güvenlik duvarı açıksa kapatıp "Tekrar Dene"ye basın; oda sahibinin oda ekranında olduğundan emin olun.';
        }
      }

      stageCtrl.stage.appendChild(
        renderLobbyView({
          config: getActiveConfig(),
          prefs,
          profile,
          isCloudAccount: cloudSession !== null,
          cloudProviderLabel: cloudSession
            ? formatProviderShortLabel(cloudSession.serverUrl)
            : null,
          savedMatchCount,
          roomState: currentRoomState,
          connectingRoomCode,
          connectingStatusText,
          connectingHintText,
          connectedPeerCount: roomNode?.getConnectedPeerCount() ?? 0,
          mySeat: roomNode?.getMySeat() ?? null,
          isRoomFull: roomNode?.isRoomFull() ?? false,
          eligibleTakeoverSeats: roomNode?.getEligibleTakeoverSeats() ?? [],
          onPlayerNameChange: (name: string) => {
            profile = updatePlayerDisplayName(name);
            prefs = { ...prefs, playerName: profile.displayName };
            saveUiPreferences(prefs);
            render();
          },
          onTogglePaired: (paired: boolean) => {
            const nextCfg: RuleConfig = {
              ...getActiveConfig(),
              okey101: { ...getActiveConfig().okey101, paired },
            };
            config = nextCfg;
            saveLastRuleConfig(config);
            if (roomNode) {
              void roomNode.submitCommand({ type: 'update_config', config: nextCfg });
            } else {
              render();
            }
          },
          onToggleRanked: (ranked: boolean) => {
            const nextCfg: RuleConfig = {
              ...getActiveConfig(),
              okey101: { ...getActiveConfig().okey101, ranked },
            };
            config = nextCfg;
            saveLastRuleConfig(config);
            if (roomNode) {
              void roomNode.submitCommand({ type: 'update_config', config: nextCfg });
            } else {
              render();
            }
          },
          onOpenSettings: () => {
            settingsAdvancedOpen = false;
            activeModal = 'settings';
            render();
          },
          onOpenStatsModal: openStatsModal,
          onOpenCloudAuth: () => {
            authView = 'choose';
            activeModal = 'first-name';
            render();
          },
          onOpenProfileModal: () => {
            refreshMatchCount();
            activeModal = 'profile';
            render();
          },
          onStartSoloGame: startNewSoloMatch,
          onCreateRoom: () => {
            const code = generateRoomCode();
            connectToRoom(code, true);
          },
          onJoinRoom: (code: string) => {
            connectToRoom(code, false);
          },
          onRetryJoinRoom: () => {
            if (connectingRoomCode) {
              connectToRoom(connectingRoomCode, false);
            }
          },
          onLeaveRoom: () => {
            teardownRoom(true);
            screen = 'lobby';
            render();
          },
          onCopyRoomLink: copyCurrentRoomLink,
          onToggleReady: (ready: boolean) => {
            void roomNode?.submitCommand({ type: 'set_ready', ready }).then((res) => {
              if (!res.ok && res.error) showNotice(res.error);
            });
          },
          onChangeSeat: (targetSeat: SeatIndex) => {
            void roomNode?.submitCommand({ type: 'change_seat', targetSeat }).then((res) => {
              if (!res.ok && res.error) showNotice(res.error);
            });
          },
          onRequestTakeover: (seat: SeatIndex) => {
            if (!roomNode) return;
            void roomNode
              .submitCommand({
                type: 'request_takeover',
                seat,
                displayName: profile.displayName,
                peerId: roomNode.peerId,
              })
              .then((res) => {
                if (!res.ok && res.error) showNotice(res.error);
              });
          },
          onCompleteTakeover: (
            requestId: string,
            creditMode: TakeoverCreditMode,
          ) => {
            void roomNode
              ?.submitCommand({
                type: 'complete_takeover',
                requestId,
                creditMode,
              })
              .then((res) => {
                if (!res.ok && res.error) showNotice(res.error);
              });
          },
        }),
      );
      stageCtrl.stage.appendChild(overlayLayer);
      renderOverlayLayer();
      return;
    }

    stageCtrl.setLayoutMode('fixed-game');
    if (mountedScreenMode !== 'game') {
      mountedScreenMode = 'game';
      stageCtrl.stage.innerHTML = '';
      stageCtrl.stage.appendChild(tableLayer);
      stageCtrl.stage.appendChild(rackLayer);
      stageCtrl.stage.appendChild(mediaLayer);
      stageCtrl.stage.appendChild(overlayLayer);
      stageCtrl.stage.appendChild(dragLayer);
    }

    renderTableLayer();
    renderRackLayer();
    renderOverlayLayer();
  };

  if (quickStartParam) {
    startNewSoloMatch();
  } else if (initialRoomParam && profile.nameChosen) {
    connectToRoom(initialRoomParam, false);
  } else {
    render();
  }

  return () => {
    clearBotTimer();
    if (bgTimerWorker) {
      bgTimerWorker.terminate();
      bgTimerWorker = null;
    }
    if (bgTimerWorkerUrl) {
      URL.revokeObjectURL(bgTimerWorkerUrl);
      bgTimerWorkerUrl = null;
    }
    updateTabTitleForTurn(false);
    clearPauseCountdownTimer();
    ytPopup.destroy();
    teardownRoom(false);
    cancelActiveDrag();
    if (typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('pointerdown', handleFirstUserGesture);
    window.removeEventListener('keydown', handleFirstUserGesture);
    window.removeEventListener('pointermove', handleGlobalPointerMove);
    window.removeEventListener('pointerup', handleGlobalPointerUp);
    window.removeEventListener('pointercancel', handleGlobalPointerCancel);
    window.removeEventListener('blur', cancelActiveDrag);
    stageCtrl.stage.removeEventListener('click', handleStageClick);
    if (noticeTimer !== null) window.clearTimeout(noticeTimer);
    backGuard.destroy();
    stageCtrl.destroy();
  };
}
