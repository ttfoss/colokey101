import {
  Okey101RuleConfig,
  PENALTY_MAX,
  PENALTY_STEP,
  RuleConfig,
  createStandardRuleConfig,
  parseRuleConfig,
  serializeRuleConfig,
} from '../config/ruleConfig';
import {
  SavedRulePreset,
  UiPreferences,
  deleteRulePreset,
  loadSavedPresets,
  saveRulePreset,
} from './settingsStore';
import { escapeHtml } from './html';

export interface RenderSettingsModalParams {
  readonly config: RuleConfig;
  readonly prefs: UiPreferences;
  readonly locked: boolean;
  readonly advancedOpen: boolean;
  readonly onToggleAdvanced: () => void;
  readonly onConfigChange: (next: RuleConfig) => void;
  readonly onPrefsChange: (next: UiPreferences) => void;
  readonly onClose: () => void;
  readonly onNotify: (msg: string) => void;
}

/**
 * Madde 24 Ayar Ekranı:
 * - Temel 12 çarpan/puan ayarı 4x3 düzenli ızgarada gösterilir.
 * - Altında ortalı "Gelişmiş Ayarlar" düğmesi açıldığında aynı 12'lik alanı kaplar.
 * - Oyun başlayınca kurallar kilitlenir (yalnızca harf/sembol ve ses değişebilir).
 */
