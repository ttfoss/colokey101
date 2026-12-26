import {
  chooseDuzOkeyBotAction,
  chooseOkey101BotAction,
  extractDuzOkeyBotView,
  extractOkey101BotView,
} from '../ai';
import {
  GameMode,
  RuleConfig,
  isStandardRuleConfig,
} from '../config/ruleConfig';
import { isIndicatorMatch } from '../core/tiles';
import { OkeySpec, Tile } from '../core/types';
import { SEATS, SeatIndex, TEAM_SEAT_PAIRS } from '../match/types';
import {
  DuzOkeyMatchState,
  applyDuzOkeyAction,
  buildDuzOkeyHandBreakdown,
  createDuzOkeyMatch,
} from '../modes/duz-okey';
import {
  Okey101MatchState,
  PlayerOpenStatus,
  TableMeld,
  TablePair,
  applyOkey101Action,
  buildOkey101HandBreakdown,
  createOkey101Match,
  getRequiredMeldOpenPoints,
  getRequiredPairOpenCount,
  tryLayoffTilesToMeld,
  tryTakeOkeyFromMeld,
} from '../modes/okey-101';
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
import { playTurnChime } from './sound';
import { StageController, createFixedStage } from './stage';
import { computeAutoFitTileSize } from './tableLayout';
import { createTileElement } from './tileView';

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

type ActiveMatch =
  | { readonly mode: 'okey-101'; state: Okey101MatchState }
  | { readonly mode: 'duz-okey'; state: DuzOkeyMatchState };

type ActiveModal = null | 'open' | 'scores' | 'settings' | 'confirm-exit';

interface AmbiguousLayoffState {
  readonly meldId: number;
  readonly tileId: number;
}

