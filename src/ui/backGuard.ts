export interface HistoryLike {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export interface LocationLike {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

export interface WindowLike {
  readonly history: HistoryLike;
  readonly location: LocationLike;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface BackGuardOptions {
  /**
   * Geri tuşuna veya geri kaydırma hareketine basıldığında çağrılır.
   * Açık bir panel/menü/pencere kapatıldıysa true, hiçbir şey açık değilse false döner.
   */
  readonly onBack: () => boolean;
  /**
   * Sayfa kapatılırken veya yenilenirken tarayıcı uyarısı gösterilsin mi?
   */
  readonly shouldWarnOnUnload?: () => boolean;
  readonly win?: WindowLike;
}

export interface BackGuardController {
  readonly getCurrentUrl: () => string;
  readonly destroy: () => void;
}

const GUARD_MARKER = '__okey_back_guard__';

/**
 * Telefonda geri tuşu ve geri kaydırma hareketinin oyundan/odadan çıkmasını engeller:
 * - History API ile oda linkini (pathname + search + hash) hiç bozmadan koruma kaydı tutar.
 * - Art arda geri basılsa dahi her popstate'te aynı URL yeniden itilerek çıkış engellenir.
 * - Açık panel/menü/pencere varsa yalnızca en üsttekini kapatır; yoksa hiçbir şey yapmaz.
 * - Sekme kapatılırken / yenilenirken tarayıcının desteklediği yerde uyarı verir.
 */
export function installBackGuard(options: BackGuardOptions): BackGuardController {
  const win: WindowLike = options.win ?? window;
  let seq = 1;

  const getUrl = (): string =>
    `${win.location.pathname}${win.location.search}${win.location.hash}`;

  const pushGuardEntry = (): void => {
    const url = getUrl();
    try {
      win.history.pushState({ [GUARD_MARKER]: true, seq: seq++ }, '', url);
    } catch {
      // Kısıtlı ortamda sessizce yoksay
    }
  };

  // İlk girişte iki kayıtlı koruma: mevcut URL korunur, geri basınca popstate yakalanır
  try {
    win.history.replaceState({ [GUARD_MARKER]: 'base', seq: 0 }, '', getUrl());
  } catch {
    // Sessizce devam et
  }
  pushGuardEntry();

  const handlePopState = (): void => {
    // Oda linkini bozmadan koruma kaydını hemen geri koy (art arda basmaya dayanıklı)
    pushGuardEntry();
    options.onBack();
  };

  const handleBeforeUnload = (event: Event): void => {
    if (!options.shouldWarnOnUnload || !options.shouldWarnOnUnload()) {
      return;
    }
    event.preventDefault();
    (event as BeforeUnloadEvent).returnValue = '';
  };

  win.addEventListener('popstate', handlePopState);
  win.addEventListener('beforeunload', handleBeforeUnload);

  return {
    getCurrentUrl: getUrl,
    destroy: () => {
      win.removeEventListener('popstate', handlePopState);
      win.removeEventListener('beforeunload', handleBeforeUnload);
    },
  };
}
