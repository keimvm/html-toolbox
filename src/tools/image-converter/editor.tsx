// 1枚の画像の編集と仕上がり。中央に画像を大きく出し、回転・切り抜きと書き込み（矢印・枠・文字・番号・蛍光ペン・黒塗り）を
// 画像の上で直接行う。編集の画面は拡大・縮小でき、拡大したときはスクロールとドラッグで表示する場所を動かす。
// 「見比べる」では左に元の画像、右に保存する画像を並べ、拡大したときは同じ場所を見せる。
// 描く道具は画像の横にまとめ、色・太さ・削除などの操作は画像に重ならないよう上部のバーに出す。
// 右パネル用に、仕上がり表示（ResultCard）・設定（ItemSettings）・操作ボタン（ItemActions）を提供する。
import { computed, signal } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { copyImage } from '../../lib/clipboard';
import { formatBytes } from '../../lib/format';
import { hasMod, isMac, modKey } from '../../lib/platform';
import { Button, IconButton, Menu, Segmented, toast } from '../../ui/components';
import { Icon, type IconName } from '../../ui/icons';
import { decode, drawEdited, renderPng } from './convert';
import {
  between,
  clampZoom,
  editedPoint,
  editedSize,
  fitPixels,
  formatRatio,
  MAX_ZOOM,
  moveRect,
  noEdits,
  pixelRect,
  resizeRect,
  rotatedSize,
  rotateRect,
  scaleSize,
  snapAngle,
  sourcePoint,
  squarePoint,
  stepZoom,
  turn,
  unrotateRect,
  viewTransform,
  type Edits,
  type Point,
  type Rect,
  type Size,
  type ViewTransform,
} from './geometry';
import { redo, remember, sameEdits, snapshot, undo } from './history';
import { isPending, outputName, type Item, type Items } from './items';
import {
  fontSize,
  handlesOf,
  LINE_HEIGHT,
  mapMark,
  markAt,
  markBounds,
  markUnit,
  MARK_COLORS,
  moveMark,
  oppositeCorner,
  rectHandles,
  settleRedaction,
  textSize,
  type Handle,
  type Mark,
  type MarkColor,
  type MarkKind,
  type MarkSize,
  type TextMark,
} from './marks';
import { MARK_FONT, measureLine, paintMarks } from './paint';
import {
  clampScale,
  defaultSettings,
  FORMAT_LABELS,
  effective,
  MAX_QUALITY,
  MAX_SCALE,
  MIN_SCALE,
  type FormatChoice,
} from './settings';

/** 画面に描く画素数の上限。 */
const MAX_VIEW_PIXELS = 32_000_000;
/** 書き込みを重ねて描くキャンバス（2枚）の、それぞれの画素数の上限。 */
const MAX_OVERLAY_PIXELS = 8_000_000;
/** 画面の端から画像までの余白（CSS px）。 */
const STAGE_PADDING = 24;
/** 書き込みに当たったとみなす余裕（CSS px）。 */
const HIT_TOLERANCE = 6;
/** これより小さく囲んだ・引いたものは、書き込みにしない（CSS px）。 */
const MIN_DRAG = 4;

type Tool = 'select' | 'crop' | MarkKind;
type Mode = 'edit' | 'compare';
type Zoom = 'fit' | '1' | '2';

interface ToolInfo {
  id: Tool;
  label: string;
  icon: IconName;
  key: string;
  group: 'base' | 'draw';
}

const TOOLS: readonly ToolInfo[] = [
  { id: 'select', label: '選ぶ', icon: 'cursor', key: 'V', group: 'base' },
  { id: 'crop', label: '切り抜き', icon: 'crop', key: 'C', group: 'base' },
  { id: 'arrow', label: '矢印', icon: 'arrow-mark', key: 'A', group: 'draw' },
  { id: 'rect', label: '四角', icon: 'square', key: 'R', group: 'draw' },
  { id: 'ellipse', label: '丸', icon: 'circle', key: 'O', group: 'draw' },
  { id: 'text', label: '文字', icon: 'type', key: 'T', group: 'draw' },
  { id: 'number', label: '番号', icon: 'number', key: 'N', group: 'draw' },
  { id: 'highlight', label: '蛍光ペン', icon: 'highlighter', key: 'H', group: 'draw' },
  { id: 'redact', label: '黒塗り', icon: 'redact', key: 'B', group: 'draw' },
];
const BASE_TOOLS = TOOLS.filter((info) => info.group === 'base');
const DRAW_TOOLS = TOOLS.filter((info) => info.group === 'draw');

/** 中が塗られた書き込み。上から別の書き込みを描けるよう、「選ぶ」か同じ道具のときだけつかめる。 */
const FILLED = new Set<MarkKind>(['highlight', 'redact']);
/** 色を選べない道具。 */
const COLORLESS = new Set<Tool>(['select', 'crop', 'redact']);
/** 太さ・大きさを選べない道具。 */
const SIZELESS = new Set<Tool>(['select', 'crop', 'redact', 'highlight']);
const SIZES: { value: MarkSize; label: string }[] = [
  { value: 's', label: '小' },
  { value: 'm', label: '中' },
  { value: 'l', label: '大' },
];

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** 押している間の操作。点は画面（画像の枠の左上が原点の CSS px）、切り抜きは回転だけを当てた画像の画素で持つ。 */
type Drag =
  | { kind: 'draw'; id: number; start: Point; before: Edits }
  | { kind: 'move'; id: number; start: Point; origin: Mark; before: Edits }
  | { kind: 'handle'; id: number; handle: Handle; fixed: Point; before: Edits }
  | { kind: 'text'; start: Point }
  | { kind: 'crop-new'; start: Point; before: Edits }
  | { kind: 'crop-move'; origin: Rect; start: Point; before: Edits }
  | { kind: 'crop-handle'; fixed: Point; before: Edits };

/** 書いている途中の文字。left・top は文字の塊の左上（画面の px）。 */
interface Writing {
  id: number;
  text: string;
  left: number;
  top: number;
  before: Edits;
}

function show(canvas: HTMLCanvasElement, image: OffscreenCanvas) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('bitmaprenderer')?.transferFromImageBitmap(image.transferToImageBitmap());
}

/** 欄の中央が、画像のどこに当たるか（画像の幅・高さに対する割合）。 */
function centerOf(scroller: HTMLElement, image: DOMRect): [number, number] {
  const box = scroller.getBoundingClientRect();
  return [
    (box.left + scroller.clientLeft + scroller.clientWidth / 2 - image.left) / image.width,
    (box.top + scroller.clientTop + scroller.clientHeight / 2 - image.top) / image.height,
  ];
}

const boxStyle = ({ x, y, width, height }: Rect): JSX.CSSProperties => ({
  left: `${x}px`,
  top: `${y}px`,
  width: `${width}px`,
  height: `${height}px`,
});

const scaleRect = ({ x, y, width, height }: Rect, by: number): Rect => ({
  x: x * by,
  y: y * by,
  width: width * by,
  height: height * by,
});

const insideRect = ([x, y]: Point, rect: Rect) =>
  x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