export function renderSettingsModal(
  params: RenderSettingsModalParams,
): HTMLDivElement {
  const {
    config,
    prefs,
    locked,
    advancedOpen,
    onToggleAdvanced,
    onConfigChange,
    onPrefsChange,
    onClose,
    onNotify,
  } = params;

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) onClose();
  });

  const card = document.createElement('div');
  card.className = 'modal-card modal-card--settings';

  const isRanked = config.okey101.ranked;

  const head = document.createElement('div');
  head.className = 'modal-card__head';
  head.innerHTML = `
    <div class="settings-head-left">
      <h2 class="modal-card__title">Ayarlar</h2>
      <span class="rule-badge ${isRanked ? 'rule-badge--std' : 'rule-badge--unranked'}">
        ${isRanked ? 'Kapışma (Sıralamalı)' : 'Isınma (Sıralamasız)'}
      </span>
      ${locked ? '<span class="rule-badge rule-badge--locked">🔒 Oyun başladı — kurallar kilitli</span>' : ''}
    </div>
  `;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn';
  closeBtn.textContent = 'Kapat';
  closeBtn.addEventListener('click', onClose);
  head.appendChild(closeBtn);
  card.appendChild(head);

  // --- Görünüm & Ses (oyun sırasında da değiştirilebilir) ---
  const prefBox = document.createElement('div');
  prefBox.className = 'settings-section';
  prefBox.innerHTML = `<div class="settings-section__title">Görünüm ve Ses</div>`;

  const prefRow = document.createElement('div');
  prefRow.className = 'settings-pref-row';

  const labelBtn = document.createElement('button');
  labelBtn.type = 'button';
  labelBtn.className = 'btn';
  labelBtn.textContent =
    prefs.labelMode === 'letters'
      ? 'Taş işareti: Harf (A / B / C / D)'
      : 'Taş işareti: Sembol (▲ / ● / ■ / ★)';
  labelBtn.addEventListener('click', () => {
    onPrefsChange({
      ...prefs,
      labelMode: prefs.labelMode === 'letters' ? 'symbols' : 'letters',
    });
  });

  const soundBtn = document.createElement('button');
  soundBtn.type = 'button';
  soundBtn.className = 'btn';
  soundBtn.textContent = prefs.soundEnabled
    ? 'Sıra sesi: Açık'
    : 'Sıra sesi: Kapalı';
  soundBtn.addEventListener('click', () => {
    onPrefsChange({
      ...prefs,
      soundEnabled: !prefs.soundEnabled,
    });
  });

  prefRow.appendChild(labelBtn);
  prefRow.appendChild(soundBtn);
  prefBox.appendChild(prefRow);
  card.appendChild(prefBox);

  // --- Kural & Puan Alanları (4x3 = 12 Temel Ayar + Aynı Alanda Gelişmiş Ayarlar) ---
  const rulesBox = document.createElement('div');
  rulesBox.className = 'settings-section settings-section--rules';

  const sectionTitle = document.createElement('div');
  sectionTitle.className = 'settings-section__title';
  sectionTitle.textContent = advancedOpen
    ? 'Gelişmiş Ayarlar'
    : '101 Okey Puan ve Ceza Çarpanları';
  rulesBox.appendChild(sectionTitle);

  const primaryArea = document.createElement('div');
  primaryArea.className = 'settings-primary-area';

  const grid = document.createElement('div');
  grid.className = `settings-grid settings-grid--4x3${advancedOpen ? ' is-masked' : ''}`;

  const createStepperField = (
    labelText: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (v: number) => void,
    formatValue: (v: number) => string = (v) => String(v),
  ): HTMLDivElement => {
    const box = document.createElement('div');
    box.className = 'settings-field settings-field--stepper';
    const lbl = document.createElement('span');
    lbl.textContent = labelText;

    const ctrl = document.createElement('div');
    ctrl.className = 'penalty-stepper';

    const minusBtn = document.createElement('button');
    minusBtn.type = 'button';
    minusBtn.className = 'btn btn--sm penalty-stepper__btn';
    minusBtn.textContent = '−';
    minusBtn.disabled = locked || value <= min;
    minusBtn.addEventListener('click', () => {
      onChange(Math.max(min, value - step));
    });

    const valEl = document.createElement('span');
    valEl.className = 'penalty-stepper__val';
    valEl.textContent = formatValue(value);

    const plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.className = 'btn btn--sm penalty-stepper__btn';
    plusBtn.textContent = '+';
    plusBtn.disabled = locked || value >= max;
    plusBtn.addEventListener('click', () => {
      onChange(Math.min(max, value + step));
    });

    ctrl.appendChild(minusBtn);
    ctrl.appendChild(valEl);
    ctrl.appendChild(plusBtn);
    box.appendChild(lbl);
    box.appendChild(ctrl);
    return box;
  };

  const createToggleField = (
    labelText: string,
    checked: boolean,
    onChange: (v: boolean) => void,
  ): HTMLLabelElement => {
    const field = document.createElement('label');
    field.className = 'settings-field settings-field--toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.disabled = locked;
    cb.addEventListener('change', () => onChange(cb.checked));
    const span = document.createElement('span');
    span.textContent = labelText;
    field.appendChild(cb);
    field.appendChild(span);
    return field;
  };

  const update101 = (patch: Partial<Okey101RuleConfig>) => {
    onConfigChange({
      ...config,
      okey101: { ...config.okey101, ...patch },
    });
  };
  const c = config.okey101;
  const fmtMult = (v: number) => `×${v}`;
  const fmtPickupMult = (v: number) => (v <= 0 ? 'Kapalı' : `×${v}`);
  const fmtPenalty = (v: number) => (v === 0 ? 'Kapalı' : String(v));

  const effectiveMeldPickup = c.discardTenFoldPenaltyEnabled
    ? c.discardPickupMeldMultiplier
    : 0;
  const effectivePairPickup = c.discardTenFoldPenaltyEnabled
    ? c.discardPickupPairMultiplier
    : 0;

  // Satır 1 (4)
  grid.appendChild(
    createStepperField('Toplam el sayısı', c.totalHands, 1, 21, 1, (v) =>
      update101({ totalHands: v }),
    ),
  );
  grid.appendChild(
    createStepperField(
      'Bitiş ödülü',
      c.winScore,
      -PENALTY_MAX,
      0,
      PENALTY_STEP,
      (v) => update101({ winScore: v }),
    ),
  );
  grid.appendChild(
    createStepperField(
      'Açmama puanı',
      c.unopenedScore,
      0,
      PENALTY_MAX,
      PENALTY_STEP,
      (v) => update101({ unopenedScore: v }),
    ),
  );
  grid.appendChild(
    createStepperField(
      'Elde kalan okey puanı',
      c.remainingOkeyScore,
      0,
      PENALTY_MAX,
      PENALTY_STEP,
      (v) => update101({ remainingOkeyScore: v }),
    ),
  );

  // Satır 2 (4)
  grid.appendChild(
    createStepperField(
      'Çift açan çarpanı',
      c.pairOpenMultiplier,
      1,
      8,
      1,
      (v) => update101({ pairOpenMultiplier: v }),
      fmtMult,
    ),
  );
  grid.appendChild(
    createStepperField(
      'Çiftle bitiş çarpanı',
      c.pairWinMultiplier,
      1,
      8,
      1,
      (v) => update101({ pairWinMultiplier: v }),
      fmtMult,
    ),
  );
  grid.appendChild(
    createStepperField(
      'Elden bitiş çarpanı',
      c.eldenWinMultiplier,
      1,
      8,
      1,
      (v) => update101({ eldenWinMultiplier: v }),
      fmtMult,
    ),
  );
  grid.appendChild(
    createStepperField(
      'Yandan taş (seri)',
      effectiveMeldPickup,
      0,
      50,
      5,
      (v) =>
        update101({
          discardTenFoldPenaltyEnabled: true,
          discardPickupMeldMultiplier: v,
        }),
      fmtPickupMult,
    ),
  );

  // Satır 3 (4)
  grid.appendChild(
    createStepperField(
      'Yandan taş (çift)',
      effectivePairPickup,
      0,
      50,
      5,
      (v) =>
        update101({
          discardTenFoldPenaltyEnabled: true,
          discardPickupPairMultiplier: v,
        }),
      fmtPickupMult,
    ),
  );
  grid.appendChild(
    createStepperField(
      'İşlek taş atma cezası',
      c.penaltiesEnabled ? c.discardIslekPenalty : 0,
      0,
      PENALTY_MAX,
      PENALTY_STEP,
      (v) => update101({ penaltiesEnabled: true, discardIslekPenalty: v }),
      fmtPenalty,
    ),
  );
  grid.appendChild(
    createStepperField(
      'Okey atma cezası',
      c.penaltiesEnabled ? c.discardOkeyPenalty : 0,
      0,
      PENALTY_MAX,
      PENALTY_STEP,
      (v) => update101({ penaltiesEnabled: true, discardOkeyPenalty: v }),
      fmtPenalty,
    ),
  );
  grid.appendChild(
    createStepperField(
      'Okey çaldırma cezası',
      c.penaltiesEnabled ? c.okeyStolenPenalty : 0,
      0,
      PENALTY_MAX,
      PENALTY_STEP,
      (v) => update101({ penaltiesEnabled: true, okeyStolenPenalty: v }),
      fmtPenalty,
    ),
  );

  primaryArea.appendChild(grid);

  // Gelişmiş Ayarlar (tam olarak 12'lik temel alanın üzerine oturur)
  if (advancedOpen) {
    const advPanel = document.createElement('div');
    advPanel.className = 'settings-advanced-overlay';

    const advGrid = document.createElement('div');
    advGrid.className = 'settings-advanced-grid';

    advGrid.appendChild(
      createStepperField(
        'Okeyle bitiş çarpanı',
        c.okeyWinMultiplier,
        1,
        8,
        1,
        (v) => update101({ okeyWinMultiplier: v }),
        fmtMult,
      ),
    );
    advGrid.appendChild(
      createToggleField('Katlamalı baraj', c.katlamali, (v) =>
        update101({ katlamali: v }),
      ),
    );
    advGrid.appendChild(
      createToggleField('Çift işleme açık', c.pairLayoffEnabled, (v) =>
        update101({ pairLayoffEnabled: v }),
      ),
    );
    advGrid.appendChild(
      createToggleField('12-13-1 serisi açık', c.allowWrap12131, (v) =>
        update101({ allowWrap12131: v }),
      ),
    );
    advGrid.appendChild(
      createToggleField('Eşli oyun (0-2 vs 1-3)', c.paired, (v) =>
        update101({ paired: v }),
      ),
    );
    advGrid.appendChild(
      createToggleField('Kapışma modu (Sıralamaya dahil)', isRanked, (v) =>
        update101({ ranked: v }),
      ),
    );

    advPanel.appendChild(advGrid);
    primaryArea.appendChild(advPanel);
  }

  rulesBox.appendChild(primaryArea);

  const advToggleRow = document.createElement('div');
  advToggleRow.className = 'settings-advanced-toggle-row';
  const advBtn = document.createElement('button');
  advBtn.type = 'button';
  advBtn.className = `btn${advancedOpen ? ' btn--primary' : ''} settings-advanced-btn`;
  advBtn.textContent = advancedOpen ? 'Temel Ayarlara Dön' : 'Gelişmiş Ayarlar';
  advBtn.addEventListener('click', onToggleAdvanced);
  advToggleRow.appendChild(advBtn);
  rulesBox.appendChild(advToggleRow);

  card.appendChild(rulesBox);

  // --- Kayıtlı Ayarlar ve JSON Dışa/İçe Aktarım (Madde 24) ---
  const presetBox = document.createElement('div');
  presetBox.className = 'settings-section';
  presetBox.innerHTML = `<div class="settings-section__title">Ayar Şablonları ve JSON</div>`;

  const toolsRow = document.createElement('div');
  toolsRow.className = 'settings-tools-row';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'settings-text-input';
  nameInput.placeholder = 'Ayar adı (ör. Akşam 101)';
  nameInput.maxLength = 32;
  nameInput.disabled = locked;

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn';
  saveBtn.textContent = 'Adla Kaydet';
  saveBtn.disabled = locked;
  saveBtn.addEventListener('click', () => {
    const val = nameInput.value.trim();
    if (!val) {
      onNotify('Kaydetmek için bir ayar adı yazın.');
      return;
    }
    saveRulePreset(val, config);
    onNotify(`"${val}" ayarı kaydedildi.`);
    onConfigChange({ ...config });
  });

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'btn';
  exportBtn.textContent = 'JSON Dışa Aktar';
  exportBtn.addEventListener('click', () => {
    const json = serializeRuleConfig(config);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'colokey101-ayar.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Ayar JSON dosyası indirildi.');
  });

  const importFileInput = document.createElement('input');
  importFileInput.type = 'file';
  importFileInput.accept = '.json,application/json';
  importFileInput.style.display = 'none';
  importFileInput.disabled = locked;
  importFileInput.addEventListener('change', () => {
    const file = importFileInput.files?.[0];
    importFileInput.value = '';
    if (!file) return;
    file
      .text()
      .then((text) => {
        const parsed = parseRuleConfig(text);
        onConfigChange(parsed);
        onNotify('JSON ayarı yüklendi.');
      })
      .catch(() => {
        onNotify('Geçersiz JSON ayar dosyası.');
      });
  });

  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'btn';
  importBtn.textContent = 'JSON İçe Aktar';
  importBtn.disabled = locked;
  importBtn.addEventListener('click', () => importFileInput.click());

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn--primary';
  resetBtn.textContent = 'Standarda Dön';
  resetBtn.disabled = locked;
  resetBtn.addEventListener('click', () => {
    const std = createStandardRuleConfig({
      paired: config.okey101.paired,
      ranked: config.okey101.ranked,
    });
    onConfigChange(std);
    onNotify('Standart kurallara dönüldü.');
  });

  toolsRow.appendChild(nameInput);
  toolsRow.appendChild(saveBtn);
  toolsRow.appendChild(exportBtn);
  toolsRow.appendChild(importBtn);
  toolsRow.appendChild(importFileInput);
  toolsRow.appendChild(resetBtn);
  presetBox.appendChild(toolsRow);

  const presets: SavedRulePreset[] = loadSavedPresets();
  if (presets.length > 0) {
    const list = document.createElement('div');
    list.className = 'preset-list';
    for (const preset of presets) {
      const row = document.createElement('div');
      row.className = 'preset-row';
      row.innerHTML = `
        <span class="preset-row__name">
          <strong>${escapeHtml(preset.name)}</strong>
          <small>colokey101</small>
        </span>
      `;
      const btns = document.createElement('div');
      btns.className = 'preset-row__actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'btn btn--sm';
      loadBtn.textContent = 'Yükle';
      loadBtn.disabled = locked;
      loadBtn.addEventListener('click', () => {
        onConfigChange(preset.config);
        onNotify(`"${preset.name}" yüklendi.`);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--sm';
      delBtn.textContent = 'Sil';
      delBtn.disabled = locked;
      delBtn.addEventListener('click', () => {
        deleteRulePreset(preset.id);
        onConfigChange({ ...config });
      });

      btns.appendChild(loadBtn);
      btns.appendChild(delBtn);
      row.appendChild(btns);
      list.appendChild(row);
    }
    presetBox.appendChild(list);
  }

  card.appendChild(presetBox);
  backdrop.appendChild(card);
  return backdrop;
}
