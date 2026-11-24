import type { PageElement } from '../../engine/pdf/types';

interface PageBounds {
  top: number;
  bottom: number;
}

export const ZOOM_LEVELS = [25, 50, 75, 100, 125, 150, 200, 300] as const;
export type PreviewZoom = 'fit' | (typeof ZOOM_LEVELS)[number];
export function isPreviewZoom(value: unknown): value is PreviewZoom {
  return value === 'fit' || ZOOM_LEVELS.some((level) => level === value);
}
export function previewWidth(pageWidth: number, available: number, zoom: PreviewZoom) {
  return zoom === 'fit' ? Math.max(1, available) : (pageWidth * (96 / 72) * zoom) / 100;
}
export function stepZoom(currentPercent: number, direction: -1 | 1): PreviewZoom {
  return direction === 1
    ? (ZOOM_LEVELS.find((level) => level > currentPercent + 0.1) ?? 300)
    : ([...ZOOM_LEVELS].reverse().find((level) => level < currentPercent - 0.1) ?? 25);
}

/** 上端付近で読んでいるページを選ぶ。余白では次のページ、末尾では最終ページ。 */
export function currentPreviewPage(
  pages: readonly PageBounds[],
  viewport: PageBounds,
  atEnd: boolean,
): number {
  if (!pages.length || viewport.bottom <= viewport.top) return -1;
  if (atEnd) return pages.length - 1;
  const readingLine = viewport.top + Math.min(24, (viewport.bottom - viewport.top) / 2);
  const index = pages.findIndex((page) => page.bottom > readingLine);
  return index < 0 ? pages.length - 1 : index;
}

/** ページ番号の入力を 1〜count の範囲へ収める。数字でなければ null。 */
export function parsePageNumber(input: string, count: number): number | null {
  if (count <= 0) return null;
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return null;
  return Math.min(count, Math.max(1, parsed));
}

/**
 * サムネイルのドラッグ先（overIndex の前または後）から、Editor.move に渡す移動先インデックスを返す。
 * 元の位置から変わらない場合は null。
 */
export function dropTargetIndex(
  fromIndex: number,
  overIndex: number,
  position: 'before' | 'after',
  length: number,
): number | null {
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(overIndex) ||
    fromIndex < 0 ||
    fromIndex >= length ||
    overIndex < 0 ||
    overIndex >= length
  )
    return null;
  const slot = position === 'before' ? overIndex : overIndex + 1;
  const target = fromIndex < slot ? slot - 1 : slot;
  return target === fromIndex ? null : target;
}

/** 細い線や小さな文字でも選びやすくするための最小当たり幅（ページ寸法に対する割合）。 */
const MIN_HIT_SPAN = 0.012;

/**
 * ページ上の正規化座標（0〜1）にある要素を1つ返す。
 * 重なっている場合は面積が最も小さい要素を優先し、同じ面積なら後ろ（手前に描かれたもの）を優先する。
 */
export function hitElement(
  elements: readonly PageElement[],
  x: number,
  y: number,
): PageElement | undefined {
  if (x < 0 || x > 1 || y < 0 || y > 1) return undefined;
  let best: PageElement | undefined;
  let bestArea = Infinity;
  for (const element of elements) {
    const { x: left, y: top, width, height } = element.bounds;
    const padX = width < MIN_HIT_SPAN ? (MIN_HIT_SPAN - width) / 2 : 0;
    const padY = height < MIN_HIT_SPAN ? (MIN_HIT_SPAN - height) / 2 : 0;
    if (
      x < left - padX ||
      x > left + width + padX ||
      y < top - padY ||
      y > top + height + padY
    )
      continue;
    const area = Math.max(0, width) * Math.max(0, height);
    if (!best || area < bestArea - 1e-9 || (Math.abs(area - bestArea) <= 1e-9 && element.index > best.index)) {
      best = element;
      bestArea = area;
    }
  }
  return best;
}
