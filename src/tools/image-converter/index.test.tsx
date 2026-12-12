// @vitest-environment jsdom
// 画像の描画・変換は模擬し、文字入力からツールの未保存状態への受け渡しを確かめる。
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import { pdfEngine } from '../../engine/pdf/client';
import { imageConverter } from './index';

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

beforeAll(() => {
  // jsdom には Pointer Events の属性がないため、Preact がブラウザーと同じ小文字のイベントを登録できるようにする。
  for (const type of ['pointerdown', 'pointerup'])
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
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(644);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(344);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterAll(() => {
  for (const type of ['pointerdown', 'pointerup'])
    Reflect.deleteProperty(HTMLElement.prototype, `on${type}`);
  vi.restoreAllMocks();
});

test('保存済みの画像に入力した文字は、確定する前から未保存と終了時の確認に反映する', async () => {
  const { host, instance: tool } = mountTool(imageConverter);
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
});

test('コンテキストバーは色・太さを使う道具のときだけ現れ、右パネルは選択中の画像を直接設定できる', async () => {
  const { host, instance: tool } = mountTool(imageConverter);
  await act(async () => {
    await tool.receive!('add', {
      kind: 'files',
      files: [new File(['image'], 'photo.jpg', { type: 'image/jpeg' })],
    });
  });
  const save = () => host.querySelector<HTMLButtonElement>('.ic-panel-actions .tb-primary')!;
  await vi.waitFor(() => expect(save().disabled).toBe(false));

  // 初期状態（選ぶ道具・選択なし）ではコンテキストバーは出ない。
  expect(host.querySelector('.ic-options')).toBeNull();

  // 矢印道具に切り替えると、色と太さのコンテキストバーが現れる。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
  });
  expect(host.querySelectorAll('.ic-options .ic-swatch').length).toBeGreaterThan(0);
  expect(host.querySelectorAll('.ic-options .ic-size').length).toBe(3);

  // 蛍光ペンでは色だけが出て太さは出ない。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'h' }));
  });
  expect(host.querySelectorAll('.ic-options .ic-swatch').length).toBeGreaterThan(0);
  expect(host.querySelectorAll('.ic-options .ic-size').length).toBe(0);

  // 黒塗りでは未選択のあいだコンテキストバーは出ない。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
  });
  expect(host.querySelector('.ic-options')).toBeNull();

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
});

test('一括設定後のリセットは選択した画像の変換設定だけを戻し、回転と他の画像の設定を保つ', async () => {
  const { host, instance } = mountTool(imageConverter);
  await act(async () => {
    await instance.receive!('add', {
      kind: 'files',
      files: ['a', 'b'].map((name) => new File([name], `${name}.png`, { type: 'image/png' })),
    });
  });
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
  await act(async () => {
    await instance.receive!('add', {
      kind: 'files',
      files: ['a', 'b', 'c'].map((name) => new File([name], `${name}.png`, { type: 'image/png' })),
    });
  });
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
  },
);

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
