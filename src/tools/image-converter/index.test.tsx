// @vitest-environment jsdom
// 画像の描画・変換と要素の配置は模擬し、画面の操作から編集・設定・ツールの未保存状態への受け渡しを確かめる。
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { ToolInstance } from '../../app/tool';
import { enter, mountTool } from '../../app/tool.test-support';
import { pdfEngine } from '../../engine/pdf/client';
import type { Point } from './geometry';
import { imageConverter } from './index';
import type { Handle } from './marks';

vi.mock('../../engine/pdf/client', () => ({ pdfEngine: vi.fn() }));
vi.mock('../../lib/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('./paint', () => ({
  MARK_FONT: 'sans-serif',
  measureLine: (line: string, size: number) => line.length * size,
  paintMarks: vi.fn(),
}));
vi.mock('./convert', () => ({
  decode: async () => ({ width: 2000, height: 1000, close() {} }),
  drawEdited: (_source: unknown, _edits: unknown, size: { width: number; height: number }) => size,
  convert: async (
    source: { width: number; height: number },
    _edits: unknown,
    settings: { scale: number },
  ) => ({
    blob: new Blob(['png']),
    thumbnail: new Blob(['thumbnail']),
    format: 'png',
    width: Math.round((source.width * settings.scale) / 100),
    height: Math.round((source.height * settings.scale) / 100),
  }),
}));

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];

beforeAll(() => {
  // jsdom には Pointer Events の属性がないため、Preact がブラウザーと同じ小文字のイベントを登録できるようにする。
  for (const type of POINTER_EVENTS)
    Object.defineProperty(HTMLElement.prototype, `on${type}`, { configurable: true, value: null });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:example';
      }
      static revokeObjectURL() {}
    },
  );
  // 余白（左右 24 px ずつ）を除いた幅 500 px に、模擬する 2000×1000 の画像を 25% で表示する。
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(548);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(344);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterAll(() => {
  for (const type of POINTER_EVENTS) Reflect.deleteProperty(HTMLElement.prototype, `on${type}`);
  vi.restoreAllMocks();
});

/** 画像を渡す。中身は読まれないため、名前と同じ文字列にする。 */
function addImages(tool: ToolInstance, ...names: string[]) {
  const files = names.map((name) => {
    const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return new File([name], name, { type });
  });
  return act(async () => {
    await tool.receive!('add', { kind: 'files', files });
  });
}

const press = (key: string) =>
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key }));
  });

async function openPhoto() {
  const { host, instance } = mountTool(imageConverter);
  await addImages(instance, 'photo.jpg');
  await vi.waitFor(() => expect(host.querySelector('.ic-canvas:not([hidden])')).not.toBeNull());
  return host;
}

interface DragOptions {
  /** 押すつまみ。省くと画像の上を押す。 */
  handle?: Handle;
  shiftKey?: boolean;
  end?: 'pointerup' | 'pointercancel';
}

/** 25% で表示した画像の上で、ポインターを押して動かし、離す（end）操作を返す。left は画像の左端の位置。 */
function dragOn(host: HTMLElement, left = 0) {
  const frame = host.querySelector<HTMLDivElement>('.ic-frame')!;
  frame.setPointerCapture = vi.fn();
  frame.getBoundingClientRect = () => ({ left, top: 0, width: 500, height: 250 }) as DOMRect;
  return (from: Point, to: Point, { handle, shiftKey, end = 'pointerup' }: DragOptions = {}) => {
    const send = (target: Element, type: string, [clientX, clientY]: Point) =>
      act(() => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY, shiftKey }));
      });
    const start = handle ? frame.querySelector(`[data-handle="${handle}"]`)! : frame;
    send(start, 'pointerdown', from);
    send(frame, 'pointermove', to);
    send(frame, end, to);
  };
}

/** つまみの位置（画像の左上が原点の CSS px）。 */
function handleAt(host: HTMLElement, handle: Handle): Point {
  const { left, top } = host.querySelector<HTMLElement>(`[data-handle="${handle}"]`)!.style;
  return [parseFloat(left), parseFloat(top)];
}

