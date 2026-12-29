import { RuleConfig } from '../config/ruleConfig';
import { SeatIndex, TEAM_SEAT_PAIRS } from '../match/types';
import {
  RoomState,
  SeatSlotState,
  TakeoverCreditMode,
  formatRoomSeatDisplayName,
  getRoomUniformCloudProvider,
  normalizeRoomCode,
} from '../net';
import { PlayerProfile } from '../storage';
import { escapeHtml } from './html';
import { UiPreferences } from './settingsStore';

export interface RenderLobbyParams {
  readonly config: RuleConfig;
  readonly prefs: UiPreferences;
  readonly profile: PlayerProfile;
  readonly isCloudAccount: boolean;
  readonly cloudProviderLabel: string | null;
  readonly savedMatchCount: number;
  readonly roomState: RoomState | null;
  readonly connectingRoomCode: string | null;
  readonly connectingStatusText?: string | null;
  readonly connectingHintText?: string | null;
  readonly connectedPeerCount: number;
  readonly mySeat: SeatIndex | null;
  readonly isRoomFull: boolean;
  readonly eligibleTakeoverSeats: readonly SeatSlotState[];
  readonly onPlayerNameChange: (name: string) => void;
  readonly onTogglePaired: (paired: boolean) => void;
  readonly onToggleRanked: (ranked: boolean) => void;
  readonly onOpenSettings: () => void;
  readonly onOpenStatsModal: () => void;
  readonly onOpenCloudAuth: () => void;
  readonly onOpenProfileModal: () => void;
  readonly onStartSoloGame: () => void;
  readonly onCreateRoom: () => void;
  readonly onJoinRoom: (roomCode: string) => void;
  readonly onRetryJoinRoom?: () => void;
  readonly onLeaveRoom: () => void;
  readonly onCopyRoomLink: () => void;
  readonly onToggleReady: (ready: boolean) => void;
  readonly onChangeSeat: (targetSeat: SeatIndex) => void;
  readonly onRequestTakeover: (seat: SeatIndex) => void;
  readonly onCompleteTakeover: (
    requestId: string,
    creditMode: TakeoverCreditMode,
  ) => void;
}

function buildRulesSummaryItems(
  config: RuleConfig,
  prefs: UiPreferences,
  effectiveRanked: boolean,
): string[] {
  const c = config.okey101;
  const isPaired = c.paired;
  const fmtPen = (v: number) =>
    !c.penaltiesEnabled || v <= 0 ? 'Kapalı' : `+${v}`;
  const meldMult = c.discardTenFoldPenaltyEnabled
    ? c.discardPickupMeldMultiplier
    : 0;
  const pairMult = c.discardTenFoldPenaltyEnabled
    ? c.discardPickupPairMultiplier
    : 0;
  const pickupSummary =
    meldMult <= 0 && pairMult <= 0
      ? 'Kapalı'
      : `Seri ${meldMult > 0 ? `×${meldMult}` : 'Kapalı'}, Çift ${pairMult > 0 ? `×${pairMult}` : 'Kapalı'}`;
  return [
    `Maç türü: ${effectiveRanked ? 'Kapışma (Sıralamaya dahil)' : 'Isınma (Sıralamasız)'}`,
    `El sayısı: ${c.totalHands} el (${isPaired ? 'Eşli' : 'Eşsiz'})`,
    `Açış barajı: ${c.minOpenPoints} puan / ${c.minOpenPairs} çift · Katlamalı: ${c.katlamali ? 'Açık' : 'Kapalı'}`,
    `12-13-1 serisi: ${c.allowWrap12131 ? 'Açık' : 'Kapalı'} · Çift işleme: ${c.pairLayoffEnabled ? 'Açık' : 'Kapalı'}`,
    `Cezalar: İşlek ${fmtPen(c.discardIslekPenalty)}, Okey atma ${fmtPen(c.discardOkeyPenalty)}, Okey çaldırma ${fmtPen(c.okeyStolenPenalty)} · Yandan taş: ${pickupSummary}`,
    `Taş işareti: ${prefs.labelMode === 'letters' ? 'Harf (A/B/C/D)' : 'Sembol (▲/●/■/★)'}`,
  ];
}

