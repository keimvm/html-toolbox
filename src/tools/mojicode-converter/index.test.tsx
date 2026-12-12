// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import { copyImage } from '../../lib/clipboard';
import { mojicodeConverter } from './index';
import { previewPng } from './preview-image';

vi.mock('./preview-image', () => ({ previewPng: vi.fn() }));
vi.mock('../../lib/clipboard', () => ({ copyImage: vi.fn(), copyText: vi.fn() }));

test('コード欄から得た字形をコピーし、空欄や読み取れないコードでは以前の字形をコピーしない', async () => {
  const png = Promise.resolve(new Blob(['png'], { type: 'image/png' }));
  vi.mocked(previewPng).mockReturnValue(png);
  vi.mocked(copyImage).mockResolvedValue(true);
  const { host } = mountTool(mojicodeConverter);
  const button = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent === '画像をコピー',
  )!;
  const code = host.querySelector<HTMLInputElement>('#mc-codepoint')!;
  function enter(value: string) {
    act(() => {
      code.value = value;
      code.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  expect(button.disabled).toBe(true);
  enter('U+20BB7');
  const preview = host.querySelector<HTMLElement>('.mc-preview')!;
  expect(preview.textContent).toBe('𠮷');
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(previewPng).toHaveBeenCalledWith(preview);
  expect(copyImage).toHaveBeenCalledWith(png);

  enter('U+110000');
  expect(preview.textContent).toBe('𠮷');
  expect(button.disabled).toBe(true);
  button.click();
  expect(copyImage).toHaveBeenCalledTimes(1);
});
