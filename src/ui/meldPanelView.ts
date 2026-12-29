import { SeatIndex } from '../match/types';
import {
  Okey101MatchState,
  PlayerOpenStatus,
  TableMeld,
  TablePair,
} from '../modes/okey-101';
import { RoomState } from '../net';
import { escapeHtml } from './html';
import { computeAutoFitTileSize } from './tableLayout';
import { TileLabelMode } from './theme';
import { createTileElement } from './tileView';

export interface AmbiguousLayoffState {
  readonly meldId: number;
  readonly tileId: number;
}

export interface PerspectiveSeats {
  readonly bottom: SeatIndex;
  readonly right: SeatIndex;
  readonly top: SeatIndex;
  readonly left: SeatIndex;
}

export interface RenderMeldPanelParams {
  readonly match: Okey101MatchState;
  readonly activeSeat: SeatIndex;
  readonly mySeat: SeatIndex;
  readonly perspectiveSeats: PerspectiveSeats;
  readonly labelMode: TileLabelMode;
  readonly selectedTileIds: readonly number[];
  readonly ambiguousLayoff: AmbiguousLayoffState | null;
  readonly getSeatName: (seat: SeatIndex) => string;
  readonly onSelectTab: (seat: SeatIndex) => void;
  readonly onClose: () => void;
  readonly onPanelDrop: (
    tileId: number,
    targetKey: string,
    clickedWildcardSlot: boolean,
  ) => void;
  readonly onAmbiguousLayoff: (position: 'start' | 'end') => void;
  readonly onLayoffPair: (
    targetSeat: SeatIndex,
    pair: readonly [number, number],
  ) => void;
}

function getTabStatusLabel(
  seat: SeatIndex,
  mySeat: SeatIndex,
  status: PlayerOpenStatus,
): string {
  if (status === 'melds') return 'Açtı';
  if (status === 'pairs') return 'Çift açtı';
  return seat === mySeat ? 'Açmadınız' : 'Açmadı';
}

export function renderMeldPanel(params: RenderMeldPanelParams): HTMLElement {
  const {
    match,
    activeSeat,
    mySeat,
    perspectiveSeats: pSeats,
    labelMode,
    selectedTileIds,
    ambiguousLayoff,
    getSeatName,
    onSelectTab,
    onClose,
    onPanelDrop,
    onAmbiguousLayoff,
    onLayoffPair,
  } = params;

  const h = match.hand;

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
    const statusText = getTabStatusLabel(s, mySeat, h.openStatus[s]);

    const tabBtn = document.createElement('button');
    tabBtn.type = 'button';
    tabBtn.setAttribute('role', 'tab');
    tabBtn.setAttribute('aria-selected', s === activeSeat ? 'true' : 'false');
    tabBtn.className = `meld-panel__tab${s === activeSeat ? ' meld-panel__tab--active' : ''}`;
    tabBtn.innerHTML = `
      <span>${escapeHtml(getSeatName(s))}</span>
      <span class="meld-panel__tab-meta">${count} taş · ${statusText}</span>
    `;
    tabBtn.addEventListener('click', () => onSelectTab(s));
    tabs.appendChild(tabBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn';
  closeBtn.textContent = 'Kapat';
  closeBtn.addEventListener('click', onClose);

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
        onLayoffPair(activeSeat, [selectedTileIds[0]!, selectedTileIds[1]!]);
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
          onAmbiguousLayoff('start');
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
          labelMode,
          size: 'table',
          customWidthPx: fit.tileWidth,
        });
        tileEl.addEventListener('click', (e) => {
          if (selectedTileIds.length === 1) {
            e.stopPropagation();
            onPanelDrop(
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
          onPanelDrop(selectedTileIds[0]!, `meld-${meld.id}`, false);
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
          onAmbiguousLayoff('end');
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
            labelMode,
            size: 'table',
            customWidthPx: fit.tileWidth,
          }),
        );
      }
      item.addEventListener('click', (e) => {
        if (selectedTileIds.length === 1) {
          e.stopPropagation();
          onPanelDrop(selectedTileIds[0]!, `pair-${pair.id}`, true);
        } else if (
          selectedTileIds.length === 2 &&
          h.openStatus[activeSeat] === 'pairs'
        ) {
          e.stopPropagation();
          onLayoffPair(activeSeat, [selectedTileIds[0]!, selectedTileIds[1]!]);
        }
      });
      meldsWrap.appendChild(item);
    }

    body.appendChild(meldsWrap);
  }

  panel.appendChild(body);
  return panel;
}

