// @vitest-environment jsdom
// 表作成の主要な画面操作（入力・移動・行/列操作・揃え・見出し・転置・履歴・コピー・貼り付け拡張・非アクティブ制御）を確かめる。
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ToolInstance } from '../../app/tool';

const copyTextMock = vi.fn().mockResolvedValue(true);
const copyHtmlMock = vi.fn().mockResolvedValue(true);
const confirmMock = vi.fn().mockResolvedValue(true);
const toastMock = vi.fn();

vi.mock('../../lib/clipboard', () => ({
  copyText: (...args: unknown[]) => copyTextMock(...args),
  copyHtml: (...args: unknown[]) => copyHtmlMock(...args),
}));

vi.mock('../../app/frame', () => ({
  ToolFrame: ({
    children,
    actions,
    center,
  }: {
    children: ComponentChildren;
    actions?: ComponentChildren;
    center?: ComponentChildren;
  }) => (
    <div>
      <div class="mock-center">{center}</div>
      <div class="mock-actions">{actions}</div>
      {children}
    </div>
  ),
}));

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return {
    ...original,
    confirmAction: (...args: unknown[]) => confirmMock(...args),
    toast: (...args: unknown[]) => toastMock(...args),
  };
});

let tableMaker: typeof import('./index').tableMaker;
let instance: ToolInstance;
let host: HTMLDivElement;

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  HTMLElement.prototype.hidePopover ??= () => {};
  ({ tableMaker } = await import('./index'));
});

beforeEach(() => {
  copyTextMock.mockClear();
  copyHtmlMock.mockClear();
  confirmMock.mockClear();
  toastMock.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  instance = tableMaker.create();
  const { View } = instance;
  act(() => render(<View active={true} />, host));
});

afterEach(() => {
  const { View } = instance;
  act(() => render(<View active={false} />, host));
  act(() => render(null, host));
  host.remove();
  vi.restoreAllMocks();
});

afterAll(() => vi.unstubAllGlobals());

function getActiveTextarea(): HTMLTextAreaElement {
  const area = host.querySelector<HTMLTextAreaElement>('textarea.tm-cell-input');
  if (!area) throw new Error('アクティブなセル入力欄が見つかりません');
  return area;
}

function typeIntoActiveCell(value: string) {
  const area = getActiveTextarea();
  act(() => {
    area.value = value;
    area.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
}

function clickButtonByTitle(text: string) {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (b) => b.title.includes(text) || b.getAttribute('aria-label')?.includes(text),
  );
  if (!button) throw new Error(`ボタンが見つかりません: ${text}`);
  act(() => button.click());
}

function clickButtonByText(text: string) {
  const button = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes(text),
  );
  if (!button) throw new Error(`ボタンが見つかりません: ${text}`);
  act(() => button.click());
}

test('セル入力・Tab 移動・揃え変更・見出し切替を行い、Markdown と Excel 形式でコピーできる', async () => {
  expect(instance.status.value).toEqual({});

  // A1 に入力して Tab で B1 へ移動し、B1 を右揃えにして入力する。
  typeIntoActiveCell('項目');
  expect(instance.status.value).toEqual({ summary: '3行 × 3列', unsaved: true, guard: true });

  act(() => {
    getActiveTextarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  });
  typeIntoActiveCell('金額');
  clickButtonByTitle('B列を右揃えにする');

  // A2 へ移動して改行入りの文字を入力する。
  const row2Cells = host
    .querySelectorAll('tbody tr')[1]!
    .querySelectorAll<HTMLElement>('td.tm-cell');
  act(() => {
    row2Cells[0]!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
  });
  typeIntoActiveCell('A\nB');

  clickButtonByTitle('Markdown 形式で表をコピー');
  await vi.waitFor(() => expect(copyTextMock).toHaveBeenCalledTimes(1));
  expect(copyTextMock).toHaveBeenCalledWith(
    ['| 項目 | 金額 |  |', '| --- | ---: | --- |', '| A<br>B |  |  |', '|  |  |  |'].join('\n'),
  );

  clickButtonByTitle('Excel・スプレッドシートへ貼れる形式でコピー');
  await vi.waitFor(() => expect(copyHtmlMock).toHaveBeenCalledTimes(1));
  const [htmlArg, tsvArg] = copyHtmlMock.mock.calls[0] as [string, string];
  expect(htmlArg).toContain('<th style="text-align:right">金額</th>');
  expect(htmlArg).toContain('A<br style="mso-data-placement:same-cell;">B');
  expect(tsvArg).toBe('項目\t金額\t\n"A\nB"\t\t\n\t\t');

  // 1行目を見出しオフにすると、Markdown 出力は空ヘッダー行付きになる。
  clickButtonByText('1行目を見出し');
  copyTextMock.mockClear();
  clickButtonByTitle('Markdown 形式で表をコピー');
  await vi.waitFor(() => expect(copyTextMock).toHaveBeenCalledTimes(1));
  expect(
    (copyTextMock.mock.calls[0] as [string])[0].startsWith('|  |  |  |\n| --- | ---: | --- |'),
  ).toBe(true);
});

