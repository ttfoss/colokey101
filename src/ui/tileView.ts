import { isRealOkey } from '../core/tiles';
import { OkeySpec, Tile } from '../core/types';
import {
  TILE_COLOR_PALETTE,
  TileLabelMode,
  getTileBadgeGlyph,
} from './theme';

export type TileRenderSize = 'rack' | 'table' | 'corner' | 'center' | 'panel';

export interface RenderTileOptions {
  readonly tile: Tile;
  readonly okeySpec: OkeySpec;
  readonly labelMode: TileLabelMode;
  readonly size: TileRenderSize;
  readonly customWidthPx?: number;
  readonly selected?: boolean;
  readonly selectionOrder?: number | null;
  readonly interactive?: boolean;
}

/**
 * Sahte okey için büyük, siyah, klasik yonca benzeri özgün motif (★ kullanılmaz).
 */
const FAKE_JOKER_SVG = `
  <svg class="tile__fake-motif" viewBox="0 0 64 64" aria-hidden="true">
    <path d="M32 7 C38 7 42 12 40 19 C39 23 36 26 33.5 28.5 C36 26 39 23 43 22 C50 20 57 25 57 32 C57 39 50 44 43 42 C39 41 36 38 33.5 35.5 C36 38 39 41 40 45 C42 52 38 57 32 57 C26 57 22 52 24 45 C25 41 28 38 30.5 35.5 C28 38 25 41 21 42 C14 44 7 39 7 32 C7 25 14 20 21 22 C25 23 28 26 30.5 28.5 C28 26 25 23 24 19 C22 12 26 7 32 7 Z" fill="#111111" />
    <circle cx="32" cy="17.5" r="5.2" fill="#FBF3DC" />
    <circle cx="46.5" cy="32" r="5.2" fill="#FBF3DC" />
    <circle cx="32" cy="46.5" r="5.2" fill="#FBF3DC" />
    <circle cx="17.5" cy="32" r="5.2" fill="#FBF3DC" />
    <circle cx="32" cy="17.5" r="2.6" fill="#111111" />
    <circle cx="46.5" cy="32" r="2.6" fill="#111111" />
    <circle cx="32" cy="46.5" r="2.6" fill="#111111" />
    <circle cx="17.5" cy="32" r="2.6" fill="#111111" />
    <polygon points="32,26 38,32 32,38 26,32" fill="#FBF3DC" />
    <circle cx="32" cy="32" r="2.6" fill="#111111" />
  </svg>
`;

export function createTileElement(options: RenderTileOptions): HTMLDivElement {
  const {
    tile,
    okeySpec,
    labelMode,
    size,
    customWidthPx,
    selected = false,
    selectionOrder = null,
    interactive = false,
  } = options;

  const isOkey = isRealOkey(tile, okeySpec);

  const el = document.createElement('div');
  el.className = `tile tile--${size}`;
  if (isOkey) {
    el.classList.add('tile--real-okey');
  }
  if (selected) {
    el.classList.add('tile--selected');
  }
  if (interactive) {
    el.classList.add('tile--interactive');
  }
  el.dataset.tileId = String(tile.id);

  if (customWidthPx !== undefined) {
    const w = customWidthPx;
    const h = Math.round(w * 1.28);
    const numSize = isOkey ? Math.round(w * 0.4) : Math.round(w * 0.48);
    const circleSize = isOkey ? Math.round(w * 0.41) : Math.round(w * 0.49);
    const glyphSize = Math.max(9, Math.round(circleSize * 0.6));
    const motifSize = Math.round(w * 0.72);
    const goldPad = Math.max(2, Math.round(w * 0.075));

    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.borderRadius = `${Math.max(4, Math.round(w * 0.12))}px`;
    el.style.setProperty('--dyn-num', `${numSize}px`);
    el.style.setProperty('--dyn-circle', `${circleSize}px`);
    el.style.setProperty('--dyn-glyph', `${glyphSize}px`);
    el.style.setProperty('--dyn-motif', `${motifSize}px`);
    el.style.setProperty('--dyn-gold-pad', `${goldPad}px`);
    el.classList.add('tile--dynamic');
  }

  const face = document.createElement('div');
  face.className = 'tile__face';

  if (tile.kind === 'fake_joker') {
    el.classList.add('tile--fake-joker');
    el.setAttribute('aria-label', 'Sahte Okey');
    face.innerHTML = FAKE_JOKER_SVG;
  } else {
    const colorStyle = TILE_COLOR_PALETTE[tile.color];
    const badgeGlyph = getTileBadgeGlyph(tile.color, labelMode);

    el.setAttribute(
      'aria-label',
      `${colorStyle.turkishName} ${tile.number}${isOkey ? ' (Okey)' : ''}`,
    );

    const numEl = document.createElement('span');
    numEl.className = 'tile__number';
    numEl.textContent = String(tile.number);
    numEl.style.color = colorStyle.hex;

    const circleEl = document.createElement('span');
    circleEl.className = 'tile__circle';
    circleEl.style.backgroundColor = colorStyle.hex;
    circleEl.style.color = colorStyle.glyphColor;
    circleEl.textContent = badgeGlyph;

    face.appendChild(numEl);
    face.appendChild(circleEl);
  }

  el.appendChild(face);

  if (selectionOrder !== null && selectionOrder > 0) {
    const orderBadge = document.createElement('span');
    orderBadge.className = 'tile__order-badge';
    orderBadge.textContent = String(selectionOrder);
    el.appendChild(orderBadge);
  }

  return el;
}
