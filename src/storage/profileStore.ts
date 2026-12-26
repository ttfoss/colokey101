export interface PlayerProfile {
  readonly playerId: string;
  readonly displayName: string;
  readonly createdAt: string;
  readonly nameChosen: boolean;
}

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PROFILE_KEY = 'okey_player_profile_v1';
const PROFILE_SCHEMA = 'okey101-profile-v1';

function getDefaultStorage(): KeyValueStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Kısıtlı ortam
  }
  return null;
}

export function generateUuid(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  // RFC4122 v4 uyumlu fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function sanitizeDisplayName(raw: string, fallback = 'Oyuncu'): string {
  const trimmed = raw.trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : fallback;
}

export function loadPlayerProfile(
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): PlayerProfile | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    if (
      typeof parsed.playerId !== 'string' ||
      parsed.playerId.trim().length === 0 ||
      typeof parsed.displayName !== 'string'
    ) {
      return null;
    }
    return {
      playerId: parsed.playerId.trim(),
      displayName: sanitizeDisplayName(parsed.displayName, 'Sen'),
      createdAt:
        typeof parsed.createdAt === 'string' && parsed.createdAt.length > 0
          ? parsed.createdAt
          : new Date().toISOString(),
      nameChosen: Boolean(parsed.nameChosen),
    };
  } catch {
    return null;
  }
}

export function savePlayerProfile(
  profile: PlayerProfile,
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Depolama doluysa sessizce yoksay
  }
}

export function ensurePlayerProfile(
  options?: {
    readonly defaultName?: string;
    readonly markChosen?: boolean;
  },
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): PlayerProfile {
  const existing = loadPlayerProfile(storage);
  if (existing) return existing;

  const created: PlayerProfile = {
    playerId: generateUuid(),
    displayName: sanitizeDisplayName(options?.defaultName ?? 'Sen', 'Sen'),
    createdAt: new Date().toISOString(),
    nameChosen: options?.markChosen ?? false,
  };
  savePlayerProfile(created, storage);
  return created;
}

export function updatePlayerDisplayName(
  displayName: string,
  storage: KeyValueStorageLike | null = getDefaultStorage(),
): PlayerProfile {
  const current = ensurePlayerProfile(undefined, storage);
  const next: PlayerProfile = {
    ...current,
    displayName: sanitizeDisplayName(displayName, 'Oyuncu'),
    nameChosen: true,
  };
  savePlayerProfile(next, storage);
  return next;
}

export function serializePlayerProfile(profile: PlayerProfile): string {
  return JSON.stringify(
    {
      schema: PROFILE_SCHEMA,
      playerId: profile.playerId,
      displayName: profile.displayName,
      createdAt: profile.createdAt,
    },
    null,
    2,
  );
}

export function parsePlayerProfileJson(json: string): PlayerProfile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Geçersiz profil JSON formatı.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Geçersiz profil dosyası.');
  }

  const obj = parsed as {
    schema?: unknown;
    playerId?: unknown;
    displayName?: unknown;
    createdAt?: unknown;
  };

  if (obj.schema !== undefined && obj.schema !== PROFILE_SCHEMA) {
    throw new Error('Desteklenmeyen profil dosya sürümü.');
  }

  if (typeof obj.playerId !== 'string' || obj.playerId.trim().length < 4) {
    throw new Error('Profil dosyasında geçerli oyuncu kimliği (playerId) yok.');
  }

  if (typeof obj.displayName !== 'string' || obj.displayName.trim().length === 0) {
    throw new Error('Profil dosyasında geçerli oyuncu adı yok.');
  }

  return {
    playerId: obj.playerId.trim(),
    displayName: sanitizeDisplayName(obj.displayName, 'Oyuncu'),
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.length > 0
        ? obj.createdAt
        : new Date().toISOString(),
    nameChosen: true,
  };
}
