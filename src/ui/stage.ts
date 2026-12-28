import { UI_THEME } from './theme';

export type StageLayoutMode = 'fixed-game' | 'fluid-menu';

export interface StageController {
  readonly root: HTMLDivElement;
  readonly stage: HTMLDivElement;
  readonly portraitOverlay: HTMLDivElement;
  readonly getScale: () => number;
  readonly setLayoutMode: (mode: StageLayoutMode) => void;
  readonly clientToStage: (clientX: number, clientY: number) => {
    x: number;
    y: number;
  };
  readonly update: () => void;
  readonly destroy: () => void;
}

/**
 * Oyun içi: sabit 1280x720 sahneyi oranı bozulmadan ekrana sığdırır.
 * Ana menü ('fluid-menu'): doğrudan yüzdelik oranlarla ekrana göre konumlanır.
 * Boşluklar masa renginde (#24384A) kalır; dikey telefonda "Telefonu yatay çevir" gösterilir.
 */
export function createFixedStage(mountTarget: HTMLElement): StageController {
  const root = document.createElement('div');
  root.className = 'viewport-shell';

  const stage = document.createElement('div');
  stage.className = 'fixed-stage';
  stage.style.width = `${UI_THEME.stageWidth}px`;
  stage.style.height = `${UI_THEME.stageHeight}px`;

  const portraitOverlay = document.createElement('div');
  portraitOverlay.className = 'portrait-overlay';
  portraitOverlay.setAttribute('role', 'alert');
  portraitOverlay.setAttribute('aria-live', 'polite');
  portraitOverlay.innerHTML = `
    <div class="portrait-overlay__card">
      <div class="portrait-overlay__icon" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">
          <rect x="20" y="8" width="24" height="44" rx="4" />
          <circle cx="32" cy="45" r="1.8" fill="currentColor" stroke="none" />
          <path d="M50 22a16 16 0 0 1 2 20" />
          <polyline points="56 38 52 43 47 39" />
        </svg>
      </div>
      <div class="portrait-overlay__title">Telefonu yatay çevir</div>
      <div class="portrait-overlay__desc">Oyun masası yalnızca yatay ekranda oynanır.</div>
    </div>
  `;

  root.appendChild(stage);
  root.appendChild(portraitOverlay);
  mountTarget.innerHTML = '';
  mountTarget.appendChild(root);

  let currentScale = 1;
  let layoutMode: StageLayoutMode = 'fixed-game';

  const isPortraitPhoneLike = (vw: number, vh: number): boolean => {
    if (vh <= vw) return false;
    const coarsePointer =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    return coarsePointer || vw <= 900;
  };

  const update = (): void => {
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;

    if (layoutMode === 'fluid-menu') {
      root.classList.add('viewport-shell--fluid');
      stage.classList.add('fixed-stage--fluid');
      root.style.height = `${Math.round(vh)}px`;
      stage.style.width = '100%';
      stage.style.height = '100%';
      stage.style.transform = 'none';
      currentScale = 1;
      root.style.setProperty('--stage-scale', '1');
    } else {
      root.classList.remove('viewport-shell--fluid');
      stage.classList.remove('fixed-stage--fluid');
      root.style.height = '';
      stage.style.width = `${UI_THEME.stageWidth}px`;
      stage.style.height = `${UI_THEME.stageHeight}px`;

      const scale = Math.min(vw / UI_THEME.stageWidth, vh / UI_THEME.stageHeight);
      currentScale = Number.isFinite(scale) && scale > 0 ? scale : 1;

      stage.style.transform = `scale(${currentScale})`;
      root.style.setProperty('--stage-scale', String(currentScale));
    }

    const showPortrait =
      layoutMode === 'fixed-game' && isPortraitPhoneLike(vw, vh);
    portraitOverlay.classList.toggle('is-visible', showPortrait);
    stage.setAttribute('aria-hidden', showPortrait ? 'true' : 'false');
  };

  const setLayoutMode = (mode: StageLayoutMode): void => {
    if (layoutMode === mode) return;
    layoutMode = mode;
    update();
  };

  const clientToStage = (clientX: number, clientY: number) => {
    const rect = stage.getBoundingClientRect();
    if (layoutMode === 'fluid-menu') {
      return {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
    }
    const scaleX = rect.width / UI_THEME.stageWidth || currentScale || 1;
    const scaleY = rect.height / UI_THEME.stageHeight || currentScale || 1;
    return {
      x: (clientX - rect.left) / scaleX,
      y: (clientY - rect.top) / scaleY,
    };
  };

  update();
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  window.visualViewport?.addEventListener('resize', update);

  const destroy = (): void => {
    window.removeEventListener('resize', update);
    window.removeEventListener('orientationchange', update);
    window.visualViewport?.removeEventListener('resize', update);
  };

  return {
    root,
    stage,
    portraitOverlay,
    getScale: () => currentScale,
    setLayoutMode,
    clientToStage,
    update,
    destroy,
  };
}
