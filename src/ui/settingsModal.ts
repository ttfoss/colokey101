import {
  DuzOkeyRuleConfig,
  Okey101RuleConfig,
  PENALTY_MAX,
  PENALTY_STEP,
  RuleConfig,
  createStandardRuleConfig,
  isStandardRuleConfig,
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

export interface RenderSettingsModalParams {
  readonly config: RuleConfig;
  readonly prefs: UiPreferences;
  readonly locked: boolean;
  readonly onConfigChange: (next: RuleConfig) => void;
  readonly onPrefsChange: (next: UiPreferences) => void;
  readonly onClose: () => void;
  readonly onNotify: (msg: string) => void;
}

/**
 * Madde 24 Ayar Ekranı:
 * - Maç öncesi tüm kurallar ve puanlar değiştirilebilir, adla kaydedilip
 *   JSON olarak dışa/içe aktarılabilir, standarda dönülebilir.
 * - Oyun başlayınca kurallar kilitlenir (yalnızca harf/sembol ve ses değişebilir).
 * - Standarttan farklı ayarda "Sıralama dışı" etiketi görünür.
 */
export function renderSettingsModal(
  params: RenderSettingsModalParams,
): HTMLDivElement {
  const {
    config,
    prefs,
    locked,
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

  const isStd = isStandardRuleConfig(config);

  const head = document.createElement('div');
  head.className = 'modal-card__head';
  head.innerHTML = `
    <div class="settings-head-left">
      <h2 class="modal-card__title">Ayarlar</h2>
      <span class="rule-badge ${isStd ? 'rule-badge--std' : 'rule-badge--unranked'}">
        ${isStd ? 'Standart (Sıralamaya dahil)' : '▲ Sıralama dışı'}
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

  // --- Kural & Puan Alanları ---
  const rulesBox = document.createElement('div');
  rulesBox.className = 'settings-section';

  const modeTitle =
    config.mode === 'okey-101'
      ? '101 Okey Kuralları ve Puanları'
      : 'Düz Okey Kuralları ve Puanları';
  rulesBox.innerHTML = `<div class="settings-section__title">${modeTitle}</div>`;

  const grid = document.createElement('div');
  grid.className = 'settings-grid';

  const addNumberField = (
    labelText: string,
    value: number,
    min: number,
    max: number,
    onChange: (v: number) => void,
  ) => {
    const field = document.createElement('label');
    field.className = 'settings-field';
    const span = document.createElement('span');
    span.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'number';
    input.value = String(value);
    input.min = String(min);
    input.max = String(max);
    input.disabled = locked;
    input.addEventListener('change', () => {
      const parsed = Number(input.value);
      if (Number.isFinite(parsed)) {
        const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
        onChange(clamped);
      }
    });
    field.appendChild(span);
    field.appendChild(input);
    grid.appendChild(field);
  };

  const addToggleField = (
    labelText: string,
    checked: boolean,
    onChange: (v: boolean) => void,
  ) => {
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
    grid.appendChild(field);
  };

  if (config.mode === 'okey-101') {
    const update101 = (patch: Partial<Okey101RuleConfig>) => {
      onConfigChange({
        ...config,
        okey101: { ...config.okey101, ...patch },
      });
    };
    const c = config.okey101;
    addNumberField('Toplam el sayısı', c.totalHands, 1, 21, (v) =>
      update101({ totalHands: v }),
    );
    addNumberField('İlk seri açış barajı', c.minOpenPoints, 1, 250, (v) =>
      update101({ minOpenPoints: v }),
    );
    addNumberField('İlk çift açış barajı', c.minOpenPairs, 1, 10, (v) =>
      update101({ minOpenPairs: v }),
    );
    addNumberField('Bitiş ödülü', c.winScore, -1000, 0, (v) =>
      update101({ winScore: v }),
    );
    addNumberField('Açmama puanı', c.unopenedScore, 0, 1000, (v) =>
      update101({ unopenedScore: v }),
    );
    addNumberField('Elde kalan okey puanı', c.remainingOkeyScore, 0, 500, (v) =>
      update101({ remainingOkeyScore: v }),
    );
    addNumberField('Çift açan çarpanı', c.pairOpenMultiplier, 1, 8, (v) =>
      update101({ pairOpenMultiplier: v }),
    );
    addNumberField('Çiftle bitiş çarpanı', c.pairWinMultiplier, 1, 8, (v) =>
      update101({ pairWinMultiplier: v }),
    );
    addNumberField('Okeyle bitiş çarpanı', c.okeyWinMultiplier, 1, 8, (v) =>
      update101({ okeyWinMultiplier: v }),
    );
    addNumberField('Elden bitiş çarpanı', c.eldenWinMultiplier, 1, 8, (v) =>
      update101({ eldenWinMultiplier: v }),
    );
    addToggleField('Eşli oyun (0-2 vs 1-3)', c.paired, (v) =>
      update101({ paired: v }),
    );
    addToggleField('Katlamalı baraj', c.katlamali, (v) =>
      update101({ katlamali: v }),
    );
    addToggleField('12-13-1 serisi açık', c.allowWrap12131, (v) =>
      update101({ allowWrap12131: v }),
    );
    addToggleField('Çift işleme açık', c.pairLayoffEnabled, (v) =>
      update101({ pairLayoffEnabled: v }),
    );

    // Madde 4: Ceza ayarları yalnızca "-" ve "+" düğmeleriyle 101'er artar/azalır (Kapalı, 101 .. 1010)
    const addPenaltyStepper = (
      labelText: string,
      currentValue: number,
      onStep: (next: number) => void,
    ) => {
      const effectiveVal = c.penaltiesEnabled ? currentValue : 0;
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
      minusBtn.disabled = locked || effectiveVal <= 0;
      minusBtn.addEventListener('click', () => {
        const nextVal = Math.max(0, effectiveVal - PENALTY_STEP);
        onStep(nextVal);
      });

      const valEl = document.createElement('span');
      valEl.className = 'penalty-stepper__val';
      valEl.textContent = effectiveVal === 0 ? 'Kapalı' : String(effectiveVal);

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'btn btn--sm penalty-stepper__btn';
      plusBtn.textContent = '+';
      plusBtn.disabled = locked || effectiveVal >= PENALTY_MAX;
      plusBtn.addEventListener('click', () => {
        const nextVal = Math.min(PENALTY_MAX, effectiveVal + PENALTY_STEP);
        onStep(nextVal);
      });

      ctrl.appendChild(minusBtn);
      ctrl.appendChild(valEl);
      ctrl.appendChild(plusBtn);
      box.appendChild(lbl);
      box.appendChild(ctrl);
      grid.appendChild(box);
    };

    addPenaltyStepper('İşlek taş atma cezası', c.discardIslekPenalty, (v) =>
      update101({ penaltiesEnabled: true, discardIslekPenalty: v }),
    );
    addPenaltyStepper('Okey atma cezası', c.discardOkeyPenalty, (v) =>
      update101({ penaltiesEnabled: true, discardOkeyPenalty: v }),
    );
    addPenaltyStepper('Okey çaldırma cezası', c.okeyStolenPenalty, (v) =>
      update101({ penaltiesEnabled: true, okeyStolenPenalty: v }),
    );
  } else {
    const updateDuz = (patch: Partial<DuzOkeyRuleConfig>) => {
      onConfigChange({
        ...config,
        duzOkey: { ...config.duzOkey, ...patch },
      });
    };
    const c = config.duzOkey;
    addNumberField('Başlangıç puanı', c.startingScore, 4, 100, (v) =>
      updateDuz({ startingScore: v }),
    );
    addNumberField('Normal bitiş düşüşü', c.normalWinPenalty, 1, 20, (v) =>
      updateDuz({ normalWinPenalty: v }),
    );
    addNumberField('Okeyle bitiş düşüşü', c.okeyWinPenalty, 1, 40, (v) =>
      updateDuz({ okeyWinPenalty: v }),
    );
    addNumberField('Çiftle bitiş düşüşü', c.pairsWinPenalty, 1, 40, (v) =>
      updateDuz({ pairsWinPenalty: v }),
    );
    addNumberField(
      'Çift + Okey bitiş düşüşü',
      c.okeyAndPairsWinPenalty,
      1,
      80,
      (v) => updateDuz({ okeyAndPairsWinPenalty: v }),
    );
    addNumberField('Gösterge düşüşü', c.indicatorShowPenalty, 0, 10, (v) =>
      updateDuz({ indicatorShowPenalty: v }),
    );
    addToggleField('Gösterge gösterme açık', c.indicatorShowEnabled, (v) =>
      updateDuz({ indicatorShowEnabled: v }),
    );
    addToggleField('12-13-1 serisi açık', c.allowWrap12131, (v) =>
      updateDuz({ allowWrap12131: v }),
    );
  }

  rulesBox.appendChild(grid);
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
    a.download = `okey-ayar-${config.mode}.json`;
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
    const std = createStandardRuleConfig(config.mode, {
      paired: config.mode === 'okey-101' ? config.okey101.paired : false,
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
          <strong>${preset.name}</strong>
          <small>${preset.config.mode === 'okey-101' ? '101 Okey' : 'Düz Okey'}</small>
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