export function getActiveVotesBadgeCount(rs: RoomState | null): number {
  if (!rs || rs.phase === 'lobby' || rs.phase === 'finished') {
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
}

export interface RenderVotesPopoverParams {
  readonly roomState: RoomState;
  readonly myPlayerId: string;
  readonly onReadyFromMola: () => void;
  readonly onRequestMola: () => void;
  readonly onVoteBotContinue: (seat: SeatIndex, vote: 'yes' | 'no') => void;
  readonly onVoteTakeover: (requestId: string, approve: boolean) => void;
}

export function renderVotesPopover(
  params: RenderVotesPopoverParams,
): HTMLElement {
  const {
    roomState: rs,
    myPlayerId,
    onReadyFromMola,
    onRequestMola,
    onVoteBotContinue,
    onVoteTakeover,
  } = params;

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
    const alreadyReady = rs.mola.readyPlayerIds.includes(myPlayerId);
    molaRow.innerHTML = `<span>Mola sürüyor (${remSec} sn) · Hazır: ${rs.mola.readyPlayerIds.length}/${connectedHumans}</span>`;
    const readyBtn = document.createElement('button');
    readyBtn.type = 'button';
    readyBtn.className = 'btn btn--sm btn--primary';
    readyBtn.textContent = alreadyReady ? 'Hazırsın' : 'Hazır';
    readyBtn.disabled = alreadyReady;
    readyBtn.addEventListener('click', onReadyFromMola);
    molaRow.appendChild(readyBtn);
  } else {
    const requested = rs.mola.requestPlayerIds.includes(myPlayerId);
    molaRow.innerHTML = `<span>İstek: ${rs.mola.requestPlayerIds.length}/${molaThreshold}</span>`;
    const reqBtn = document.createElement('button');
    reqBtn.type = 'button';
    reqBtn.className = 'btn btn--sm';
    reqBtn.textContent = requested ? 'İstendi' : 'Mola İste';
    reqBtn.disabled = requested;
    reqBtn.addEventListener('click', onRequestMola);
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
        row.innerHTML = `<span>${escapeHtml(s.activeDisplayName)} koptu</span><small>Oylama ${left} sn sonra</small>`;
      } else {
        row.innerHTML = `<span>${escapeHtml(s.activeDisplayName)} (Evet: ${vote.yesPlayerIds.length}, Hayır: ${vote.noPlayerIds.length})</span>`;
        const btns = document.createElement('div');
        btns.className = 'votes-popover__btns';
        const yesBtn = document.createElement('button');
        yesBtn.type = 'button';
        yesBtn.className = 'btn btn--sm btn--primary';
        yesBtn.textContent = 'Botla devam';
        yesBtn.addEventListener('click', () => onVoteBotContinue(s.seat, 'yes'));
        const noBtn = document.createElement('button');
        noBtn.type = 'button';
        noBtn.className = 'btn btn--sm';
        noBtn.textContent = 'Bekle';
        noBtn.addEventListener('click', () => onVoteBotContinue(s.seat, 'no'));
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
      row.innerHTML = `<span>${escapeHtml(req.candidateDisplayName)} → ${req.seat + 1}. Koltuk (${req.approvedPlayerIds.length}/${connectedHumans})</span>`;
      const btns = document.createElement('div');
      btns.className = 'votes-popover__btns';
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn--sm btn--primary';
      okBtn.textContent = 'Onayla';
      okBtn.addEventListener('click', () => onVoteTakeover(req.requestId, true));
      const rejBtn = document.createElement('button');
      rejBtn.type = 'button';
      rejBtn.className = 'btn btn--sm';
      rejBtn.textContent = 'Reddet';
      rejBtn.addEventListener('click', () =>
        onVoteTakeover(req.requestId, false),
      );
      btns.appendChild(okBtn);
      btns.appendChild(rejBtn);
      row.appendChild(btns);
      tkSec.appendChild(row);
    }
    pop.appendChild(tkSec);
  }

  return pop;
}

export interface RenderPausePillParams {
  readonly roomState: RoomState;
  readonly myPlayerId: string;
  readonly onReadyFromMola: () => void;
  readonly onOpenVotes: () => void;
}

export function renderPausePill(params: RenderPausePillParams): HTMLElement {
  const { roomState: rs, myPlayerId, onReadyFromMola, onOpenVotes } = params;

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
    const alreadyReady = rs.mola.readyPlayerIds.includes(myPlayerId);
    const txt = document.createElement('span');
    txt.textContent = `⏸ Mola — ${remSec} sn (Hazır: ${rs.mola.readyPlayerIds.length}/${connectedHumans})`;
    pill.appendChild(txt);

    const readyBtn = document.createElement('button');
    readyBtn.type = 'button';
    readyBtn.className = 'btn btn--sm btn--primary';
    readyBtn.textContent = alreadyReady ? 'Hazırsın' : 'Hazır';
    readyBtn.disabled = alreadyReady;
    readyBtn.addEventListener('click', onReadyFromMola);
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
      onOpenVotes();
    });
    pill.appendChild(voteBtn);
  }

  return pill;
}