function teamLabelForSeat(seat: SeatIndex, paired: boolean): string {
  if (!paired) return '';
  return seat === 0 || seat === 2 ? 'Takım 1' : 'Takım 2';
}

function renderModeSwitch(
  effectiveRanked: boolean,
  disabled: boolean,
  onToggleRanked: (ranked: boolean) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'mode-switch';

  const kapismaBtn = document.createElement('button');
  kapismaBtn.type = 'button';
  kapismaBtn.className = `btn btn--sm${effectiveRanked ? ' btn--primary' : ''}`;
  kapismaBtn.textContent = 'Kapışma (Sıralamalı)';
  kapismaBtn.disabled = disabled;
  kapismaBtn.addEventListener('click', () => onToggleRanked(true));

  const isinmaBtn = document.createElement('button');
  isinmaBtn.type = 'button';
  isinmaBtn.className = `btn btn--sm${!effectiveRanked ? ' btn--primary' : ''}`;
  isinmaBtn.textContent = 'Isınma (Sıralamasız)';
  isinmaBtn.disabled = disabled;
  isinmaBtn.addEventListener('click', () => onToggleRanked(false));

  wrap.appendChild(kapismaBtn);
  wrap.appendChild(isinmaBtn);
  return wrap;
}

export function renderLobbyView(params: RenderLobbyParams): HTMLDivElement {
  const {
    config,
    prefs,
    profile,
    isCloudAccount,
    cloudProviderLabel,
    savedMatchCount,
    roomState,
    connectingRoomCode,
    connectingStatusText,
    connectingHintText,
    connectedPeerCount,
    mySeat,
    isRoomFull,
    eligibleTakeoverSeats,
    onPlayerNameChange,
    onTogglePaired,
    onToggleRanked,
    onOpenSettings,
    onOpenStatsModal,
    onOpenCloudAuth,
    onOpenProfileModal,
    onStartSoloGame,
    onCreateRoom,
    onJoinRoom,
    onRetryJoinRoom,
    onLeaveRoom,
    onCopyRoomLink,
    onToggleReady,
    onChangeSeat,
    onRequestTakeover,
    onCompleteTakeover,
  } = params;

  const wrap = document.createElement('div');
  wrap.className = 'lobby-screen';

  const panel = document.createElement('div');
  panel.className = 'lobby-card';

  // --- 1) ODAYA BAĞLANILIYOR DURUMU ---
  if (connectingRoomCode && !roomState) {
    const safeRoomCode = escapeHtml(connectingRoomCode);
    const statusLine =
      connectingStatusText !== undefined && connectingStatusText !== null
        ? escapeHtml(connectingStatusText)
        : `Oda ${safeRoomCode} aranıyor. Odadaki cihazlara doğrudan bağlanılıyor…`;
    panel.innerHTML = `
      <div class="lobby-head">
        <div>
          <h1 class="lobby-title">colokey101 · Oda ${safeRoomCode}</h1>
          <div class="lobby-sub">Eşler arası bağlantı kuruluyor…</div>
        </div>
      </div>
      <div class="lobby-box">
        <div class="lobby-box__title">Bağlantı Durumu</div>
        <div class="lobby-connecting-msg">${statusLine}</div>
        ${
          connectingHintText
            ? `<div class="lobby-connecting-hint">${escapeHtml(connectingHintText)}</div>`
            : ''
        }
      </div>
    `;
    const actions = document.createElement('div');
    actions.className = 'lobby-actions';
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn';
    leaveBtn.textContent = 'Vazgeç';
    leaveBtn.addEventListener('click', onLeaveRoom);
    actions.appendChild(leaveBtn);

    if (onRetryJoinRoom) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = connectingHintText ? 'btn btn--primary' : 'btn';
      retryBtn.textContent = 'Tekrar Dene';
      retryBtn.addEventListener('click', onRetryJoinRoom);
      actions.appendChild(retryBtn);
    }

    panel.appendChild(actions);
    wrap.appendChild(panel);
    return wrap;
  }

  // --- 2) DEVAM EDEN ODAYA YENİ GELEN (MASA DOLU veya KOLTUK DEVRALMA) ---
  if (
    roomState &&
    (roomState.phase === 'playing' || roomState.phase === 'paused') &&
    mySeat === null
  ) {
    const myApprovedReq = roomState.takeoverRequests.find(
      (r) =>
        r.candidatePlayerId === profile.playerId &&
        r.status === 'awaiting_credit_choice',
    );
    const myPendingReq = roomState.takeoverRequests.find(
      (r) =>
        r.candidatePlayerId === profile.playerId && r.status === 'voting',
    );

    const head = document.createElement('div');
    head.className = 'lobby-head';
    head.innerHTML = `
      <div>
        <h1 class="lobby-title">colokey101 · Oda ${escapeHtml(roomState.roomCode)}</h1>
        <div class="lobby-sub">Oyun devam ediyor · Bağlı cihaz: ${connectedPeerCount + 1}</div>
      </div>
    `;
    panel.appendChild(head);

    const box = document.createElement('div');
    box.className = 'lobby-box';

    if (myApprovedReq) {
      const targetSeat = roomState.seats[myApprovedReq.seat];
      const currentScore = roomState.match?.scores[myApprovedReq.seat] ?? 0;
      const isPaired = roomState.config.okey101.paired;
      let pairInfo = '';
      if (isPaired) {
        const pairTuple = TEAM_SEAT_PAIRS.find(
          ([a, b]) => a === myApprovedReq.seat || b === myApprovedReq.seat,
        );
        if (pairTuple) {
          const partnerIdx =
            pairTuple[0] === myApprovedReq.seat ? pairTuple[1] : pairTuple[0];
          const partnerName = roomState.seats[partnerIdx].creditedDisplayName;
          const teamScore =
            (roomState.match?.scores[pairTuple[0]] ?? 0) +
            (roomState.match?.scores[pairTuple[1]] ?? 0);
          pairInfo = ` · Eşli takım (${escapeHtml(partnerName)} ile toplam: ${teamScore})`;
        }
      }

      box.innerHTML = `
        <div class="lobby-box__title">Çoğunluk Onayı Verildi — Puan Seçimi</div>
        <div class="takeover-score-banner">
          <strong>${myApprovedReq.seat + 1}. Koltuk (${escapeHtml(targetSeat.creditedDisplayName)})</strong>
          <span>Güncel puan: <strong>${currentScore}</strong>${pairInfo}</span>
        </div>
        <div class="takeover-note">Bu seçim oturduktan sonra değiştirilemez:</div>
      `;

      const choices = document.createElement('div');
      choices.className = 'takeover-choices';

      const takeBtn = document.createElement('button');
      takeBtn.type = 'button';
      takeBtn.className = 'btn btn--primary takeover-choice-btn';
      takeBtn.innerHTML = `
        <strong>(a) Puanı Devral</strong>
        <small>Maçın tüm sonucu sana yazılır, ayrılana hiçbir şey yazılmaz.</small>
      `;
      takeBtn.addEventListener('click', () =>
        onCompleteTakeover(myApprovedReq.requestId, 'take_score'),
      );

      const keepBtn = document.createElement('button');
      keepBtn.type = 'button';
      keepBtn.className = 'btn takeover-choice-btn';
      keepBtn.innerHTML = `
        <strong>(b) Devralma (Yalnızca Oyna)</strong>
        <small>Yalnızca oynarsın, maçın tüm sonucu ayrılan oyuncuya yazılır.</small>
      `;
      keepBtn.addEventListener('click', () =>
        onCompleteTakeover(myApprovedReq.requestId, 'keep_original'),
      );

      choices.appendChild(takeBtn);
      choices.appendChild(keepBtn);
      box.appendChild(choices);
    } else if (isRoomFull) {
      box.innerHTML = `
        <div class="lobby-box__title">Masa Dolu</div>
        <div class="takeover-note">
          Masa dolu — şu an devralınabilecek boş, kopuk veya bot koltuk bulunmuyor.
        </div>
      `;
    } else {
      box.innerHTML = `
        <div class="lobby-box__title">Koltuk Devralma (Çoğunluk Onayı Gerekir)</div>
      `;
      const list = document.createElement('div');
      list.className = 'lobby-seats';

      for (const s of eligibleTakeoverSeats) {
        const score = roomState.match?.scores[s.seat] ?? 0;
        const row = document.createElement('div');
        row.className = 'lobby-seat-row';
        const kindText = s.startedAsBot
          ? 'Bot koltuğu (istatistik dışı)'
          : s.controller === 'temp_bot'
            ? 'Geçici bot'
            : 'Kopan oyuncu';
        row.innerHTML = `
          <span>${s.seat + 1}. Koltuk · ${kindText}</span>
          <strong>${escapeHtml(s.activeDisplayName)} (${score} puan)</strong>
        `;

        const reqBtn = document.createElement('button');
        reqBtn.type = 'button';
        reqBtn.className = 'btn btn--sm btn--primary';
        if (myPendingReq && myPendingReq.seat === s.seat) {
          reqBtn.textContent = 'Onay bekleniyor…';
          reqBtn.disabled = true;
        } else {
          reqBtn.textContent = 'Koltuk İste';
          reqBtn.disabled = Boolean(myPendingReq);
          reqBtn.addEventListener('click', () => onRequestTakeover(s.seat));
        }
        row.appendChild(reqBtn);
        list.appendChild(row);
      }
      box.appendChild(list);
    }

    panel.appendChild(box);

    const actions = document.createElement('div');
    actions.className = 'lobby-actions';
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn';
    leaveBtn.textContent = 'Lobiye Dön';
    leaveBtn.addEventListener('click', onLeaveRoom);
    actions.appendChild(leaveBtn);
    panel.appendChild(actions);

    wrap.appendChild(panel);
    return wrap;
  }

  // --- 3) ÇOK OYUNCULU ODA LOBİSİ ---
  if (roomState && roomState.phase === 'lobby') {
    const activeConfig = roomState.config;
    const uniformProvider = getRoomUniformCloudProvider(roomState);
    const canBeRanked = isCloudAccount && uniformProvider !== null;
    const effectiveRanked = canBeRanked && activeConfig.okey101.ranked;
    const isPaired = activeConfig.okey101.paired;
    const isCreator = roomState.creatorPlayerId === profile.playerId;
    const mySlot = mySeat !== null ? roomState.seats[mySeat] : null;

    const head = document.createElement('div');
    head.className = 'lobby-head';
    head.innerHTML = `
      <div>
        <h1 class="lobby-title">colokey101 · Oda ${escapeHtml(roomState.roomCode)}</h1>
        <div class="lobby-sub">
          Bağlı cihaz: ${connectedPeerCount + 1} · Herkes "Hazır" deyince oyun başlar, boş koltuklara botlar oturur
        </div>
      </div>
      <div class="lobby-head__right">
        <span class="rule-badge ${effectiveRanked ? 'rule-badge--std' : 'rule-badge--unranked'}">
          ${
            !isCloudAccount
              ? 'P2P · Sıralamasız'
              : !canBeRanked
                ? 'Karışık Oda · Sıralamasız'
                : effectiveRanked
                  ? 'Kapışma'
                  : 'Isınma'
          }
        </span>
      </div>
    `;
    panel.appendChild(head);

    const linkBar = document.createElement('div');
    linkBar.className = 'room-link-bar';
    linkBar.innerHTML = `
      <span class="room-link-bar__code">Oda Kodu: <strong>${escapeHtml(roomState.roomCode)}</strong></span>
    `;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn--sm btn--primary';
    copyBtn.textContent = 'Oda Linkini Kopyala';
    copyBtn.addEventListener('click', onCopyRoomLink);
    linkBar.appendChild(copyBtn);
    panel.appendChild(linkBar);

    const bodyGrid = document.createElement('div');
    bodyGrid.className = 'lobby-body-grid';

    // Sol: 4 Koltuk
    const seatsBox = document.createElement('div');
    seatsBox.className = 'lobby-box';
    seatsBox.innerHTML = `<div class="lobby-box__title">Masa Koltukları</div>`;

    const seatsList = document.createElement('div');
    seatsList.className = 'lobby-seats';

    for (const s of roomState.seats) {
      const row = document.createElement('div');
      row.className = 'lobby-seat-row';
      const team = teamLabelForSeat(s.seat, isPaired);
      const isMe = s.activePlayerId === profile.playerId;

      if (s.controller === 'human') {
        const displayLabel = formatRoomSeatDisplayName(s, roomState.seats);
        row.innerHTML = `
          <span>${s.seat + 1}. Koltuk${team ? ` · ${team}` : ''}</span>
          <strong>${escapeHtml(displayLabel)}${isMe ? ' (Sen)' : ''}</strong>
          <span class="ready-pill ${s.ready ? 'ready-pill--ready' : ''}">
            ${s.ready ? '✓ Hazır' : '… Bekliyor'}
          </span>
        `;
      } else {
        row.innerHTML = `
          <span>${s.seat + 1}. Koltuk${team ? ` · ${team}` : ''}</span>
          <small>Boş (<span class="bot-tag">BOT</span>)</small>
        `;
        if (mySeat !== null) {
          const sitBtn = document.createElement('button');
          sitBtn.type = 'button';
          sitBtn.className = 'btn btn--sm';
          sitBtn.textContent = 'Otur';
          sitBtn.addEventListener('click', () => onChangeSeat(s.seat));
          row.appendChild(sitBtn);
        }
      }
      seatsList.appendChild(row);
    }
    seatsBox.appendChild(seatsList);

    const pairToggle = document.createElement('label');
    pairToggle.className = 'settings-field settings-field--toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = isPaired;
    cb.disabled = !isCreator;
    cb.addEventListener('change', () => onTogglePaired(cb.checked));
    const sp = document.createElement('span');
    sp.textContent = isCreator
      ? 'Eşli 101 (1-3 vs 2-4)'
      : 'Eşli 101 (Yalnızca odayı kuran değiştirebilir)';
    pairToggle.appendChild(cb);
    pairToggle.appendChild(sp);
    seatsBox.appendChild(pairToggle);

    // Sağ: Kurallar Özeti + (yalnızca ortak bulut odasında) Kapışma/Isınma seçimi
    const summaryBox = document.createElement('div');
    summaryBox.className = 'lobby-box';
    summaryBox.innerHTML = `<div class="lobby-box__title">Aktif Masa Ayarları</div>`;
    if (canBeRanked) {
      summaryBox.appendChild(
        renderModeSwitch(effectiveRanked, !isCreator, onToggleRanked),
      );
    } else if (isCloudAccount) {
      const note = document.createElement('div');
      note.className = 'takeover-note';
      note.textContent =
        'Odada P2P veya farklı sağlayıcıdan oyuncu var — bu maç sıralamasız (Isınma) oynanır.';
      summaryBox.appendChild(note);
    }
    const summaryList = document.createElement('ul');
    summaryList.className = 'lobby-summary-list';
    summaryList.innerHTML = buildRulesSummaryItems(
      activeConfig,
      prefs,
      effectiveRanked,
    )
      .map((t) => `<li>${escapeHtml(t)}</li>`)
      .join('');
    summaryBox.appendChild(summaryList);

    bodyGrid.appendChild(seatsBox);
    bodyGrid.appendChild(summaryBox);
    panel.appendChild(bodyGrid);

    const actions = document.createElement('div');
    actions.className = 'lobby-actions';

    const leftBtns = document.createElement('div');
    leftBtns.className = 'lobby-actions__group';

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn';
    leaveBtn.textContent = 'Odadan Ayrıl';
    leaveBtn.addEventListener('click', onLeaveRoom);

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'btn';
    settingsBtn.textContent = isCreator ? 'Ayarlar' : 'Ayarlar (Salt Okunur)';
    settingsBtn.addEventListener('click', onOpenSettings);

    leftBtns.appendChild(leaveBtn);
    leftBtns.appendChild(settingsBtn);

    const readyBtn = document.createElement('button');
    readyBtn.type = 'button';
    readyBtn.className = `btn ${mySlot?.ready ? '' : 'btn--primary'} lobby-start-btn`;
    readyBtn.textContent = mySlot?.ready ? 'Hazır İptal' : 'Hazır';
    readyBtn.disabled = !mySlot;
    readyBtn.addEventListener('click', () => {
      if (mySlot) onToggleReady(!mySlot.ready);
    });

    actions.appendChild(leftBtns);
    actions.appendChild(readyBtn);
    panel.appendChild(actions);

    wrap.appendChild(panel);
    return wrap;
  }

  // --- 4) ANA LOBİ (TEK CİHAZ + ODA KUR / ODAYA KATIL) ---
  const effectiveRanked = isCloudAccount && config.okey101.ranked;
  const isPaired = config.okey101.paired;

  const head = document.createElement('div');
  head.className = 'lobby-head';
  head.innerHTML = `
    <div>
      <h1 class="lobby-title">colokey101</h1>
      <div class="lobby-sub">${
        isCloudAccount
          ? `21/22 taş · ${config.okey101.totalHands} el · ${escapeHtml(cloudProviderLabel ?? 'Bulut')} · Kayıtlı maç: ${savedMatchCount}`
          : `21/22 taş · ${config.okey101.totalHands} el · P2P serbest oyun`
      }</div>
    </div>
    <div class="lobby-head__right">
      <span class="rule-badge ${effectiveRanked ? 'rule-badge--std' : 'rule-badge--unranked'}">
        ${!isCloudAccount ? 'P2P' : effectiveRanked ? 'Kapışma' : 'Isınma'}
      </span>
    </div>
  `;

  const headRight = head.querySelector('.lobby-head__right');

  if (isCloudAccount) {
    const statsBtn = document.createElement('button');
    statsBtn.type = 'button';
    statsBtn.className = 'btn btn--sm btn--primary';
    statsBtn.textContent = 'Sıralama';
    statsBtn.addEventListener('click', onOpenStatsModal);
    headRight?.appendChild(statsBtn);
  } else {
    const cloudBtn = document.createElement('button');
    cloudBtn.type = 'button';
    cloudBtn.className = 'btn btn--sm btn--primary';
    cloudBtn.textContent = 'Buluta Bağlan';
    cloudBtn.addEventListener('click', onOpenCloudAuth);
    headRight?.appendChild(cloudBtn);
  }

  const profileBtn = document.createElement('button');
  profileBtn.type = 'button';
  profileBtn.className = 'btn btn--sm';
  profileBtn.textContent = 'Profil';
  profileBtn.addEventListener('click', onOpenProfileModal);
  headRight?.appendChild(profileBtn);
  panel.appendChild(head);

  const bodyGrid = document.createElement('div');
  bodyGrid.className = 'lobby-body-grid';

  // Sol: Oyuncu adı & Koltuklar
  const seatsBox = document.createElement('div');
  seatsBox.className = 'lobby-box';
  seatsBox.innerHTML = `<div class="lobby-box__title">Oyuncu ve Masa</div>`;

  const nameRow = document.createElement('label');
  nameRow.className = 'lobby-name-row';
  nameRow.innerHTML = `<span>${isCloudAccount ? 'Hesap' : 'Adınız'}</span>`;
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'settings-text-input';
  nameInput.maxLength = 18;
  nameInput.value = profile.displayName;
  nameInput.disabled = isCloudAccount;
  if (!isCloudAccount) {
    nameInput.addEventListener('change', () => {
      const clean = nameInput.value.trim() || 'Sen';
      onPlayerNameChange(clean);
    });
  }
  nameRow.appendChild(nameInput);
  seatsBox.appendChild(nameRow);

  const seatsList = document.createElement('div');
  seatsList.className = 'lobby-seats';
  const seatEntries = [
    {
      label: 'Alt (Sen)',
      name: profile.displayName,
      isBot: false,
      team: isPaired ? 'Takım A' : '',
    },
    {
      label: 'Sağ',
      name: '',
      isBot: true,
      team: isPaired ? 'Takım B' : '',
    },
    {
      label: 'Karşı',
      name: '',
      isBot: true,
      team: isPaired ? 'Takım A (Eşin)' : '',
    },
    {
      label: 'Sol',
      name: '',
      isBot: true,
      team: isPaired ? 'Takım B' : '',
    },
  ];
  for (const s of seatEntries) {
    const row = document.createElement('div');
    row.className = 'lobby-seat-row';
    row.innerHTML = `
      <span>${s.label}</span>
      <strong>${s.isBot ? '<span class="bot-tag">BOT</span>' : escapeHtml(s.name)}</strong>
      ${s.team ? `<small>${s.team}</small>` : ''}
    `;
    seatsList.appendChild(row);
  }
  seatsBox.appendChild(seatsList);

  const pairToggle = document.createElement('label');
  pairToggle.className = 'settings-field settings-field--toggle';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = isPaired;
  cb.addEventListener('change', () => onTogglePaired(cb.checked));
  const sp = document.createElement('span');
  sp.textContent = 'Eşli 101 (Sen + Karşı vs Sağ + Sol)';
  pairToggle.appendChild(cb);
  pairToggle.appendChild(sp);
  seatsBox.appendChild(pairToggle);

  // Sağ: (Bulutta Kapışma/Isınma) + Kurallar Özeti + Oda Katılımı
  const summaryBox = document.createElement('div');
  summaryBox.className = 'lobby-box';
  summaryBox.innerHTML = `<div class="lobby-box__title">${
    isCloudAccount ? 'Maç Modu ve Ayarlar' : 'Masa Ayarları'
  }</div>`;
  if (isCloudAccount) {
    summaryBox.appendChild(
      renderModeSwitch(effectiveRanked, false, onToggleRanked),
    );
  }

  const summaryList = document.createElement('ul');
  summaryList.className = 'lobby-summary-list';
  summaryList.innerHTML = buildRulesSummaryItems(config, prefs, effectiveRanked)
    .map((t) => `<li>${escapeHtml(t)}</li>`)
    .join('');
  summaryBox.appendChild(summaryList);

  const joinRow = document.createElement('div');
  joinRow.className = 'lobby-join-row';
  const codeInput = document.createElement('input');
  codeInput.type = 'text';
  codeInput.className = 'settings-text-input lobby-code-input';
  codeInput.placeholder = 'Oda kodu (ör. K7M9P2)';
  codeInput.maxLength = 12;
  const joinBtn = document.createElement('button');
  joinBtn.type = 'button';
  joinBtn.className = 'btn';
  joinBtn.textContent = 'Odaya Katıl';
  joinBtn.addEventListener('click', () => {
    const clean = normalizeRoomCode(codeInput.value);
    if (clean.length >= 4) {
      onJoinRoom(clean);
    }
  });
  joinRow.appendChild(codeInput);
  joinRow.appendChild(joinBtn);
  summaryBox.appendChild(joinRow);

  bodyGrid.appendChild(seatsBox);
  bodyGrid.appendChild(summaryBox);
  panel.appendChild(bodyGrid);

  // Alt düğmeler
  const actions = document.createElement('div');
  actions.className = 'lobby-actions';

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'btn';
  settingsBtn.textContent = 'Ayarlar';
  settingsBtn.addEventListener('click', onOpenSettings);

  const rightBtns = document.createElement('div');
  rightBtns.className = 'lobby-actions__group';

  const createRoomBtn = document.createElement('button');
  createRoomBtn.type = 'button';
  createRoomBtn.className = 'btn';
  createRoomBtn.textContent = 'Oda Kur (Çok Oyunculu)';
  createRoomBtn.addEventListener('click', onCreateRoom);

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'btn btn--primary lobby-start-btn';
  startBtn.textContent = 'Tek Başına Oyna';
  startBtn.addEventListener('click', onStartSoloGame);

  rightBtns.appendChild(createRoomBtn);
  rightBtns.appendChild(startBtn);

  actions.appendChild(settingsBtn);
  actions.appendChild(rightBtns);
  panel.appendChild(actions);

  wrap.appendChild(panel);
  return wrap;
}
