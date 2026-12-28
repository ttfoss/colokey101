import { NumberTile } from '../core/types';
import {
  TILE_COLOR_PALETTE,
  TileLabelMode,
  UI_THEME,
  getTileBadgeGlyph,
} from './theme';

const LAST_YT_URL_KEY = 'colokey101_last_yt_url_v1';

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
}

/**
 * Her türlü YouTube / YouTube Music / Shorts / youtu.be linkini veya
 * 11 karakterlik video ID'sini gizlilik dostu embed URL'sine çevirir.
 */
export function parseYouTubeEmbedUrl(rawInput: string): ParsedYouTubeSource | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Doğrudan 11 karakterlik video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/${trimmed}?autoplay=1&rel=0`,
      label: trimmed,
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
    const listQuery =
      listId && /^[A-Za-z0-9_-]+$/.test(listId)
        ? `&list=${encodeURIComponent(listId)}`
        : '';
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0${listQuery}`,
      label: videoId,
    };
  }

  // Yalnızca oynatma listesi linki (ör. youtube.com/playlist?list=...)
  if (listId && /^[A-Za-z0-9_-]+$/.test(listId)) {
    return {
      embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listId)}&autoplay=1&rel=0`,
      label: 'Oynatma listesi',
    };
  }

  return null;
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

export interface YouTubePopupController {
  readonly open: () => void;
  readonly toggle: () => void;
  readonly close: () => void;
  readonly updateHud: (hud: YouTubeTableHudSnapshot | null) => void;
  readonly isOpen: () => boolean;
  readonly isPlaying: () => boolean;
  readonly destroy: () => void;
}

export function createYouTubePopupController(opts: {
  readonly layer: HTMLDivElement;
  readonly clientToStage: (x: number, y: number) => { x: number; y: number };
  readonly onDrawDeck?: () => void;
  readonly onStateChange?: () => void;
}): YouTubePopupController {
  const { layer, clientToStage, onDrawDeck, onStateChange } = opts;

  let popupEl: HTMLDivElement | null = null;
  let iframeEl: HTMLIFrameElement | null = null;
  let barEl: HTMLFormElement | null = null;
  let linkBtnEl: HTMLButtonElement | null = null;
  let hudDeckBtn: HTMLButtonElement | null = null;
  let hudIndEl: HTMLSpanElement | null = null;
  let hudLimitsEl: HTMLDivElement | null = null;

  let isPopupOpen = false;
  let isMinimized = false;
  let isLinkBarOpen = true;
  let currentEmbedUrl: string | null = null;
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

  let moveDrag: {
    pointerId: number;
    startStageX: number;
    startStageY: number;
    origX: number;
    origY: number;
  } | null = null;

  let resizeDrag: {
    pointerId: number;
    startStageX: number;
    startStageY: number;
    origW: number;
    origH: number;
  } | null = null;

  const clampGeometry = (): void => {
    boxW = Math.max(MIN_W, Math.min(MAX_W, Math.round(boxW)));
    boxH = Math.max(MIN_H, Math.min(MAX_H, Math.round(boxH)));
    const curW = isMinimized ? 290 : boxW;
    boxX = Math.max(8, Math.min(UI_THEME.stageWidth - curW - 8, Math.round(boxX)));
    boxY = Math.max(8, Math.min(UI_THEME.stageHeight - 44, Math.round(boxY)));
  };

  const applyGeometry = (): void => {
    if (!popupEl) return;
    clampGeometry();
    popupEl.style.left = `${boxX}px`;
    popupEl.style.top = `${boxY}px`;
    popupEl.style.width = isMinimized ? '290px' : `${boxW}px`;
    popupEl.style.height = isMinimized ? '38px' : `${boxH}px`;
    popupEl.classList.toggle('yt-popup--minimized', isMinimized);
  };

  const syncLinkBarVisibility = (): void => {
    if (barEl) {
      barEl.classList.toggle('is-collapsed', !isLinkBarOpen);
    }
    if (linkBtnEl) {
      linkBtnEl.classList.toggle('yt-popup__icon-btn--active', isLinkBarOpen);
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

  const handlePointerMove = (e: PointerEvent): void => {
    if (moveDrag && e.pointerId === moveDrag.pointerId) {
      const pos = clientToStage(e.clientX, e.clientY);
      boxX = moveDrag.origX + (pos.x - moveDrag.startStageX);
      boxY = moveDrag.origY + (pos.y - moveDrag.startStageY);
      applyGeometry();
    } else if (resizeDrag && e.pointerId === resizeDrag.pointerId) {
      const pos = clientToStage(e.clientX, e.clientY);
      boxW = resizeDrag.origW + (pos.x - resizeDrag.startStageX);
      boxH = resizeDrag.origH + (pos.y - resizeDrag.startStageY);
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

  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerUp);

  const ensurePopupMounted = (): void => {
    if (popupEl) return;

    const el = document.createElement('div');
    el.className = 'yt-popup';
    el.addEventListener('click', (e) => e.stopPropagation());

    // Tek kompakt üst çubuk: Deste + Gösterge + Barajlar + Link / Küçült / Kapat
    const head = document.createElement('div');
    head.className = 'yt-popup__head';
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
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
    el.appendChild(head);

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
    el.appendChild(bar);

    const errEl = document.createElement('div');
    errEl.className = 'yt-popup__err';
    errEl.style.display = 'none';
    el.appendChild(errEl);

    // Video gövdesi
    const body = document.createElement('div');
    body.className = 'yt-popup__body';

    const placeholder = document.createElement('div');
    placeholder.className = 'yt-popup__placeholder';
    placeholder.textContent =
      'YouTube linkini yukarıya yapıştırıp "Aç" dediğinde çubuk otomatik gizlenir ve video tüm alanı kaplar.';
    body.appendChild(placeholder);

    const frame = document.createElement('iframe');
    frame.className = 'yt-popup__frame';
    frame.style.display = 'none';
    frame.setAttribute(
      'allow',
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
    );
    frame.setAttribute('allowfullscreen', 'true');
    frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.title = 'YouTube Oynatıcı';
    body.appendChild(frame);
    iframeEl = frame;

    el.appendChild(body);

    // Sağ alt köşeden serbestçe büyüt / küçült tutamacı
    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'yt-popup__resize';
    resizeHandle.title = 'Boyutlandır';
    resizeHandle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isMinimized) return;
      const pos = clientToStage(e.clientX, e.clientY);
      resizeDrag = {
        pointerId: e.pointerId,
        startStageX: pos.x,
        startStageY: pos.y,
        origW: boxW,
        origH: boxH,
      };
      el.classList.add('yt-popup--interacting');
    });
    el.appendChild(resizeHandle);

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
      currentEmbedUrl = parsed.embedUrl;
      placeholder.style.display = 'none';
      frame.style.display = 'block';
      frame.src = parsed.embedUrl;
      // Video açılınca link çubuğunu otomatik kapat ki video maksimum alanı kaplasın
      isLinkBarOpen = false;
      syncLinkBarVisibility();
      onStateChange?.();
    });

    popupEl = el;
    layer.appendChild(el);
    syncLinkBarVisibility();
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
    isLinkBarOpen = currentEmbedUrl === null;
    if (popupEl) {
      popupEl.style.display = 'flex';
      const minBtn = popupEl.querySelector<HTMLButtonElement>(
        '[data-yt-role="minimize"]',
      );
      if (minBtn) minBtn.textContent = '−';
      syncLinkBarVisibility();
      renderHudInPlace();
      applyGeometry();
    }
    onStateChange?.();
  };

  const close = (): void => {
    isPopupOpen = false;
    isMinimized = false;
    isLinkBarOpen = true;
    currentEmbedUrl = null;
    if (iframeEl) {
      iframeEl.src = 'about:blank';
      iframeEl.style.display = 'none';
    }
    if (popupEl) {
      popupEl.remove();
      popupEl = null;
      iframeEl = null;
      barEl = null;
      linkBtnEl = null;
      hudDeckBtn = null;
      hudIndEl = null;
      hudLimitsEl = null;
    }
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
  };

  return {
    open,
    toggle,
    close,
    updateHud,
    isOpen: () => isPopupOpen,
    isPlaying: () => currentEmbedUrl !== null,
    destroy,
  };
}
