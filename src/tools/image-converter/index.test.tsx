// @vitest-environment jsdom
// 画像の描画・変換は模擬し、文字入力からツールの未保存状態への受け渡しを確かめる。
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

vi.mock('../../app/frame', () => ({
  ToolFrame: ({ children }: { children: ComponentChildren }) => children,
}));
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
    auto: true,
    quality: null,
    width: Math.round((source.width * settings.scale) / 100),
    height: Math.round((source.height * settings.scale) / 100),
  }),
}));

let imageConverter: typeof import('./index').imageConverter;

beforeAll(async () => {
  // jsdom には Pointer Events の属性がないため、Preact がブラウザーと同じ小文字のイベントを登録できるようにする。
  for (const type of ['pointerdown', 'pointerup'])
    Object.defineProperty(HTMLElement.prototype, `on${type}`, { configurable: true, value: null });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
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
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(644);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(344);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  ({ imageConverter } = await import('./index'));
});

afterAll(() => {
  for (const type of ['pointerdown', 'pointerup'])
    Reflect.deleteProperty(HTMLElement.prototype, `on${type}`);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('保存済みの画像に入力した文字は、確定する前から未保存と終了時の確認に反映する', async () => {
  const tool = imageConverter.create();
  const { View } = tool;
  const host = document.createElement('div');
  document.body.append(host);
  try {
    act(() => render(<View active={true} />, host));
    await act(async () => {
      await tool.receive!('add', {
        kind: 'files',
        files: [new File(['image'], 'example.png', { type: 'image/png' })],
      });
    });
    const save = () => host.querySelector<HTMLButtonElement>('.ic-panel-actions .tb-primary')!;
    await vi.waitFor(() => expect(save().disabled).toBe(false));
    act(() => save().click());
    expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
    });
    const frame = host.querySelector<HTMLDivElement>('.ic-frame')!;
    frame.setPointerCapture = vi.fn();
    act(() => {
      frame.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      frame.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    });
    const input = host.querySelector<HTMLTextAreaElement>('.ic-text-input')!;
    expect(input).not.toBeNull();
    const type = (text: string) =>
      act(() => {
        input.value = text;
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      });
    expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
    type('追記');
    expect(tool.status.value).toMatchObject({ unsaved: true, guard: true });
    expect(tool.status.value.summary).toContain('未保存 1枚');
    type('');
    expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
    type('追記');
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
    act(() => {
      reopened.value = '書き換え';
      reopened.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    expect(tool.status.value).toMatchObject({ unsaved: true, guard: true });
    act(() => {
      reopened.value = '追記';
      reopened.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    expect(tool.status.value).toMatchObject({ unsaved: false, guard: false });
  } finally {
    act(() => render(<View active={false} />, host));
    act(() => render(null, host));
    host.remove();
  }
});

test('コンテキストバーは色・太さを使う道具のときだけ現れ、右パネルは選択中の画像を直接設定できる', async () => {
  const tool = imageConverter.create();
  const { View } = tool;
  const host = document.createElement('div');
  document.body.append(host);
  try {
    act(() => render(<View active={true} />, host));
    await act(async () => {
      await tool.receive!('add', {
        kind: 'files',
        files: [new File(['image'], 'photo.jpg', { type: 'image/jpeg' })],
      });
    });
    const save = () => host.querySelector<HTMLButtonElement>('.ic-panel-actions .tb-primary')!;
    await vi.waitFor(() => expect(save().disabled).toBe(false));

    // 初期状態（選ぶ道具・選択なし）ではフローティングバーは出ない。
    expect(host.querySelector('.ic-float')).toBeNull();

    // 矢印道具に切り替えると、色と太さのフローティングバーが現れる。
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    });
    expect(host.querySelectorAll('.ic-float .ic-swatch').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.ic-float .ic-size').length).toBe(3);

    // 蛍光ペンでは色だけが出て太さは出ない。
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }));
    });
    expect(host.querySelectorAll('.ic-float .ic-swatch').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.ic-float .ic-size').length).toBe(0);

    // 黒塗りでは未選択のあいだフローティングバーは出ない。
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    });
    expect(host.querySelector('.ic-float')).toBeNull();

    // 切替タブはなく、初期サイズ 100%（1〜100% のバー）で選択中の画像を直接変更できる。1枚時は一括適用ボタンも出ない。
    expect(host.querySelector('.ic-scope')).toBeNull();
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
    await act(async () => {
      await tool.receive!('add', {
        kind: 'files',
        files: [new File(['image2'], 'photo2.jpg', { type: 'image/jpeg' })],
      });
    });
    expect(host.querySelector('.ic-apply-all')).not.toBeNull();
    // 新しく開いた2枚目は基準設定の 100% のまま。
    expect(host.querySelector<HTMLInputElement>('.ic-settings .ic-range')!.value).toBe('100');
  } finally {
    act(() => render(<View active={false} />, host));
    act(() => render(null, host));
    host.remove();
  }
});

test.each(['fit', '1', '2'])(
  '比較の表示倍率 %s でサイズを半分にすると仕上がりだけが縮む',
  async (zoom) => {
    const tool = imageConverter.create();
    const { View } = tool;
    const host = document.createElement('div');
    document.body.append(host);
    try {
      act(() => render(<View active={true} />, host));
      await act(async () => {
        await tool.receive!('add', {
          kind: 'files',
          files: [new File(['image'], 'photo.jpg', { type: 'image/jpeg' })],
        });
      });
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
    } finally {
      act(() => render(<View active={false} />, host));
      act(() => render(null, host));
      host.remove();
    }
  },
);