export function mountOkeyApp(mountTarget: HTMLElement): () => void {
  const stageCtrl: StageController = createFixedStage(mountTarget);

  // Ayrılmış sahne katmanları: bot hamleleri ıstaka DOM'unu ve sürükleme katmanını asla bozmaz
  const tableLayer = document.createElement('div');
  tableLayer.className = 'stage-table-layer';
  const rackLayer = document.createElement('div');
  rackLayer.className = 'stage-rack-layer';
  const overlayLayer = document.createElement('div');
  overlayLayer.className = 'stage-overlay-layer';
  const dragLayer = document.createElement('div');
  dragLayer.className = 'stage-drag-layer';
  let mountedScreenMode: 'none' | 'lobby' | 'game' = 'none';

  let prefs: UiPreferences = loadUiPreferences();
  let config: RuleConfig = loadLastRuleConfig();
  let screen: 'lobby' | 'game' = 'lobby';
  let match: ActiveMatch | null = null;

  // Istaka durumu (yerel; başkasının hamlesi bozmaz, başarısız açışta/geri bırakmada korunur)
  let rackSlots: RackSlots = createEmptyRackSlots();
  let turnStartRackSlots: RackSlots | null = null;
  let selectedTileIds: number[] = [];

  // Katmanlar (geri tuşu yalnızca en üsttekini kapatır)
  let menuOpen = false;
  let meldPanelSeat: SeatIndex | null = null;
  let activeModal: ActiveModal = null;
  let openModalMode: 'melds' | 'pairs' = 'melds';
  let uncheckedOpenIds = new Set<string>();
  let ambiguousLayoff: AmbiguousLayoffState | null = null;

  // Bildirim & Bot zamanlayıcı
  let noticeMessage: string | null = null;
  let noticeTimer: number | null = null;
  let botTimer: number | null = null;
  let lastNotifiedTurnKey = '';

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
    hoverDropZone: 'discard' | 'finish' | 'return-discard' | null;
    hoverPanelTarget: string | null;
    hoverPanelPairSeat: SeatIndex | null;
  } | null = null;

  const getSeatName = (seat: SeatIndex): string => {
    if (seat === 0) return prefs.playerName || 'Sen';
    return `Bot ${seat}`;
  };

  const showNotice = (msg: string): void => {
    noticeMessage = msg;
    if (noticeTimer !== null) window.clearTimeout(noticeTimer);
    renderNotice();
    noticeTimer = window.setTimeout(() => {
      noticeMessage = null;
      noticeTimer = null;
      renderNotice();
    }, 3200);
  };

  const clearBotTimer = (): void => {
    if (botTimer !== null) {
      window.clearTimeout(botTimer);
      botTimer = null;
    }
  };

  const getHumanHand = (): readonly Tile[] => {
    if (!match) return [];
    return match.state.hand.hands[0];
  };

  const getHumanTileMap = (): Map<number, Tile> => {
    const map = new Map<number, Tile>();
    for (const t of getHumanHand()) map.set(t.id, t);
    return map;
  };

  const getCurrentOkeySpec = (): OkeySpec | null => {
    if (!match) return null;
    return match.state.hand.okeySpec;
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

  const checkTurnChime = (): void => {
    if (!match) return;
    const h = match.state.hand;
    if (h.phase === 'hand_over' || h.phase === 'match_over') return;
    const key = `${h.handNumber}:${h.currentSeat}:${h.phase}`;
    if (key !== lastNotifiedTurnKey) {
      lastNotifiedTurnKey = key;
      if (
        h.currentSeat === 0 &&
        (h.phase === 'waiting_draw' ||
          (h.handNumber >= 1 &&
            h.startingSeat === 0 &&
            (h.phase === 'playing' || h.phase === 'waiting_discard')))
      ) {
        playTurnChime(prefs.soundEnabled);
      }
    }
  };

  const scheduleBotIfNeeded = (): void => {
    clearBotTimer();
    if (screen !== 'game' || !match) return;
    const h = match.state.hand;
    if (h.phase === 'hand_over' || h.phase === 'match_over') return;
    if (h.currentSeat === 0) return;

    // Karar #22: Bot hamleleri 1-2 saniye bekler
    const delayMs = 1000 + Math.floor(Math.random() * 900);
    botTimer = window.setTimeout(() => {
      botTimer = null;
      executeBotStep();
    }, delayMs);
  };

  const executeBotStep = (): void => {
    if (screen !== 'game' || !match) return;
    const h = match.state.hand;
    if (h.phase === 'hand_over' || h.phase === 'match_over') return;
    if (h.currentSeat === 0) return;

    if (match.mode === 'okey-101') {
      const seat = match.state.hand.currentSeat;
      const view = extractOkey101BotView(match.state, seat);
      const action = chooseOkey101BotAction(view);
      const res = applyOkey101Action(match.state, action);
      if (res.ok) {
        match.state = res.state;
        const ended =
          match.state.hand.phase === 'hand_over' ||
          match.state.hand.phase === 'match_over';
        if (ended) {
          cancelActiveDrag();
          meldPanelSeat = null;
          ambiguousLayoff = null;
          activeModal = null;
        }
        checkTurnChime();
        // Başkasının hamlesinde ıstaka DOM'u ve sürükleme katmanı yeniden çizilmez!
        renderTableAndOverlaysOnly();
        scheduleBotIfNeeded();
      }
    } else {
      const seat = match.state.hand.currentSeat;
      const view = extractDuzOkeyBotView(match.state, seat);
      const action = chooseDuzOkeyBotAction(view);
      const res = applyDuzOkeyAction(match.state, action);
      if (res.ok) {
        match.state = res.state;
        const ended =
          match.state.hand.phase === 'hand_over' ||
          match.state.hand.phase === 'match_over';
        if (ended) {
          cancelActiveDrag();
          activeModal = null;
        }
        checkTurnChime();
        renderTableAndOverlaysOnly();
        scheduleBotIfNeeded();
      }
    }
  };

  const startNewMatch = (): void => {
    clearBotTimer();
    const randomDealer = Math.floor(Math.random() * 4) as SeatIndex;
    lastNotifiedTurnKey = '';
    meldPanelSeat = null;
    ambiguousLayoff = null;
    activeModal = null;
    menuOpen = false;

    if (config.mode === 'okey-101') {
      match = {
        mode: 'okey-101',
        state: createOkey101Match({
          config,
          dealerSeat: randomDealer,
          seatPlayerIds: ['human-0', 'bot-1', 'bot-2', 'bot-3'],
        }),
      };
    } else {
      match = {
        mode: 'duz-okey',
        state: createDuzOkeyMatch({
          config,
          dealerSeat: randomDealer,
        }),
      };
    }

    screen = 'game';
    syncRackAfterStateChange(true);
    checkTurnChime();
    render();
    scheduleBotIfNeeded();
  };

  const startNextHand = (): void => {
    if (!match) return;
    clearBotTimer();
    meldPanelSeat = null;
    ambiguousLayoff = null;
    activeModal = null;
    lastNotifiedTurnKey = '';

    if (match.mode === 'okey-101') {
      const res = applyOkey101Action(match.state, { type: 'start_next_hand' });
      if (res.ok) {
        match.state = res.state;
        syncRackAfterStateChange(true);
        checkTurnChime();
        render();
        scheduleBotIfNeeded();
      }
    } else {
      const res = applyDuzOkeyAction(match.state, { type: 'start_next_hand' });
      if (res.ok) {
        match.state = res.state;
        syncRackAfterStateChange(true);
        checkTurnChime();
        render();
        scheduleBotIfNeeded();
      }
    }
  };

  // --- MOTOR HAMLE YARDIMCILARI ---
  const dispatchHumanDraw = (source: 'deck' | 'discard'): void => {
    if (!match) return;
    if (match.mode === 'okey-101') {
      const res = applyOkey101Action(match.state, {
        type: source === 'deck' ? 'draw_from_deck' : 'draw_from_discard',
        seat: 0,
      });
      if (!res.ok) {
        showNotice(res.error);
        return;
      }
      match.state = res.state;
      turnStartRackSlots = null;
      syncRackAfterStateChange(false);
      render();
    } else {
      const res = applyDuzOkeyAction(match.state, {
        type: source === 'deck' ? 'draw_from_deck' : 'draw_from_discard',
        seat: 0,
      });
      if (!res.ok) {
        showNotice(res.error);
        return;
      }
      match.state = res.state;
      turnStartRackSlots = null;
      syncRackAfterStateChange(false);
      render();
    }
  };

  const dispatchHumanDiscard = (tileId: number): void => {
    if (!match) return;
    if (match.mode === 'okey-101') {
      const res = applyOkey101Action(match.state, {
        type: 'discard',
        seat: 0,
        tileId,
      });
      if (!res.ok) {
        match.state = res.state;
        if (res.reverted) {
          restoreRackAfterRevert();
        } else {
          syncRackAfterStateChange(false);
        }
        const msg = res.reverted ? 'Baraj tutmuyor' : res.error;
        showNotice(msg);
        render();
        return;
      }
      match.state = res.state;
      turnStartRackSlots = null;
      selectedTileIds = [];
      ambiguousLayoff = null;
      syncRackAfterStateChange(false);
      if (
        match.state.hand.phase === 'hand_over' ||
        match.state.hand.phase === 'match_over'
      ) {
        meldPanelSeat = null;
      }
      checkTurnChime();
      render();
      scheduleBotIfNeeded();
    } else {
      const res = applyDuzOkeyAction(match.state, {
        type: 'discard',
        seat: 0,
        tileId,
      });
      if (!res.ok) {
        showNotice(res.error);
        render();
        return;
      }
      match.state = res.state;
      selectedTileIds = [];
      syncRackAfterStateChange(false);
      checkTurnChime();
      render();
      scheduleBotIfNeeded();
    }
  };

  const dispatchHumanDuzFinish = (tileId: number): void => {
    if (!match || match.mode !== 'duz-okey') return;
    const res = applyDuzOkeyAction(match.state, {
      type: 'finish',
      seat: 0,
      tileId,
    });
    if (!res.ok) {
      showNotice(res.error);
      render();
      return;
    }
    match.state = res.state;
    selectedTileIds = [];
    syncRackAfterStateChange(false);
    render();
  };

  const dispatchHumanPanelDrop = (
    tileId: number,
    targetKey: string,
    clickedWildcardSlot = false,
  ): void => {
    if (!match || match.mode !== 'okey-101') return;
    const h = match.state.hand;
    if (h.currentSeat !== 0 || h.phase !== 'playing') {
      showNotice('İşleme yapmak için sıranızda taş çekmiş olmalısınız.');
      return;
    }

    const tile = h.hands[0].find((t) => t.id === tileId);
    if (!tile) return;

    const [kind, idStr] = targetKey.split('-');
    const targetId = Number(idStr);
    if (!Number.isInteger(targetId)) return;

    if (kind === 'pair') {
      captureTurnStartRackIfUnset();
      const res = applyOkey101Action(match.state, {
        type: 'take_okey_from_pair',
        seat: 0,
        pairId: targetId,
        tileId,
      });
      if (!res.ok) {
        showNotice(res.error);
        return;
      }
      match.state = res.state;
      selectedTileIds = [];
      ambiguousLayoff = null;
      syncRackAfterStateChange(false);
      render();
      return;
    }

    if (kind === 'meld') {
      const meld = h.tableMelds.find((m) => m.id === targetId);
      if (!meld) return;

      const allowWrap = match.state.config.okey101.allowWrap12131;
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

      // Öncelik: okey alma (seride çakışmaz; 3'lü grupta okeye tıklandıysa veya tek seçenekse)
      if (canTakeOkey && (clickedWildcardSlot || (!startOk && !endOk && !setOk) || meld.type === 'run')) {
        captureTurnStartRackIfUnset();
        const res = applyOkey101Action(match.state, {
          type: 'take_okey_from_meld',
          seat: 0,
          meldId: meld.id,
          tileId,
        });
        if (!res.ok) {
          showNotice(res.error);
          return;
        }
        match.state = res.state;
        selectedTileIds = [];
        ambiguousLayoff = null;
        syncRackAfterStateChange(false);
        render();
        return;
      }

      // Yalnızca iki uca da uyuyorsa sağ ve solda "İşle" düğmeleri çıksın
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
      const res = applyOkey101Action(match.state, {
        type: 'layoff_to_meld',
        seat: 0,
        meldId: meld.id,
        tileIds: [tileId],
        ...(position ? { position } : {}),
      });
      if (!res.ok) {
        showNotice(res.error);
        return;
      }
      match.state = res.state;
      selectedTileIds = [];
      ambiguousLayoff = null;
      syncRackAfterStateChange(false);
      // Panel işlemeden sonra açık kalır
      render();
    }
  };

  const executeAmbiguousLayoff = (position: 'start' | 'end'): void => {
    if (!match || match.mode !== 'okey-101' || !ambiguousLayoff) return;
    const { meldId, tileId } = ambiguousLayoff;
    captureTurnStartRackIfUnset();
    const res = applyOkey101Action(match.state, {
      type: 'layoff_to_meld',
      seat: 0,
      meldId,
      tileIds: [tileId],
      position,
    });
    ambiguousLayoff = null;
    if (!res.ok) {
      showNotice(res.error);
      render();
      return;
    }
    match.state = res.state;
    selectedTileIds = [];
    syncRackAfterStateChange(false);
    render();
  };

  const dispatchReturnLeftDiscard = (tileId: number): void => {
    if (!match || match.mode !== 'okey-101') return;
    const h = match.state.hand;
    if (h.currentSeat !== 0 || h.phase !== 'playing' || h.turnDrawSource !== 'discard') {
      showNotice('Desteden çekilen taş geri bırakılamaz.');
      return;
    }
    if (h.mustUseTileId !== null && tileId !== h.mustUseTileId) {
      showNotice('Yalnızca yandan aldığınız taşı geri bırakabilirsiniz.');
      return;
    }
    const res = applyOkey101Action(match.state, {
      type: 'cancel_discard_draw',
      seat: 0,
    });
    if (!res.ok) {
      showNotice(res.error);
      return;
    }
    match.state = res.state;
    ambiguousLayoff = null;
    selectedTileIds = [];
    restoreRackAfterRevert();
    showNotice('Yandan alınan taş geri bırakıldı, desteden çekildi.');
    render();
  };

  const dispatchLayoffPairToPairsPlayer = (
    targetSeat: SeatIndex,
    pair: readonly [number, number],
  ): void => {
    if (!match || match.mode !== 'okey-101') return;
    const h = match.state.hand;
    if (h.currentSeat !== 0 || h.phase !== 'playing') {
      showNotice('Çift işlemek için sıranızda taş çekmiş olmalısınız.');
      return;
    }
    captureTurnStartRackIfUnset();
    const res = applyOkey101Action(match.state, {
      type: 'layoff_pair_to_pairs_player',
      seat: 0,
      targetSeat,
      pair,
    });
    if (!res.ok) {
      showNotice(res.error);
      return;
    }
    match.state = res.state;
    selectedTileIds = [];
    ambiguousLayoff = null;
    syncRackAfterStateChange(false);
    render();
  };

  // --- HISTORY API GERİ TUŞU KORUMASI ---
  const backGuard = installBackGuard({
    shouldWarnOnUnload: () => screen === 'game',
    onBack: () => {
      if (activeModal !== null) {
        activeModal = null;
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
    const items = tableLayer.querySelectorAll<HTMLElement>('.panel-meld-item');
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
    const body = tableLayer.querySelector<HTMLElement>('.meld-panel__body[data-panel-pair-seat]');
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
  ): 'discard' | 'finish' | 'return-discard' | null => {
    for (const zoneName of ['finish', 'return-discard', 'discard'] as const) {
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
        tableLayer
          .querySelector(
            `.panel-meld-item[data-panel-target="${dragState.hoverPanelTarget}"]`,
          )
          ?.classList.remove('is-hovered');
      }
      if (panelTarget !== null) {
        tableLayer
          .querySelector(`.panel-meld-item[data-panel-target="${panelTarget}"]`)
          ?.classList.add('is-hovered');
      }
      dragState.hoverPanelTarget = panelTarget;
    }

    if (dragState.hoverPanelPairSeat !== panelPairSeat) {
      tableLayer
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

    if (finished.hoverDropZone === 'finish') {
      dispatchHumanDuzFinish(finished.tile.id);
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
    seat: 1 | 2 | 3,
    position: 'top' | 'left' | 'right',
  ): HTMLElement => {
    const h = match!.state.hand;
    const isActive =
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === seat;
    const isStarter = h.startingSeat === seat;
    const count = h.hands[seat].length;

    const strip = document.createElement('div');
    strip.className = `opp-rack opp-rack--${position}${isActive ? ' opp-rack--active' : ''}`;

    const label = document.createElement('div');
    label.className = 'opp-rack__label';
    label.innerHTML = `
      ${isActive ? '<span class="opp-rack__arrow">▶</span>' : ''}
      <span>${getSeatName(seat)}</span>
      <span class="opp-rack__count">${count}</span>
      ${isStarter ? `<span class="opp-rack__dice" title="Eli başlatan">${DICE_SVG}</span>` : ''}
    `;

    strip.appendChild(label);
    return strip;
  };

  // --- KÖŞE ATILAN TAŞLAR (İSİMSİZ, YALNIZCA ATILAN TAŞ) ---
  const renderCornerDiscard = (
    seat: SeatIndex,
    cornerClass: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right',
  ): HTMLElement => {
    const h = match!.state.hand;
    const pile = h.discardPiles[seat];
    const topTile = pile.length > 0 ? pile[pile.length - 1]! : null;
    const okeySpec = h.okeySpec;

    const isMyDrawPhase = h.currentSeat === 0 && h.phase === 'waiting_draw';
    const isMyDiscardPhase =
      h.currentSeat === 0 &&
      (h.phase === 'playing' || h.phase === 'waiting_discard');

    const slot = document.createElement('div');
    slot.className = `corner-discard corner-discard--${cornerClass}`;

    if (seat === 0) {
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
    } else if (seat === 3) {
      const canReturnLeftDiscard =
        match!.mode === 'okey-101' &&
        match!.state.hand.currentSeat === 0 &&
        match!.state.hand.phase === 'playing' &&
        match!.state.hand.turnDrawSource === 'discard';

      if (canReturnLeftDiscard) {
        slot.dataset.dropZone = 'return-discard';
        const selectedMustUse =
          selectedTileIds.length === 1 &&
          match!.mode === 'okey-101' &&
          selectedTileIds[0] === match!.state.hand.mustUseTileId;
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
    if (!match || match.mode !== 'okey-101') {
      zone.classList.add('meld-zone--empty');
      return zone;
    }

    const h = match.state.hand;
    const seatMelds = h.tableMelds.filter((m) => m.ownerSeat === seat);
    const seatPairs = h.tablePairs.filter((pr) => pr.ownerSeat === seat);

    const groups: readonly (readonly Tile[])[] = [
      ...seatMelds.map((m) => m.slots.map((s) => s.tile)),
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

  // --- 101 PER PANELİ (SEKMELİ, KAYDIRMASIZ OTOMATİK BÜYÜME, İPUCUSUZ) ---
  const getTabStatusLabel = (seat: SeatIndex, status: PlayerOpenStatus): string => {
    if (status === 'melds') return 'Açtı';
    if (status === 'pairs') return 'Çift açtı';
    return seat === 0 ? 'Açmadınız' : 'Açmadı';
  };

  const renderMeldPanel = (): HTMLElement | null => {
    if (!match || match.mode !== 'okey-101' || meldPanelSeat === null) {
      return null;
    }

    const h = match.state.hand;
    const activeSeat = meldPanelSeat;

    const panel = document.createElement('section');
    panel.className = 'meld-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Açılan Perler Paneli');

    const head = document.createElement('div');
    head.className = 'meld-panel__head';

    const tabs = document.createElement('div');
    tabs.className = 'meld-panel__tabs';
    tabs.setAttribute('role', 'tablist');

    for (const s of [3, 2, 1, 0] as SeatIndex[]) {
      const count =
        h.tableMelds
          .filter((m) => m.ownerSeat === s)
          .reduce((sum, m) => sum + m.slots.length, 0) +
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

    // İçeride ikinci oyuncu adı ve saran kutu YOK; perler kaydırmasız tüm paneli doldurur
    const body = document.createElement('div');
    body.className = 'meld-panel__body';
    body.setAttribute('role', 'tabpanel');

    // Çift işleme: çift açmış oyuncunun sekmesinde 2 taş seçip alana dokunarak veya sürükleyerek işlenir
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
      (m) => m.ownerSeat === activeSeat,
    );
    const seatPairs: TablePair[] = h.tablePairs.filter(
      (pr) => pr.ownerSeat === activeSeat,
    );

    const groupSizes: number[] = [
      ...seatMelds.map((m) => m.slots.length),
      ...seatPairs.map(() => 2),
    ];

    if (groupSizes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'meld-panel__empty';
      empty.textContent =
        activeSeat === 0
          ? 'Henüz açmadınız.'
          : `${getSeatName(activeSeat)} henüz açmadı.`;
      body.appendChild(empty);
    } else {
      // Panel içi 1210 x 384 alanı kaydırmasız dolduracak en büyük taş boyutu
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

  // --- MASA YÜZEYİ ---
  const renderTableFelt = (): HTMLElement => {
    const felt = document.createElement('main');
    felt.className = 'table-felt';
    const h = match!.state.hand;
    const is101 = match!.mode === 'okey-101';

    // 3 rakibin ince ahşap ıstaka şeritleri (üst, sol, sağ)
    felt.appendChild(renderOpponentRackStrip(2, 'top'));
    felt.appendChild(renderOpponentRackStrip(3, 'left'));
    felt.appendChild(renderOpponentRackStrip(1, 'right'));

    // 4 köşede yalnızca atılan taşlar
    felt.appendChild(renderCornerDiscard(2, 'top-left'));
    felt.appendChild(renderCornerDiscard(1, 'top-right'));
    felt.appendChild(renderCornerDiscard(3, 'bottom-left'));
    felt.appendChild(renderCornerDiscard(0, 'bottom-right'));

    // Sessiz sağ üst menü
    const menuWrap = document.createElement('div');
    menuWrap.className = 'corner-menu-wrap';

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'corner-menu-btn';
    menuBtn.setAttribute('aria-label', 'Menü');
    menuBtn.textContent = '☰';
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      render();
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

    addItem('Puan tablosu', is101 ? `El ${h.handNumber}/${config.okey101.totalHands}` : `El ${h.handNumber}`, () => {
      activeModal = 'scores';
      render();
    });
    if (is101) {
      addItem('Açılan perler', 'Panel', () => {
        meldPanelSeat = 0;
        render();
      });
    }
    addItem('Ayarlar', 'Kilitli', () => {
      activeModal = 'settings';
      render();
    });
    addItem('Masadan çık', '↩', () => {
      activeModal = 'confirm-exit';
      render();
    });

    menuWrap.appendChild(menuBtn);
    menuWrap.appendChild(dropdown);
    felt.appendChild(menuWrap);

    // 101'de 4 yönlü açılan per alanları
    if (is101) {
      felt.appendChild(renderTableMeldZone(2, 'top', 748, 142));
      felt.appendChild(renderTableMeldZone(0, 'bottom', 748, 146));
      felt.appendChild(renderTableMeldZone(3, 'left', 274, 214));
      felt.appendChild(renderTableMeldZone(1, 'right', 274, 214));
    }

    // Merkez: Deste + Gösterge + (101'de güncel açma limiti | Düz Okey'de "Bitir" alanı)
    const center = document.createElement('div');
    center.className = 'table-center';

    const centerTiles = document.createElement('div');
    centerTiles.className = 'table-center__tiles';

    const isMyDrawPhase = h.currentSeat === 0 && h.phase === 'waiting_draw';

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

    centerTiles.appendChild(deckBtn);
    centerTiles.appendChild(indicatorEl);

    if (!is101) {
      // Düz Okey'de bitiş taşı ayrı "Bitir" alanına bırakılır (Karar #5)
      const finishZone = document.createElement('div');
      finishZone.className = 'finish-drop-zone';
      finishZone.dataset.dropZone = 'finish';
      finishZone.innerHTML = `<span>Bitir</span>`;
      finishZone.addEventListener('click', () => {
        if (selectedTileIds.length === 1) {
          dispatchHumanDuzFinish(selectedTileIds[0]!);
        }
      });
      centerTiles.appendChild(finishZone);
    }

    center.appendChild(centerTiles);

    if (is101 && match!.mode === 'okey-101') {
      const reqPts = getRequiredMeldOpenPoints(match!.state.hand, match!.state.config);
      const reqPairs = getRequiredPairOpenCount(match!.state.hand, match!.state.config);
      const limitEl = document.createElement('div');
      limitEl.className = 'table-center__limit';
      limitEl.textContent = `Açma ${reqPts} · Çift ${reqPairs}`;
      center.appendChild(limitEl);
    }

    if (!isStandardRuleConfig(config)) {
      const unranked = document.createElement('div');
      unranked.className = 'table-center__unranked';
      unranked.textContent = 'Sıralama dışı';
      center.appendChild(unranked);
    }

    felt.appendChild(center);

    // Sol alt: "Diz" + (yalnızca geri alınacak bir şey varken) "Geri al" + (Düz Okey gösterge göster)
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

    // Düz Okey: ilk hamleden önce gösterge eşimiz varsa "Gösterge göster"
    if (
      match!.mode === 'duz-okey' &&
      match!.state.config.duzOkey.indicatorShowEnabled &&
      match!.state.hand.currentSeat === 0 &&
      (match!.state.hand.phase === 'waiting_draw' ||
        match!.state.hand.phase === 'waiting_discard') &&
      !match!.state.hand.hasActedInHand[0] &&
      match!.state.hand.indicatorShownBySeat === null &&
      match!.state.hand.hands[0].some((t) =>
        isIndicatorMatch(t, match!.state.hand.indicator),
      )
    ) {
      const showIndBtn = document.createElement('button');
      showIndBtn.type = 'button';
      showIndBtn.className = 'btn btn--primary';
      showIndBtn.textContent = 'Gösterge göster';
      showIndBtn.addEventListener('click', () => {
        if (!match || match.mode !== 'duz-okey') return;
        const res = applyDuzOkeyAction(match.state, {
          type: 'show_indicator',
          seat: 0,
        });
        if (!res.ok) {
          showNotice(res.error);
          return;
        }
        match.state = res.state;
        showNotice('Gösterge gösterildi!');
        render();
      });
      leftControls.appendChild(showIndBtn);
    }

    felt.appendChild(leftControls);

    // Sağ alt: 101'de sıra bendeyken taş çektikten sonra "Aç" hep görünür
    if (
      match!.mode === 'okey-101' &&
      match!.state.hand.currentSeat === 0 &&
      match!.state.hand.phase === 'playing'
    ) {
      const rightControls = document.createElement('div');
      rightControls.className = 'table-controls-right';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn--primary';
      openBtn.textContent = 'Aç';
      openBtn.addEventListener('click', () => {
        if (!match || match.mode !== 'okey-101') return;
        const myStatus = match.state.hand.openStatus[0];
        openModalMode = myStatus === 'pairs' ? 'pairs' : 'melds';
        uncheckedOpenIds = new Set<string>();
        activeModal = 'open';
        render();
      });

      rightControls.appendChild(openBtn);
      felt.appendChild(rightControls);
    }

    // Per paneli açıkken masa yüzeyini kaplar, ıstaka görünür ve kullanılabilir kalır
    const panel = renderMeldPanel();
    if (panel) {
      felt.appendChild(panel);
    }

    return felt;
  };

  // --- BENİM ISTAKAM (2x15, 80px taşlar + kenarda adım, zar, sıra oku) ---
  const renderRack = (): HTMLElement => {
    const h = match!.state.hand;
    const isMyTurn =
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === 0;
    const isStarter = h.startingSeat === 0;
    const tileMap = getHumanTileMap();

    const wrap = document.createElement('section');
    wrap.className = 'rack-area';

    const board = document.createElement('div');
    board.className = `rack-board${isMyTurn ? ' rack-board--my-turn' : ''}`;

    // Benim adım kendi ıstakamın kenarında
    const selfTag = document.createElement('div');
    selfTag.className = `self-rack-tag${isMyTurn ? ' self-rack-tag--active' : ''}`;
    selfTag.innerHTML = `
      ${isMyTurn ? '<span class="self-rack-tag__arrow">▶</span>' : ''}
      <span>${getSeatName(0)}</span>
      <span class="self-rack-tag__count">${h.hands[0].length}</span>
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

  // --- "AÇ" PENCERESİ (PER AÇ / ÇİFT AÇ, TOPLAM PUAN YOK, BOŞLUKSUZ ALGILAMA) ---
  const renderOpenModal = (): HTMLElement | null => {
    if (!match || match.mode !== 'okey-101') return null;
    const state101 = match.state;
    const h = state101.hand;
    const myStatus = h.openStatus[0];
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
      if (!match || match.mode !== 'okey-101') return;

      const preMoveRack = cloneRackSlots(rackSlots);
      captureTurnStartRackIfUnset();

      if (openModalMode === 'melds') {
        if (myStatus === 'none') {
          const res = applyOkey101Action(match.state, {
            type: 'open_melds',
            seat: 0,
            melds: selectedMelds.map((m) => m.tileIds),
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
          // Baraj tutmuyorsa ve elde hâlâ >1 taş varsa (elden bitiş değilse):
          // açma denemesini anında iptal edip mevcut ıstaka dizilimini hiç bozmadan koru!
          const remainingAfter = res.state.hand.hands[0];
          const canPotentiallyElden =
            remainingAfter.length === 1 ||
            res.state.hand.tableMelds.length > selectedMelds.length;
          if (!res.state.hand.openingMeetsThreshold && !canPotentiallyElden) {
            rackSlots = preMoveRack;
            turnStartRackSlots = null;
            activeModal = null;
            showNotice('Baraj tutmuyor');
            render();
            return;
          }
          match.state = res.state;
        } else {
          let cur = match.state;
          for (const m of selectedMelds) {
            const res = applyOkey101Action(cur, {
              type: 'add_meld',
              seat: 0,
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
          match.state = cur;
        }
      } else {
        if (myStatus === 'none') {
          const res = applyOkey101Action(match.state, {
            type: 'open_pairs',
            seat: 0,
            pairs: selectedPairs.map((p) => p.tileIds),
          });
          if (!res.ok) {
            rackSlots = preMoveRack;
            showNotice(
              res.error.includes('geçerli bir çift')
                ? 'Geçersiz per var'
                : res.error,
            );
            return;
          }
          const remainingAfter = res.state.hand.hands[0];
          const canPotentiallyElden =
            remainingAfter.length === 1 ||
            res.state.hand.tableMelds.length > 0;
          if (!res.state.hand.openingMeetsThreshold && !canPotentiallyElden) {
            rackSlots = preMoveRack;
            turnStartRackSlots = null;
            activeModal = null;
            showNotice('Baraj tutmuyor');
            render();
            return;
          }
          match.state = res.state;
        } else {
          const res = applyOkey101Action(match.state, {
            type: 'add_pairs',
            seat: 0,
            pairs: selectedPairs.map((p) => p.tileIds),
          });
          if (!res.ok) {
            rackSlots = preMoveRack;
            showNotice(
              res.error.includes('geçerli bir çift')
                ? 'Geçersiz per var'
                : res.error,
            );
            return;
          }
          match.state = res.state;
        }
      }

      activeModal = null;
      selectedTileIds = [];
      syncRackAfterStateChange(false);
      render();
    });

    actions.appendChild(confirmBtn);
    card.appendChild(actions);
    backdrop.appendChild(card);
    return backdrop;
  };

  // --- EL SONU / MAÇ SONU SATIR SATIR AÇIKLAMA EKRANI ---
  const renderHandOrMatchOverModal = (): HTMLElement | null => {
    if (!match) return null;
    const h = match.state.hand;
    if (h.phase !== 'hand_over' && h.phase !== 'match_over') return null;

    const isMatchOver = h.phase === 'match_over';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card modal-card--breakdown';

    if (match.mode === 'okey-101') {
      const s = match.state;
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
    } else {
      const s = match.state;
      const bd = buildDuzOkeyHandBreakdown(s);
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
            ${winnerName ? `Eli bitiren: <strong>${winnerName}</strong>` : 'Deste bitti, puan değişmedi'}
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
            <span>Kalan Puan: <strong>${s.scores[seat]}</strong></span>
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
            <span>El değişimi</span>
            <strong>${sb.delta}</strong>
          </div>
        `;
        grid.appendChild(box);
      }
      card.appendChild(grid);
    }

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    if (isMatchOver) {
      const lobbyBtn = document.createElement('button');
      lobbyBtn.type = 'button';
      lobbyBtn.className = 'btn';
      lobbyBtn.textContent = 'Lobiye Dön';
      lobbyBtn.addEventListener('click', () => {
        clearBotTimer();
        match = null;
        screen = 'lobby';
        render();
      });

      const rematchBtn = document.createElement('button');
      rematchBtn.type = 'button';
      rematchBtn.className = 'btn btn--primary';
      rematchBtn.textContent = 'Yeni Maç';
      rematchBtn.addEventListener('click', startNewMatch);

      actions.appendChild(lobbyBtn);
      actions.appendChild(rematchBtn);
    } else {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'btn btn--primary';
      nextBtn.textContent = 'Sonraki El';
      nextBtn.addEventListener('click', startNextHand);
      actions.appendChild(nextBtn);
    }

    card.appendChild(actions);
    backdrop.appendChild(card);
    return backdrop;
  };

  // --- MENÜ PENCERELERİ (PUAN TABLOSU, AYARLAR, ÇIKIŞ ONAYI) ---
  const renderActiveModal = (): HTMLElement | null => {
    if (activeModal === 'settings') {
      return renderSettingsModal({
        config,
        prefs,
        locked: screen === 'game',
        onConfigChange: (next) => {
          config = next;
          saveLastRuleConfig(config);
          render();
        },
        onPrefsChange: (next) => {
          prefs = next;
          saveUiPreferences(prefs);
          render();
        },
        onClose: () => {
          activeModal = null;
          render();
        },
        onNotify: showNotice,
      });
    }

    if (activeModal === 'open') {
      return renderOpenModal();
    }

    if (activeModal === 'scores' && match) {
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
      const hands = match.state.completedHands;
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
            ${SEATS.map((s) => `<td><strong>${match!.state.scores[s]}</strong></td>`).join('')}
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
      card.className = 'modal-card modal-card--narrow';
      card.innerHTML = `
        <div class="modal-card__head">
          <h2 class="modal-card__title">Masadan Çıkış</h2>
        </div>
        <div>Oyundan çıkıp lobiye dönmek istediğine emin misin?</div>
      `;

      const actions = document.createElement('div');
      actions.className = 'modal-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn';
      cancelBtn.textContent = 'Vazgeç';
      cancelBtn.addEventListener('click', () => {
        activeModal = null;
        render();
      });

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn--primary';
      okBtn.textContent = 'Çık';
      okBtn.addEventListener('click', () => {
        clearBotTimer();
        match = null;
        activeModal = null;
        meldPanelSeat = null;
        ambiguousLayoff = null;
        menuOpen = false;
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

  const handleStageClick = (): void => {
    if (menuOpen) {
      menuOpen = false;
      render();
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

    const endOverlay = renderHandOrMatchOverModal();
    if (endOverlay) {
      overlayLayer.appendChild(endOverlay);
    }

    const modal = renderActiveModal();
    if (modal) {
      overlayLayer.appendChild(modal);
    }
  };

  const renderTableLayer = (): void => {
    tableLayer.innerHTML = '';
    if (screen === 'game' && match) {
      tableLayer.appendChild(renderTableFelt());
    }
  };

  const renderRackLayer = (): void => {
    rackLayer.innerHTML = '';
    if (screen === 'game' && match) {
      rackLayer.appendChild(renderRack());
    }
  };

  /**
   * Başkası hamle yaptığında ıstaka DOM'unu yeniden çizmeden yalnızca
   * sıra çerçevesi ve isim etiketini yerinde günceller (sürükleme kesilmez!).
   */
  const updateRackTurnIndicatorInPlace = (): void => {
    if (!match) return;
    const h = match.state.hand;
    const isMyTurn =
      h.phase !== 'hand_over' &&
      h.phase !== 'match_over' &&
      h.currentSeat === 0;
    const isStarter = h.startingSeat === 0;

    const board = rackLayer.querySelector('.rack-board');
    if (board) {
      board.classList.toggle('rack-board--my-turn', isMyTurn);
    }
    const selfTag = rackLayer.querySelector('.self-rack-tag');
    if (selfTag) {
      selfTag.classList.toggle('self-rack-tag--active', isMyTurn);
      selfTag.innerHTML = `
        ${isMyTurn ? '<span class="self-rack-tag__arrow">▶</span>' : ''}
        <span>${getSeatName(0)}</span>
        <span class="self-rack-tag__count">${h.hands[0].length}</span>
        ${isStarter ? `<span class="self-rack-tag__dice" title="Eli başlatan">${DICE_SVG}</span>` : ''}
      `;
    }
  };

  const renderTableAndOverlaysOnly = (): void => {
    if (screen !== 'game' || !match) {
      render();
      return;
    }
    if (mountedScreenMode !== 'game') {
      render();
      return;
    }
    renderTableLayer();
    updateRackTurnIndicatorInPlace();
    renderOverlayLayer();
  };

  const render = (): void => {
    if (screen === 'lobby' || !match) {
      cancelActiveDrag();
      mountedScreenMode = 'lobby';
      stageCtrl.stage.innerHTML = '';
      stageCtrl.stage.appendChild(
        renderLobbyView({
          config,
          prefs,
          onModeSelect: (mode: GameMode) => {
            config = { ...config, mode };
            saveLastRuleConfig(config);
            render();
          },
          onPlayerNameChange: (name: string) => {
            prefs = { ...prefs, playerName: name };
            saveUiPreferences(prefs);
            render();
          },
          onTogglePaired: (paired: boolean) => {
            config = {
              ...config,
              okey101: { ...config.okey101, paired },
            };
            saveLastRuleConfig(config);
            render();
          },
          onOpenSettings: () => {
            activeModal = 'settings';
            render();
          },
          onStartGame: startNewMatch,
        }),
      );
      stageCtrl.stage.appendChild(overlayLayer);
      renderOverlayLayer();
      return;
    }

    if (mountedScreenMode !== 'game') {
      mountedScreenMode = 'game';
      stageCtrl.stage.innerHTML = '';
      stageCtrl.stage.appendChild(tableLayer);
      stageCtrl.stage.appendChild(rackLayer);
      stageCtrl.stage.appendChild(overlayLayer);
      stageCtrl.stage.appendChild(dragLayer);
    }

    renderTableLayer();
    renderRackLayer();
    renderOverlayLayer();
  };

  const urlParams = new URLSearchParams(window.location.search);
  const urlMode = urlParams.get('mode');
  if (urlMode === 'okey-101' || urlMode === 'duz-okey') {
    config = { ...config, mode: urlMode };
  }
  if (urlParams.get('start') === '1') {
    startNewMatch();
  } else {
    render();
  }

  return () => {
    clearBotTimer();
    cancelActiveDrag();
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
