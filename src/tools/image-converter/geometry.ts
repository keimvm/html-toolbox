import type { Mark } from './marks';

/** 時計回りの回転（度）。 */
export type Rotation = 0 | 90 | 180 | 270;
export interface Size {
  width: number;
  height: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Point = [x: number, y: number];

/**
 * 切り抜き・書き込み（矢印・枠・文字・番号・蛍光ペン・黒塗り）は、向きを直した元の画像の画素の座標で持つ。
 * 回転は最後に当てる。書き込みは描いた順に重ねる（重ね方は marks.ts の paintOrder）。
 */
export interface Edits {
  rotation: Rotation;
  crop: Rect | null;
  marks: Mark[];
}

export const noEdits = (): Edits => ({
  rotation: 0,
  crop: null,
  marks: [],
});

export const turn = (rotation: Rotation, quarter: 1 | -1) =>
  ((rotation + quarter * 90 + 360) % 360) as Rotation;

export const rotatedSize = (size: Size, rotation: Rotation): Size =>
  rotation % 180 ? { width: size.height, height: size.width } : { ...size };

/** 元の画像（size）の点を、回転した画像の点にする。 */
export function rotatePoint([x, y]: Point, size: Size, rotation: Rotation): Point {
  switch (rotation) {
    case 90:
      return [size.height - y, x];
    case 180:
      return [size.width - x, size.height - y];
    case 270:
      return [y, size.width - x];
    default:
      return [x, y];
  }
}

/** 回転した画像の点を、元の画像（size）の点に戻す。 */
export function unrotatePoint([x, y]: Point, size: Size, rotation: Rotation): Point {
  switch (rotation) {
    case 90:
      return [y, size.height - x];
    case 180:
      return [size.width - x, size.height - y];
    case 270:
      return [size.width - y, x];
    default:
      return [x, y];
  }
}

/** 切り抜き・回転した画像の点を、元の画像（source）の点に戻す。 */
export function sourcePoint(point: Point, source: Size, edits: Edits): Point {
  const crop = edits.crop ?? { x: 0, y: 0, ...source };
  const [x, y] = unrotatePoint(point, crop, edits.rotation);
  return [x + crop.x, y + crop.y];
}

/** 元の画像（source）の点を、切り抜き・回転した画像の点にする。切り抜いた範囲の外の点は、範囲の外の座標になる。 */
export function editedPoint([x, y]: Point, source: Size, edits: Edits): Point {
  const crop = edits.crop ?? { x: 0, y: 0, ...source };
  return rotatePoint([x - crop.x, y - crop.y], crop, edits.rotation);
}

/**
 * 画面に表示している画像と、元の画像の座標の行き来。
 * crop が真なら回転だけを当てた画像（切り抜く範囲を選ぶ画面）、偽なら切り抜き・回転した画像を、scale 倍で表示する。
 */
export interface ViewTransform {
  /** 表示している画像の大きさ（元の画像の画素）。 */
  size: Size;
  /** 元の画像の 1 px が、画面の何 px か。 */
  scale: number;
  toView(point: Point): Point;
  fromView(point: Point): Point;
}

export function viewTransform(
  source: Size,
  edits: Edits,
  { crop, scale }: { crop: boolean; scale: number },
): ViewTransform {
  const zoom = ([x, y]: Point, by: number): Point => [x * by, y * by];
  if (crop)
    return {
      size: rotatedSize(source, edits.rotation),
      scale,
      toView: (point) => zoom(rotatePoint(point, source, edits.rotation), scale),
      fromView: (point) => unrotatePoint(zoom(point, 1 / scale), source, edits.rotation),
    };
  return {
    size: editedSize(source, edits),
    scale,
    toView: (point) => zoom(editedPoint(point, source, edits), scale),
    fromView: (point) => sourcePoint(zoom(point, 1 / scale), source, edits),
  };
}

/** 編集の画面の表示倍率の段階（元の画像の 1 px が画面の何 px か）。ボタン・キーで1段ずつ動かす。 */
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8] as const;
export const MAX_ZOOM = 8;

/** 表示倍率を、画像の全体が収まる倍率（fit）から MAX_ZOOM の間に収める。fit 以下は null（全体を表示）。 */
export function clampZoom(zoom: number, fit: number): number | null {
  if (zoom <= fit * 1.001) return null;
  return Math.min(MAX_ZOOM, zoom);
}

/** 今の表示倍率（current）から1段拡大・縮小した表示倍率。全体まで縮めたら null。 */
export function stepZoom(current: number, fit: number, direction: 1 | -1): number | null {
  const next =
    direction === 1
      ? (ZOOM_STEPS.find((step) => step > current * 1.001) ?? MAX_ZOOM)
      : ([...ZOOM_STEPS].reverse().find((step) => step < current / 1.001) ?? fit);
  return clampZoom(next, fit);
}