test('保存済みの画像に入力した文字は、確定する前から未保存と終了時の確認に反映する', async () => {
  const { host, instance: tool } = mountTool(imageConverter);
  await addImages(tool, 'example.png');
  const save = () => host.querySelector<HTMLButtonElement>('.ic-panel-actions .tb-primary')!;
  await vi.waitFor(() => expect(save().disabled).toBe(false));
  act(() => save().click());
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });

  press('t');
  const frame = host.querySelector<HTMLDivElement>('.ic-frame')!;
  frame.setPointerCapture = vi.fn();
  act(() => {
    frame.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    frame.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
  });
  const input = host.querySelector<HTMLTextAreaElement>('.ic-text-input')!;
  expect(input).not.toBeNull();
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
  enter(input, '追記');
  expect(tool.status.value).toMatchObject({ unsaved: true, guard: true });
  expect(tool.status.value.summary).toContain('未保存 1枚');
  enter(input, '');
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
  enter(input, '追記');
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(tool.status.value).toMatchObject({ unsaved: true, guard: true });
  await vi.waitFor(() => expect(save().disabled).toBe(false));
  act(() => save().click());
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });

  // 保存した文字を開いただけなら未保存にせず、書き換えを元に戻したときも確認を外す。
  act(() => {
    frame.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  const reopened = host.querySelector<HTMLTextAreaElement>('.ic-text-input')!;
  expect(reopened.value).toBe('追記');
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
  enter(reopened, '書き換え');
  expect(tool.status.value).toMatchObject({ unsaved: true, guard: true });
  enter(reopened, '追記');
  expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
});

