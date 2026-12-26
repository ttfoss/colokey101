import { TileColor } from '../core/types';

export type TileLabelMode = 'letters' | 'symbols';

export interface TileColorStyle {
  readonly hex: string;
  readonly glyphColor: string;
  readonly letter: 'A' | 'B' | 'C' | 'D';
  readonly symbol: '▲' | '●' | '■' | '★';
  readonly turkishName: string;
}

/**
 * Memory Bank'te sabitlenen erişilebilir taş renkleri ve harf/sembol eşleşmeleri.
 * Renk tonları kesinlikle değiştirilmez; tek kaynak bu dosyadır.
 */
export const TILE_COLOR_PALETTE: Readonly<Record<TileColor, TileColorStyle>> =
  Object.freeze({
    black: Object.freeze({
      hex: '#000000',
      glyphColor: '#FFFFFF',
      letter: 'A',
      symbol: '▲',
      turkishName: 'Siyah',
    }),
    blue: Object.freeze({
      hex: '#0049F2',
      glyphColor: '#FFFFFF',
      letter: 'B',
      symbol: '●',
      turkishName: 'Mavi',
    }),
    red: Object.freeze({
      hex: '#BF2600',
      glyphColor: '#FFFFFF',
      letter: 'C',
      symbol: '■',
      turkishName: 'Kırmızı',
    }),
    yellow: Object.freeze({
      hex: '#FFBE26',
      glyphColor: '#000000',
      letter: 'D',
      symbol: '★',
      turkishName: 'Sarı',
    }),
  });

/**
 * Masa, ıstaka, taş yüzeyi ve kırmızı-yeşil renk körlüğü uyumlu arayüz paleti.
 * Uyarı ve seçim durumlarında kırmızı veya yeşil kullanılmaz.
 */
export const UI_THEME = Object.freeze({
  stageWidth: 1280,
  stageHeight: 720,
  tableBg: '#24384A',
  tableSurface: '#1D2E3E',
  tableCardBg: '#2A4156',
  textCream: '#F4ECDC',
  textMuted: '#CBD5DF',
  tileBg: '#FBF3DC',
  tileBorder: '#B9B09A',
  okeyGoldLight: '#F6D667',
  okeyGoldMid: '#D9A21B',
  okeyGoldDarkBorder: '#2D1F04',
  rackWoodTop: '#7B4E2D',
  rackWoodMid: '#643D21',
  rackWoodDark: '#472914',
  rackRail: '#3A2110',
  selectionWhite: '#FFFFFF',
  accentBlue: '#5BA4F5',
  warningAmber: '#F2B84B',
  warningAmberText: '#1C1404',
});

export function getTileBadgeGlyph(
  color: TileColor,
  mode: TileLabelMode,
): string {
  const style = TILE_COLOR_PALETTE[color];
  return mode === 'symbols' ? style.symbol : style.letter;
}
