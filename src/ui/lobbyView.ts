import {
  GameMode,
  RuleConfig,
  isStandardRuleConfig,
} from '../config/ruleConfig';
import { UiPreferences } from './settingsStore';

export interface RenderLobbyParams {
  readonly config: RuleConfig;
  readonly prefs: UiPreferences;
  readonly onModeSelect: (mode: GameMode) => void;
  readonly onPlayerNameChange: (name: string) => void;
  readonly onTogglePaired: (paired: boolean) => void;
  readonly onOpenSettings: () => void;
  readonly onStartGame: () => void;
}

export function renderLobbyView(params: RenderLobbyParams): HTMLDivElement {
  const {
    config,
    prefs,
    onModeSelect,
    onPlayerNameChange,
    onTogglePaired,
    onOpenSettings,
    onStartGame,
  } = params;

  const wrap = document.createElement('div');
  wrap.className = 'lobby-screen';

  const isStd = isStandardRuleConfig(config);
  const is101 = config.mode === 'okey-101';
  const isPaired = is101 && config.okey101.paired;

  const panel = document.createElement('div');
  panel.className = 'lobby-card';

  // Başlık
  const head = document.createElement('div');
  head.className = 'lobby-head';
  head.innerHTML = `
    <div>
      <h1 class="lobby-title">101 Okey &amp; Düz Okey</h1>
      <div class="lobby-sub">Tek cihazda 1 insan + 3 bot</div>
    </div>
    <span class="rule-badge ${isStd ? 'rule-badge--std' : 'rule-badge--unranked'}">
      ${isStd ? 'Standart' : '▲ Sıralama dışı'}
    </span>
  `;
  panel.appendChild(head);

  // Mod seçimi
  const modeRow = document.createElement('div');
  modeRow.className = 'lobby-mode-row';

  const btn101 = document.createElement('button');
  btn101.type = 'button';
  btn101.className = `lobby-mode-btn${is101 ? ' lobby-mode-btn--active' : ''}`;
  btn101.innerHTML = `<strong>101 Okey</strong><span>21/22 taş · Katlamalı · ${config.okey101.totalHands} el</span>`;
  btn101.addEventListener('click', () => onModeSelect('okey-101'));

  const btnDuz = document.createElement('button');
  btnDuz.type = 'button';
  btnDuz.className = `lobby-mode-btn${!is101 ? ' lobby-mode-btn--active' : ''}`;
  btnDuz.innerHTML = `<strong>Düz Okey</strong><span>14/15 taş · ${config.duzOkey.startingScore} puandan düşüş</span>`;
  btnDuz.addEventListener('click', () => onModeSelect('duz-okey'));

  modeRow.appendChild(btn101);
  modeRow.appendChild(btnDuz);
  panel.appendChild(modeRow);

  // İki sütun: Oyuncular + Masa Kuralları Özeti (Madde 24: lobide herkese görünür)
  const bodyGrid = document.createElement('div');
  bodyGrid.className = 'lobby-body-grid';

  // Sol: Oyuncu adı & Koltuklar
  const seatsBox = document.createElement('div');
  seatsBox.className = 'lobby-box';
  seatsBox.innerHTML = `<div class="lobby-box__title">Masa Koltukları</div>`;

  const nameRow = document.createElement('label');
  nameRow.className = 'lobby-name-row';
  nameRow.innerHTML = `<span>Adınız</span>`;
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'settings-text-input';
  nameInput.maxLength = 18;
  nameInput.value = prefs.playerName;
  nameInput.addEventListener('change', () => {
    const clean = nameInput.value.trim() || 'Sen';
    onPlayerNameChange(clean);
  });
  nameRow.appendChild(nameInput);
  seatsBox.appendChild(nameRow);

  const seatsList = document.createElement('div');
  seatsList.className = 'lobby-seats';
  const seatEntries = [
    { label: 'Alt (Sen)', name: prefs.playerName, team: isPaired ? 'Takım A' : '' },
    { label: 'Sağ', name: 'Bot 1', team: isPaired ? 'Takım B' : '' },
    { label: 'Karşı', name: 'Bot 2', team: isPaired ? 'Takım A (Eşin)' : '' },
    { label: 'Sol', name: 'Bot 3', team: isPaired ? 'Takım B' : '' },
  ];
  for (const s of seatEntries) {
    const row = document.createElement('div');
    row.className = 'lobby-seat-row';
    row.innerHTML = `
      <span>${s.label}</span>
      <strong>${s.name}</strong>
      ${s.team ? `<small>${s.team}</small>` : ''}
    `;
    seatsList.appendChild(row);
  }
  seatsBox.appendChild(seatsList);

  if (is101) {
    const pairToggle = document.createElement('label');
    pairToggle.className = 'settings-field settings-field--toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = isPaired;
    cb.addEventListener('change', () => onTogglePaired(cb.checked));
    const sp = document.createElement('span');
    sp.textContent = 'Eşli 101 (Sen + Bot 2 vs Bot 1 + Bot 3)';
    pairToggle.appendChild(cb);
    pairToggle.appendChild(sp);
    seatsBox.appendChild(pairToggle);
  }

  // Sağ: Kurallar Özeti
  const summaryBox = document.createElement('div');
  summaryBox.className = 'lobby-box';
  summaryBox.innerHTML = `<div class="lobby-box__title">Aktif Masa Ayarları</div>`;

  const summaryList = document.createElement('ul');
  summaryList.className = 'lobby-summary-list';
  const fmtPen = (v: number) =>
    !config.okey101.penaltiesEnabled || v <= 0 ? 'Kapalı' : `+${v}`;
  const items: string[] = is101
    ? [
        `El sayısı: ${config.okey101.totalHands} el (${isPaired ? 'Eşli' : 'Eşsiz'})`,
        `Açış barajı: ${config.okey101.minOpenPoints} puan / ${config.okey101.minOpenPairs} çift · Katlamalı: ${config.okey101.katlamali ? 'Açık' : 'Kapalı'}`,
        `12-13-1 serisi: ${config.okey101.allowWrap12131 ? 'Açık' : 'Kapalı'} · Çift işleme: ${config.okey101.pairLayoffEnabled ? 'Açık' : 'Kapalı'}`,
        `Cezalar: İşlek ${fmtPen(config.okey101.discardIslekPenalty)}, Okey atma ${fmtPen(config.okey101.discardOkeyPenalty)}, Okey çaldırma ${fmtPen(config.okey101.okeyStolenPenalty)}`,
        `Taş işareti: ${prefs.labelMode === 'letters' ? 'Harf (A/B/C/D)' : 'Sembol (▲/●/■/★)'}`,
      ]
    : [
        `Başlangıç puanı: ${config.duzOkey.startingScore}`,
        `Bitiş düşüşü: Normal -${config.duzOkey.normalWinPenalty}, Okey -${config.duzOkey.okeyWinPenalty}, Çift -${config.duzOkey.pairsWinPenalty}, İkisi -${config.duzOkey.okeyAndPairsWinPenalty}`,
        `Gösterge gösterme: ${config.duzOkey.indicatorShowEnabled ? `Açık (-${config.duzOkey.indicatorShowPenalty})` : 'Kapalı'}`,
        `12-13-1 serisi: ${config.duzOkey.allowWrap12131 ? 'Açık' : 'Kapalı'}`,
        `Taş işareti: ${prefs.labelMode === 'letters' ? 'Harf (A/B/C/D)' : 'Sembol (▲/●/■/★)'}`,
      ];
  summaryList.innerHTML = items.map((t) => `<li>${t}</li>`).join('');
  summaryBox.appendChild(summaryList);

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

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.className = 'btn btn--primary lobby-start-btn';
  startBtn.textContent = 'Oyunu Başlat';
  startBtn.addEventListener('click', onStartGame);

  actions.appendChild(settingsBtn);
  actions.appendChild(startBtn);
  panel.appendChild(actions);

  wrap.appendChild(panel);
  return wrap;
}
