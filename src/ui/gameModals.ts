import { Tile } from '../core/types';
import { SEATS, SeatIndex, TEAM_SEAT_PAIRS } from '../match/types';
import {
  Okey101MatchState,
  buildOkey101HandBreakdown,
} from '../modes/okey-101';
import { RoomState } from '../net';
import { escapeHtml } from './html';
import {
  RackSlots,
  ScannedRackMeld,
  ScannedRackPair,
  scanRackMeldsInOrder,
  scanRackPairsInOrder,
} from './rackLogic';
import { TileLabelMode } from './theme';
import { createTileElement } from './tileView';

export interface RenderOpenModalParams {
  readonly match: Okey101MatchState;
  readonly mySeat: SeatIndex;
  readonly rackSlots: RackSlots;
  readonly tileMap: ReadonlyMap<number, Tile>;
  readonly labelMode: TileLabelMode;
  readonly openModalMode: 'melds' | 'pairs';
  readonly uncheckedOpenIds: ReadonlySet<string>;
  readonly onSwitchMode: (mode: 'melds' | 'pairs') => void;
  readonly onToggleItem: (id: string, checked: boolean) => void;
  readonly onConfirm: (selection: {
    readonly mode: 'melds' | 'pairs';
    readonly melds: readonly ScannedRackMeld[];
    readonly pairs: readonly ScannedRackPair[];
  }) => void;
  readonly onClose: () => void;
}

