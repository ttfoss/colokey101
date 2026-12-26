import {
  RuleConfig,
  createStandardRuleConfig,
  parseRuleConfig,
} from '../config/ruleConfig';
import { TileLabelMode } from './theme';

export interface SavedRulePreset {
  readonly id: string;
  readonly name: string;
  readonly config: RuleConfig;
}

export interface UiPreferences {
  readonly playerName: string;
  readonly labelMode: TileLabelMode;
  readonly soundEnabled: boolean;
}

const PREFS_KEY = 'okey_ui_prefs_v1';
const PRESETS_KEY = 'okey_rule_presets_v1';
const LAST_CONFIG_KEY = 'okey_last_rule_config_v1';

const DEFAULT_PREFS: UiPreferences = {
  playerName: 'Sen',
  labelMode: 'letters',
  soundEnabled: true,
};

export function loadUiPreferences(): UiPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      playerName:
        typeof parsed.playerName === 'string' && parsed.playerName.trim().length > 0
          ? parsed.playerName.trim().slice(0, 18)
          : DEFAULT_PREFS.playerName,
      labelMode: parsed.labelMode === 'symbols' ? 'symbols' : 'letters',
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_PREFS.soundEnabled,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveUiPreferences(prefs: UiPreferences): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Depolama doluysa veya kapalıysa sessizce yoksay
  }
}

export function loadLastRuleConfig(): RuleConfig {
  try {
    const raw = window.localStorage.getItem(LAST_CONFIG_KEY);
    if (!raw) return createStandardRuleConfig('okey-101');
    return parseRuleConfig(raw);
  } catch {
    return createStandardRuleConfig('okey-101');
  }
}

export function saveLastRuleConfig(config: RuleConfig): void {
  try {
    window.localStorage.setItem(LAST_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Sessizce yoksay
  }
}

export function loadSavedPresets(): SavedRulePreset[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const valid: SavedRulePreset[] = [];
    for (const item of arr) {
      if (
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedRulePreset).id === 'string' &&
        typeof (item as SavedRulePreset).name === 'string'
      ) {
        try {
          const cfg = parseRuleConfig(
            JSON.stringify((item as SavedRulePreset).config),
          );
          valid.push({
            id: (item as SavedRulePreset).id,
            name: (item as SavedRulePreset).name,
            config: cfg,
          });
        } catch {
          // Bozuk şablonu atla
        }
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveRulePreset(name: string, config: RuleConfig): SavedRulePreset[] {
  const trimmed = name.trim().slice(0, 32);
  if (!trimmed) return loadSavedPresets();
  const presets = loadSavedPresets();
  const existingIdx = presets.findIndex(
    (p) => p.name.toLowerCase() === trimmed.toLowerCase(),
  );
  const entry: SavedRulePreset = {
    id:
      existingIdx !== -1
        ? presets[existingIdx]!.id
        : `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    config,
  };
  const next =
    existingIdx !== -1
      ? presets.map((p, i) => (i === existingIdx ? entry : p))
      : [entry, ...presets];
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Sessizce yoksay
  }
  return next;
}

export function deleteRulePreset(id: string): SavedRulePreset[] {
  const next = loadSavedPresets().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Sessizce yoksay
  }
  return next;
}
