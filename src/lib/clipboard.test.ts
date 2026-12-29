import { afterEach, expect, test, vi } from 'vitest';
import { copyHtml, copyText } from './clipboard';

class MockClipboardItem {
  constructor(readonly data: Record<string, Blob>) {}
}

function mockClipboard() {
  const write = vi.fn<(items: MockClipboardItem[]) => Promise<void>>().mockResolvedValue(undefined);
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { write, writeText } });
  vi.stubGlobal('ClipboardItem', MockClipboardItem);
  return { write, writeText };
}

afterEach(() => vi.unstubAllGlobals());

test('copyHtml は1件の中に HTML とプレーンテキストを一緒に書き込む', async () => {
  const { write, writeText } = mockClipboard();
  const html = '<table><tr><td>名前</td></tr></table>';
  expect(await copyHtml(html, '名前')).toBe(true);
  expect(writeText).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledOnce();
  const [items] = write.mock.calls[0]!;
  expect(items).toEqual([expect.any(MockClipboardItem)]);
  const { data } = items[0]!;
  expect(Object.keys(data).sort()).toEqual(['text/html', 'text/plain']);
  expect(data['text/html']!.type).toBe('text/html');
  expect(await data['text/html']!.text()).toBe(html);
  expect(data['text/plain']!.type).toBe('text/plain');
  expect(await data['text/plain']!.text()).toBe('名前');
});

test('HTML の書き込みを拒否されたらプレーンテキストを書き込む', async () => {
  const { write, writeText } = mockClipboard();
  write.mockRejectedValue(new Error('denied'));
  expect(await copyHtml('<table></table>', 'A\tB')).toBe(true);
  expect(write).toHaveBeenCalledOnce();
  expect(writeText).toHaveBeenCalledWith('A\tB');
});

test('ClipboardItem が使えない環境でもプレーンテキストを書き込む', async () => {
  const { writeText } = mockClipboard();
  vi.stubGlobal('ClipboardItem', undefined);
  expect(await copyHtml('<b>本文</b>', '本文')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('本文');
});

test('HTML とプレーンテキストの両方の書き込みに失敗したら false を返す', async () => {
  const { write, writeText } = mockClipboard();
  write.mockRejectedValue(new Error('denied'));
  writeText.mockRejectedValue(new Error('denied'));
  expect(await copyHtml('<b>本文</b>', '本文')).toBe(false);
  expect(writeText).toHaveBeenCalledWith('本文');
});

test('copyText は書き込みに失敗したとき false を返す', async () => {
  const { writeText } = mockClipboard();
  writeText.mockRejectedValue(new Error('denied'));
  expect(await copyText('hello')).toBe(false);
});