export function renderOpenModal(params: RenderOpenModalParams): HTMLElement {
  const {
    match,
    mySeat,
    rackSlots,
    tileMap,
    labelMode,
    openModalMode,
    uncheckedOpenIds,
    onSwitchMode,
    onToggleItem,
    onConfirm,
    onClose,
  } = params;

  const h = match.hand;
  const myStatus = h.openStatus[mySeat];

  const scannedMelds = scanRackMeldsInOrder(
    rackSlots,
    tileMap,
    h.okeySpec,
    match.config.okey101.allowWrap12131,
  );
  const scannedPairs = scanRackPairsInOrder(rackSlots, tileMap, h.okeySpec);

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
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
    mBtn.addEventListener('click', () => onSwitchMode('melds'));
    modeTabs.appendChild(mBtn);
  }

  if (myStatus !== 'melds') {
    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = `meld-panel__tab${openModalMode === 'pairs' ? ' meld-panel__tab--active' : ''}`;
    pBtn.textContent = myStatus === 'pairs' ? 'Çift ekle' : 'Çift aç';
    pBtn.addEventListener('click', () => onSwitchMode('pairs'));
    modeTabs.appendChild(pBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn';
  closeBtn.textContent = 'Kapat';
  closeBtn.addEventListener('click', onClose);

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
        cb.addEventListener('change', () => onToggleItem(meld.id, cb.checked));

        const tilesWrap = document.createElement('div');
        tilesWrap.className = 'open-block-row__tiles';
        for (const id of meld.tileIds) {
          const tile = tileMap.get(id);
          if (!tile) continue;
          tilesWrap.appendChild(
            createTileElement({
              tile,
              okeySpec: h.okeySpec,
              labelMode,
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
        cb.addEventListener('change', () => onToggleItem(pair.id, cb.checked));

        const tilesWrap = document.createElement('div');
        tilesWrap.className = 'open-block-row__tiles';
        for (const id of pair.tileIds) {
          const tile = tileMap.get(id);
          if (!tile) continue;
          tilesWrap.appendChild(
            createTileElement({
              tile,
              okeySpec: h.okeySpec,
              labelMode,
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
    onConfirm({
      mode: openModalMode,
      melds: selectedMelds,
      pairs: selectedPairs,
    });
  });

  actions.appendChild(confirmBtn);
  card.appendChild(actions);
  backdrop.appendChild(card);
  return backdrop;
}

export interface RenderHandOrMatchOverModalParams {
  readonly match: Okey101MatchState;
  readonly roomState: RoomState | null;
  readonly isMultiplayer: boolean;
  readonly myPlayerId: string;
  readonly willSaveMatch: boolean;
  readonly getSeatName: (seat: SeatIndex) => string;
  readonly onReturnToRoomLobby: () => void;
  readonly onLeaveRoom: () => void;
  readonly onBackToSoloLobby: () => void;
  readonly onStartSoloRematch: () => void;
  readonly onStartNextHand: () => void;
}

export function renderHandOrMatchOverModal(
  params: RenderHandOrMatchOverModalParams,
): HTMLElement | null {
  const {
    match: s,
    roomState,
    isMultiplayer,
    myPlayerId,
    willSaveMatch,
    getSeatName,
    onReturnToRoomLobby,
    onLeaveRoom,
    onBackToSoloLobby,
    onStartSoloRematch,
    onStartNextHand,
  } = params;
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
        ${isMatchOver ? 'Maç Bitti' : `${s.hand.handNumber}. El Sonu`} — ${escapeHtml(bd.finishLabel)}
      </h2>
      <div class="breakdown-sub">
        ${winnerName ? `Eli bitiren: <strong>${escapeHtml(winnerName)}</strong>` : 'Deste bittiği için el kapandı'}
        ${bd.finishMultiplier > 1 ? ` · Bitiş çarpanı: <strong>×${bd.finishMultiplier}</strong>` : ''}
        ${willSaveMatch ? ' · ✓ Maç kaydedildi' : ''}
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
        <strong>${isMatchWinner ? '★ ' : ''}${escapeHtml(getSeatName(seat))}</strong>
        <span>Toplam: <strong>${s.scores[seat]}</strong></span>
      </div>
      <ul class="breakdown-lines">
        ${sb.lines
          .map(
            (ln) =>
              `<li><span>${escapeHtml(ln.label)}</span><strong>${escapeHtml(ln.amount)}</strong></li>`,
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
        <span>${isWin ? '★ ' : ''}Takım ${idx + 1}: ${escapeHtml(getSeatName(a))} + ${escapeHtml(getSeatName(b))}</span>
        <strong>${total}</strong>
      `;
      teamBar.appendChild(item);
    });
    card.appendChild(teamBar);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  if (isMatchOver) {
    if (isMultiplayer) {
      const backLobbyBtn = document.createElement('button');
      backLobbyBtn.type = 'button';
      backLobbyBtn.className = 'btn btn--primary';
      backLobbyBtn.textContent = 'Oda Lobisine Dön';
      backLobbyBtn.addEventListener('click', onReturnToRoomLobby);

      const leaveBtn = document.createElement('button');
      leaveBtn.type = 'button';
      leaveBtn.className = 'btn';
      leaveBtn.textContent = 'Odadan Ayrıl';
      leaveBtn.addEventListener('click', onLeaveRoom);

      actions.appendChild(leaveBtn);
      actions.appendChild(backLobbyBtn);
    } else {
      const lobbyBtn = document.createElement('button');
      lobbyBtn.type = 'button';
      lobbyBtn.className = 'btn';
      lobbyBtn.textContent = 'Lobiye Dön';
      lobbyBtn.addEventListener('click', onBackToSoloLobby);

      const rematchBtn = document.createElement('button');
      rematchBtn.type = 'button';
      rematchBtn.className = 'btn btn--primary';
      rematchBtn.textContent = 'Yeni Maç';
      rematchBtn.addEventListener('click', onStartSoloRematch);

      actions.appendChild(lobbyBtn);
      actions.appendChild(rematchBtn);
    }
  } else {
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn--primary';
    if (roomState) {
      const connectedHumans = roomState.seats.filter(
        (sl) => sl.controller === 'human' && sl.connected,
      ).length;
      const alreadyReady = roomState.nextHandReadyPlayerIds.includes(myPlayerId);
      nextBtn.textContent = alreadyReady
        ? `Diğerleri bekleniyor (${roomState.nextHandReadyPlayerIds.length}/${connectedHumans})`
        : `Sonraki El (${roomState.nextHandReadyPlayerIds.length}/${connectedHumans})`;
      nextBtn.disabled = alreadyReady;
    } else {
      nextBtn.textContent = 'Sonraki El';
    }
    nextBtn.addEventListener('click', onStartNextHand);
    actions.appendChild(nextBtn);
  }

  card.appendChild(actions);
  backdrop.appendChild(card);
  return backdrop;
}

export interface RenderScoresModalParams {
  readonly match: Okey101MatchState;
  readonly getSeatName: (seat: SeatIndex) => string;
  readonly onClose: () => void;
}

export function renderScoresModal(params: RenderScoresModalParams): HTMLElement {
  const { match, getSeatName, onClose } = params;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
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
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  card.appendChild(head);

  const table = document.createElement('table');
  table.className = 'score-table';
  const hands = match.completedHands;
  table.innerHTML = `
    <thead>
      <tr>
        <th>El</th>
        ${SEATS.map((s) => `<th>${escapeHtml(getSeatName(s))}</th>`).join('')}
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
        ${SEATS.map((s) => `<td><strong>${match.scores[s]}</strong></td>`).join('')}
      </tr>
    </tbody>
  `;
  card.appendChild(table);
  backdrop.appendChild(card);
  return backdrop;
}

export interface RenderConfirmExitModalParams {
  readonly isMultiplayer: boolean;
  readonly onStay: () => void;
  readonly onExit: () => void;
}

export function renderConfirmExitModal(
  params: RenderConfirmExitModalParams,
): HTMLElement {
  const { isMultiplayer, onStay, onExit } = params;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onStay();
  });

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--confirm';
  card.innerHTML = `
    <h2 class="modal-confirm__title">${isMultiplayer ? 'Odadan Çıkış' : 'Masadan Çıkış'}</h2>
    <div class="modal-confirm__desc">${
      isMultiplayer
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
  cancelBtn.addEventListener('click', onStay);

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'btn btn--primary modal-confirm-btn';
  okBtn.textContent = 'Çık';
  okBtn.addEventListener('click', onExit);

  actions.appendChild(cancelBtn);
  actions.appendChild(okBtn);
  card.appendChild(actions);
  backdrop.appendChild(card);
  return backdrop;
}
