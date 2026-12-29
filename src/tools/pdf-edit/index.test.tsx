// @vitest-environment jsdom
// PDF 処理と保存は模擬し、画面の操作の対象と、取り消し・保存・受け渡しの結果を確かめる。
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import { enter, mountTool, stubDialog } from '../../app/tool.test-support';
import * as workspace from '../../app/workspace';
import type { PageRef } from '../../engine/pdf/types';
import * as download from '../../lib/download';
import * as files from '../../lib/files';
import * as components from '../../ui/components';
import { pdfEdit } from './index';
import { SessionStore } from './session-store';

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return { ...original, ask: vi.fn(original.ask), toast: vi.fn(original.toast) };
});

/** 書き出すように求めたページの並び。 */
const exported = vi.hoisted(() => vi.fn<(pages: PageRef[]) => void>());
const renderPage = vi.hoisted(() => vi.fn<() => Promise<Blob>>());

vi.mock('../../engine/pdf/client', () => ({
  pdfEngine: () => ({
    async call(method: string, { page, pages }: { page: PageRef; pages: PageRef[] }) {
      const documentOf = (count: number) => ({
        pages: Array.from({ length: count }, (_, index) => ({
          index,
          rotation: 0,
          size: { width: 600, height: 800 },
        })),
      });
      if (method === 'open') return documentOf(3);
      if (method === 'render') return renderPage();
      if (method === 'removeElements') return { doc: documentOf(1), content: new ArrayBuffer(3) };
      if (method === 'export') {
        exported(pages);
        return new ArrayBuffer(3);
      }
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
  // jsdom で表示幅を指定したときだけ、先頭ページが見えている状態にする。
  class Observer {
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn();
      static revokeObjectURL = vi.fn();
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) {
        if (element.matches('.pe-page:first-child')) this.notify([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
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
  vi.clearAllMocks();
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

/** 知らせの文言に付けた操作を実行する。 */
function runToastAction(message: string) {
  const { calls } = vi.mocked(components.toast).mock;
  const [, options] = calls.findLast(([text]) => text === message)!;
  act(() => options!.action!.run());
}

// プレビューの表示範囲にかかわらず、復元用に保存する全ページの回転を調べる。
function savedRotations() {
  const [state] = vi.mocked(SessionStore.prototype.save).mock.lastCall!;
  return state.editor.pages.map((page) => page.rotation);
}

test('回転してすぐ元に戻しても、解放した画像や遅れて届いた回転後の画像を表示しない', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const style = document.createElement('style');
  style.textContent = '.pe-stage { padding: 0px; }';
  document.head.append(style);
  onTestFinished(() => {
    width.mockRestore();
    style.remove();
    renderPage.mockReset();
  });
  vi.mocked(URL.createObjectURL)
    .mockReturnValueOnce('blob:before')
    .mockReturnValueOnce('blob:restored');
  const pending: ((image: Blob) => void)[] = [];
  renderPage
    .mockResolvedValueOnce(new Blob())
    .mockImplementation(() => new Promise((resolve) => pending.push(resolve)));

  const { host, click } = await openPdf();
  const src = () => host.querySelector('.pe-rendered')?.getAttribute('src');
  await vi.waitFor(() => expect(src()).toBe('blob:before'));
  await click('button[aria-label="右回転"]');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:before');
  expect(src()).toBeUndefined();
  await click('.pe-undo');
  expect(src()).toBeUndefined();
  const [rotated, restored] = pending;
  await act(async () => restored!(new Blob()));
  await vi.waitFor(() => expect(src()).toBe('blob:restored'));
  await act(async () => rotated!(new Blob()));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  expect(src()).toBe('blob:restored');
});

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

test('ページ削除の知らせでは、ページを選び直しても削除を戻せるが、後から加えた回転は取り消さない', async () => {
  const { host, click } = await openPdf();
  const count = () => host.querySelectorAll('.pe-thumb-card').length;
  await click('button[aria-label="1ページ目を削除"]');
  // 選び直しただけなら、ページは変わっていない。
  await click('.pe-thumb-card:last-child .pe-thumb');
  runToastAction('1ページ目を削除しました。');
  expect(count()).toBe(3);

  await click('button[aria-label="1ページ目を削除"]');
  await click('button[aria-label="右回転"]');
  expect(savedRotations()).toEqual([90, 0]);
  await click('button[aria-label="左回転"]');
  runToastAction('1ページ目を削除しました。');
  expect(count()).toBe(2);
  expect(savedRotations()).toEqual([0, 0]);
});

test('操作バーから削除を取り消した後、残った知らせを押しても削除前の回転を取り消さない', async () => {
  const { host, click } = await openPdf();
  await click('button[aria-label="右回転"]');
  await click('button[aria-label="1ページ目を削除"]');
  await click('.pe-undo');
  runToastAction('1ページ目を削除しました。');
  expect(host.querySelectorAll('.pe-thumb-card')).toHaveLength(3);
  expect(savedRotations()).toEqual([90, 0, 0]);
});

test('要素を取り除くと元のPDF名を示して別のPDFと区別し、知らせから元に戻すと消す', async () => {
  const { host, instance, click } = await openPdf();
  const sourceNames = () => host.querySelectorAll('.pe-thumb-source').length;
  const removeElement = async () => {
    await click('.pe-element input');
    await click('.pe-sticky-actions button');
    await vi.waitFor(() => {
      expect(sourceNames()).toBe(3);
      expect(host.querySelector('.pe-editor')?.getAttribute('aria-busy')).toBe('false');
    });
  };
  expect(sourceNames()).toBe(0);
  await click('.pe-inspect-button');
  await click('input[value="elements"]');
  await removeElement();
  runToastAction('1個の要素を取り除きました。');
  await vi.waitFor(() => expect(host.querySelector('.pe-element input')).not.toBeNull());
  expect(sourceNames()).toBe(0);
  expect(instance.status.value.unsaved).toBe(false);

  await removeElement();
  await click('button[aria-label="右回転"]');
  runToastAction('1個の要素を取り除きました。');
  expect(sourceNames()).toBe(3);
  expect(savedRotations()).toEqual([90, 0, 0]);
});

test('Escape はページの中身を先に閉じ、次に複数選択を解除する。ページ番号欄では画面を変えない', async () => {
  const { host, click } = await openPdf();
  const selected = () => host.querySelectorAll('.pe-thumb-card[data-selected]').length;
  const escape = (selector: string) =>
    act(() => {
      host
        .querySelector(selector)!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
    });
  await click('.pe-inspect-button');
  await act(async () => {
    host
      .querySelector('.pe-thumb-card:nth-child(2) .pe-thumb')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  });
  escape('.pe-jump-input');
  expect(host.querySelector('.pe-inspector')).not.toBeNull();
  expect(selected()).toBe(2);
  escape('.pe-thumb');
  expect(host.querySelector('.pe-inspector')).toBeNull();
  expect(selected()).toBe(2);
  escape('.pe-thumb');
  expect(selected()).toBe(1);
});

test('編集後のPDFを指定した名前で保存し、変更ありを保ったまま画像変換にも渡せる', async () => {
  const { host, instance, click } = await openPdf();
  stubDialog(host);
  const save = vi.spyOn(download, 'downloadBlob').mockImplementation(() => {});
  const open = vi.spyOn(workspace, 'openTool').mockImplementation(() => {});
  onTestFinished(() => {
    save.mockRestore();
    open.mockRestore();
  });
  await click('button[aria-label="右回転"]');
  await click('button[aria-label="保存"]');
  enter(host.querySelector<HTMLInputElement>('#pe-save-name')!, '見積:最終.pdf');
  await click('button[form="pe-save-form"]');
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const [blob, name] = save.mock.calls[0]!;
  expect(name).toBe('見積_最終.pdf');
  expect([blob.type, blob.size]).toEqual(['application/pdf', 3]);
  expect(vi.mocked(components.toast)).toHaveBeenLastCalledWith(
    '「見積_最終.pdf」の保存を始めました。',
    { tone: 'success' },
  );
  expect(instance.status.value.unsaved).toBe(true);

  await vi.waitFor(() =>
    expect(host.querySelector('.pe-editor')?.getAttribute('aria-busy')).toBe('false'),
  );
  const handOff = [...host.querySelectorAll<HTMLElement>('.tb-menu-item')].find(
    (item) => item.textContent === '画像変換で全ページを画像にする',
  )!;
  act(() => handOff.click());
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  const [tool, delivery] = open.mock.calls[0]!;
  expect([tool, delivery?.intent]).toEqual(['image-converter', 'add']);
  const { files: handed } = delivery!.input as { files: File[] };
  expect(handed.map((file) => [file.name, file.type])).toEqual([['文書.pdf', 'application/pdf']]);

  const order = [
    { sourceIndex: 0, rotation: 90 },
    { sourceIndex: 1, rotation: 0 },
    { sourceIndex: 2, rotation: 0 },
  ];
  expect(exported.mock.calls).toMatchObject([[order], [order]]);
});
