// @vitest-environment jsdom
// PDF 処理と保存は模擬し、画面を切り替えたときの操作対象を確かめる。
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import * as files from '../../lib/files';
import * as components from '../../ui/components';
import { pdfEdit } from './index';
import { SessionStore } from './session-store';

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return { ...original, ask: vi.fn(original.ask), toast: vi.fn(original.toast) };
});

vi.mock('../../engine/pdf/client', () => ({
  pdfEngine: () => ({
    async call(method: string, { page }: { page: { sourceIndex: number } }) {
      if (method === 'open')
        return {
          pages: [0, 1, 2].map((index) => ({
            index,
            rotation: 0,
            size: { width: 600, height: 800 },
          })),
        };
      if (method === 'inspect')
        return {
          text: `元の${page.sourceIndex + 1}ページ目`,
          elements: [{ index: 0, kind: 'text', bounds: { x: 0, y: 0, width: 1, height: 1 } }],
        };
      throw new Error(`想定外のPDF操作 ${method}`);
    },
  }),
}));

beforeAll(() => {
  // jsdom では寸法や可視性を計測できないため、プレビュー画像の描画は行わない。
  class Observer {
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.spyOn(SessionStore.prototype, 'load').mockResolvedValue(undefined);
  vi.spyOn(SessionStore.prototype, 'save').mockImplementation(async function (this: SessionStore) {
    this.hasData = true;
    return true;
  });
  vi.spyOn(SessionStore.prototype, 'clear').mockImplementation(async function (this: SessionStore) {
    this.hasData = false;
  });
});
afterAll(() => vi.restoreAllMocks());

function pdfFile(name: string) {
  const data = new TextEncoder().encode('pdf');
  const file = new File([data], name, { type: 'application/pdf' });
  // jsdom の File には arrayBuffer() がない。
  file.arrayBuffer = async () => data.slice().buffer;
  return file;
}

async function openPdf() {
  const { host, instance } = mountTool(pdfEdit);
  await act(async () => {
    await instance.receive!('open', { kind: 'files', files: [pdfFile('文書.pdf')] });
  });
  const click = async (selector: string) => {
    await act(async () => {
      host.querySelector<HTMLElement>(selector)!.click();
    });
  };
  return { host, instance, click };
}

test('ページ整理で移動したページの中身を開き、プレビューから並べ替えを取り消せる', async () => {
  const { host, instance, click } = await openPdf();
  await click('input[value="organize"]');
  await click('.pe-thumb-card:nth-child(2) .pe-thumb');
  expect(instance.status.value.unsaved).toBe(false);
  await click('button[aria-label="選択中ページを1つ後ろへ並べ替え"]');
  expect(instance.status.value.unsaved).toBe(true);
  await click('.pe-inspect-button');
  await click('input[value="text"]');
  expect(host.querySelector('input[value="preview"]:checked')).not.toBeNull();
  expect(host.querySelector('.pe-inspector-page')?.textContent).toBe('3ページ目');
  expect(host.querySelector<HTMLTextAreaElement>('.pe-text')?.value).toBe('元の2ページ目');
  await click('.pe-undo');
  expect(host.querySelector('.pe-inspector-page')?.textContent).toBe('2ページ目');
  expect(instance.status.value.unsaved).toBe(false);
});

test('PDFを追加したとき、前のページで選んだ削除対象は新しいページに持ち越さない', async () => {
  const { host, click } = await openPdf();
  await click('.pe-inspect-button');
  await click('input[value="elements"]');
  await click('.pe-element input');
  const remove = () => host.querySelector<HTMLButtonElement>('.pe-sticky-actions button')!;
  expect(remove().disabled).toBe(false);
  vi.spyOn(files, 'pickFiles').mockResolvedValueOnce([pdfFile('追加.pdf')]);
  await click('.pe-add');
  await vi.waitFor(() =>
    expect(host.querySelector('.pe-inspector-page')?.textContent).toBe('4ページ目'),
  );
  expect(host.querySelector<HTMLInputElement>('.pe-element input')?.checked).toBe(false);
  expect(remove().disabled).toBe(true);
});

test('ページ整理で Shift を押して選んだ複数のページを1回で削除し、取り消せる', async () => {
  const { host, instance, click } = await openPdf();
  await click('input[value="organize"]');
  await act(async () => {
    host
      .querySelector('.pe-thumb-card:nth-child(2) .pe-thumb')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  });
  expect(host.querySelectorAll('.pe-thumb-card[data-selected]')).toHaveLength(2);
  await click('button[aria-label="2ページを削除"]');
  expect(host.querySelectorAll('.pe-thumb-card')).toHaveLength(1);
  expect(
    host.querySelector<HTMLElement>('.pe-thumb-card[data-selected] .pe-thumb')?.title,
  ).toContain('3ページ目');
  expect(instance.status.value.unsaved).toBe(true);
  await click('.pe-undo');
  expect(host.querySelectorAll('.pe-thumb-card')).toHaveLength(3);
  expect(instance.status.value.unsaved).toBe(false);
});

test('復元用データを消せずに閉じられなかったら、新しいPDFを前の文書に加えない', async () => {
  const { instance } = await openPdf();
  await vi.waitFor(() => expect(instance.status.value.guard).toBe(false));
  vi.mocked(components.ask).mockResolvedValueOnce({ value: 'replace' });
  vi.spyOn(SessionStore.prototype, 'clear').mockRejectedValueOnce(new Error('使用不可'));
  await act(async () => {
    await instance.receive!('open', { kind: 'files', files: [pdfFile('別の文書.pdf')] });
  });
  expect(instance.status.value.summary).toBe('文書.pdf・3ページ');
  expect(vi.mocked(components.toast)).toHaveBeenCalledWith(
    expect.stringContaining('使用不可'),
    expect.objectContaining({ tone: 'error' }),
  );
});
