// 画像の変換設定（形式・サイズ倍率・画質）。容量・大きさの表示（formatBytes・baseName）は src/lib/format.ts。
/** 書き出す形式。 */
export type Format = 'jpeg' | 'png';
/** 設定で選ぶ形式。auto は画像ごとに、PNG でも JPEG と同じくらいに収まる画像（スクリーンショット・図）を PNG、写真を JPEG にする。 */
export type FormatChoice = 'auto' | Format;

export const FORMAT_LABELS: Record<FormatChoice, string> = {
  auto: '自動',
  jpeg: 'JPEG',
  png: 'PNG',
};

/** 変換設定。複数の画像で同じものを共有するため、書き換えずに新しいものと置き換える。 */
export interface Settings {
  readonly format: FormatChoice;
  /** 画像の大きさの倍率（1〜100%）。100 は元のまま。 */
  readonly scale: number;
  /** JPEG の画質（1〜100）。形式が自動のとき、100 未満にすると JPEG で書き出す。 */
  readonly quality: number;
}

/** JPEG の画質の最大値・初期値（%）。 */
export const MAX_QUALITY = 100;

/** 大きさの倍率の範囲（%）。 */
export const MIN_SCALE = 1;
export const MAX_SCALE = 100;

export const defaultSettings = (): Settings => ({
  format: 'auto',
  scale: MAX_SCALE,
  quality: MAX_QUALITY,
});

/** 大きさの倍率を 1〜100 の整数に収める。不正な値は 100（元のまま）にする。 */
export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return MAX_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value)));
}

export const extension = (format: Format) => (format === 'jpeg' ? 'jpg' : 'png');

export const mimeType = (format: Format): 'image/jpeg' | 'image/png' =>
  format === 'jpeg' ? 'image/jpeg' : 'image/png';