test('コンテキストバーは色・太さを使う道具のときだけ現れ、右パネルは選択中の画像を直接設定できる', async () => {
  const { host, instance: tool } = mountTool(imageConverter);
  await addImages(tool, 'photo.jpg');
  const save = () => host.querySelector<HTMLButtonElement>('.ic-panel-actions .tb-primary')!;
  await vi.waitFor(() => expect(save().disabled).toBe(false));

  // 初期状態（選ぶ道具・選択なし）ではコンテキストバーは出ない。
  expect(host.querySelector('.ic-options')).toBeNull();

  // 矢印道具に切り替えると、色と太さのコンテキストバーが現れる。
  press('a');
  expect(host.querySelectorAll('.ic-options .ic-swatch').length).toBeGreaterThan(0);
  expect(host.querySelectorAll('.ic-options .ic-size').length).toBe(3);

  // 蛍光ペンでは色だけが出て太さは出ない。
  press('h');
  expect(host.querySelectorAll('.ic-options .ic-swatch').length).toBeGreaterThan(0);
  expect(host.querySelectorAll('.ic-options .ic-size').length).toBe(0);

  // 黒塗りでは未選択のあいだコンテキストバーは出ない。
  press('b');
  expect(host.querySelector('.ic-options')).toBeNull();

  // 初期サイズ 100%（1〜100% のバー）で選択中の画像を直接変更できる。1枚時は一括適用ボタンも出ない。
  expect(host.querySelector('.ic-apply-all')).toBeNull();
  const sizeRange = host.querySelector<HTMLInputElement>('.ic-settings .ic-range')!;
  expect(host.querySelector<HTMLInputElement>('input[aria-label="画質"]')?.value).toBe('100');
  expect(sizeRange.min).toBe('1');
  expect(sizeRange.max).toBe('100');
  expect(sizeRange.value).toBe('100');
  act(() => {
    sizeRange.value = '60';
    sizeRange.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(host.querySelector('.ic-slider-value')?.textContent).toBe('60%');

  // 2枚目を加えると「すべての画像に適用」ボタンが現れ、画像ごとに設定を保持できる。
  await addImages(tool, 'photo2.jpg');
  expect(host.querySelector('.ic-apply-all')).not.toBeNull();
  // 新しく開いた2枚目は初期設定の 100% のまま。
  expect(host.querySelector<HTMLInputElement>('.ic-settings .ic-range')!.value).toBe('100');
});

test('一括設定後のリセットは選択した画像の変換設定だけを戻し、回転と他の画像の設定を保つ', async () => {
  const { host, instance } = mountTool(imageConverter);
  await addImages(instance, 'a.png', 'b.png');
  const click = (selector: string) => act(() => host.querySelector<HTMLElement>(selector)!.click());
  const size = () => host.querySelector<HTMLInputElement>('.ic-settings .ic-range')!.value;
  const quality = host.querySelector<HTMLInputElement>('[aria-label="画質"]')!;
  const half = Array.from(host.querySelectorAll<HTMLButtonElement>('.ic-presets button')).find(
    (button) => button.textContent === '50%',
  )!;
  await vi.waitFor(() => expect(host.querySelector('.ic-meta-primary')).not.toBeNull());
  click('input[value="jpeg"]');
  act(() => {
    half.click();
    quality.value = '80';
    quality.dispatchEvent(new Event('change', { bubbles: true }));
  });
  click('.ic-apply-all');
  click('.ic-rail-thumb[data-item="2"]');
  await vi.waitFor(() => {
    expect(host.querySelector('.ic-canvas:not([hidden])')).not.toBeNull();
    expect(host.querySelector('.ic-rail-item[data-pending]')).toBeNull();
  });
  expect(size()).toBe('50');
  expect(quality.value).toBe('80');
  click('[aria-label="右に90°回転"]');
  click('.ic-settings button[title*="初期値"]');
  expect(size()).toBe('100');
  expect(quality.value).toBe('100');
  expect(host.querySelector<HTMLInputElement>('input[value="auto"]')!.checked).toBe(true);
  expect(host.querySelector('.ic-field-head small')?.textContent).toBe('1000 × 2000 px');

  click('.ic-rail-thumb[data-item="1"]');
  expect(size()).toBe('50');
  expect(quality.value).toBe('80');
  expect(host.querySelector<HTMLInputElement>('input[value="jpeg"]')!.checked).toBe(true);
});

test('一覧では矢印キーで画像を選び、Shiftを押しながら動かすと同じ画像を開いたまま順番が変わる', async () => {
  const { host, instance } = mountTool(imageConverter);
  await addImages(instance, 'a.png', 'b.png', 'c.png');
  const names = () => Array.from(host.querySelectorAll('.ic-rail-name'), (el) => el.textContent);
  async function right(shiftKey: boolean) {
    await act(async () => {
      host
        .querySelector('.ic-rail-thumb[aria-current]')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, shiftKey }),
        );
    });
  }
  await right(false);
  expect(instance.status.value.title).toBe('b.png');
  expect(names()).toEqual(['a.png', 'b.png', 'c.png']);
  await right(true);
  expect(instance.status.value.title).toBe('b.png');
  expect(names()).toEqual(['a.png', 'c.png', 'b.png']);
  await right(true);
  expect(names()).toEqual(['a.png', 'c.png', 'b.png']);
});

