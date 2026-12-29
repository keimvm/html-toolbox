// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { expect, onTestFinished, test, vi } from 'vitest';
import { enter, mountTool } from '../../app/tool.test-support';
import { copyImage, copyText } from '../../lib/clipboard';
import { mojicodeConverter } from './index';
import { previewPng } from './preview-image';

vi.mock('./preview-image', () => ({ previewPng: vi.fn() }));
vi.mock('../../lib/clipboard', () => ({ copyImage: vi.fn(), copyText: vi.fn() }));

test('改行を含むコードから文字をコピーでき、読み取れない間は直前の値をコピーできない', async () => {
  vi.mocked(copyText).mockResolvedValue(true);
  const { host } = mountTool(mojicodeConverter);
  const utf8 = host.querySelector<HTMLTextAreaElement>('#mc-utf8')!;
  const text = host.querySelector<HTMLTextAreaElement>('#mc-text')!;
  const copy = host.querySelector<HTMLButtonElement>('[aria-label="文字をコピー"]')!;
  const buttons = host.querySelectorAll<HTMLButtonElement>('.mc-entry button');
  utf8.focus();
  enter(utf8, 'e3 81\n82');
  expect(utf8.value).toBe('e3 81\n82');
  expect(text.value).toBe('あ');
  act(() => utf8.blur());
  expect(utf8.value).toBe('E3 81 82');
  await act(async () => copy.click());
  expect(copyText).toHaveBeenCalledWith('あ');

  enter(utf8, 'E3 81');
  expect(text.value).toBe('あ');
  expect(utf8.getAttribute('aria-invalid')).toBe('true');
  expect(buttons).toHaveLength(5);
  for (const button of buttons) expect(button.disabled).toBe(true);
  enter(utf8, 'E3 81 82');
  for (const button of buttons) expect(button.disabled).toBe(false);
});

test('入力をクリアするとエラーも消え、字形の設定は次の入力に引き継ぐ', () => {
  const { host, instance } = mountTool(mojicodeConverter);
  const code = host.querySelector<HTMLTextAreaElement>('#mc-sjis')!;
  const text = host.querySelector<HTMLTextAreaElement>('#mc-text')!;
  enter(code, '82 A0');
  enter(host.querySelector<HTMLInputElement>('#mc-font')!, 'Meiryo');
  enter(host.querySelector<HTMLInputElement>('#mc-size')!, '96');
  enter(code, '82 A0 85');
  act(() => host.querySelector<HTMLButtonElement>('.mc-clear')!.click());
  expect(text.value).toBe('');
  expect(code.value).toBe('');
  expect(code.hasAttribute('aria-invalid')).toBe(false);
  expect(instance.status.value.summary).toBeUndefined();
  expect(document.activeElement).toBe(text);

  const example = [...host.querySelectorAll<HTMLButtonElement>('.mc-examples button')].find(
    (button) => button.textContent === 'あ',
  )!;
  act(() => example.click());
  expect(code.value).toBe('82 A0');
  const preview = host.querySelector<HTMLElement>('.mc-preview')!;
  expect(preview.style.fontFamily).toContain('Meiryo');
  expect(preview.style.fontSize).toBe('96px');
});

test('コード欄から得た字形をコピーし、空欄や読み取れないコードでは以前の字形をコピーしない', async () => {
  const png = Promise.resolve(new Blob(['png'], { type: 'image/png' }));
  vi.mocked(previewPng).mockReturnValue(png);
  vi.mocked(copyImage).mockResolvedValue(true);
  const { host } = mountTool(mojicodeConverter);
  const button = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent === '画像をコピー',
  )!;
  const code = host.querySelector<HTMLTextAreaElement>('#mc-codepoint')!;

  expect(button.disabled).toBe(true);
  enter(code, 'U+20BB7');
  const preview = host.querySelector<HTMLElement>('.mc-preview')!;
  expect(preview.textContent).toBe('𠮷');
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(previewPng).toHaveBeenCalledWith(preview);
  expect(copyImage).toHaveBeenCalledWith(png);

  enter(code, 'U+110000');
  expect(preview.textContent).toBe('𠮷');
  expect(button.disabled).toBe(true);
  button.click();
  expect(copyImage).toHaveBeenCalledTimes(1);
});

const fontButton = (host: HTMLElement) =>
  [...host.querySelectorAll('button')].find((button) => button.textContent === '一覧を取得');

test('フォント一覧に非対応なら、取得ボタンを出さずに手入力を案内する', () => {
  const { host } = mountTool(mojicodeConverter);
  expect(fontButton(host)).toBeUndefined();
  expect(host.querySelector('#mc-font-status')!.textContent).toContain('直接入力');
});

test('フォントの一覧は取得できなければ手入力を案内し、取得できたら名前を重複なく候補にする', async () => {
  window.queryLocalFonts = vi
    .fn<NonNullable<Window['queryLocalFonts']>>()
    .mockRejectedValueOnce(new DOMException('許可されていません。', 'NotAllowedError'))
    .mockResolvedValue([{ family: 'Meiryo' }, { family: 'Arial' }, { family: 'Meiryo' }]);
  onTestFinished(() => {
    delete window.queryLocalFonts;
  });
  const { host } = mountTool(mojicodeConverter);
  const message = () => host.querySelector('#mc-font-status')!.textContent;

  fontButton(host)!.click();
  await vi.waitFor(() =>
    expect(message()).toBe(
      'フォント一覧を取得できませんでした。フォント名を直接入力してください。',
    ),
  );
  fontButton(host)!.click();
  await vi.waitFor(() => expect(fontButton(host)).toBeUndefined());
  const options = [...host.querySelectorAll<HTMLOptionElement>('#mc-font-list option')];
  expect(options.map((option) => option.value)).toEqual(['Arial', 'Meiryo']);
});
