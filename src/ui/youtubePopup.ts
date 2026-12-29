import { NumberTile } from '../core/types';
import { MediaBroadcastState } from '../net/types';
import { computeEffectiveMediaPosition } from '../net/roomNode';
import {
  TILE_COLOR_PALETTE,
  TileLabelMode,
  UI_THEME,
  getTileBadgeGlyph,
} from './theme';
import { escapeHtml } from './html';

const LAST_YT_URL_KEY = 'colokey101_last_yt_url_v1';
const LAST_YT_QUALITY_KEY = 'colokey101_yt_quality_v1';
/**
 * YouTube gömülü oynatıcının üst (başlık/kanal) ve alt ("Diğer videolar",
 * bağlantı kopyala, YouTube logosu) katmanlarını 16:9 videoyu hiç kırpmadan
 * görünür pencere dışına itmek için dikey taşma payı (sanal iframe px).
 */
const YT_OVERSCAN_PAD_Y = 200;

export type YouTubeQualityPreset = 'auto' | '360p' | '480p' | '720p' | '1080p';

interface QualityOptionDef {
  readonly id: YouTubeQualityPreset;
  readonly label: string;
  readonly badge?: string;
  readonly virtualWidth: number | null;
  readonly ytHint: string;
}

const QUALITY_OPTIONS: readonly QualityOptionDef[] = [
  { id: '1080p', label: '1080p', badge: 'HD', virtualWidth: 1920, ytHint: 'hd1080' },
  { id: '720p', label: '720p', badge: 'HD', virtualWidth: 1280, ytHint: 'hd720' },
  { id: '480p', label: '480p', virtualWidth: 854, ytHint: 'large' },
  { id: '360p', label: '360p', virtualWidth: 640, ytHint: 'medium' },
  { id: 'auto', label: 'Otomatik', virtualWidth: null, ytHint: 'default' },
];

const GEAR_ICON_SVG = `
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
  </svg>
`;

export function formatYouTubeQualityLabel(raw?: string | null): string | null {
  switch (raw) {
    case 'tiny':
      return '144p';
    case 'small':
      return '240p';
    case 'medium':
      return '360p';
    case 'large':
      return '480p';
    case 'hd720':
      return '720p';
    case 'hd1080':
      return '1080p';
    case 'hd1440':
      return '1440p';
    case 'hd2160':
    case 'highres':
      return '4K';
    default:
      return null;
  }
}

export interface ComputedPlayerFrameLayout {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}

/**
 * Seçilen çözünürlük moduna göre iframe'in sanal piksel boyutunu ve ölçek faktörünü hesaplar.
 * Küçültülmüş (minimized) modda YouTube ABR'nin bant genişliğini ~144p'ye çekmesi için 256×144 döner.
 */
export function computeYouTubeVirtualFrameLayout(params: {
  readonly bodyW: number;
  readonly bodyH: number;
  readonly quality: YouTubeQualityPreset;
  readonly isMinimized: boolean;
  readonly isShorts: boolean;
}): ComputedPlayerFrameLayout {
  const { bodyW, bodyH, quality, isMinimized, isShorts } = params;
  if (isMinimized) {
    return { width: 256, height: 144, scale: 1 };
  }

  const safeW = Math.max(100, bodyW);
  const safeH = Math.max(80, bodyH);
  const preset = QUALITY_OPTIONS.find((q) => q.id === quality);

  if (isShorts) {
    if (!preset?.virtualWidth) {
      return { width: Math.round(safeW), height: Math.round(safeH), scale: 1 };
    }
    const targetH = Math.round((preset.virtualWidth * 9) / 16);
    const scale = safeH / targetH;
    return {
      width: Math.round(safeW / scale),
      height: targetH,
      scale,
    };
  }

  const fitW = Math.min(safeW, safeH * (16 / 9));
  const virtualW = preset?.virtualWidth ?? fitW;
  const scale = fitW / virtualW;
  const visibleVirtualH = safeH / scale;
  const virtualH = Math.round(visibleVirtualH + YT_OVERSCAN_PAD_Y * 2);

  return {
    width: Math.round(virtualW),
    height: virtualH,
    scale,
  };
}

function loadSavedQualityPreset(): YouTubeQualityPreset {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LAST_YT_QUALITY_KEY);
      if (
        raw === 'auto' ||
        raw === '360p' ||
        raw === '480p' ||
        raw === '720p' ||
        raw === '1080p'
      ) {
        return raw;
      }
    }
  } catch {
    // Kısıtlı ortam
  }
  return 'auto';
}

function saveQualityPreset(val: YouTubeQualityPreset): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LAST_YT_QUALITY_KEY, val);
    }
  } catch {
    // Sessizce yoksay
  }
}

export function isYouTubeShortsUrl(rawInput: string): boolean {
  return /\/shorts\/[A-Za-z0-9_-]{11}/i.test(rawInput.trim());
}

export interface YouTubeTableHudSnapshot {
  readonly deckCount: number;
  readonly canDrawDeck: boolean;
  readonly indicator: NumberTile;
  readonly labelMode: TileLabelMode;
  readonly requiredPoints: number;
  readonly requiredPairs: number;
}

export interface ParsedYouTubeSource {
  readonly embedUrl: string;
  readonly label: string;
  readonly videoId: string | null;
  readonly listId: string | null;
}

/**
 * Her türlü YouTube / YouTube Music / Shorts / youtu.be linkini veya
 * 11 karakterlik video ID'sini gizlilik dostu embed URL + videoId/listId olarak çözümler.
 */