test.each(['fit', '1', '2'])(
  '比較の表示倍率 %s でサイズを半分にすると仕上がりだけが縮む',
  async (zoom) => {
    const { host, instance: tool } = mountTool(imageConverter);
    await addImages(tool, 'photo.jpg');
    await vi.waitFor(() => expect(host.querySelector('.ic-meta-primary')).not.toBeNull());
    act(() => host.querySelector<HTMLInputElement>('input[value="compare"]')!.click());
    act(() => {
      host
        .querySelector<HTMLInputElement>(`[aria-label="表示倍率"] input[value="${zoom}"]`)!
        .click();
    });
    const before = host.querySelector<HTMLCanvasElement>('canvas.ic-compare-view')!;
    const after = host.querySelector<HTMLImageElement>('img.ic-compare-view')!;
    const width = parseFloat(before.style.width);
    const height = parseFloat(before.style.height);
    expect(width).toBeGreaterThan(0);
    expect(after.style.width).toBe(before.style.width);
    act(() => {
      const slider = host.querySelector<HTMLInputElement>('input[aria-label="サイズ（%）"]')!;
      slider.value = '50';
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => expect(parseFloat(after.style.width)).toBeCloseTo(width / 2));
    expect(parseFloat(after.style.height)).toBeCloseTo(height / 2);
    expect(parseFloat(before.style.width)).toBe(width);
    expect(parseFloat(before.style.height)).toBe(height);
  },
);

test('矢印は、描くときもつまみで直すときも反対の端を動かさず、Shift で 45° 刻みにそろえる', async () => {
  const host = await openPhoto();
  const drag = dragOn(host);
  press('a');
  drag([100, 100], [200, 110], { shiftKey: true });
  const to = handleAt(host, 'to');
  expect(handleAt(host, 'from')).toEqual([100, 100]);
  expect(to[0]).toBeCloseTo(100 + Math.hypot(100, 10));
  expect(to[1]).toBeCloseTo(100);

  drag([100, 100], [100, 200], { handle: 'from' });
  expect(handleAt(host, 'from')).toEqual([100, 200]);
  expect(handleAt(host, 'to')).toEqual(to);
  // ほぼ真下に動かすと、反対の端の真下にそろう。
  drag([100, 200], [190, 220], { handle: 'from', shiftKey: true });
  const from = handleAt(host, 'from');
  expect(from[0]).toBeCloseTo(to[0]);
  expect(from[1]).toBeGreaterThan(200);

  // 中断したら、動かす前の形に戻す。
  drag(from, [10, 10], { handle: 'from', end: 'pointercancel' });
  expect(handleAt(host, 'from')).toEqual(from);
  expect(handleAt(host, 'to')).toEqual(to);
});

test.each([
  ['四角', 'r', 99.9, 199.9],
  ['黒塗り', 'b', 99.75, 200],
])(
  '回した画像でも、%sは反対の角を動かさずに大きさを変え、黒塗りだけを画素の境目まで広げる',
  async (_label, key, left, right) => {
    const host = await openPhoto();
    for (let i = 0; i < 2; i++)
      act(() => host.querySelector<HTMLElement>('[aria-label="右に90°回転"]')!.click());
    // 画像の左端を 0.1 px ずらし、元の画像の画素の途中から描く。
    const drag = dragOn(host, 0.1);
    press(key);
    drag([100, 50], [200, 100]);
    expect(handleAt(host, 'nw')[0]).toBeCloseTo(left);
    expect(handleAt(host, 'nw')[1]).toBeCloseTo(50);
    expect(handleAt(host, 'se')[0]).toBeCloseTo(right);
    expect(handleAt(host, 'se')[1]).toBeCloseTo(100);

    drag([200, 100], [180, 60], { handle: 'se', shiftKey: true });
    const [nw, se] = [handleAt(host, 'nw'), handleAt(host, 'se')];
    expect(nw[0]).toBeCloseTo(left);
    expect(nw[1]).toBeCloseTo(50);
    expect(se[0]).toBeGreaterThan(179);
    expect(se[0] - nw[0]).toBeCloseTo(se[1] - nw[1]);
  },
);

test('切り抜きは、囲む・角を動かす・内側を動かす操作を区別し、小さすぎる範囲と中断では変えない', async () => {
  const host = await openPhoto();
  const click = (selector: string) => act(() => host.querySelector<HTMLElement>(selector)!.click());
  /** 範囲の左・上・幅・高さ（画像の左上が原点の CSS px）。 */
  const box = () => {
    const { left, top, width, height } = host.querySelector<HTMLElement>('.ic-crop-box')!.style;
    return [left, top, width, height].map(parseFloat);
  };
  click('[aria-label="右に90°回転"]');
  click('[aria-label="右に90°回転"]');
  const drag = dragOn(host);
  press('c');
  drag([100, 50], [200, 100]);
  expect(box()).toEqual([100, 50, 100, 50]);
  expect(host.querySelector('.ic-box-label')?.textContent).toBe('400 × 200 px・2:1');
  drag([100, 50], [120, 60], { handle: 'nw' });
  expect(box()).toEqual([120, 60, 80, 40]);
  drag([120, 60], [160, 90], { handle: 'nw', shiftKey: true });
  expect(box()).toEqual([160, 60, 40, 40]);
  drag([170, 70], [180, 80]);
  expect(box()).toEqual([170, 70, 40, 40]);

  drag([10, 10], [10, 60]);
  expect(box()).toEqual([170, 70, 40, 40]);
  drag([10, 10], [60, 60], { end: 'pointercancel' });
  expect(box()).toEqual([170, 70, 40, 40]);
  // 変えなかった操作は、取り消しの分に積まない。
  click('[aria-label^="元に戻す"]');
  expect(box()).toEqual([160, 60, 40, 40]);
});

test('拡大した編集と比較の欄は、ポインターを離すか操作が中断されるまで動かせる', async () => {
  const host = await openPhoto();
  /** start を押し、捕捉した欄（scroller）に続きのイベントを送る。 */
  function pan(scroller: HTMLElement, start = scroller, button = 0) {
    start.setPointerCapture = vi.fn();
    scroller.setPointerCapture = vi.fn();
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 2000 });
    const send = (target: HTMLElement, type: string, clientX: number) =>
      act(() => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, button, clientX }));
      });
    for (const end of ['pointerup', 'pointercancel']) {
      const scrollBy = vi.fn();
      scroller.scrollBy = scrollBy;
      send(start, 'pointerdown', 100);
      expect(scroller.dataset.panning).toBe('');
      expect(scroller.setPointerCapture).toHaveBeenCalled();
      send(scroller, 'pointermove', 80);
      send(scroller, end, 80);
      expect(scroller.dataset.panning).toBeUndefined();
      send(scroller, 'pointermove', 60);
      expect(scrollBy.mock.calls).toEqual([[20, 0]]);
    }
  }
  const canvas = host.querySelector<HTMLElement>('.ic-canvas')!;
  pan(canvas, host.querySelector<HTMLElement>('.ic-frame')!);
  pan(canvas, canvas, 1);
  act(() => host.querySelector<HTMLInputElement>('input[value="compare"]')!.click());
  const panes = host.querySelectorAll<HTMLElement>('.ic-compare-scroll');
  expect(panes).toHaveLength(2);
  for (const scroller of panes) pan(scroller);
});