export function createEditor(store: Items, { onSave }: { onSave: (item: Item) => void }) {
  const current = signal<Item | null>(null);
  const tool = signal<Tool>('select');
  const mode = signal<Mode>('edit');
  const zoom = signal<Zoom>('fit');
  /** 編集の画面の表示倍率（元の画像の 1 px が画面の何 px か）。null は全体を表示。画像を開くたびに全体に戻す。 */
  const viewZoom = signal<number | null>(null);
  /** 選んでいる書き込みの id。 */
  const selected = signal<number | null>(null);
  /** 次に描く書き込みの色・大きさ。蛍光ペンの色は別に覚える。 */
  const style = signal<{ color: MarkColor; size: MarkSize; highlight: MarkColor }>({
    color: 'red',
    size: 'm',
    highlight: 'yellow',
  });
  const writing = signal<Writing | null>(null);
  /** 確定前の文字も、終了すると失う作業として追跡する。 */
  const pendingText = computed(() => {
    const state = writing.value;
    if (!state) return false;
    const original = state.before.marks.find((mark) => mark.id === state.id);
    return state.text.replace(/\s+$/u, '') !== (original?.kind === 'text' ? original.text : '');
  });
  /** 元の画像を読み込んだ・読み込めなかったら増やす。 */
  const loaded = signal(0);
  /** 書き込み・切り抜きの範囲を描き直したら増やす（つまみと範囲の枠を置き直す）。 */
  const tick = signal(0);
  /** 入力中のサイズ倍率・画質（確定するまで設定に書かない）。 */
  const scaleDraft = signal<number | null>(null);
  const qualityDraft = signal<number | null>(null);
  /** 開いている画像を読み込んだもの。編集・見比べの画面に描く。 */
  let bitmap: ImageBitmap | null = null;
  let failed = false;
  /** 編集の画面の倍率（CSS px / 元の画像の画素）。0 は表示していない。 */
  let scale = 0;
  /** 編集の画面で、画像の全体が収まる倍率。 */
  let fitScale = 0;
  let drag: Drag | null = null;
  /**
   * 描いている・動かしている・書いている途中の書き込みと、囲んでいる途中の切り抜き（元の画像の画素）。
   * 確定するまで item.edits に入れず、同時に進む変換が途中の形を保存する画像に使わないようにする。
   */
  let draft: Mark | null = null;
  let cropDraft: Rect | null = null;
  let sequence = 0;
  let scaleTimer = 0;
  let qualityTimer = 0;
  /** 拡大した編集の画面・見比べで、ドラッグで表示する場所を動かしている欄と、直前のポインターの位置。 */
  let panning: { scroller: HTMLDivElement; at: Point } | null = null;
  let centerNext = false;
  let baseKey = '';
  let beforeDrawn = false;
  /** 見比べで、自分で動かした欄のスクロール位置。この位置への scroll では、もう片方を動かさない。 */
  const moved = new WeakMap<HTMLElement, [number, number]>();
  /** 見比べで表示している保存する画像。変わったときだけ URL を作り直す。 */
  let shown: { blob: Blob; url: string } | null = null;
  const el: {
    stage?: HTMLDivElement | null;
    view?: HTMLDivElement | null;
    frame?: HTMLDivElement | null;
    base?: HTMLCanvasElement | null;
    tint?: HTMLCanvasElement | null;
    ink?: HTMLCanvasElement | null;
    beforeScroll?: HTMLDivElement | null;
    afterScroll?: HTMLDivElement | null;
    before?: HTMLCanvasElement | null;
    after?: HTMLImageElement | null;
  } = {};

  const sourceSize = (): Size | null =>
    bitmap ? { width: bitmap.width, height: bitmap.height } : null;
  const cropping = () => tool.value === 'crop';

  /** 今の編集の画面の座標。表示していなければ null。 */
  function space(): ViewTransform | null {
    const item = current.value;
    const source = sourceSize();
    if (!item || !source || !scale) return null;
    return viewTransform(source, item.edits, { crop: cropping(), scale });
  }

  /** 書き込み（途中のものがあればそちら）。 */
  function markById(id: number | null) {
    if (id === null) return undefined;
    if (draft?.id === id) return draft;
    return current.value?.edits.marks.find((mark) => mark.id === id);
  }

  /** 画面に描く書き込み：確定した書き込みに、途中の書き込みを差し替えて（新しければ足して）並べる。 */
  function shownMarks(): Mark[] {
    const marks = current.value?.edits.marks ?? [];
    const next = draft;
    if (!next) return marks;
    return marks.some((mark) => mark.id === next.id)
      ? marks.map((mark) => (mark.id === next.id ? next : mark))
      : [...marks, next];
  }

  /** 途中の書き込みを確定して item.edits に入れる。 */
  function settleDraft() {
    const item = current.value;
    const next = draft;
    draft = null;
    if (!item || !next) return;
    const index = item.edits.marks.findIndex((mark) => mark.id === next.id);
    if (index < 0) item.edits.marks.push(next);
    else item.edits.marks[index] = next;
  }

  // ── 描く ──

  /** 画像の枠を、表示倍率の大きさにする。全体の表示では画面に収まる大きさにする（拡大はしない）。 */
  function layoutEdit() {
    const item = current.value;
    const source = sourceSize();
    const { stage, frame } = el;
    scale = 0;
    if (!item || !source || !stage || !frame || mode.value !== 'edit') return;
    const size = cropping()
      ? rotatedSize(source, item.edits.rotation)
      : editedSize(source, item.edits);
    const room = {
      width: stage.clientWidth - STAGE_PADDING * 2,
      height: stage.clientHeight - STAGE_PADDING * 2,
    };
    if (room.width <= 0 || room.height <= 0) return;
    fitScale = Math.min(1, room.width / size.width, room.height / size.height);
    scale = clampZoom(viewZoom.value ?? 0, fitScale) ?? fitScale;
    frame.style.width = `${size.width * scale}px`;
    frame.style.height = `${size.height * scale}px`;
  }

  /** 画像そのもの（回転と、切り抜く道具以外では切り抜き）を描く。書き込みは重ねたキャンバスに描く。 */
  function renderBase() {
    const item = current.value;
    const view = space();
    const canvas = el.base;
    if (!item || !bitmap || !view || !canvas) return;
    // 画面の画素に合う解像度で描く（元の画像より細かくはしない）。拡大・縮小のたびに描き直さないよう、√2 倍刻みに切り上げる。
    const ratio = Math.min(1, 2 ** (Math.ceil(Math.log2(scale * devicePixelRatio) * 2) / 2));
    const pixels = fitPixels(
      {
        width: Math.max(1, Math.round(view.size.width * ratio)),
        height: Math.max(1, Math.round(view.size.height * ratio)),
      },
      MAX_VIEW_PIXELS,
    );
    const crop = cropping() ? null : item.edits.crop;
    const key = JSON.stringify([item.id, item.edits.rotation, crop, pixels]);
    if (key === baseKey) return;
    baseKey = key;
    show(
      canvas,
      drawEdited(bitmap, { rotation: item.edits.rotation, crop, marks: [] }, pixels, null),
    );
  }

  /** 編集の画面で見えている範囲（画像の枠の左上が原点の CSS px）。見えていなければ null。 */
  function visibleArea(): Rect | null {
    const { frame, view } = el;
    if (!frame || !view) return null;
    const box = frame.getBoundingClientRect();
    const area = view.getBoundingClientRect();
    const left = Math.max(0, Math.floor(area.left + view.clientLeft - box.left));
    const top = Math.max(0, Math.floor(area.top + view.clientTop - box.top));
    const right = Math.min(
      box.width,
      Math.ceil(area.left + view.clientLeft + view.clientWidth - box.left),
    );
    const bottom = Math.min(
      box.height,
      Math.ceil(area.top + view.clientTop + view.clientHeight - box.top),
    );
    if (right <= left || bottom <= top) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /**
   * 書き込みを、画像に重ねた2枚のキャンバスに描く。蛍光ペンは下の1枚に描き、CSS で画像と色を掛け合わせる
   * （保存する画像で色を掛け合わせて描くのと同じ見た目）。黒塗りもここに描く（保存する画像では元の画像に塗る）。
   * 拡大しても線と文字がぼけないよう、2枚は見えている範囲にだけ重ね、スクロールしたら描き直す。
   */
  function paintLayers() {
    const item = current.value;
    const view = space();
    const area = visibleArea();
    const { tint, ink } = el;
    if (!item || !view || !area || !tint || !ink) return;
    const ratio = Math.min(
      devicePixelRatio,
      Math.sqrt(MAX_OVERLAY_PIXELS / Math.max(1, area.width * area.height)),
    );
    const width = Math.max(1, Math.round(area.width * ratio));
    const height = Math.max(1, Math.round(area.height * ratio));
    const skip = writing.value?.id;
    const options = {
      map: (point: Point): Point => {
        const [x, y] = view.toView(point);
        return [(x - area.x) * ratio, (y - area.y) * ratio];
      },
      scale: scale * ratio,
    };
    for (const [canvas, highlight] of [
      [tint, true],
      [ink, false],
    ] as const) {
      Object.assign(canvas.style, boxStyle(area));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const context = canvas.getContext('2d');
      if (!context) continue;
      context.clearRect(0, 0, width, height);
      paintMarks(context, shownMarks(), {
        ...options,
        filter: (mark) => mark.id !== skip && (mark.kind === 'highlight') === highlight,
      });
    }
  }

  function renderMarks() {
    paintLayers();
    tick.value++;
  }

  /** 表示倍率を変える。null で全体を表示する。at（画面の座標。省くと欄の中央）に見えている点を、変えた後も同じ場所に見せる。 */
  function zoomTo(next: number | null, at?: Point) {
    const { frame, view } = el;
    if (mode.value !== 'edit' || !frame || !view || !scale) return;
    const value = next === null ? null : clampZoom(next, fitScale);
    if (value === viewZoom.value) return;
    // 書いている文字の欄は画面の座標で置いているため、先に確定する。
    finishText();
    const area = view.getBoundingClientRect();
    const [cx, cy] = at ?? [
      area.left + view.clientLeft + view.clientWidth / 2,
      area.top + view.clientTop + view.clientHeight / 2,
    ];
    const before = frame.getBoundingClientRect();
    const [x, y] = [(cx - before.left) / scale, (cy - before.top) / scale];
    viewZoom.value = value;
    layoutEdit();
    const after = frame.getBoundingClientRect();
    view.scrollBy(after.left + x * scale - cx, after.top + y * scale - cy);
    renderBase();
    renderMarks();
  }

  /** ⌘・Ctrl を押しながらのホイールと、トラックパッドのピンチで拡大・縮小する。 */
  function onViewWheel(event: WheelEvent) {
    if (!(event.ctrlKey || event.metaKey) || !scale) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
    // マウスのホイール1目盛り（100 px 前後）で約 0.8 倍、ピンチは動かした分だけ少しずつ変える。
    const factor = Math.exp(-Math.max(-25, Math.min(25, delta)) * 0.01);
    zoomTo(scale * factor, [event.clientX, event.clientY]);
  }

  /** 見比べで、保存する画像の大きさ。変換が済むまでは設定から求める。 */
  function compareSize(): Size | null {
    const item = current.value;
    const source = sourceSize();
    if (!item || !source) return null;
    if (item.result) return { width: item.result.width, height: item.result.height };
    return scaleSize(
      editedSize(source, item.edits),
      effective(store.settings.value, item.overrides).scale,
    );
  }

  function clearAfter() {
    if (shown) URL.revokeObjectURL(shown.url);
    shown = null;
    el.after?.removeAttribute('src');
  }

  /**
   * 見比べの画面。左に元の画像（切り抜き・回転・書き込みの前のまま）、右に保存する画像を並べる。
   * 全体では縮小前の寸法を欄に収める倍率を使い、100%・200% では各画像の画素を基準にする。
   */
  function layoutCompare() {
    const item = current.value;
    const source = sourceSize();
    const size = compareSize();
    const { beforeScroll, afterScroll, before, after } = el;
    if (mode.value !== 'compare' || !item || !bitmap || !source || !size) return;
    if (!beforeScroll || !afterScroll || !before || !after) return;
    const blob = item.result?.blob;
    if (blob && blob !== shown?.blob) {
      const previous = shown;
      shown = { blob, url: URL.createObjectURL(blob) };
      after.src = shown.url;
      if (previous) URL.revokeObjectURL(previous.url);
    }
    if (!beforeDrawn) {
      beforeDrawn = true;
      show(before, drawEdited(bitmap, noEdits(), fitPixels(source, MAX_VIEW_PIXELS), null));
    }
    const edited = editedSize(source, item.edits);
    for (const [view, scroller, shownSize, fullSize] of [
      [before, beforeScroll, source, source],
      [after, afterScroll, size, edited],
    ] as const) {
      const fit = Math.min(
        1,
        (scroller.clientWidth - STAGE_PADDING * 2) / fullSize.width,
        (scroller.clientHeight - STAGE_PADDING * 2) / fullSize.height,
      );
      const by = zoom.value === 'fit' ? fit : Number(zoom.value);
      view.style.width = `${Math.max(1, shownSize.width * by)}px`;
      view.style.height = `${Math.max(1, shownSize.height * by)}px`;
    }
    if (centerNext) {
      centerNext = false;
      afterScroll.scrollLeft = (afterScroll.scrollWidth - afterScroll.clientWidth) / 2;
      afterScroll.scrollTop = (afterScroll.scrollHeight - afterScroll.clientHeight) / 2;
    }
    follow(afterScroll, beforeScroll);
  }

  /** 見比べで、欄の中央に見えている点を、もう片方の欄でも中央に表示する。切り抜き・回転の分は座標を変換して合わせる。 */
  function follow(from: HTMLElement | null | undefined, to: HTMLElement | null | undefined) {
    const item = current.value;
    const source = sourceSize();
    const { before, after } = el;
    if (!item || !source || !from || !to || !before || !after) return;
    const viewOf = (scroller: HTMLElement) => (scroller === el.beforeScroll ? before : after);
    const fromImage = viewOf(from).getBoundingClientRect();
    const toImage = viewOf(to).getBoundingClientRect();
    if (!fromImage.width || !fromImage.height || !toImage.width || !toImage.height) return;
    const edited = editedSize(source, item.edits);
    const fromBefore = from === el.beforeScroll;
    const [fromSize, toSize] = fromBefore ? [source, edited] : [edited, source];
    const [fx, fy] = centerOf(from, fromImage);
    const point: Point = [fx * fromSize.width, fy * fromSize.height];
    const [x, y] = fromBefore
      ? editedPoint(point, source, item.edits)
      : sourcePoint(point, source, item.edits);
    const [cx, cy] = centerOf(to, toImage);
    const previous = [to.scrollLeft, to.scrollTop];
    to.scrollBy((x / toSize.width - cx) * toImage.width, (y / toSize.height - cy) * toImage.height);
    if (previous[0] !== to.scrollLeft || previous[1] !== to.scrollTop)
      moved.set(to, [to.scrollLeft, to.scrollTop]);
  }

  function refresh() {
    if (mode.value === 'edit') {
      layoutEdit();
      renderBase();
      renderMarks();
    } else layoutCompare();
  }

  // ── 変える ──

  /** 変えた編集を確かめ、変わっていれば取り消しの分に積んで変換し直す。 */
  function commit(before: Edits) {
    const item = current.value;
    const source = sourceSize();
    if (!item || !source) return;
    item.edits.marks = item.edits.marks.map((mark) => settleRedaction(mark, source));
    if (!sameEdits(before, item.edits)) {
      remember(item.history, before);
      store.schedule(item);
    }
    refresh();
  }

  /** ボタン・キーでの一度の変更。 */
  function change(update: (edits: Edits) => void) {
    const item = current.value;
    if (!item) return;
    finishText();
    const before = snapshot(item.edits);
    update(item.edits);
    commit(before);
  }

  function updateMark(id: number, update: (mark: Mark) => Mark) {
    change((edits) => {
      const index = edits.marks.findIndex((mark) => mark.id === id);
      if (index >= 0) edits.marks[index] = update(edits.marks[index]!);
    });
  }

  function restore(edits: Edits | null) {
    const item = current.value;
    if (!item || !edits) return;
    draft = null;
    cropDraft = null;
    item.edits = edits;
    if (!markById(selected.value)) selected.value = null;
    store.schedule(item);
    refresh();
  }

  function undoEdit() {
    finishText();
    const item = current.value;
    if (item) restore(undo(item.history, item.edits));
  }

  function redoEdit() {
    finishText();
    const item = current.value;
    if (item) restore(redo(item.history, item.edits));
  }

  function setTool(next: Tool) {
    finishText();
    if (next !== 'select') selected.value = null;
    tool.value = next;
    mode.value = 'edit';
  }

  function setMode(next: Mode) {
    finishText();
    if (next === 'compare' && zoom.value !== 'fit') centerNext = true;
    mode.value = next;
  }

  function setColor(color: MarkColor) {
    const chosen = markById(selected.value);
    const kind = chosen?.kind ?? tool.value;
    style.value =
      kind === 'highlight' ? { ...style.value, highlight: color } : { ...style.value, color };
    if (chosen && chosen.kind !== 'redact') updateMark(chosen.id, (mark) => ({ ...mark, color }));
  }

  function setSize(size: MarkSize) {
    const chosen = markById(selected.value);
    style.value = { ...style.value, size };
    if (chosen && !FILLED.has(chosen.kind)) updateMark(chosen.id, (mark) => ({ ...mark, size }));
  }

  function deleteSelected() {
    const id = selected.value;
    if (id === null) return;
    selected.value = null;
    change((edits) => {
      edits.marks = edits.marks.filter((mark) => mark.id !== id);
    });
  }

  function newMark(kind: MarkKind, at: Point): Mark {
    const item = current.value!;
    const common = {
      id: ++sequence,
      color:
        kind === 'highlight'
          ? style.value.highlight
          : kind === 'redact'
            ? 'black'
            : style.value.color,
      size: style.value.size,
      unit: markUnit(sourceSize()!, item.edits),
    } as const;
    switch (kind) {
      case 'arrow':
        return { ...common, kind, from: at, to: at };
      case 'text':
        return { ...common, kind, at, text: '' };
      case 'number':
        return { ...common, kind, at };
      default:
        return { ...common, kind, rect: { x: at[0], y: at[1], width: 0, height: 0 } };
    }
  }

  // ── 文字 ──

  function startNewText(point: Point) {
    const item = current.value;
    const view = space();
    if (!item || !view) return;
    const before = snapshot(item.edits);
    const mark = newMark('text', view.fromView(point));
    draft = mark;
    // クリックした点が、1行目の高さの真ん中に来るようにする。
    const line = fontSize(mark) * scale * LINE_HEIGHT;
    selected.value = mark.id;
    writing.value = { id: mark.id, text: '', left: point[0], top: point[1] - line / 2, before };
    renderMarks();
  }

  function startEdit(mark: TextMark) {
    const item = current.value;
    const view = space();
    if (!item || !view) return;
    finishText();
    const bounds = markBounds(mapMark(mark, view.toView) as TextMark, scale, measureLine);
    draft = { ...mark };
    selected.value = mark.id;
    writing.value = {
      id: mark.id,
      text: mark.text,
      left: bounds.x,
      top: bounds.y,
      before: snapshot(item.edits),
    };
    renderMarks();
  }

  /** 書いている文字を確定する。左上を動かさずに、文字の塊の中心を求め直す。空なら消す。 */
  function finishText() {
    const state = writing.value;
    if (!state) return;
    writing.value = null;
    const item = current.value;
    const view = space();
    const mark = markById(state.id);
    draft = null;
    if (item && view && mark?.kind === 'text') {
      const text = mark.text.replace(/\s+$/u, '');
      if (!text.trim()) {
        item.edits.marks = item.edits.marks.filter((other) => other.id !== mark.id);
        if (selected.value === mark.id) selected.value = null;
      } else if (
        !item.edits.marks.some(
          (other) => other.kind === 'text' && other.id === mark.id && other.text === text,
        )
      ) {
        // 文字を変えたときだけ置き直す（変えていなければ、行き来の誤差で位置をずらさない）。
        const size = textSize({ ...mark, text }, measureLine);
        draft = {
          ...mark,
          text,
          at: view.fromView([
            state.left + (size.width * scale) / 2,
            state.top + (size.height * scale) / 2,
          ]),
        };
        settleDraft();
      }
    }
    commit(state.before);
  }

  // ── 切り抜き（回転だけを当てた画像の画素で扱う） ──

  function cropRect(): Rect | null {
    const item = current.value;
    const source = sourceSize();
    const crop = cropDraft ?? item?.edits.crop;
    if (!item || !crop || !source) return null;
    return rotateRect(crop, source, item.edits.rotation);
  }

  /** 回転した画像の上の範囲を、元の画像の画素の切り抜きにする。小さすぎる範囲では変えない。 */
  function setCrop(rect: Rect) {
    const item = current.value;
    const source = sourceSize();
    if (!item || !source) return;
    const area = pixelRect(unrotateRect(rect, source, item.edits.rotation), source, 4);
    if (area) cropDraft = area;
  }

  function startCrop(point: Point, handle: Handle | undefined, before: Edits) {
    const at: Point = [point[0] / scale, point[1] / scale];
    const rect = cropRect();
    if (handle && rect) drag = { kind: 'crop-handle', fixed: oppositeCorner(rect, handle), before };
    else if (rect && insideRect(at, rect))
      drag = { kind: 'crop-move', origin: rect, start: at, before };
    else drag = { kind: 'crop-new', start: at, before };
  }

  function dragCrop(state: Drag, point: Point, square: boolean) {
    const source = sourceSize();
    const item = current.value;
    if (!source || !item) return;
    const at: Point = [point[0] / scale, point[1] / scale];
    if (state.kind === 'crop-new')
      setCrop(between(state.start, square ? squarePoint(state.start, at) : at));
    else if (state.kind === 'crop-handle')
      setCrop(between(state.fixed, square ? squarePoint(state.fixed, at) : at));
    else if (state.kind === 'crop-move')
      setCrop(
        moveRect(
          state.origin,
          rotatedSize(source, item.edits.rotation),
          Math.round(at[0] - state.start[0]),
          Math.round(at[1] - state.start[1]),
        ),
      );
    tick.value++;
  }

  /** 矢印キーで切り抜きの範囲を 1 px ずつ動かす。Shift を押しながらなら幅・高さを変える。 */
  function nudgeCrop(step: [number, number], resize: boolean) {
    const source = sourceSize();
    const item = current.value;
    const crop = item?.edits.crop;
    if (!item || !crop || !source) return;
    const rotation = item.edits.rotation;
    const full = rotatedSize(source, rotation);
    const rect = rotateRect(crop, source, rotation);
    const next = resize ? resizeRect(rect, full, ...step) : moveRect(rect, full, ...step);
    change((edits) => (edits.crop = unrotateRect(next, source, rotation)));
  }

  // ── ポインター ──

  function pointOf(event: MouseEvent): Point {
    const box = el.frame!.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
    return [clamp(event.clientX - box.left, box.width), clamp(event.clientY - box.top, box.height)];
  }

  function hitAt(point: Point): Mark | undefined {
    const item = current.value;
    const view = space();
    if (!item || !view) return undefined;
    return markAt(item.edits.marks, point, {
      map: view.toView,
      scale,
      tolerance: HIT_TOLERANCE,
      measure: measureLine,
      accept: (mark) =>
        mark.id !== writing.value?.id &&
        (!FILLED.has(mark.kind) || tool.value === 'select' || tool.value === mark.kind),
    });
  }

  function tooSmall(mark: Mark, view: ViewTransform) {
    const shown = mapMark(mark, view.toView);
    if (shown.kind === 'arrow')
      return Math.hypot(shown.to[0] - shown.from[0], shown.to[1] - shown.from[1]) < MIN_DRAG * 2;
    if (shown.kind === 'text' || shown.kind === 'number') return false;
    return shown.rect.width < MIN_DRAG || shown.rect.height < MIN_DRAG;
  }

  function onPointerDown(event: PointerEvent) {
    const item = current.value;
    const view = space();
    const frame = el.frame;
    if (event.button !== 0 || !item || !view || !frame || !bitmap) return;
    const target = event.target as Element;
    if (target.closest('.ic-text-input')) return;
    event.preventDefault();
    if (writing.value) {
      // 外側をクリックしたら、書いている文字を確定するだけにする。
      finishText();
      frame.focus({ preventScroll: true });
      return;
    }
    // 囲んだあとの矢印キー・Delete が、設定の入力欄ではなく画像に効くようにする。
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    const before = snapshot(item.edits);
    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle as
      Handle | undefined;
    const kind = tool.value;
    if (kind === 'crop') {
      startCrop(point, handle, before);
      return;
    }
    const chosen = markById(selected.value);
    if (handle && chosen) {
      const shown = mapMark(chosen, view.toView);
      const fixed: Point =
        shown.kind === 'arrow'
          ? handle === 'from'
            ? shown.to
            : shown.from
          : shown.kind === 'text' || shown.kind === 'number'
            ? shown.at
            : oppositeCorner(shown.rect, handle);
      drag = { kind: 'handle', id: chosen.id, handle, fixed, before };
      return;
    }
    const hit = hitAt(point);
    if (hit) {
      selected.value = hit.id;
      drag = { kind: 'move', id: hit.id, start: point, origin: hit, before };
      return;
    }
    selected.value = null;
    if (kind === 'select') {
      // 拡大しているときは、何もないところのドラッグで表示する場所を動かす。
      if (el.view) startPan(el.view, event);
      return;
    }
    if (kind === 'text') {
      drag = { kind: 'text', start: point };
      return;
    }
    const mark = newMark(kind, view.fromView(point));
    draft = mark;
    if (kind === 'number') {
      // 置いたまま、離すまで動かして位置を決められる。
      selected.value = mark.id;
      drag = { kind: 'move', id: mark.id, start: point, origin: mark, before };
    } else drag = { kind: 'draw', id: mark.id, start: point, before };
    renderMarks();
  }

  /** 押していないときは、つかめるものの上でカーソルを変える。 */
  function hover(point: Point, target: Element) {
    const frame = el.frame;
    if (!frame) return;
    // つまみ・文字の欄は CSS のカーソルにする。空にすると、道具ごとのカーソル（CSS）に戻る。
    let movable = false;
    if (!target.closest('[data-handle], .ic-text-input')) {
      const rect = cropping() ? cropRect() : null;
      movable = cropping()
        ? Boolean(rect && insideRect([point[0] / scale, point[1] / scale], rect))
        : Boolean(hitAt(point));
    }
    frame.style.cursor = movable ? 'move' : '';
  }

  function onPointerMove(event: PointerEvent) {
    const state = drag;
    const view = space();
    if (!view || !el.frame) return;
    const point = pointOf(event);
    if (!state) {
      hover(point, event.target as Element);
      return;
    }
    const mark = 'id' in state ? markById(state.id) : undefined;
    switch (state.kind) {
      case 'draw':
        if (mark?.kind === 'arrow')
          draft = {
            ...mark,
            to: view.fromView(event.shiftKey ? snapAngle(state.start, point) : point),
          };
        else if (mark && mark.kind !== 'text' && mark.kind !== 'number')
          draft = {
            ...mark,
            rect: between(
              view.fromView(state.start),
              view.fromView(event.shiftKey ? squarePoint(state.start, point) : point),
            ),
          };
        renderMarks();
        return;
      case 'move': {
        if (!mark) return;
        // 開始位置からの移動量を使い、黒塗りの丸めによる誤差をイベントごとに積み重ねない。
        const [a, b] = [view.fromView(state.start), view.fromView(point)];
        draft = moveMark(state.origin, b[0] - a[0], b[1] - a[1]);
        renderMarks();
        return;
      }
      case 'handle':
        if (mark?.kind === 'arrow') {
          const end = view.fromView(event.shiftKey ? snapAngle(state.fixed, point) : point);
          draft = state.handle === 'from' ? { ...mark, from: end } : { ...mark, to: end };
        } else if (mark && mark.kind !== 'text' && mark.kind !== 'number')
          draft = {
            ...mark,
            rect: between(
              view.fromView(state.fixed),
              view.fromView(event.shiftKey ? squarePoint(state.fixed, point) : point),
            ),
          };
        renderMarks();
        return;
      case 'text':
        return;
      default:
        dragCrop(state, point, event.shiftKey);
    }
  }

  function onPointerUp(event: PointerEvent) {
    const state = drag;
    drag = null;
    const view = space();
    if (!state) return;
    if (!view) {
      draft = null;
      cropDraft = null;
      return;
    }
    if (state.kind === 'text') {
      const point = pointOf(event);
      if (Math.hypot(point[0] - state.start[0], point[1] - state.start[1]) < MIN_DRAG)
        startNewText(state.start);
      return;
    }
    if (state.kind === 'draw') {
      const mark = markById(state.id);
      if (!mark || tooSmall(mark, view)) {
        draft = null;
        renderMarks();
        return;
      }
      selected.value = state.id;
    }
    settleDraft();
    const item = current.value;
    if (item && cropDraft) item.edits.crop = cropDraft;
    cropDraft = null;
    commit(state.before);
    // 文字の道具で、書いた文字をクリックしたら（動かさなければ）書き直す。
    if (state.kind === 'move' && tool.value === 'text') {
      const point = pointOf(event);
      const mark = markById(state.id);
      if (
        mark?.kind === 'text' &&
        Math.hypot(point[0] - state.start[0], point[1] - state.start[1]) < MIN_DRAG
      )
        startEdit(mark);
    }
  }

  function onPointerCancel() {
    drag = null;
    // 途中の形を捨てる（item.edits は離すまで書き換えていない）。
    draft = null;
    cropDraft = null;
    if (!markById(selected.value)) selected.value = null;
    refresh();
  }

  function onDoubleClick(event: MouseEvent) {
    if (cropping() || writing.value || !space()) return;
    const hit = hitAt(pointOf(event));
    if (hit?.kind === 'text') startEdit(hit);
  }

  // 拡大したときの表示の移動。見比べでは、動かした欄に、もう片方の欄を合わせる。

  /** 拡大した欄を、ドラッグで動かし始める。スクロールバーの上や、動かす余地がなければ false。 */
  function startPan(scroller: HTMLDivElement, event: PointerEvent) {
    const area = scroller.getBoundingClientRect();
    if (
      event.clientX - area.left > scroller.clientWidth ||
      event.clientY - area.top > scroller.clientHeight
    )
      return false;
    if (
      scroller.scrollWidth <= scroller.clientWidth &&
      scroller.scrollHeight <= scroller.clientHeight
    )
      return false;
    event.preventDefault();
    scroller.setPointerCapture(event.pointerId);
    scroller.dataset.panning = '';
    panning = { scroller, at: [event.clientX, event.clientY] };
    return true;
  }

  function onPanMove(event: PointerEvent) {
    if (!panning) return;
    panning.scroller.scrollBy(panning.at[0] - event.clientX, panning.at[1] - event.clientY);
    panning.at = [event.clientX, event.clientY];
  }

  function onPanEnd() {
    if (panning) delete panning.scroller.dataset.panning;
    panning = null;
  }

  /** 編集の画面で、中ボタンのドラッグと画像の外のドラッグは、画像の上の操作より先に受けて表示する場所を動かす。 */
  function onViewPointerDown(event: PointerEvent) {
    const view = el.view;
    const outside = !el.frame?.contains(event.target as Node);
    if (!view || drag || !(event.button === 1 || (event.button === 0 && outside))) return;
    // 画像の外を指でなぞったときは、標準のスクロールに任せる。
    if (outside && event.pointerType === 'touch') return;
    finishText();
    if (startPan(view, event)) event.stopPropagation();
  }

  function onCompareScroll(event: Event) {
    const from = event.currentTarget as HTMLDivElement;
    const own = moved.get(from);
    moved.delete(from);
    if (own?.[0] === from.scrollLeft && own[1] === from.scrollTop) return;
    follow(from, from === el.beforeScroll ? el.afterScroll : el.beforeScroll);
  }

  function onComparePointerDown(event: PointerEvent) {
    // 指では、標準のスクロールに任せる。
    if (event.button !== 0 || event.pointerType === 'touch') return;
    startPan(event.currentTarget as HTMLDivElement, event);
  }

  // ── キー ──

  /** 画面全体のキー操作（index.tsx が、入力欄・ダイアログでないときに渡す）。 */
  function handleKey(event: KeyboardEvent) {
    const item = current.value;
    if (!item) return;
    const field = (event.target as Element | null)?.closest?.('input, select, textarea');
    const toggle =
      field instanceof HTMLInputElement && (field.type === 'radio' || field.type === 'checkbox');
    if (field && !toggle) return;
    if (hasMod(event) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'z' || (key === 'y' && !isMac)) {
        event.preventDefault();
        if (key === 'y' || event.shiftKey) redoEdit();
        else undoEdit();
      } else if (key === 'c' && !event.shiftKey && (getSelection()?.isCollapsed ?? true)) {
        event.preventDefault();
        void copy();
      } else if (key === 's' && !event.shiftKey) {
        event.preventDefault();
        onSave(item);
      }
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      if (selected.value !== null) selected.value = null;
      else if (mode.value === 'compare') setMode('edit');
      else if (tool.value !== 'select') setTool('select');
      return;
    }
    const step = ARROWS[event.key];
    if (step) {
      // 切り替えのラジオでは、矢印キー本来の操作（選択肢の移動）を優先する。
      if (field || mode.value !== 'edit' || drag) return;
      const chosen = markById(selected.value);
      const shown = space();
      if (cropping() && item.edits.crop) {
        event.preventDefault();
        nudgeCrop(step, event.shiftKey);
      } else if (chosen && shown) {
        event.preventDefault();
        // 画面の 1 px（Shift で 10 px）ずつ動かす。
        const amount = event.shiftKey ? 10 : 1;
        const [a, b] = [
          shown.fromView([0, 0]),
          shown.fromView([step[0] * amount, step[1] * amount]),
        ];
        updateMark(chosen.id, (mark) => moveMark(mark, b[0] - a[0], b[1] - a[1]));
      }
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (mode.value !== 'edit') return;
      if (selected.value !== null) {
        event.preventDefault();
        deleteSelected();
      } else if (cropping() && item.edits.crop) {
        event.preventDefault();
        change((edits) => (edits.crop = null));
      }
      return;
    }
    if (mode.value === 'edit' && !field && ['+', '=', '-', '0'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '0') zoomTo(null);
      else zoomTo(stepZoom(scale, fitScale, event.key === '-' ? -1 : 1));
      return;
    }
    const found = TOOLS.find((info) => info.key === event.key.toUpperCase());
    if (found && !event.repeat) {
      event.preventDefault();
      setTool(found.id);
    }
  }

  // ── 開く・コピー ──

  function clearSettingsDrafts() {
    clearTimeout(scaleTimer);
    clearTimeout(qualityTimer);
    scaleDraft.value = null;
    qualityDraft.value = null;
  }

  /** 画像を開く。null で閉じる。 */
  async function open(item: Item | null) {
    if (current.value === item) return;
    finishText();
    drag = null;
    draft = null;
    cropDraft = null;
    selected.value = null;
    viewZoom.value = null;
    clearSettingsDrafts();
    bitmap?.close();
    bitmap = null;
    failed = false;
    baseKey = '';
    beforeDrawn = false;
    clearAfter();
    for (const canvas of [el.base, el.tint, el.ink, el.before])
      if (canvas) canvas.width = canvas.height = 0;
    current.value = item;
    store.setCurrent(item);
    loaded.value++;
    if (!item) return;
    const image = await decode(item.file).catch(() => null);
    if (current.value !== item) {
      image?.close();
      return;
    }
    bitmap = image;
    failed = !image;
    loaded.value++;
  }

  /** 保存する画像をクリップボードにコピーする。JPEG で保存する画像も、同じ大きさの劣化のない PNG にしてコピーする。 */
  async function copy() {
    const item = current.value;
    const result = item?.result;
    if (!item || !result || isPending(item) || item.error) {
      toast('変換が終わってからコピーしてください。');
      return;
    }
    finishText();
    const png =
      result.format === 'png'
        ? result.blob
        : bitmap
          ? renderPng(bitmap, item.edits, result)
          : decode(item.file).then((image) => {
              try {
                return renderPng(image, item.edits, result);
              } finally {
                image.close();
              }
            });
    const copied = await copyImage(png);
    toast(
      copied
        ? 'クリップボードにコピーしました。'
        : 'コピーできませんでした。「保存」で保存してください。',
      { tone: copied ? 'success' : 'error' },
    );
  }

  // ── 画面 ──

  /** 必要なときだけ開く操作ガイド（普段は画面に説明文を出さない）。 */
  function HelpPopover() {
    return (
      <Menu label="操作ガイド" icon="help" class="ic-help">
        <div class="ic-help-section">
          <div class="ic-help-heading">道具</div>
          <div class="ic-help-grid">
            {TOOLS.map((info) => (
              <div key={info.id} class="ic-help-key">
                <kbd>{info.key}</kbd>
                <span>{info.label}</span>
              </div>
            ))}
          </div>
        </div>
        <div class="ic-help-section">
          <div class="ic-help-heading">操作</div>
          <ul class="ic-help-list">
            <li>
              <kbd>Shift</kbd>＋ドラッグ：正方形・正円・45°刻み
            </li>
            <li>
              <kbd>↑↓←→</kbd>：1 px 移動（<kbd>Shift</kbd> で 10 px / 切り抜きはサイズ調整）
            </li>
            <li>
              <kbd>Delete</kbd>：選択を削除・切り抜き解除
            </li>
            <li>
              <kbd>{modKey}</kbd>＋ホイール・ピンチ、<kbd>+</kbd> <kbd>-</kbd>：拡大・縮小（
              <kbd>0</kbd> で全体）
            </li>
            <li>拡大中：スクロール、または「選ぶ」・画像の外・中ボタンのドラッグで移動</li>
            <li>
              文字：クリックで入力、ダブルクリックで再編集（<kbd>Enter</kbd> 改行 / <kbd>Esc</kbd>{' '}
              確定）
            </li>
            <li>
              <kbd>{modKey}+Z</kbd> 戻す{'　'}
              <kbd>{modKey}+C</kbd> コピー{'　'}
              <kbd>{modKey}+S</kbd> 保存
            </li>
          </ul>
        </div>
        <div class="ic-help-section">
          <div class="ic-help-heading">変換</div>
          <ul class="ic-help-list">
            <li>「自動」は容量を比べて PNG か JPEG を選びます。画質を下げると JPEG になります。</li>
            <li>一覧では矢印キーで画像を選び、Shift＋矢印キーで順番を変えられます。</li>
          </ul>
        </div>
      </Menu>
    );
  }

  function Palette() {
    return (
      <div class="ic-palette tb-scroll" role="group" aria-label="編集の道具">
        {[BASE_TOOLS, DRAW_TOOLS].map((group, index) => (
          <div
            key={index}
            class="ic-tools"
            role="group"
            aria-label={index ? '書き込み' : '選択・切り抜き'}
          >
            {group.map((info) => (
              <Button
                key={info.id}
                variant="quiet"
                icon={info.icon}
                title={`${info.label} (${info.key})`}
                aria-label={`${info.label} (${info.key})`}
                aria-pressed={tool.value === info.id}
                aria-keyshortcuts={info.key}
                class="ic-tool"
                onClick={() => setTool(info.id)}
              >
                <span>{info.label}</span>
              </Button>
            ))}
          </div>
        ))}
      </div>
    );
  }

  function Toolbar() {
    void store.revision.value;
    const item = current.value;
    const editing = mode.value === 'edit';
    return (
      <div class="ic-toolbar" role="group" aria-label="表示と操作">
        <Segmented<Mode>
          label="表示"
          value={mode.value}
          onChange={setMode}
          options={[
            {
              value: 'edit',
              label: (
                <>
                  <Icon name="pencil" />
                  編集
                </>
              ),
            },
            {
              value: 'compare',
              label: (
                <>
                  <Icon name="columns" />
                  比較
                </>
              ),
              title: '元画像と仕上がりを見比べる',
            },
          ]}
        />
        {editing ? (
          <>
            <div class="ic-context">
              <ContextBar />
            </div>
            <div class="ic-tool-group" role="group" aria-label="回転">
              <IconButton
                icon="rotate-ccw"
                label="左に90°回転"
                onClick={() => change((edits) => (edits.rotation = turn(edits.rotation, -1)))}
              />
              <IconButton
                icon="rotate-cw"
                label="右に90°回転"
                onClick={() => change((edits) => (edits.rotation = turn(edits.rotation, 1)))}
              />
            </div>
            <div class="ic-tool-group" role="group" aria-label="履歴">
              <IconButton
                icon="undo"
                label={`元に戻す (${modKey}+Z)`}
                disabled={!item?.history.past.length}
                onClick={undoEdit}
              />
              <IconButton
                icon="redo"
                label={`やり直す (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`}
                disabled={!item?.history.future.length}
                onClick={redoEdit}
              />
            </div>
            <ZoomControl />
          </>
        ) : (
          <div class="ic-zoom">
            <Segmented<Zoom>
              label="表示倍率"
              value={zoom.value}
              onChange={(value) => {
                centerNext = value !== 'fit';
                zoom.value = value;
              }}
              options={[
                { value: 'fit', label: '全体' },
                { value: '1', label: '100%' },
                { value: '2', label: '200%' },
              ]}
            />
          </div>
        )}
        <HelpPopover />
      </div>
    );
  }

  /** 編集の画面の表示倍率。倍率の表示を押すと全体の表示に戻る。 */
  function ZoomControl() {
    void tick.value;
    const fitted = viewZoom.value === null;
    const percent = `${Math.round(scale * 100)}%`;
    return (
      <div class="ic-tool-group" role="group" aria-label="表示倍率">
        <IconButton
          icon="zoom-out"
          label="縮小 (-)"
          disabled={fitted}
          onClick={() => zoomTo(stepZoom(scale, fitScale, -1))}
        />
        <Button
          variant="quiet"
          class="ic-zoom-level"
          title="全体を表示 (0)"
          aria-label={`表示倍率 ${percent}、全体を表示 (0)`}
          aria-pressed={fitted}
          disabled={!scale}
          onClick={() => zoomTo(null)}
        >
          {scale ? percent : '—'}
        </Button>
        <IconButton
          icon="zoom-in"
          label="拡大 (+)"
          disabled={!scale || scale >= MAX_ZOOM}
          onClick={() => zoomTo(stepZoom(scale, fitScale, 1))}
        />
      </div>
    );
  }

  /** 色・太さ・削除・切り抜き解除など、いまの道具や選択で使える操作だけを出す。 */
  function ContextBar() {
    void store.revision.value;
    void loaded.value;
    void tick.value;
    const item = current.value;
    if (!item) return null;
    if (writing.value) return <span class="ic-tool-hint">Enter で改行、Esc で確定</span>;
    if (cropping()) {
      if (!item.edits.crop) return <span class="ic-tool-hint">残したい範囲をドラッグ</span>;
      return (
        <div class="ic-options" role="toolbar" aria-label="切り抜き操作">
          <Button
            size="small"
            icon="x"
            title="切り抜きを解除 (Delete)"
            onClick={() => change((edits) => (edits.crop = null))}
          >
            解除
          </Button>
          <Button
            size="small"
            variant="primary"
            icon="check"
            title="切り抜きを確定して戻る (Esc)"
            onClick={() => setTool('select')}
          >
            完了
          </Button>
        </div>
      );
    }
    const chosen = markById(selected.value);
    const kind = chosen?.kind ?? tool.value;
    const colorable = chosen ? chosen.kind !== 'redact' : !COLORLESS.has(tool.value);
    const sizable = chosen ? !FILLED.has(chosen.kind) : !SIZELESS.has(tool.value);
    const deletable = Boolean(chosen);
    if (!colorable && !sizable && !deletable)
      return (
        <span class="ic-tool-hint">
          {kind === 'redact' ? '隠したい範囲をドラッグ' : '画像の上で書き込みを選択・移動'}
        </span>
      );
    const color =
      chosen?.color ?? (kind === 'highlight' ? style.value.highlight : style.value.color);
    const size = chosen?.size ?? style.value.size;
    return (
      <div class="ic-options" role="toolbar" aria-label="書き込みのスタイル">
        {colorable && (
          <div class="ic-options-group" role="group" aria-label="色">
            {(Object.keys(MARK_COLORS) as MarkColor[]).map((key) => (
              <button
                key={key}
                type="button"
                class="ic-swatch"
                style={{ '--ic-swatch': MARK_COLORS[key].value } as JSX.CSSProperties}
                aria-label={MARK_COLORS[key].label}
                title={MARK_COLORS[key].label}
                aria-pressed={color === key}
                onClick={() => setColor(key)}
              />
            ))}
          </div>
        )}
        {colorable && sizable && <span class="ic-options-divider" aria-hidden="true" />}
        {sizable && (
          <div class="ic-options-group" role="group" aria-label="太さ・大きさ">
            {SIZES.map((option) => (
              <button
                key={option.value}
                type="button"
                class="tb-button ic-size"
                aria-label={`太さ：${option.label}`}
                title={`太さ：${option.label}`}
                aria-pressed={size === option.value}
                onClick={() => setSize(option.value)}
              >
                <span class="ic-size-dot" data-size={option.value} />
              </button>
            ))}
          </div>
        )}
        {deletable && (colorable || sizable) && (
          <span class="ic-options-divider" aria-hidden="true" />
        )}
        {deletable && (
          <IconButton
            icon="trash"
            variant="danger"
            label="削除 (Delete)"
            class="ic-options-delete"
            onClick={deleteSelected}
          />
        )}
      </div>
    );
  }

  /** 切り抜く範囲の外側を暗くする（画像の枠の中だけに出す）。 */
  function CropShade() {
    void tick.value;
    const rect = cropping() && scale ? cropRect() : null;
    if (!rect) return null;
    // 拡大しても枠の全体を暗くできるよう、影の広がりを枠の大きさに合わせる。
    const reach = Math.ceil(Math.max(el.frame?.offsetWidth ?? 0, el.frame?.offsetHeight ?? 0));
    return (
      <div
        class="ic-crop-shade"
        style={
          {
            ...boxStyle(scaleRect(rect, scale)),
            '--ic-shade-reach': `${reach}px`,
          } as JSX.CSSProperties
        }
      />
    );
  }

  /** 切り抜く範囲の枠と大きさ、選んだ書き込みの枠とつまみ。枠の外にはみ出してよい。 */
  function Overlay() {
    void tick.value;
    const label = useRef<HTMLSpanElement>(null);
    const item = current.value;
    const shown = space();
    const crop = cropping() ? cropRect() : null;
    useLayoutEffect(() => {
      // 大きさの表示は範囲のすぐ外（上、入らなければ下、どちらも入らなければ内側）に置き、右にはみ出すなら右端にそろえる。
      const element = label.current;
      const frame = el.frame;
      if (!element || !frame || !crop) return;
      const rect = scaleRect(crop, scale);
      const room = element.offsetHeight + 8;
      element.dataset.side =
        rect.y >= room
          ? 'above'
          : frame.clientHeight - (rect.y + rect.height) >= room
            ? 'below'
            : 'inside';
      element.dataset.align = rect.x + element.offsetWidth > frame.clientWidth ? 'end' : 'start';
    });
    if (!item || !shown) return null;
    if (cropping()) {
      if (!crop) return null;
      const rect = scaleRect(crop, scale);
      return (
        <div class="ic-crop-box" style={boxStyle(rect)}>
          <span class="ic-box-label" ref={label}>
            {crop.width} × {crop.height} px・{formatRatio(crop)}
          </span>
          {rectHandles({ x: 0, y: 0, width: rect.width, height: rect.height }).map(
            ([handle, [x, y]]) => (
              <span
                key={handle}
                class="ic-handle"
                data-handle={handle}
                style={{ left: `${x}px`, top: `${y}px` }}
              />
            ),
          )}
        </div>
      );
    }
    const mark = markById(selected.value);
    if (!mark || writing.value?.id === mark.id) return null;
    const placed = mapMark(mark, shown.toView);
    return (
      <>
        {placed.kind === 'text' || placed.kind === 'number' ? (
          <span
            class="ic-selection"
            style={boxStyle(markBounds(placed, scale, measureLine))}
            data-round={placed.kind === 'number' ? '' : undefined}
          />
        ) : (
          placed.kind !== 'arrow' && <span class="ic-selection" style={boxStyle(placed.rect)} />
        )}
        {handlesOf(placed).map(([handle, [x, y]]) => (
          <span
            key={handle}
            class="ic-handle"
            data-handle={handle}
            style={{ left: `${x}px`, top: `${y}px` }}
          />
        ))}
      </>
    );
  }

  /** 書いている途中の文字の欄。確定するまでは、キャンバスの代わりにこの欄に文字を出す。 */
  function TextInput() {
    const state = writing.value;
    const ref = useRef<HTMLTextAreaElement>(null);
    const mark = state ? markById(state.id) : undefined;
    useLayoutEffect(() => {
      const input = ref.current;
      if (!input || mark?.kind !== 'text') return;
      input.value = mark.text;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    }, [state?.id]);
    if (!state || mark?.kind !== 'text' || !scale) return null;
    const color = MARK_COLORS[mark.color];
    return (
      <textarea
        ref={ref}
        class="ic-text-input"
        rows={1}
        spellcheck={false}
        aria-label="書き込む文字"
        style={
          {
            left: `${state.left}px`,
            top: `${state.top}px`,
            font: `700 ${fontSize(mark) * scale}px/${LINE_HEIGHT} ${MARK_FONT}`,
            color: color.value,
            '--ic-halo': color.light ? '#1d1d1d' : '#fff',
          } as JSX.CSSProperties
        }
        onInput={(event) => {
          if (draft?.id === state.id && draft.kind === 'text') {
            const text = (event.target as HTMLTextAreaElement).value;
            draft = { ...draft, text };
            writing.value = { ...state, text };
          }
        }}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === 'Escape' || (event.key === 'Enter' && hasMod(event))) {
            event.preventDefault();
            event.stopPropagation();
            finishText();
            el.frame?.focus({ preventScroll: true });
          }
        }}
        onBlur={finishText}
      />
    );
  }

  function Stage() {
    void store.revision.value;
    void loaded.value;
    void tool.value;
    void mode.value;
    void zoom.value;
    const item = current.value;
    // 描き直しは、描いた後の大きさを使うため、画面を作った直後に行う。
    useLayoutEffect(() => refresh());
    useEffect(() => {
      const stage = el.stage;
      if (!stage) return;
      const observer = new ResizeObserver(() => refresh());
      observer.observe(stage);
      return () => observer.disconnect();
    }, []);
    const pending = item ? isPending(item) : false;
    const waiting = Boolean(item) && !bitmap && !failed;
    const editing = mode.value === 'edit';
    return (
      <section class="ic-editor" aria-label="画像の編集" data-mode={mode.value}>
        {!failed && <Toolbar />}
        {editing && !failed && <Palette />}
        <div
          class="ic-stage"
          ref={(element) => {
            el.stage = element;
          }}
        >
          {waiting && <span class="tb-spinner ic-stage-spinner" />}
          {failed && item && (
            <p class="ic-stage-message" role="status">
              <Icon name="image" />
              {item.error ?? 'この画像は開けません。'}
            </p>
          )}
          <div
            class="ic-canvas tb-scroll"
            hidden={!editing || failed || waiting}
            ref={(element) => {
              el.view = element;
            }}
            onScroll={paintLayers}
            onWheel={onViewWheel}
            onPointerDownCapture={onViewPointerDown}
            onPointerMove={onPanMove}
            onPointerUp={onPanEnd}
            onPointerCancel={onPanEnd}
            // 中ボタンを押したときの自動スクロールを出さない。
            onMouseDown={(event) => event.button === 1 && event.preventDefault()}
          >
            <div
              class="ic-frame"
              data-tool={tool.value}
              tabindex={-1}
              ref={(element) => {
                el.frame = element;
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onDblClick={onDoubleClick}
            >
              <div class="ic-frame-clip">
                <canvas
                  class="ic-layer"
                  ref={(element) => {
                    el.base = element;
                  }}
                />
                <canvas
                  class="ic-layer ic-tint"
                  ref={(element) => {
                    el.tint = element;
                  }}
                />
                <canvas
                  class="ic-layer"
                  ref={(element) => {
                    el.ink = element;
                  }}
                />
                <CropShade />
              </div>
              <Overlay />
              <TextInput />
            </div>
          </div>
          <div
            class="ic-compare"
            hidden={editing || failed || waiting}
            data-zoomed={zoom.value === 'fit' ? undefined : ''}
          >
            <figure class="ic-pane">
              <figcaption>
                <span>元画像</span>
                {item && (
                  <span class="ic-pane-meta">
                    {item.size ? `${item.size.width}×${item.size.height} · ` : ''}
                    {formatBytes(item.file.size)}
                  </span>
                )}
              </figcaption>
              <div
                class="ic-compare-scroll tb-scroll"
                ref={(element) => {
                  el.beforeScroll = element;
                }}
                onScroll={onCompareScroll}
                onPointerDown={onComparePointerDown}
                onPointerMove={onPanMove}
                onPointerUp={onPanEnd}
                onPointerCancel={onPanEnd}
              >
                <canvas
                  class="ic-compare-view"
                  ref={(element) => {
                    el.before = element;
                  }}
                />
              </div>
            </figure>
            <figure class="ic-pane" data-pending={pending ? '' : undefined}>
              <figcaption>
                <span>仕上がり</span>
                <span class="ic-pane-meta">
                  {pending || !item?.result ? (
                    <>
                      <span class="tb-spinner" /> 計算中…
                    </>
                  ) : (
                    `${item.result.width}×${item.result.height} · ${formatBytes(item.result.blob.size)}`
                  )}
                </span>
              </figcaption>
              <div
                class="ic-compare-scroll tb-scroll"
                ref={(element) => {
                  el.afterScroll = element;
                }}
                onScroll={onCompareScroll}
                onPointerDown={onComparePointerDown}
                onPointerMove={onPanMove}
                onPointerUp={onPanEnd}
                onPointerCancel={onPanEnd}
              >
                <img
                  class="ic-compare-view"
                  alt="保存する画像"
                  draggable={false}
                  ref={(element) => {
                    el.after = element;
                  }}
                />
              </div>
            </figure>
          </div>
        </div>
      </section>
    );
  }

  /** 元画像と仕上がりの容量を、同じ縮尺で表示する。 */
  function ResultCard() {
    void store.revision.value;
    const item = current.value;
    if (!item) return null;
    const result = item.result;
    const original = item.file.size;
    const size = result?.blob.size ?? 0;
    const maximum = Math.max(original, size, 1);
    const diff = result && original ? Math.round(((size - original) / original) * 100) : 0;
    const pending = isPending(item);
    return (
      <section
        class="ic-section ic-result"
        aria-label="仕上がり"
        aria-live="polite"
        aria-busy={pending}
      >
        <div class="ic-field-head">
          <h2>仕上がり</h2>
          {pending && <span class="tb-spinner" title="変換中" />}
          {!pending && !item.error && diff !== 0 && (
            <span class="ic-diff" data-smaller={diff < 0 ? '' : undefined}>
              <Icon name={diff < 0 ? 'arrow-down' : 'arrow-up'} />
              {diff === -100 ? '99%以上減' : `${Math.abs(diff)}%${diff < 0 ? '減' : '増'}`}
            </span>
          )}
        </div>
        {item.error ? (
          <p class="tb-error">{item.error}</p>
        ) : result ? (
          <div class="ic-stats">
            <div class="ic-meta-primary">
              <strong>{formatBytes(size)}</strong>
              <span>
                {FORMAT_LABELS[result.format]} · {result.width} × {result.height} px
              </span>
            </div>
            <div class="ic-bars" aria-hidden="true">
              <span style={{ width: `${(size / maximum) * 100}%` }} />
              <span style={{ width: `${(original / maximum) * 100}%` }} />
            </div>
            <div class="ic-meta-source">
              <span>元画像 {formatBytes(original)}</span>
              {item.size && (
                <span>
                  {item.size.width} × {item.size.height} px
                </span>
              )}
            </div>
          </div>
        ) : (
          <p class="tb-hint">変換中…</p>
        )}
      </section>
    );
  }

  /** 右パネル中段：選択中の画像の形式・サイズ（1〜100%）・画質。 */
  function ItemSettings() {
    void store.revision.value;
    const item = current.value;
    if (!item) return null;
    const settings = effective(store.settings.value, item.overrides);
    const png = settings.format === 'png';
    const scalePercent = scaleDraft.value ?? settings.scale;
    const quality = qualityDraft.value ?? settings.quality;
    const formatHint = {
      auto:
        quality < MAX_QUALITY
          ? '画質が100%未満のためJPEGで保存します。'
          : '画質を下げるとJPEGで保存します。',
      jpeg: '透明な部分は白になります。',
      png: 'PNGは画質を落とさずに保存します。',
    };
    const multiple = store.items.value.length > 1;
    const initial = defaultSettings();
    const changed =
      settings.format !== initial.format ||
      scalePercent !== initial.scale ||
      quality !== initial.quality;
    const dimensions = item.size && scaleSize(editedSize(item.size, item.edits), scalePercent);
    const updateItem = (update: (target: Item) => void) => {
      update(item);
      store.schedule(item);
    };
    const commitScale = (value: number) => {
      clearTimeout(scaleTimer);
      scaleDraft.value = null;
      if (value === settings.scale) return;
      updateItem((target) => (target.overrides.scale = value));
    };
    return (
      <section class="ic-section ic-settings" aria-label="出力設定">
        <div class="ic-field-head">
          <h2>変換設定</h2>
          <Button
            variant="quiet"
            size="small"
            icon="refresh"
            disabled={!changed}
            title="この画像の形式・サイズ・画質を初期値に戻す"
            onClick={() => {
              clearSettingsDrafts();
              updateItem((target) => (target.overrides = initial));
            }}
          >
            リセット
          </Button>
        </div>
        <div class="ic-conditions">
          <div class="ic-field">
            <span>保存形式</span>
            <Segmented<FormatChoice>
              label="形式"
              value={settings.format}
              onChange={(format) => updateItem((target) => (target.overrides.format = format))}
              options={[
                { value: 'auto', label: '自動', title: '容量を比べて PNG または JPEG を選択' },
                { value: 'jpeg', label: 'JPEG', title: '写真向き' },
                { value: 'png', label: 'PNG', title: '画面・図向き（無劣化）' },
              ]}
            />
          </div>
          <div class="ic-field">
            <div class="ic-field-head">
              <span>
                サイズ{' '}
                {dimensions && (
                  <small>
                    {dimensions.width} × {dimensions.height} px
                  </small>
                )}
              </span>
              <output class="ic-slider-value">{scalePercent}%</output>
            </div>
            <input
              type="range"
              class="ic-range"
              min={MIN_SCALE}
              max={MAX_SCALE}
              step="1"
              aria-label="サイズ（%）"
              value={scalePercent}
              onInput={(event) => {
                const value = clampScale(Number((event.target as HTMLInputElement).value));
                scaleDraft.value = value;
                clearTimeout(scaleTimer);
                scaleTimer = window.setTimeout(() => commitScale(value), 200);
              }}
              onChange={(event) =>
                commitScale(clampScale(Number((event.target as HTMLInputElement).value)))
              }
            />
            <div class="ic-presets" role="group" aria-label="サイズの候補">
              {[25, 50, 75, 100].map((value) => (
                <Button
                  key={value}
                  size="small"
                  variant="quiet"
                  aria-pressed={scalePercent === value}
                  onClick={() => commitScale(value)}
                >
                  {value}%
                </Button>
              ))}
            </div>
          </div>
          <div class="ic-field">
            <div class="ic-field-head">
              <span>画質</span>
              <output class="ic-slider-value">{png ? '無劣化' : `${quality}%`}</output>
            </div>
            <input
              type="range"
              class="ic-range"
              min="1"
              max={MAX_QUALITY}
              step="1"
              aria-label="画質"
              disabled={png}
              value={quality}
              onInput={(event) => {
                const value = Number((event.target as HTMLInputElement).value);
                qualityDraft.value = value;
                clearTimeout(qualityTimer);
                qualityTimer = window.setTimeout(() => {
                  qualityDraft.value = null;
                  updateItem((target) => (target.overrides.quality = value));
                }, 200);
              }}
              onChange={(event) => {
                const value = Number((event.target as HTMLInputElement).value);
                clearTimeout(qualityTimer);
                qualityDraft.value = null;
                updateItem((target) => (target.overrides.quality = value));
              }}
            />
            <p class="tb-hint">{formatHint[settings.format]}</p>
          </div>
          {multiple && (
            <Button
              size="small"
              class="ic-apply-all"
              icon="layers"
              onClick={() => {
                const next = {
                  format: settings.format,
                  scale: scaleDraft.value ?? settings.scale,
                  quality: qualityDraft.value ?? settings.quality,
                };
                clearSettingsDrafts();
                store.applyToAll(next);
                toast('すべての画像に設定を適用しました。', { tone: 'success' });
              }}
            >
              すべての画像に適用
            </Button>
          )}
        </div>
      </section>
    );
  }

  /** 右パネル下部固定のコピー・保存ボタン。 */
  function ItemActions() {
    void store.revision.value;
    const item = current.value;
    if (!item) return null;
    const ready = Boolean(item.result && !isPending(item) && !item.error);
    const saved = item.saved && !pendingText.value;
    const name = ready ? outputName(item) : undefined;
    return (
      <div class="ic-panel-actions">
        <span class="ic-file-name" title={name}>
          {name && (
            <>
              <Icon name="file" />
              <span>{name}</span>
            </>
          )}
        </span>
        <Button
          icon="copy"
          disabled={!ready}
          title={`PNG でコピー (${modKey}+C)`}
          onClick={() => void copy()}
        >
          コピー
        </Button>
        <Button
          variant="primary"
          icon={saved ? 'check' : 'download'}
          disabled={!ready}
          title={`この画像を保存 (${modKey}+S)`}
          onClick={() => onSave(item)}
        >
          {saved ? '保存済み' : '保存'}
        </Button>
      </div>
    );
  }

  return {
    Stage,
    ResultCard,
    ItemSettings,
    ItemActions,
    open,
    current,
    handleKey,
    finishText,
    pendingText,
  };
}

export type Editor = ReturnType<typeof createEditor>;
