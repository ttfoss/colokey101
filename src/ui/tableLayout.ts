export interface MeldBoxDimensions {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly groupSizes: readonly number[];
  readonly maxTileWidth?: number;
  readonly minTileWidth?: number;
}

export interface AutoFitMeldLayout {
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly groupGapX: number;
  readonly groupGapY: number;
}

/**
 * Her oyuncunun masa per alanına sığacak en büyük taş genişliğini
 * 48 px'ten başlayarak 32 px'e kadar otomatik hesaplar.
 * Perler üst üste binmez ve alanın dışına taşmaz.
 */
export function computeAutoFitTileSize(
  params: MeldBoxDimensions,
): AutoFitMeldLayout {
  const maxW = params.maxTileWidth ?? 48;
  const minW = params.minTileWidth ?? 32;
  const { innerWidth, innerHeight, groupSizes } = params;

  if (groupSizes.length === 0) {
    return {
      tileWidth: maxW,
      tileHeight: Math.round(maxW * 1.28),
      groupGapX: 10,
      groupGapY: 8,
    };
  }

  for (let tileW = maxW; tileW >= minW; tileW--) {
    const tileH = Math.round(tileW * 1.28);
    const tileGap = tileW >= 40 ? 2 : 1;
    const groupPad = tileW >= 40 ? 6 : 4;
    const groupGapX = tileW >= 42 ? 10 : tileW >= 36 ? 7 : 5;
    const groupGapY = tileW >= 42 ? 8 : tileW >= 36 ? 6 : 4;

    let rowWidth = 0;
    let rows = 1;
    let fitsWidth = true;

    for (const count of groupSizes) {
      const groupW = count * tileW + Math.max(0, count - 1) * tileGap + groupPad;
      if (groupW > innerWidth) {
        fitsWidth = false;
        break;
      }
      if (rowWidth === 0) {
        rowWidth = groupW;
      } else if (rowWidth + groupGapX + groupW <= innerWidth) {
        rowWidth += groupGapX + groupW;
      } else {
        rows++;
        rowWidth = groupW;
      }
    }

    if (!fitsWidth) continue;

    const groupH = tileH + groupPad;
    const totalH = rows * groupH + Math.max(0, rows - 1) * groupGapY;
    if (totalH <= innerHeight) {
      return {
        tileWidth: tileW,
        tileHeight: tileH,
        groupGapX,
        groupGapY,
      };
    }
  }

  return {
    tileWidth: minW,
    tileHeight: Math.round(minW * 1.28),
    groupGapX: 5,
    groupGapY: 4,
  };
}