test('大きすぎるPDFは、読み込む前やページを画像にする前に止める', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'open')
      return {
        pages: Array.from({ length: 101 }, (_, index) => ({
          index,
          rotation: 0,
          size: { width: 595, height: 842 },
        })),
      };
    return true;
  });
  vi.mocked(pdfEngine).mockReturnValue({ call } as unknown as ReturnType<typeof pdfEngine>);
  const { host, instance: tool } = mountTool(imageConverter);
  const pdf = (name: string, size: number) => {
    const file = new File(['pdf'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: size });
    // jsdom の File には arrayBuffer() がない。
    file.arrayBuffer = async () => new ArrayBuffer(3);
    return file;
  };

  await act(async () => {
    await tool.receive!('add', { kind: 'files', files: [pdf('巨大.pdf', 151 * 1024 * 1024)] });
  });
  await vi.waitFor(() => expect(host.textContent).toContain('「巨大.pdf」を開けません。'));
  expect(call).not.toHaveBeenCalled();

  await act(async () => {
    await tool.receive!('add', { kind: 'files', files: [pdf('多い.pdf', 1024)] });
  });
  await vi.waitFor(() => expect(host.textContent).toContain('100ページ'));
  expect(call.mock.calls.map(([method]) => method)).toEqual(['open', 'close']);
});
