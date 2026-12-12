// @vitest-environment jsdom
// 表作成の主要な画面操作（入力・移動・行/列操作・揃え・見出し・転置・履歴・コピー・貼り付け拡張・非アクティブ制御）を確かめる。
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import type { ToolInstance } from '../../app/tool';
import { tableMaker } from './index';

const copyTextMock = vi.fn().mockResolvedValue(true);
const copyHtmlMock = vi.fn().mockResolvedValue(true);
const confirmMock = vi.fn().mockResolvedValue(true);
const toastMock = vi.fn();

vi.mock('../../lib/clipboard', () => ({
  copyText: (...args: unknown[]) => copyTextMock(...args),
  copyHtml: (...args: unknown[]) => copyHtmlMock(...args),
}));

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return {
    ...original,
    confirmAction: (...args: unknown[]) => confirmMock(...args),
    toast: (...args: unknown[]) => toastMock(...args),
  };
});

let instance: ToolInstance;
let host: HTMLDivElement;
let show: (active: boolean) => void;

beforeEach(() => {
  copyTextMock.mockClear();
  copyHtmlMock.mockClear();
  confirmMock.mockClear();
  toastMock.mockClear();
  ({ host, instance, show } = mountTool(tableMaker));
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
  expect(document.activeElement).toBe(getActiveTextarea());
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

test('別の行への移動で入力を確定し、編集中の行から順に取り消してやり直せる', () => {
  typeIntoActiveCell('品');
  typeIntoActiveCell('品名');
  act(() => {
    getActiveTextarea().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  typeIntoActiveCell('りんご');
  clickButtonByTitle('元に戻す');
  expect(getActiveTextarea().value).toBe('');
  expect(host.querySelector('tbody td')!.textContent).toBe('品名');
  clickButtonByTitle('元に戻す');
  expect(instance.status.value).toEqual({});
  clickButtonByTitle('やり直す');
  expect(host.querySelector('tbody td')!.textContent).toBe('品名');
  clickButtonByTitle('やり直す');
  expect(getActiveTextarea().value).toBe('りんご');
  expect(document.activeElement).toBe(getActiveTextarea());
});

test('別の行を Shift で選択すると、直前に移動したセルから範囲が始まる', () => {
  function select(row: number, col: number, shiftKey = false) {
    const cell = host.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')[col]!;
    act(() => {
      cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, shiftKey }));
      window.dispatchEvent(new MouseEvent('mouseup'));
    });
  }
  select(1, 1);
  select(2, 2, true);
  expect(host.querySelector('.tm-address')!.textContent).toBe('B2:C3');
  expect(host.querySelectorAll('td[data-in-range]')).toHaveLength(4);
  expect(host.querySelector('textarea.tm-cell-input')).toBeNull();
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
  function paste(target: EventTarget) {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        getData: (type: string) =>
          type === 'text/plain' ? 'A\tB\tC\tD\n1\t2\t3\t4\n5\t6\t7\t8\n9\t10\t11\t12' : '',
      },
    });
    act(() => {
      target.dispatchEvent(event);
    });
    return event.defaultPrevented;
  }
  expect(paste(getActiveTextarea())).toBe(true);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(host.querySelectorAll('thead th.tm-col-head')).toHaveLength(4);

  // 非アクティブ（active=false）の間はコピーショートカットや貼り付けに反応しない。
  show(false);
  copyTextMock.mockClear();
  expect(paste(document)).toBe(false);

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
  show(true);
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

test('末尾で Tab を押して追加した行と、Alt で移動した行に続けて入力できる', () => {
  const last = host.querySelector('tbody tr:last-child td:last-child')!;
  act(() => {
    last.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  typeIntoActiveCell('末尾');
  const press = (key: string, altKey = false) => {
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, altKey, bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(getActiveTextarea());
  };
  press('Tab');
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A4 セル');
  typeIntoActiveCell('追加');
  press('ArrowUp', true);
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A3 セル');
  expect(getActiveTextarea().value).toBe('追加');
  press('Enter');
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A4 セル');
});

test('表のサイズ変更は上限を守り、入力を削る前に件数を示して1回で元に戻せる', () => {
  const dialog = host.querySelector('dialog')!;
  // jsdom にないモーダルの開閉だけを補う。
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => (dialog.open = false);
  const setSize = (rows: number, cols: number) => {
    act(() => {
      dialog.querySelectorAll('input').forEach((input, i) => {
        input.value = String(i === 0 ? rows : cols);
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      });
    });
  };

  act(() => host.querySelector<HTMLButtonElement>('.tm-start button')!.click());
  clickButtonByTitle('表のサイズを変更');
  const apply = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  setSize(501, 2);
  expect(apply.disabled).toBe(true);
  setSize(3, 2);
  expect(apply.disabled).toBe(false);
  expect(dialog.querySelector('[role="status"]')!.textContent).toContain('10 セル');
  expect(instance.status.value.summary).toBe('4行 × 4列');
  act(() => apply.click());
  expect(dialog.open).toBe(false);
  expect(instance.status.value.summary).toBe('3行 × 2列');
  expect(host.textContent).not.toContain('動作確認');
  clickButtonByTitle('元に戻す');
  expect(instance.status.value.summary).toBe('4行 × 4列');
  expect(host.textContent).toContain('動作確認');

  clickButtonByTitle('表のサイズを変更');
  setSize(2, 1);
  show(false);
  show(true);
  expect(dialog.open).toBe(false);
  expect(instance.status.value.summary).toBe('4行 × 4列');
});

test('揃えの違う列を一緒に選んで、範囲だけをコピー・クリアできる', async () => {
  clickButtonByText('サンプルを入れる');
  const cells = host.querySelectorAll('tbody tr')[1]!.querySelectorAll('td');
  act(() => {
    cells[2]!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  act(() => {
    cells[1]!.dispatchEvent(new MouseEvent('mousedown', { shiftKey: true, bubbles: true }));
  });
  expect(host.querySelector('.tm-address')!.textContent).toBe('B2:C2');
  expect(host.querySelector('.tm-alignment [aria-pressed="true"]')).toBeNull();
  clickButtonByTitle('選択範囲をコピー');
  await vi.waitFor(() => expect(copyHtmlMock).toHaveBeenCalledTimes(1));
  expect(copyHtmlMock.mock.calls[0]![1]).toBe('佐藤\t4');

  clickButtonByTitle('選択範囲をクリア');
  expect(cells[0]!.textContent).toBe('要件整理');
  expect(host.textContent).not.toContain('佐藤');
  expect(host.textContent).toContain('鈴木');
  clickButtonByTitle('元に戻す');
  expect(host.textContent).toContain('佐藤');
});
