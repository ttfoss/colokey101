import { UI_THEME } from './theme';

const LAST_YT_URL_KEY = 'colokey101_last_yt_url_v1';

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
  readonly isOpen: () => boolean;
  readonly isPlaying: () => boolean;
  readonly destroy: () => void;
}

export function createYouTubePopupController(opts: {
  readonly layer: HTMLDivElement;
  readonly clientToStage: (x: number, y: number) => { x: number; y: number };
  readonly onStateChange?: () => void;
}): YouTubePopupController {
  const { layer, clientToStage, onStateChange } = opts;

  let popupEl: HTMLDivElement | null = null;
  let iframeEl: HTMLIFrameElement | null = null;
  let isPopupOpen = false;
  let isMinimized = false;
  let currentEmbedUrl: string | null = null;

  // Sabit 1280x720 sahne koordinatları (alt ıstakayı kapatmayacak şekilde üst-orta)
  let boxX = 430;
  let boxY = 52;
  let boxW = 420;
  let boxH = 282;

  const MIN_W = 250;
  const MAX_W = 760;
  const MIN_H = 186;
  const MAX_H = 468;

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
    boxX = Math.max(8, Math.min(UI_THEME.stageWidth - boxW - 8, Math.round(boxX)));
    boxY = Math.max(8, Math.min(UI_THEME.stageHeight - 48, Math.round(boxY)));
  };

  const applyGeometry = (): void => {
    if (!popupEl) return;
    clampGeometry();
    popupEl.style.left = `${boxX}px`;
    popupEl.style.top = `${boxY}px`;
    popupEl.style.width = isMinimized ? '210px' : `${boxW}px`;
    popupEl.style.height = isMinimized ? '38px' : `${boxH}px`;
    popupEl.classList.toggle('yt-popup--minimized', isMinimized);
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

    // Başlık (sürükleme çubuğu + küçült/büyüt + kapat)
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

    const title = document.createElement('span');
    title.className = 'yt-popup__title';
    title.textContent = '▶ YouTube';

    const headBtns = document.createElement('div');
    headBtns.className = 'yt-popup__head-btns';

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'yt-popup__icon-btn';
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

    headBtns.appendChild(minBtn);
    headBtns.appendChild(closeBtn);
    head.appendChild(title);
    head.appendChild(headBtns);
    el.appendChild(head);

    // URL giriş çubuğu
    const bar = document.createElement('form');
    bar.className = 'yt-popup__bar';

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
      'İzlemek veya dinlemek istediğin YouTube linkini yukarıya yapıştırıp "Aç" de.';
    body.appendChild(placeholder);

    const frame = document.createElement('iframe');
    frame.className = 'yt-popup__frame';
    frame.style.display = 'none';
    frame.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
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
      onStateChange?.();
    });

    popupEl = el;
    layer.appendChild(el);
    applyGeometry();
  };

  const open = (): void => {
    ensurePopupMounted();
    isPopupOpen = true;
    isMinimized = false;
    if (popupEl) {
      popupEl.style.display = 'flex';
      const minBtn = popupEl.querySelector<HTMLButtonElement>('.yt-popup__icon-btn');
      if (minBtn) minBtn.textContent = '−';
      applyGeometry();
    }
    onStateChange?.();
  };

  const close = (): void => {
    isPopupOpen = false;
    isMinimized = false;
    currentEmbedUrl = null;
    if (iframeEl) {
      iframeEl.src = 'about:blank';
      iframeEl.style.display = 'none';
    }
    if (popupEl) {
      popupEl.remove();
      popupEl = null;
      iframeEl = null;
    }
    onStateChange?.();
  };

  const toggle = (): void => {
    if (!isPopupOpen) {
      open();
    } else if (isMinimized) {
      open();
    } else {
      isMinimized = true;
      if (popupEl) {
        const minBtn = popupEl.querySelector<HTMLButtonElement>('.yt-popup__icon-btn');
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
    isOpen: () => isPopupOpen,
    isPlaying: () => currentEmbedUrl !== null,
    destroy,
  };
}
