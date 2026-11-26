// @vitest-environment jsdom
// クリップボードへの書き込み（HTML とプレーンテキストの両立、およびフォールバック）を確かめる。
import { afterEach, expect, test, vi } from 'vitest';
import { copyHtml, copyText } from './clipboard';

const originalClipboard = navigator.clipboard;
const originalClipboardItem = globalThis.ClipboardItem;

afterEach(() => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: originalClipboard,
  });
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    value: originalClipboardItem,
  });
  vi.restoreAllMocks();
});

const readBlob = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });

test('copyHtml は text/html と text/plain の両方を含む ClipboardItem を書き込む', async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const items: Record<string, Blob>[] = [];
  class MockClipboardItem {
    data: Record<string, Blob>;
    constructor(data: Record<string, Blob>) {
      this.data = data;
      items.push(data);
    }
  }
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    value: MockClipboardItem,
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { write, writeText },
  });

  const ok = await copyHtml('<table><tr><td>A</td></tr></table>', 'A');
  expect(ok).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
  expect(writeText).not.toHaveBeenCalled();
  expect(Object.keys(items[0]!)).toEqual(['text/html', 'text/plain']);
  expect(await readBlob(items[0]!['text/html']!)).toBe('<table><tr><td>A</td></tr></table>');
  expect(await readBlob(items[0]!['text/plain']!)).toBe('A');
});

test('copyHtml は ClipboardItem.write が失敗したときプレーンテキストへフォールバックする', async () => {
  const write = vi.fn().mockRejectedValue(new Error('denied'));
  const writeText = vi.fn().mockResolvedValue(undefined);
  class MockClipboardItem {
    constructor(public data: Record<string, Blob>) {}
  }
  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    value: MockClipboardItem,
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { write, writeText },
  });

  const ok = await copyHtml('<table></table>', 'A\tB');
  expect(ok).toBe(true);
  expect(write).toHaveBeenCalledTimes(1);
  expect(writeText).toHaveBeenCalledWith('A\tB');
});

test('copyText は書き込みに失敗したとき false を返す', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });

  expect(await copyText('hello')).toBe(false);
});