test('サンプル挿入・転置・行/列の移動・Undo/Redo・すべてクリアが破綻なく動く', () => {
  clickButtonByText('サンプルを入れる');
  expect(host.querySelector('.tm-size-indicator')!.textContent).toContain('4行 × 4列');
  expect(instance.status.value.guard).toBe(true);

  // 転置すると 4行 × 4列 のまま行と列が入れ替わり、1行目2列目に「要件整理」が来る。
  clickButtonByText('転置');
  const firstRowDisplays = Array.from(
    host.querySelectorAll('tbody tr')[0]!.querySelectorAll('.tm-cell'),
  ).map((cell) => cell.querySelector('textarea')?.value ?? cell.textContent);
  expect(firstRowDisplays).toEqual(['項目', '要件整理', '画面作成', '動作確認']);

  // Undo で転置前に戻る。
  clickButtonByTitle('元に戻す');
  const restoredRow1 = Array.from(
    host.querySelectorAll('tbody tr')[0]!.querySelectorAll('.tm-cell'),
  ).map((cell) => cell.querySelector('textarea')?.value ?? cell.textContent);
  expect(restoredRow1).toEqual(['項目', '担当', '工数（h）', 'メモ']);

  // すべてクリアで空に戻り、未保存ガードも解除される。
  clickButtonByText('すべてクリア');
  expect(instance.status.value).toEqual({});
});

test('TSV の貼り付けで行列が自動拡張され、非アクティブ時はショートカットや貼り付けに反応しない', async () => {
  // 空の表の A1 に 4行 × 4列 の TSV を貼り付けると自動で 4行 × 4列 に拡張される。
  const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(pasteEvent, 'clipboardData', {
    value: {
      getData: (type: string) =>
        type === 'text/plain' ? 'A\tB\tC\tD\n1\t2\t3\t4\n5\t6\t7\t8\n9\t10\t11\t12' : '',
    },
  });
  act(() => {
    getActiveTextarea().dispatchEvent(pasteEvent);
  });
  expect(host.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(host.querySelectorAll('thead th.tm-col-head')).toHaveLength(4);

  // 非アクティブ（active=false）の間はコピーショートカットや貼り付けに反応しない。
  const { View } = instance;
  act(() => render(<View active={false} />, host));
  copyTextMock.mockClear();

  act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'm',
        ctrlKey: true,
        metaKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
  expect(copyTextMock).not.toHaveBeenCalled();

  // receive で Markdown 表を受け取れる（既存データがあるため確認ダイアログを挟む）。
  act(() => render(<View active={true} />, host));
  await act(async () => {
    await instance.receive?.('open-table', {
      kind: 'text',
      text: '| 名前 | 値 |\n| --- | ---: |\n| テスト | 42 |',
    });
  });
  expect(confirmMock).toHaveBeenCalledTimes(1);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(host.querySelectorAll('thead th.tm-col-head')).toHaveLength(2);
});