/** Shift を押しながら囲むとき：start を角にして、縦横の長い方にそろえた正方形の反対の角。 */
export function squarePoint([x1, y1]: Point, [x2, y2]: Point): Point {
  const side = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
  return [x1 + Math.sign(x2 - x1 || 1) * side, y1 + Math.sign(y2 - y1 || 1) * side];
}

/** Shift を押しながら線を引くとき：start から見た向きを 45° 刻みにそろえた点。長さは変えない。 */
export function snapAngle([x1, y1]: Point, [x2, y2]: Point): Point {
  const length = Math.hypot(x2 - x1, y2 - y1);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(y2 - y1, x2 - x1) / step) * step;
  return [x1 + Math.cos(angle) * length, y1 + Math.sin(angle) * length];
}

/** 2点を対角とする長方形。 */
export function between([x1, y1]: Point, [x2, y2]: Point): Rect {
  const x = Math.min(x1, x2),
    y = Math.min(y1, y2);
  return { x, y, width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

export const corners = (rect: Rect): [Point, Point] => [
  [rect.x, rect.y],
  [rect.x + rect.width, rect.y + rect.height],
];

export function rotateRect(rect: Rect, size: Size, rotation: Rotation) {
  const [a, b] = corners(rect);
  return between(rotatePoint(a, size, rotation), rotatePoint(b, size, rotation));
}

export function unrotateRect(rect: Rect, size: Size, rotation: Rotation) {
  const [a, b] = corners(rect);
  return between(unrotatePoint(a, size, rotation), unrotatePoint(b, size, rotation));
}

/**
 * 画素の境目に合わせて外側へ広げ、画像の中に収める。
 * 黒塗りでは、範囲にかかる画素を残さないよう外側へ丸める。小さすぎる範囲は null。
 */
export function pixelRect(rect: Rect, bounds: Size, minimum = 2): Rect | null {
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(bounds.width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(bounds.height, Math.ceil(rect.y + rect.height));
  if (right - left < minimum || bottom - top < minimum) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 切り抜き・回転した後の大きさ。 */
export function editedSize(source: Size, edits: Edits): Size {
  return rotatedSize(edits.crop ?? source, edits.rotation);
}

/** 大きさの倍率（1〜100%）で縮めた大きさ。100 以上は元のまま、各辺は 1 px 以上にする。 */
export function scaleSize(size: Size, percent: number): Size {
  if (percent >= 100) return { ...size };
  const ratio = Math.max(1, percent) / 100;
  return {
    width: Math.max(1, Math.round(size.width * ratio)),
    height: Math.max(1, Math.round(size.height * ratio)),
  };
}

/** 長い辺を longSide 以下に縮めた大きさ。拡大はしない。 */
export function fitLongSide(size: Size, longSide: number | null): Size {
  const long = Math.max(size.width, size.height);
  if (!longSide || long <= longSide) return { ...size };
  const scale = longSide / long;
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

/** 画素数を maxPixels 以下に収めた大きさ。 */
export function fitPixels(size: Size, maxPixels: number): Size {
  const scale = Math.min(1, Math.sqrt(maxPixels / (size.width * size.height)));
  if (scale >= 1) return { ...size };
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

/** 長方形を bounds の中で動かす。端に着いたら止める。 */
export function moveRect(rect: Rect, bounds: Size, dx: number, dy: number): Rect {
  const clamp = (value: number, max: number) => Math.min(Math.max(0, value), max);
  return {
    ...rect,
    x: clamp(rect.x + dx, bounds.width - rect.width),
    y: clamp(rect.y + dy, bounds.height - rect.height),
  };
}

/** 左上を動かさずに幅・高さを変える。1 px 以上、bounds の中に収める。 */
export function resizeRect(rect: Rect, bounds: Size, dw: number, dh: number): Rect {
  return {
    ...rect,
    width: Math.min(Math.max(1, rect.width + dw), bounds.width - rect.x),
    height: Math.min(Math.max(1, rect.height + dh), bounds.height - rect.y),
  };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * 縦横比の表示。割り切れて小さな整数になる比（16:9 など）はそのまま、
 * それ以外は短い辺を 1 とした小数で「約」を付ける。
 */
export function formatRatio({ width, height }: Size): string {
  if (width === height) return '1:1 正方形';
  const divisor = gcd(width, height);
  const [w, h] = [width / divisor, height / divisor];
  if (Math.max(w, h) <= 32) return `${w}:${h}`;
  return width > height
    ? `約 ${(width / height).toFixed(2)}:1`
    : `約 1:${(height / width).toFixed(2)}`;
}