export function parseYouTubeEmbedUrl(
  rawInput: string,
): ParsedYouTubeSource | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Doğrudan 11 karakterlik video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/${trimmed}?autoplay=1&rel=0`,
      label: trimmed,
      videoId: trimmed,
      listId: null,
    };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isYtHost =
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com';
  if (!isYtHost) return null;

  const listId = url.searchParams.get('list')?.trim() ?? '';
  const validListId =
    listId && /^[A-Za-z0-9_-]+$/.test(listId) ? listId : null;
  let videoId = '';

  if (host === 'youtu.be') {
    videoId = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
  } else {
    const vParam = url.searchParams.get('v')?.trim();
    if (vParam) {
      videoId = vParam;
    } else {
      const m = /^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/.exec(
        url.pathname,
      );
      if (m && m[1]) videoId = m[1];
    }
  }

  if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    const listQuery = validListId
      ? `&list=${encodeURIComponent(validListId)}`
      : '';
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0${listQuery}`,
      label: videoId,
      videoId,
      listId: validListId,
    };
  }

  // Yalnızca oynatma listesi linki (ör. youtube.com/playlist?list=...)
  if (validListId) {
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(validListId)}&autoplay=1&rel=0`,
      label: 'Oynatma listesi',
      videoId: null,
      listId: validListId,
    };
  }

  return null;
}

// --- YouTube IFrame Player API Minimal Tip Tanımları ---
interface YTPlayerInstance {
  loadVideoById(args: {
    videoId: string;
    startSeconds?: number;
  }): void;
  cueVideoById(args: {
    videoId: string;
    startSeconds?: number;
  }): void;
  loadPlaylist?(args: {
    list: string;
    listType: 'playlist';
  }): void;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVolume(): number;
  setVolume(vol: number): void;
  isMuted(): boolean;
  mute(): void;
  unMute(): void;
  getPlaybackQuality?(): string;
  setPlaybackQuality?(suggestedQuality: string): void;
  getVideoData?(): { video_id?: string };
  destroy(): void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement,
    options: {
      host?: string;
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { target: YTPlayerInstance; data: number }) => void;
      };
    },
  ) => YTPlayerInstance;
  PlayerState?: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

const YT_STATE_PLAYING = 1;
const YT_STATE_PAUSED = 2;

let ytApiPromise: Promise<YTGlobal | null> | null = null;

function loadYouTubeIframeApi(): Promise<YTGlobal | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  const win = window as unknown as {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  };
  if (win.YT && typeof win.YT.Player === 'function') {
    return Promise.resolve(win.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTGlobal | null>((resolve) => {
    let settled = false;
    const finish = (yt: YTGlobal | null) => {
      if (settled) return;
      settled = true;
      resolve(yt);
    };

    const prevCb = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => {
      prevCb?.();
      finish(win.YT && typeof win.YT.Player === 'function' ? win.YT : null);
    };

    const existing = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => finish(null);
      document.head.appendChild(script);
    }

    // 7 saniye içinde yüklenmezse fallback'e düş
    window.setTimeout(() => {
      if (!settled) {
        finish(win.YT && typeof win.YT.Player === 'function' ? win.YT : null);
      }
    }, 7000);
  });

  return ytApiPromise;
}

function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function loadLastYtInput(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LAST_YT_URL_KEY) ?? '';
    }
  } catch {
    // Kısıtlı ortam
  }
  return '';
}

function saveLastYtInput(val: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LAST_YT_URL_KEY, val);
    }
  } catch {
    // Sessizce yoksay
  }
}

export interface LocalMediaPublishPayload {
  readonly videoId: string | null;
  readonly listId: string | null;
  readonly playbackState: 'playing' | 'paused';
  readonly positionSec: number;
  readonly updatedAtMs: number;
}

export interface YouTubePopupController {
  readonly open: () => void;
  readonly toggle: () => void;
  readonly close: () => void;
  readonly followRemote: (state: MediaBroadcastState) => void;
  readonly handleRemoteMediaStates: (
    states: ReadonlyMap<string, MediaBroadcastState>,
  ) => void;
  readonly getFollowingHostId: () => string | null;
  readonly updateHud: (hud: YouTubeTableHudSnapshot | null) => void;
  readonly isOpen: () => boolean;
  readonly isPlaying: () => boolean;
  readonly destroy: () => void;
}

export function createYouTubePopupController(opts: {
  readonly layer: HTMLDivElement;
  readonly clientToStage: (x: number, y: number) => { x: number; y: number };
  readonly onDrawDeck?: () => void;
  readonly onPublishMedia?: (payload: LocalMediaPublishPayload) => void;
  readonly onNotify?: (msg: string) => void;
  readonly onStateChange?: () => void;
}): YouTubePopupController {
  const {
    layer,
    clientToStage,
    onDrawDeck,
    onPublishMedia,
    onNotify,
    onStateChange,
  } = opts;

  let popupEl: HTMLDivElement | null = null;
  let bodyEl: HTMLDivElement | null = null;
  let playerHostEl: HTMLDivElement | null = null;
  let clickShieldEl: HTMLDivElement | null = null;
  let fallbackIframeEl: HTMLIFrameElement | null = null;
  let placeholderEl: HTMLDivElement | null = null;
  let barEl: HTMLFormElement | null = null;
  let linkBtnEl: HTMLButtonElement | null = null;
  let hudDeckBtn: HTMLButtonElement | null = null;
  let hudIndEl: HTMLSpanElement | null = null;
  let hudLimitsEl: HTMLDivElement | null = null;

  // Özel hızlı gizlenen alt kontrol çubuğu ve orta katman elemanları
  let controlsBarEl: HTMLDivElement | null = null;
  let centerControlsEl: HTMLDivElement | null = null;
  let centerPlayBtnEl: HTMLButtonElement | null = null;
  let playPauseBtnEl: HTMLButtonElement | null = null;
  let seekInputEl: HTMLInputElement | null = null;
  let timeLabelEl: HTMLSpanElement | null = null;
  let muteBtnEl: HTMLButtonElement | null = null;
  let volInputEl: HTMLInputElement | null = null;
  let qualityBtnEl: HTMLButtonElement | null = null;
  let qualityMenuEl: HTMLDivElement | null = null;
  let followBadgeEl: HTMLDivElement | null = null;
  let osdEl: HTMLDivElement | null = null;

  let ytPlayer: YTPlayerInstance | null = null;
  let ytPlayerReady = false;
  let pendingLoad: {
    videoId: string | null;
    listId: string | null;
    startSec: number;
    autoplay: boolean;
  } | null = null;

  let isPopupOpen = false;
  let isMinimized = false;
  let isLinkBarOpen = true;
  let isOverlayVisible = false;
  let isMouseInsideBody = false;
  let isQualityMenuOpen = false;
  let qualityPreset: YouTubeQualityPreset = loadSavedQualityPreset();
  let reportedQualityLabel: string | null = null;
  let currentVideoId: string | null = null;
  let currentListId: string | null = null;
  let currentIsShorts = false;
  let currentPlaybackState: 'playing' | 'paused' = 'paused';
  let localVolume = 80;
  let lastSeekTarget: { sec: number; atMs: number } | null = null;
  let followingHostId: string | null = null;
  let followingHostName: string | null = null;
  let suppressingRemoteEchoUntilMs = 0;
  let isUserSeeking = false;
  let uiTickTimer: number | null = null;
  let hostHeartbeatTimer: number | null = null;
  let overlayHideTimer: number | null = null;
  let osdHideTimer: number | null = null;
  let singleTapTimer: number | null = null;
  let lastTapInfo: { atMs: number; zone: 'left' | 'center' | 'right' } | null =
    null;
  let latestHud: YouTubeTableHudSnapshot | null = null;

  // Masa ortasında doğal konum (alt ıstakayı ve 4 köşeyi kapatmaz)
  let boxX = 420;
  let boxY = 104;
  let boxW = 440;
  let boxH = 280;

  const MIN_W = 290;
  const MAX_W = 780;
  const MIN_H = 186;
  const MAX_H = 472;

  type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

  let moveDrag: {
    pointerId: number;
    startStageX: number;
    startStageY: number;
    origX: number;
    origY: number;
  } | null = null;

  let resizeDrag: {
    pointerId: number;
    dir: ResizeDir;
    startStageX: number;
    startStageY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null = null;

  const clampGeometry = (): void => {
    boxW = Math.max(MIN_W, Math.min(MAX_W, Math.round(boxW)));
    boxH = Math.max(MIN_H, Math.min(MAX_H, Math.round(boxH)));
    boxX = Math.max(8, Math.min(UI_THEME.stageWidth - boxW - 8, Math.round(boxX)));
    boxY = Math.max(8, Math.min(UI_THEME.stageHeight - 44, Math.round(boxY)));
  };

  const updatePlayerFrameLayout = (): void => {
    if (!playerHostEl) return;
    const bodyW = bodyEl?.clientWidth || Math.max(100, boxW - 4);
    const bodyH =
      bodyEl?.clientHeight ||
      Math.max(80, boxH - 38 - (isLinkBarOpen ? 44 : 0));

    const layout = computeYouTubeVirtualFrameLayout({
      bodyW,
      bodyH,
      quality: qualityPreset,
      isMinimized,
      isShorts: currentIsShorts,
    });

    if (isMinimized) {
      playerHostEl.style.left = '0px';
      playerHostEl.style.top = '0px';
      playerHostEl.style.width = `${layout.width}px`;
      playerHostEl.style.height = `${layout.height}px`;
      playerHostEl.style.transformOrigin = 'top left';
      playerHostEl.style.transform = 'none';
      return;
    }

    playerHostEl.style.left = '50%';
    playerHostEl.style.top = '50%';
    playerHostEl.style.width = `${layout.width}px`;
    playerHostEl.style.height = `${layout.height}px`;
    playerHostEl.style.transformOrigin = 'center center';
    playerHostEl.style.transform =
      Math.abs(layout.scale - 1) < 0.001
        ? 'translate(-50%, -50%)'
        : `translate(-50%, -50%) scale(${layout.scale.toFixed(6)})`;
  };

  const renderQualityUi = (): void => {
    if (qualityBtnEl) {
      const shortText =
        qualityPreset === 'auto'
          ? reportedQualityLabel ?? 'Oto'
          : qualityPreset;
      qualityBtnEl.innerHTML = `${GEAR_ICON_SVG}<span class="yt-controls__quality-text">${shortText}</span>`;
      qualityBtnEl.title =
        qualityPreset === 'auto'
          ? `Kalite: Otomatik${reportedQualityLabel ? ` (${reportedQualityLabel})` : ''}`
          : `Kalite: ${qualityPreset}${reportedQualityLabel ? ` (Aktif: ${reportedQualityLabel})` : ''}`;
    }

    if (popupEl) {
      popupEl.classList.toggle('yt-popup--quality-open', isQualityMenuOpen);
    }

    if (!qualityMenuEl) return;
    qualityMenuEl.style.display = isQualityMenuOpen ? 'flex' : 'none';
    if (!isQualityMenuOpen) return;

    qualityMenuEl.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'yt-quality-menu__head';
    header.innerHTML = `<span>Kalite</span>${
      reportedQualityLabel
        ? `<span class="yt-quality-menu__live">${reportedQualityLabel}</span>`
        : ''
    }`;
    qualityMenuEl.appendChild(header);

    for (const opt of QUALITY_OPTIONS) {
      const selected = qualityPreset === opt.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `yt-quality-menu__item${selected ? ' is-selected' : ''}`;
      const labelText =
        opt.id === 'auto' && selected && reportedQualityLabel
          ? `Otomatik (${reportedQualityLabel})`
          : opt.label;
      item.innerHTML = `
        <span class="yt-quality-menu__check">${selected ? '✓' : ''}</span>
        <span class="yt-quality-menu__label">${labelText}</span>
        ${opt.badge ? `<span class="yt-quality-menu__hd">${opt.badge}</span>` : ''}
      `;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        qualityPreset = opt.id;
        saveQualityPreset(opt.id);
        isQualityMenuOpen = false;
        updatePlayerFrameLayout();
        try {
          ytPlayer?.setPlaybackQuality?.(opt.ytHint);
        } catch {
          // YouTube API yeni sürümlerde bunu yoksayabilir; sanal iframe boyutu ABR'yi yönlendirir
        }
        renderQualityUi();
        showOsd(
          opt.id === 'auto' ? '⚙ Kalite: Otomatik' : `⚙ Kalite: ${opt.label}`,
        );
        if (currentPlaybackState === 'playing' && !isMouseInsideBody) {
          setOverlayVisible(false);
        }
      });
      qualityMenuEl.appendChild(item);
    }
  };

  const syncPausedClass = (): void => {
    if (!popupEl) return;
    const isPaused =
      currentPlaybackState === 'paused' &&
      (currentVideoId !== null || currentListId !== null);
    popupEl.classList.toggle('yt-popup--paused', isPaused);
    if (playPauseBtnEl) {
      playPauseBtnEl.textContent = isPaused ? '▶' : '❚❚';
    }
    if (centerPlayBtnEl) {
      centerPlayBtnEl.setAttribute(
        'aria-label',
        isPaused ? 'Videoyu oynat' : 'Videoyu duraklat',
      );
    }
  };

  const setOverlayVisible = (visible: boolean): void => {
    isOverlayVisible = visible;
    if (overlayHideTimer !== null) {
      window.clearTimeout(overlayHideTimer);
      overlayHideTimer = null;
    }
    if (popupEl) {
      popupEl.classList.toggle('yt-popup--overlay', visible);
    }
    if (
      visible &&
      currentPlaybackState === 'playing' &&
      !isUserSeeking &&
      !isMouseInsideBody &&
      !isQualityMenuOpen
    ) {
      overlayHideTimer = window.setTimeout(() => {
        overlayHideTimer = null;
        if (
          !isUserSeeking &&
          !isMouseInsideBody &&
          !isQualityMenuOpen &&
          currentPlaybackState === 'playing'
        ) {
          isOverlayVisible = false;
          popupEl?.classList.remove('yt-popup--overlay');
        }
      }, 2600);
    }
  };

  const showOsd = (text: string): void => {
    if (!osdEl) return;
    osdEl.textContent = text;
    osdEl.classList.add('is-visible');
    if (osdHideTimer !== null) {
      window.clearTimeout(osdHideTimer);
    }
    osdHideTimer = window.setTimeout(() => {
      osdHideTimer = null;
      osdEl?.classList.remove('is-visible');
    }, 850);
  };

  const detachFollowingForManualControl = (): void => {
    if (followingHostId !== null) {
      followingHostId = null;
      followingHostName = null;
      updateFollowBadge();
      onStateChange?.();
    }
  };

  const togglePlayPause = (): void => {
    if (!ytPlayer || !ytPlayerReady) return;
    detachFollowingForManualControl();
    try {
      const st = ytPlayer.getPlayerState();
      if (st === YT_STATE_PLAYING) {
        ytPlayer.pauseVideo();
        currentPlaybackState = 'paused';
        syncPausedClass();
        setOverlayVisible(true);
      } else {
        ytPlayer.playVideo();
        currentPlaybackState = 'playing';
        syncPausedClass();
        // PC'de fare içerideyse panel hover'da kalır; mobilde hemen kapanır
        setOverlayVisible(isMouseInsideBody);
      }
      emitHostBroadcast(false);
    } catch {
      // Yoksay
    }
  };

  const seekBy = (deltaSec: number): void => {
    if (!ytPlayer || !ytPlayerReady) return;
    detachFollowingForManualControl();
    try {
      const now = Date.now();
      const dur = ytPlayer.getDuration() || 0;
      const baseSec =
        lastSeekTarget && now - lastSeekTarget.atMs < 800
          ? lastSeekTarget.sec
          : ytPlayer.getCurrentTime() || 0;
      const rawNext = baseSec + deltaSec;
      const nextSec =
        dur > 0 ? Math.max(0, Math.min(dur, rawNext)) : Math.max(0, rawNext);
      lastSeekTarget = { sec: nextSec, atMs: now };
      ytPlayer.seekTo(nextSec, true);
      if (seekInputEl && dur > 0) {
        seekInputEl.max = String(Math.floor(dur));
        seekInputEl.value = String(Math.floor(nextSec));
      }
      if (timeLabelEl) {
        timeLabelEl.textContent = `${formatTimeSec(nextSec)} / ${formatTimeSec(dur)}`;
      }
      showOsd(deltaSec >= 0 ? `⏩ +${deltaSec} sn` : `⏪ ${deltaSec} sn`);
      if (isOverlayVisible) setOverlayVisible(true);
      emitHostBroadcast(false);
    } catch {
      // Yoksay
    }
  };

  const adjustVolume = (delta: number): void => {
    if (!ytPlayer || !ytPlayerReady) return;
    try {
      const curMuted = ytPlayer.isMuted();
      const baseVol = curMuted && delta > 0 ? 0 : localVolume;
      const nextVol = Math.max(0, Math.min(100, Math.round(baseVol + delta)));
      localVolume = nextVol;
      if (nextVol > 0 && curMuted) {
        ytPlayer.unMute();
      }
      ytPlayer.setVolume(nextVol);
      if (nextVol === 0) {
        ytPlayer.mute();
      }
      if (volInputEl) volInputEl.value = String(nextVol);
      if (muteBtnEl) muteBtnEl.textContent = nextVol === 0 ? '🔇' : '🔊';
      showOsd(nextVol === 0 ? '🔇 %0' : `🔊 %${nextVol}`);
      if (isOverlayVisible) setOverlayVisible(true);
    } catch {
      // Yoksay
    }
  };

  const toggleMute = (): void => {
    if (!ytPlayer || !ytPlayerReady) return;
    try {
      if (ytPlayer.isMuted()) {
        ytPlayer.unMute();
        if (localVolume === 0) {
          localVolume = 50;
          ytPlayer.setVolume(localVolume);
          if (volInputEl) volInputEl.value = String(localVolume);
        }
        if (muteBtnEl) muteBtnEl.textContent = '🔊';
        showOsd(`🔊 %${localVolume}`);
      } else {
        ytPlayer.mute();
        if (muteBtnEl) muteBtnEl.textContent = '🔇';
        showOsd('🔇 Sessiz');
      }
      if (isOverlayVisible) setOverlayVisible(true);
    } catch {
      // Yoksay
    }
  };

  const applyGeometry = (): void => {
    if (!popupEl) return;
    clampGeometry();
    popupEl.style.left = `${boxX}px`;
    popupEl.style.top = `${boxY}px`;
    popupEl.style.width = `${boxW}px`;
    popupEl.style.height = isMinimized ? '38px' : `${boxH}px`;
    popupEl.classList.toggle('yt-popup--minimized', isMinimized);
    updatePlayerFrameLayout();
  };

  const syncLinkBarVisibility = (): void => {
    if (barEl) {
      barEl.classList.toggle('is-collapsed', !isLinkBarOpen);
    }
    if (linkBtnEl) {
      linkBtnEl.classList.toggle('yt-popup__icon-btn--active', isLinkBarOpen);
    }
    updatePlayerFrameLayout();
    if (typeof window !== 'undefined' && window.requestAnimationFrame) {
      window.requestAnimationFrame(updatePlayerFrameLayout);
    }
  };

  const updateFollowBadge = (): void => {
    if (!followBadgeEl) return;
    if (followingHostId && followingHostName) {
      followBadgeEl.style.display = 'inline-flex';
      followBadgeEl.innerHTML = `<span>Senkron: <strong>${escapeHtml(followingHostName)}</strong></span>`;
    } else {
      followBadgeEl.style.display = 'none';
      followBadgeEl.innerHTML = '';
    }
  };

  const emitHostBroadcast = (forceStop = false): void => {
    if (!onPublishMedia) return;
    if (forceStop) {
      onPublishMedia({
        videoId: null,
        listId: null,
        playbackState: 'paused',
        positionSec: 0,
        updatedAtMs: Date.now(),
      });
      return;
    }
    // Başkasını takip ederken kendi adımıza ayrı yayın göndermeyiz
    if (followingHostId !== null) return;
    if (!currentVideoId && !currentListId) return;

    let pos = 0;
    let activeVid = currentVideoId;
    if (ytPlayer && ytPlayerReady) {
      try {
        pos = Math.max(0, ytPlayer.getCurrentTime() || 0);
        const liveId = ytPlayer.getVideoData?.()?.video_id;
        if (liveId && /^[A-Za-z0-9_-]{11}$/.test(liveId)) {
          activeVid = liveId;
          currentVideoId = liveId;
        }
      } catch {
        // Sessizce yoksay
      }
    }

    onPublishMedia({
      videoId: activeVid,
      listId: currentListId,
      playbackState: currentPlaybackState,
      positionSec: pos,
      updatedAtMs: Date.now(),
    });
  };

  const startTimers = (): void => {
    if (uiTickTimer === null) {
      uiTickTimer = window.setInterval(() => {
        if (!ytPlayer || !ytPlayerReady) return;
        try {
          const cur = ytPlayer.getCurrentTime() || 0;
          const dur = ytPlayer.getDuration() || 0;
          if (timeLabelEl) {
            timeLabelEl.textContent = `${formatTimeSec(cur)} / ${formatTimeSec(dur)}`;
          }
          if (seekInputEl && !isUserSeeking && dur > 0) {
            seekInputEl.max = String(Math.floor(dur));
            seekInputEl.value = String(Math.floor(cur));
          }
          const st = ytPlayer.getPlayerState();
          const playingNow = st === YT_STATE_PLAYING;
          if (playPauseBtnEl) {
            playPauseBtnEl.textContent = playingNow ? '❚❚' : '▶';
          }
          if (muteBtnEl) {
            muteBtnEl.textContent = ytPlayer.isMuted() ? '🔇' : '🔊';
          }
          const nextQ = formatYouTubeQualityLabel(
            ytPlayer.getPlaybackQuality?.() ?? null,
          );
          if (nextQ !== reportedQualityLabel) {
            reportedQualityLabel = nextQ;
            renderQualityUi();
          }
        } catch {
          // Sessizce yoksay
        }
      }, 400);
    }

    if (hostHeartbeatTimer === null) {
      hostHeartbeatTimer = window.setInterval(() => {
        if (
          followingHostId === null &&
          (currentVideoId || currentListId) &&
          ytPlayer &&
          ytPlayerReady &&
          currentPlaybackState === 'playing'
        ) {
          emitHostBroadcast(false);
        }
      }, 4000);
    }
  };

  const stopTimers = (): void => {
    if (uiTickTimer !== null) {
      window.clearInterval(uiTickTimer);
      uiTickTimer = null;
    }
    if (hostHeartbeatTimer !== null) {
      window.clearInterval(hostHeartbeatTimer);
      hostHeartbeatTimer = null;
    }
    if (overlayHideTimer !== null) {
      window.clearTimeout(overlayHideTimer);
      overlayHideTimer = null;
    }
    if (osdHideTimer !== null) {
      window.clearTimeout(osdHideTimer);
      osdHideTimer = null;
    }
    if (singleTapTimer !== null) {
      window.clearTimeout(singleTapTimer);
      singleTapTimer = null;
    }
  };

  const renderHudInPlace = (): void => {
    if (!latestHud) return;
    if (hudDeckBtn) {
      hudDeckBtn.textContent = String(latestHud.deckCount);
      hudDeckBtn.classList.toggle(
        'yt-hud__deck--can-draw',
        latestHud.canDrawDeck,
      );
      hudDeckBtn.title = latestHud.canDrawDeck
        ? `Desteden taş çek (${latestHud.deckCount} taş kaldı)`
        : `Destede kalan taş: ${latestHud.deckCount}`;
    }
    if (hudIndEl) {
      const style = TILE_COLOR_PALETTE[latestHud.indicator.color];
      const glyph = getTileBadgeGlyph(
        latestHud.indicator.color,
        latestHud.labelMode,
      );
      hudIndEl.title = `Gösterge: ${style.turkishName} ${latestHud.indicator.number}`;
      hudIndEl.innerHTML = `
        <span class="yt-hud__ind-num" style="color:${style.hex}">${latestHud.indicator.number}</span>
        <span class="yt-hud__ind-dot" style="background:${style.hex};color:${style.glyphColor}">${glyph}</span>
      `;
    }
    if (hudLimitsEl) {
      hudLimitsEl.innerHTML = `
        <span>Açma ${latestHud.requiredPoints}</span>
        <span>Çift ${latestHud.requiredPairs}</span>
      `;
    }
  };

  const applyPendingLoadToPlayer = (): void => {
    if (!ytPlayer || !ytPlayerReady || !pendingLoad) return;
    const req = pendingLoad;
    pendingLoad = null;
    suppressingRemoteEchoUntilMs = Date.now() + 900;
    try {
      if (req.videoId) {
        if (req.autoplay) {
          ytPlayer.loadVideoById({
            videoId: req.videoId,
            startSeconds: Math.floor(req.startSec),
          });
        } else {
          ytPlayer.cueVideoById({
            videoId: req.videoId,
            startSeconds: Math.floor(req.startSec),
          });
        }
      } else if (req.listId && ytPlayer.loadPlaylist) {
        ytPlayer.loadPlaylist({ list: req.listId, listType: 'playlist' });
      }
    } catch {
      // Sessizce yoksay
    }
  };

  const loadSourceInPlayer = (params: {
    readonly videoId: string | null;
    readonly listId: string | null;
    readonly startSec: number;
    readonly autoplay: boolean;
    readonly isShorts?: boolean;
  }): void => {
    currentVideoId = params.videoId;
    currentListId = params.listId;
    currentIsShorts = Boolean(params.isShorts);
    currentPlaybackState = params.autoplay ? 'playing' : 'paused';
    syncPausedClass();

    if (placeholderEl) placeholderEl.style.display = 'none';
    if (controlsBarEl) controlsBarEl.style.display = 'flex';
    if (centerControlsEl) centerControlsEl.style.display = 'flex';
    if (clickShieldEl) clickShieldEl.style.display = 'block';
    setOverlayVisible(!params.autoplay);
    updatePlayerFrameLayout();

    if (ytPlayer && ytPlayerReady) {
      pendingLoad = params;
      applyPendingLoadToPlayer();
      startTimers();
      return;
    }

    pendingLoad = params;

    void loadYouTubeIframeApi().then((YT) => {
      if (!isPopupOpen || !playerHostEl) return;

      if (!YT || typeof YT.Player !== 'function') {
        // Fallback: düz gömülü iframe
        if (clickShieldEl) clickShieldEl.style.display = 'none';
        if (controlsBarEl) controlsBarEl.style.display = 'none';
        if (centerControlsEl) centerControlsEl.style.display = 'none';
        if (fallbackIframeEl && params.videoId) {
          const startQ =
            params.startSec > 1 ? `&start=${Math.floor(params.startSec)}` : '';
          fallbackIframeEl.style.display = 'block';
          fallbackIframeEl.src = `https://www.youtube-nocookie.com/embed/${params.videoId}?autoplay=${params.autoplay ? 1 : 0}&controls=1&rel=0${startQ}`;
        }
        return;
      }

      if (ytPlayer) {
        if (ytPlayerReady) applyPendingLoadToPlayer();
        return;
      }

      playerHostEl.innerHTML = '';
      const mountNode = document.createElement('div');
      playerHostEl.appendChild(mountNode);
      playerHostEl.style.display = 'block';
      if (clickShieldEl) clickShieldEl.style.display = 'block';
      if (fallbackIframeEl) fallbackIframeEl.style.display = 'none';
      updatePlayerFrameLayout();

      const initialReq = pendingLoad ?? params;
      pendingLoad = null;

      const playerVars: Record<string, string | number> = {
        autoplay: initialReq.autoplay ? 1 : 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        iv_load_policy: 3,
        modestbranding: 1,
        playsinline: 1,
        rel: 0,
        ...(initialReq.startSec > 1
          ? { start: Math.floor(initialReq.startSec) }
          : {}),
        ...(initialReq.listId
          ? { list: initialReq.listId, listType: 'playlist' }
          : {}),
      };

      ytPlayer = new YT.Player(mountNode, {
        host: 'https://www.youtube-nocookie.com',
        width: '100%',
        height: '100%',
        ...(initialReq.videoId ? { videoId: initialReq.videoId } : {}),
        playerVars,
        events: {
          onReady: (e) => {
            ytPlayerReady = true;
            updatePlayerFrameLayout();
            try {
              const v = Math.round(e.target.getVolume());
              if (Number.isFinite(v)) localVolume = v;
              if (volInputEl) volInputEl.value = String(localVolume);
            } catch {
              // Yoksay
            }
            if (pendingLoad) {
              applyPendingLoadToPlayer();
            } else if (!initialReq.autoplay) {
              try {
                e.target.pauseVideo();
              } catch {
                // Yoksay
              }
            }
            startTimers();
            if (followingHostId === null) {
              emitHostBroadcast(false);
            }
          },
          onStateChange: (e) => {
            if (e.data === YT_STATE_PLAYING) {
              currentPlaybackState = 'playing';
              syncPausedClass();
              if (playPauseBtnEl) playPauseBtnEl.textContent = '❚❚';
              if (
                followingHostId === null &&
                Date.now() > suppressingRemoteEchoUntilMs
              ) {
                emitHostBroadcast(false);
              }
            } else if (e.data === YT_STATE_PAUSED || e.data === 0) {
              currentPlaybackState = 'paused';
              syncPausedClass();
              if (playPauseBtnEl) playPauseBtnEl.textContent = '▶';
              if (
                followingHostId === null &&
                Date.now() > suppressingRemoteEchoUntilMs
              ) {
                emitHostBroadcast(false);
              }
            }
          },
        },
      });
    });
  };

  const handlePointerMove = (e: PointerEvent): void => {
    if (moveDrag && e.pointerId === moveDrag.pointerId) {
      const pos = clientToStage(e.clientX, e.clientY);
      boxX = moveDrag.origX + (pos.x - moveDrag.startStageX);
      boxY = moveDrag.origY + (pos.y - moveDrag.startStageY);
      applyGeometry();
    } else if (resizeDrag && e.pointerId === resizeDrag.pointerId) {
      const pos = clientToStage(e.clientX, e.clientY);
      const dx = pos.x - resizeDrag.startStageX;
      const dy = pos.y - resizeDrag.startStageY;
      const { dir, origX, origY, origW, origH } = resizeDrag;

      let nextX = origX;
      let nextY = origY;
      let nextW = origW;
      let nextH = origH;

      if (dir.includes('e')) {
        nextW = Math.max(
          MIN_W,
          Math.min(MAX_W, UI_THEME.stageWidth - 8 - origX, origW + dx),
        );
      }
      if (dir.includes('w')) {
        const rightEdge = origX + origW;
        const maxLeft = rightEdge - MIN_W;
        const minLeft = Math.max(8, rightEdge - MAX_W);
        nextX = Math.max(minLeft, Math.min(maxLeft, origX + dx));
        nextW = rightEdge - nextX;
      }
      if (dir.includes('s')) {
        nextH = Math.max(
          MIN_H,
          Math.min(MAX_H, UI_THEME.stageHeight - 8 - origY, origH + dy),
        );
      }
      if (dir.includes('n')) {
        const bottomEdge = origY + origH;
        const maxTop = bottomEdge - MIN_H;
        const minTop = Math.max(8, bottomEdge - MAX_H);
        nextY = Math.max(minTop, Math.min(maxTop, origY + dy));
        nextH = bottomEdge - nextY;
      }

      boxX = nextX;
      boxY = nextY;
      boxW = nextW;
      boxH = nextH;
      applyGeometry();
    }
  };

  const handlePointerUp = (e: PointerEvent): void => {
    if (moveDrag && e.pointerId === moveDrag.pointerId) {
      moveDrag = null;
      popupEl?.classList.remove('yt-popup--interacting');
    }
    if (resizeDrag && e.pointerId === resizeDrag.pointerId) {
      resizeDrag = null;
      popupEl?.classList.remove('yt-popup--interacting');
    }
  };

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (
      !isPopupOpen ||
      isMinimized ||
      !ytPlayer ||
      !ytPlayerReady ||
      (!currentVideoId && !currentListId)
    ) {
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (active) {
      const tag = active.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
        return;
      }
      if (tag === 'INPUT') {
        const inputType = (active as HTMLInputElement).type.toLowerCase();
        // Metin / şifre / arama kutularında klavyeye dokunma;
        // kendi range (seek/volume) slider'larımızda ok tuşlarını tutarlı yönet
        if (inputType !== 'range') return;
      }
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(5);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      adjustVolume(10);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      adjustVolume(-10);
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      toggleMute();
    } else if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
      const isOtherButton =
        active?.tagName === 'BUTTON' && !popupEl?.contains(active);
      if (isOtherButton) return;
      e.preventDefault();
      togglePlayPause();
    }
  };

  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerUp);
  window.addEventListener('keydown', handleKeyDown);

  const ensurePopupMounted = (): void => {
    if (popupEl) return;

    const el = document.createElement('div');
    el.className = 'yt-popup';
    el.tabIndex = -1;
    el.addEventListener('click', (e) => e.stopPropagation());

    const inner = document.createElement('div');
    inner.className = 'yt-popup__inner';
    el.appendChild(inner);

    // Tek kompakt üst çubuk: Deste + Gösterge + Barajlar + Link / Küçült / Kapat
    const head = document.createElement('div');
    head.className = 'yt-popup__head';
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      try {
        head.setPointerCapture(e.pointerId);
      } catch {
        // Desteklemeyen tarayıcı
      }
      const pos = clientToStage(e.clientX, e.clientY);
      moveDrag = {
        pointerId: e.pointerId,
        startStageX: pos.x,
        startStageY: pos.y,
        origX: boxX,
        origY: boxY,
      };
      el.classList.add('yt-popup--interacting');
    });

    const hudWrap = document.createElement('div');
    hudWrap.className = 'yt-popup__hud';

    const deckPill = document.createElement('button');
    deckPill.type = 'button';
    deckPill.className = 'yt-hud__deck';
    deckPill.textContent = '0';
    deckPill.addEventListener('click', (e) => {
      e.stopPropagation();
      onDrawDeck?.();
    });
    hudDeckBtn = deckPill;

    const indPill = document.createElement('span');
    indPill.className = 'yt-hud__ind';
    hudIndEl = indPill;

    const limitsWrap = document.createElement('div');
    limitsWrap.className = 'yt-hud__limits';
    hudLimitsEl = limitsWrap;

    hudWrap.appendChild(deckPill);
    hudWrap.appendChild(indPill);
    hudWrap.appendChild(limitsWrap);

    const headBtns = document.createElement('div');
    headBtns.className = 'yt-popup__head-btns';

    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'yt-popup__icon-btn';
    linkBtn.title = 'YouTube linki gir / değiştir';
    linkBtn.setAttribute('aria-label', 'YouTube linkini aç veya gizle');
    linkBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    `;
    linkBtn.addEventListener('click', () => {
      if (isMinimized) {
        isMinimized = false;
        isLinkBarOpen = true;
        minBtn.textContent = '−';
        applyGeometry();
      } else {
        isLinkBarOpen = !isLinkBarOpen;
      }
      syncLinkBarVisibility();
      if (isLinkBarOpen) {
        urlInput.focus();
        urlInput.select();
      }
    });
    linkBtnEl = linkBtn;

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'yt-popup__icon-btn';
    minBtn.dataset.ytRole = 'minimize';
    minBtn.title = 'Küçült / Büyüt';
    minBtn.setAttribute('aria-label', 'Küçült veya büyüt');
    minBtn.textContent = '−';
    minBtn.addEventListener('click', () => {
      isMinimized = !isMinimized;
      if (isMinimized && isQualityMenuOpen) {
        isQualityMenuOpen = false;
        renderQualityUi();
      }
      minBtn.textContent = isMinimized ? '▢' : '−';
      applyGeometry();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'yt-popup__icon-btn';
    closeBtn.title = 'Kapat';
    closeBtn.setAttribute('aria-label', 'YouTube penceresini kapat');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      close();
    });

    headBtns.appendChild(linkBtn);
    headBtns.appendChild(minBtn);
    headBtns.appendChild(closeBtn);
    head.appendChild(hudWrap);
    head.appendChild(headBtns);
    inner.appendChild(head);

    // Açılır/kapanır URL giriş çubuğu (video açılınca otomatik gizlenir)
    const bar = document.createElement('form');
    bar.className = 'yt-popup__bar';
    barEl = bar;

    const urlInput = document.createElement('input');
    urlInput.type = 'text';
    urlInput.className = 'settings-text-input yt-popup__input';
    urlInput.placeholder = 'YouTube linki veya video ID yapıştır…';
    urlInput.value = loadLastYtInput();
    urlInput.autocomplete = 'off';
    urlInput.spellcheck = false;

    const loadBtn = document.createElement('button');
    loadBtn.type = 'submit';
    loadBtn.className = 'btn btn--sm btn--primary';
    loadBtn.textContent = 'Aç';

    bar.appendChild(urlInput);
    bar.appendChild(loadBtn);
    inner.appendChild(bar);

    const errEl = document.createElement('div');
    errEl.className = 'yt-popup__err';
    errEl.style.display = 'none';
    inner.appendChild(errEl);

    // Video gövdesi
    const body = document.createElement('div');
    body.className = 'yt-popup__body';
    body.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' && (currentVideoId || currentListId)) {
        isMouseInsideBody = true;
        setOverlayVisible(true);
      }
    });
    body.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') {
        isMouseInsideBody = false;
        if (
          currentPlaybackState === 'playing' &&
          !isUserSeeking &&
          !isQualityMenuOpen
        ) {
          setOverlayVisible(false);
        }
      }
    });
    bodyEl = body;

    const placeholder = document.createElement('div');
    placeholder.className = 'yt-popup__placeholder';
    placeholder.textContent =
      'YouTube linkini yukarıya yapıştırıp "Aç" dediğinde çubuk otomatik gizlenir ve video tüm alanı kaplar.';
    body.appendChild(placeholder);
    placeholderEl = placeholder;

    const playerHost = document.createElement('div');
    playerHost.className = 'yt-popup__player-host';
    playerHost.style.display = 'none';
    body.appendChild(playerHost);
    playerHostEl = playerHost;

    const fallbackFrame = document.createElement('iframe');
    fallbackFrame.className = 'yt-popup__frame';
    fallbackFrame.style.display = 'none';
    fallbackFrame.setAttribute(
      'allow',
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
    );
    fallbackFrame.setAttribute('allowfullscreen', 'true');
    fallbackFrame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    fallbackFrame.title = 'YouTube Oynatıcı';
    body.appendChild(fallbackFrame);
    fallbackIframeEl = fallbackFrame;

    // Şeffaf tıklama/dokunma kalkanı:
    // - Tek tıklama: videoyu durdurmaz, yalnızca ortadaki Play/Pause + alt çubuğu açar/kapatır.
    // - Sola çift tıklama: -5 sn geri sar, sağa çift tıklama: +5 sn ileri sar.
    const clickShield = document.createElement('div');
    clickShield.className = 'yt-click-shield';
    clickShield.style.display = 'none';
    clickShield.addEventListener('click', (e) => {
      el.focus({ preventScroll: true });
      if (isQualityMenuOpen) {
        isQualityMenuOpen = false;
        renderQualityUi();
        return;
      }
      const rect = clickShield.getBoundingClientRect();
      const relX =
        rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const zone: 'left' | 'center' | 'right' =
        relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';
      const now = Date.now();

      if (
        lastTapInfo &&
        now - lastTapInfo.atMs < 300 &&
        lastTapInfo.zone === zone &&
        (zone === 'left' || zone === 'right')
      ) {
        if (singleTapTimer !== null) {
          window.clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        lastTapInfo = { atMs: now, zone };
        seekBy(zone === 'left' ? -5 : 5);
        return;
      }

      lastTapInfo = { atMs: now, zone };

      if (zone === 'center') {
        if (currentPlaybackState === 'paused') {
          setOverlayVisible(true);
        } else {
          setOverlayVisible(!isOverlayVisible);
        }
        return;
      }

      if (singleTapTimer !== null) {
        window.clearTimeout(singleTapTimer);
      }
      singleTapTimer = window.setTimeout(() => {
        singleTapTimer = null;
        if (currentPlaybackState === 'paused') {
          setOverlayVisible(true);
        } else {
          setOverlayVisible(!isOverlayVisible);
        }
      }, 240);
    });
    body.appendChild(clickShield);
    clickShieldEl = clickShield;

    // Kısa klavye / sarma / ses geri bildirim rozeti
    const osd = document.createElement('div');
    osd.className = 'yt-osd';
    body.appendChild(osd);
    osdEl = osd;

    // Görünmez orta Play/Pause düğmesi: görsel olarak YouTube'un kendi simgesini bırakır,
    // panel açıkken (PC hover / mobil ilk dokunuş) veya video duraklatılmışken tıklamayı yakalar.
    const centerControls = document.createElement('div');
    centerControls.className = 'yt-center-controls';
    centerControls.style.display = 'none';

    const centerPlayBtn = document.createElement('button');
    centerPlayBtn.type = 'button';
    centerPlayBtn.className = 'yt-center-btn yt-center-btn--play';
    centerPlayBtn.title = 'Oynat / Duraklat (Boşluk)';
    centerPlayBtn.setAttribute('aria-label', 'Oynat veya duraklat');
    centerPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      el.focus({ preventScroll: true });
      togglePlayPause();
    });
    centerPlayBtnEl = centerPlayBtn;

    centerControls.appendChild(centerPlayBtn);
    body.appendChild(centerControls);
    centerControlsEl = centerControls;

    // Senkron takip etiketi (üst sol köşe, yalnızca arkadaş takip edilirken görünür)
    const fBadge = document.createElement('div');
    fBadge.className = 'yt-follow-badge';
    fBadge.style.display = 'none';
    body.appendChild(fBadge);
    followBadgeEl = fBadge;

    // Hızlı gizlenen (0.18s) ince özel kontrol çubuğu (controls=0 yerine)
    const controlsBar = document.createElement('div');
    controlsBar.className = 'yt-controls';
    controlsBar.style.display = 'none';
    controlsBar.addEventListener('pointerdown', () => {
      if (isOverlayVisible) setOverlayVisible(true);
    });

    const playPauseBtn = document.createElement('button');
    playPauseBtn.type = 'button';
    playPauseBtn.className = 'yt-controls__btn';
    playPauseBtn.textContent = '❚❚';
    playPauseBtn.title = 'Oynat / Duraklat (Boşluk)';
    playPauseBtn.addEventListener('click', () => {
      el.focus({ preventScroll: true });
      togglePlayPause();
    });
    playPauseBtnEl = playPauseBtn;

    const seekInput = document.createElement('input');
    seekInput.type = 'range';
    seekInput.className = 'yt-controls__seek';
    seekInput.min = '0';
    seekInput.max = '100';
    seekInput.value = '0';
    seekInput.addEventListener('pointerdown', () => {
      isUserSeeking = true;
      setOverlayVisible(true);
    });
    seekInput.addEventListener('change', () => {
      isUserSeeking = false;
      if (!ytPlayer || !ytPlayerReady) return;
      detachFollowingForManualControl();
      const targetSec = Number(seekInput.value) || 0;
      lastSeekTarget = { sec: targetSec, atMs: Date.now() };
      try {
        ytPlayer.seekTo(targetSec, true);
        emitHostBroadcast(false);
      } catch {
        // Yoksay
      }
      setOverlayVisible(true);
    });
    seekInputEl = seekInput;

    const timeLabel = document.createElement('span');
    timeLabel.className = 'yt-controls__time';
    timeLabel.textContent = '0:00 / 0:00';
    timeLabelEl = timeLabel;

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'yt-controls__btn';
    muteBtn.textContent = '🔊';
    muteBtn.title = 'Sesi kapat / aç (M)';
    muteBtn.addEventListener('click', () => {
      toggleMute();
    });
    muteBtnEl = muteBtn;

    const volInput = document.createElement('input');
    volInput.type = 'range';
    volInput.className = 'yt-controls__vol';
    volInput.min = '0';
    volInput.max = '100';
    volInput.value = String(localVolume);
    volInput.title = 'Ses düzeyi (↑ / ↓)';
    volInput.addEventListener('input', () => {
      if (!ytPlayer || !ytPlayerReady) return;
      const v = Number(volInput.value);
      localVolume = v;
      try {
        if (v > 0 && ytPlayer.isMuted()) ytPlayer.unMute();
        ytPlayer.setVolume(v);
        if (v === 0) ytPlayer.mute();
        muteBtn.textContent = v === 0 ? '🔇' : '🔊';
      } catch {
        // Yoksay
      }
      if (isOverlayVisible) setOverlayVisible(true);
    });
    volInputEl = volInput;

    const qualityMenu = document.createElement('div');
    qualityMenu.className = 'yt-quality-menu';
    qualityMenu.style.display = 'none';
    qualityMenu.addEventListener('click', (e) => e.stopPropagation());
    qualityMenu.addEventListener('pointerdown', (e) => e.stopPropagation());
    body.appendChild(qualityMenu);
    qualityMenuEl = qualityMenu;

    const qualityBtn = document.createElement('button');
    qualityBtn.type = 'button';
    qualityBtn.className = 'yt-controls__btn yt-controls__quality-btn';
    qualityBtn.setAttribute('aria-label', 'Video kalitesi');
    qualityBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      isQualityMenuOpen = !isQualityMenuOpen;
      if (isQualityMenuOpen) {
        setOverlayVisible(true);
      }
      renderQualityUi();
    });
    qualityBtnEl = qualityBtn;

    controlsBar.appendChild(playPauseBtn);
    controlsBar.appendChild(seekInput);
    controlsBar.appendChild(timeLabel);
    controlsBar.appendChild(muteBtn);
    controlsBar.appendChild(volInput);
    controlsBar.appendChild(qualityBtn);
    body.appendChild(controlsBar);
    controlsBarEl = controlsBar;
    renderQualityUi();

    inner.appendChild(body);

    // 4 kenar + 4 köşe dışa taşan dokunma dostu görünmez boyutlandırma alanları
    const resizeDirs: readonly ResizeDir[] = [
      'n',
      's',
      'e',
      'w',
      'ne',
      'nw',
      'se',
      'sw',
    ];
    for (const dir of resizeDirs) {
      const handle = document.createElement('div');
      handle.className = `yt-popup__resize yt-popup__resize--${dir}`;
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isMinimized) return;
        try {
          handle.setPointerCapture(e.pointerId);
        } catch {
          // Desteklemeyen tarayıcı
        }
        const pos = clientToStage(e.clientX, e.clientY);
        resizeDrag = {
          pointerId: e.pointerId,
          dir,
          startStageX: pos.x,
          startStageY: pos.y,
          origX: boxX,
          origY: boxY,
          origW: boxW,
          origH: boxH,
        };
        el.classList.add('yt-popup--interacting');
      });
      el.appendChild(handle);
    }

    bar.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = urlInput.value.trim();
      const parsed = parseYouTubeEmbedUrl(raw);
      if (!parsed) {
        errEl.textContent = '▲ Geçerli bir YouTube bağlantısı girin.';
        errEl.style.display = 'block';
        return;
      }
      errEl.style.display = 'none';
      saveLastYtInput(raw);

      // Kendi linkini açınca takip modundan çıkıp kendi yayınına başlar
      followingHostId = null;
      followingHostName = null;
      updateFollowBadge();

      isLinkBarOpen = false;
      syncLinkBarVisibility();

      loadSourceInPlayer({
        videoId: parsed.videoId,
        listId: parsed.listId,
        startSec: 0,
        autoplay: true,
        isShorts: isYouTubeShortsUrl(raw),
      });
      emitHostBroadcast(false);
      onStateChange?.();
    });

    popupEl = el;
    layer.appendChild(el);
    syncLinkBarVisibility();
    updateFollowBadge();
    renderHudInPlace();
    applyGeometry();
  };

  const updateHud = (hud: YouTubeTableHudSnapshot | null): void => {
    latestHud = hud;
    if (popupEl) {
      renderHudInPlace();
    }
  };

  const open = (): void => {
    ensurePopupMounted();
    isPopupOpen = true;
    isMinimized = false;
    isLinkBarOpen = currentVideoId === null && currentListId === null;
    if (popupEl) {
      popupEl.style.display = 'flex';
      const minBtn = popupEl.querySelector<HTMLButtonElement>(
        '[data-yt-role="minimize"]',
      );
      if (minBtn) minBtn.textContent = '−';
      syncLinkBarVisibility();
      updateFollowBadge();
      renderHudInPlace();
      applyGeometry();
    }
    onStateChange?.();
  };

  const followRemote = (state: MediaBroadcastState): void => {
    if (!state.videoId && !state.listId) return;

    // Daha önce kendi yayınımızı yapıyorsak önce durdurup başkasını takip ederiz
    if (followingHostId === null && (currentVideoId || currentListId)) {
      emitHostBroadcast(true);
    }

    followingHostId = state.hostPlayerId;
    followingHostName = state.hostDisplayName;
    ensurePopupMounted();
    isPopupOpen = true;
    isMinimized = false;
    isLinkBarOpen = false;

    if (popupEl) {
      popupEl.style.display = 'flex';
      const minBtn = popupEl.querySelector<HTMLButtonElement>(
        '[data-yt-role="minimize"]',
      );
      if (minBtn) minBtn.textContent = '−';
      syncLinkBarVisibility();
      updateFollowBadge();
      renderHudInPlace();
      applyGeometry();
    }

    const startSec = computeEffectiveMediaPosition(state, Date.now());
    loadSourceInPlayer({
      videoId: state.videoId,
      listId: state.listId,
      startSec,
      autoplay: state.playbackState === 'playing',
    });
    onStateChange?.();
  };

  const handleRemoteMediaStates = (
    states: ReadonlyMap<string, MediaBroadcastState>,
  ): void => {
    if (!followingHostId || !isPopupOpen) return;
    const remote = states.get(followingHostId);
    if (!remote || (!remote.videoId && !remote.listId)) {
      const prevName = followingHostName ?? 'Arkadaşın';
      followingHostId = null;
      followingHostName = null;
      updateFollowBadge();
      onNotify?.(`${prevName} yayını kapattı.`);
      onStateChange?.();
      return;
    }

    followingHostName = remote.hostDisplayName;
    updateFollowBadge();

    const targetPos = computeEffectiveMediaPosition(remote, Date.now());

    // Yayın sahibi yeni videoya geçtiyse hemen o videoya geç
    if (remote.videoId && remote.videoId !== currentVideoId) {
      loadSourceInPlayer({
        videoId: remote.videoId,
        listId: remote.listId,
        startSec: targetPos,
        autoplay: remote.playbackState === 'playing',
      });
      return;
    }

    if (!ytPlayer || !ytPlayerReady) return;
    suppressingRemoteEchoUntilMs = Date.now() + 900;

    try {
      const localPos = ytPlayer.getCurrentTime() || 0;
      const drift = Math.abs(localPos - targetPos);
      if (drift > 1.8) {
        ytPlayer.seekTo(targetPos, true);
      }

      const localState = ytPlayer.getPlayerState();
      if (remote.playbackState === 'playing' && localState !== YT_STATE_PLAYING) {
        ytPlayer.playVideo();
      } else if (
        remote.playbackState === 'paused' &&
        localState === YT_STATE_PLAYING
      ) {
        ytPlayer.pauseVideo();
      }
    } catch {
      // Sessizce yoksay
    }
  };

  const close = (): void => {
    const wasHosting =
      followingHostId === null && (currentVideoId !== null || currentListId !== null);
    isPopupOpen = false;
    isMinimized = false;
    isLinkBarOpen = true;
    isQualityMenuOpen = false;
    reportedQualityLabel = null;
    currentVideoId = null;
    currentListId = null;
    followingHostId = null;
    followingHostName = null;
    pendingLoad = null;
    stopTimers();

    if (wasHosting) {
      emitHostBroadcast(true);
    }

    if (ytPlayer) {
      try {
        ytPlayer.destroy();
      } catch {
        // Yoksay
      }
      ytPlayer = null;
      ytPlayerReady = false;
    }
    if (fallbackIframeEl) {
      fallbackIframeEl.src = 'about:blank';
      fallbackIframeEl.style.display = 'none';
    }
    if (popupEl) {
      popupEl.remove();
      popupEl = null;
      bodyEl = null;
      playerHostEl = null;
      clickShieldEl = null;
      fallbackIframeEl = null;
      placeholderEl = null;
      barEl = null;
      linkBtnEl = null;
      hudDeckBtn = null;
      hudIndEl = null;
      hudLimitsEl = null;
      controlsBarEl = null;
      centerControlsEl = null;
      centerPlayBtnEl = null;
      playPauseBtnEl = null;
      seekInputEl = null;
      timeLabelEl = null;
      muteBtnEl = null;
      volInputEl = null;
      qualityBtnEl = null;
      qualityMenuEl = null;
      followBadgeEl = null;
      osdEl = null;
    }
    isOverlayVisible = false;
    isMouseInsideBody = false;
    lastSeekTarget = null;
    onStateChange?.();
  };

  const toggle = (): void => {
    if (!isPopupOpen || isMinimized) {
      open();
    } else {
      isMinimized = true;
      if (popupEl) {
        const minBtn = popupEl.querySelector<HTMLButtonElement>(
          '[data-yt-role="minimize"]',
        );
        if (minBtn) minBtn.textContent = '▢';
        applyGeometry();
      }
      onStateChange?.();
    }
  };

  const destroy = (): void => {
    close();
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
    window.removeEventListener('keydown', handleKeyDown);
  };

  return {
    open,
    toggle,
    close,
    followRemote,
    handleRemoteMediaStates,
    getFollowingHostId: () => followingHostId,
    updateHud,
    isOpen: () => isPopupOpen,
    isPlaying: () => currentVideoId !== null || currentListId !== null,
    destroy,
  };
}
