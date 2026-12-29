// @vitest-environment jsdom
// 表作成の主要な画面操作（入力・移動・行/列操作・見出しでの選択とドラッグ・揃え・転置・履歴・コピー・貼り付け・非アクティブ制御）を確かめる。
import { act } from 'preact/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { enter, mountTool, stubDialog } from '../../app/tool.test-support';
import type { ToolInstance } from '../../app/tool';
import { copyHtml, copyText } from '../../lib/clipboard';
import { confirmAction, toast } from '../../ui/components';
import { tableMaker } from './index';

vi.mock('../../lib/clipboard', () => ({
  copyText: vi.fn(async () => true),
  copyHtml: vi.fn(async () => true),
}));
vi.mock('../../ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/components')>()),
  confirmAction: vi.fn(async () => true),
  toast: vi.fn(),
}));

let instance: ToolInstance;
let host: HTMLDivElement;
let show: (active: boolean) => void;

beforeEach(() => {
  vi.clearAllMocks();
  ({ host, instance, show } = mountTool(tableMaker));
});

function getActiveTextarea(): HTMLTextAreaElement {
  const area = host.querySelector<HTMLTextAreaElement>('textarea.tm-cell-input');
  if (!area) throw new Error('アクティブなセル入力欄が見つかりません');
  return area;
}

function typeIntoActiveCell(value: string) {
  enter(getActiveTextarea(), value);
}

// Windows・Mac のどちらと判定されても、修飾キーとして扱われるようにする。
const mod = { ctrlKey: true, metaKey: true };

/** キーを送り、ブラウザーの既定の動作を止めたかを返す。 */
function press(target: EventTarget, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

/** 文字を貼り付け、ブラウザーの既定の動作を止めたかを返す。 */
function paste(target: EventTarget, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (type: string) => (type === 'text/plain' ? text : '') },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

function select(row: number, col: number, shiftKey = false) {
  const cell = host.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')[col]!;
  act(() => {
    cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, shiftKey }));
    window.dispatchEvent(new MouseEvent('mouseup'));
  });
}

const grid = () => host.querySelector<HTMLElement>('.tm-grid-scroll')!;
const address = () => host.querySelector('.tm-address')!.textContent;
const rowTexts = (row: number) =>
  Array.from(host.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')).map(
    (cell) => cell.querySelector('textarea')?.value ?? cell.textContent,
  );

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

  press(getActiveTextarea(), { key: 'Tab' });
  expect(document.activeElement).toBe(getActiveTextarea());
  typeIntoActiveCell('金額');
  clickButtonByTitle('B列を右揃えにする');

  // A2 へ移動して改行入りの文字を入力する。
  select(1, 0);
  typeIntoActiveCell('A\nB');

  clickButtonByTitle('Markdown 形式で表をコピー');
  await vi.waitFor(() => expect(copyText).toHaveBeenCalledTimes(1));
  expect(copyText).toHaveBeenCalledWith(
    ['| 項目 | 金額 |  |', '| --- | ---: | --- |', '| A<br>B |  |  |', '|  |  |  |'].join('\n'),
  );

  clickButtonByTitle('Excel・スプレッドシートへ貼れる形式でコピー');
  await vi.waitFor(() => expect(copyHtml).toHaveBeenCalledTimes(1));
  const [htmlArg, tsvArg] = vi.mocked(copyHtml).mock.calls[0]!;
  expect(htmlArg).toContain('<th style="text-align:right">金額</th>');
  expect(htmlArg).toContain('A<br style="mso-data-placement:same-cell;">B');
  expect(tsvArg).toBe('項目\t金額\t\n"A\nB"\t\t\n\t\t');

  // 1行目を見出しオフにすると、Markdown 出力は空ヘッダー行付きになる。
  clickButtonByText('1行目を見出し');
  clickButtonByTitle('Markdown 形式で表をコピー');
  await vi.waitFor(() => expect(copyText).toHaveBeenCalledTimes(2));
  expect(vi.mocked(copyText).mock.lastCall![0].startsWith('|  |  |  |\n| --- | ---: | --- |')).toBe(
    true,
  );
});

test('別の行への移動で入力を確定し、編集中の行から順に取り消してやり直せる', () => {
  typeIntoActiveCell('品');
  typeIntoActiveCell('品名');
  press(getActiveTextarea(), { key: 'Enter' });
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

test('取り消した後に入力すると、確定前に取り消しても古い変更へはやり直せない', () => {
  typeIntoActiveCell('古い');
  press(getActiveTextarea(), { key: 'Enter' });
  press(getActiveTextarea(), { key: 'z', ...mod });
  expect(instance.status.value).toEqual({});

  // 入力して消しただけなら表は変わらないので、やり直せる。
  const redo = host.querySelector<HTMLButtonElement>('button[aria-label^="やり直す"]')!;
  typeIntoActiveCell('途中');
  expect(redo.disabled).toBe(true);
  typeIntoActiveCell('');
  expect(redo.disabled).toBe(false);
  press(getActiveTextarea(), { key: 'Z', shiftKey: true, ...mod });
  expect(rowTexts(0)[0]).toBe('古い');
  press(getActiveTextarea(), { key: 'z', ...mod });

  typeIntoActiveCell('新しい');
  expect(redo.disabled).toBe(true);
  press(getActiveTextarea(), { key: 'z', ...mod });
  expect(instance.status.value).toEqual({});
  press(getActiveTextarea(), { key: 'Z', shiftKey: true, ...mod });
  expect(getActiveTextarea().value).toBe('新しい');
  expect(redo.disabled).toBe(true);
  press(getActiveTextarea(), { key: 'Z', shiftKey: true, ...mod });
  expect(getActiveTextarea().value).toBe('新しい');
  expect(rowTexts(0)[0]).not.toBe('古い');
});

test.each(['セル入力中', '範囲選択中'])('%sのショートカットを1回だけ実行する', (place) => {
  typeIntoActiveCell('品名');
  press(getActiveTextarea(), { key: 'Enter' });
  typeIntoActiveCell('りんご');
  const inCell = place === 'セル入力中';
  if (!inCell) clickButtonByTitle('すべてのセルを選択');
  const target = () => (inCell ? getActiveTextarea() : grid());
  const run = (key: string, shiftKey = false) => press(target(), { key, shiftKey, ...mod });

  expect(press(target(), { key: 'z', isComposing: true, ...mod })).toBe(false);
  expect(rowTexts(1)[0]).toBe('りんご');

  expect(run('M', true)).toBe(true);
  expect(copyText).toHaveBeenCalledTimes(1);
  expect(run('E', true)).toBe(true);
  expect(copyHtml).toHaveBeenCalledTimes(1);

  expect(run('z')).toBe(true);
  expect(rowTexts(0)[0]).toBe('品名');
  expect(rowTexts(1)[0]).not.toBe('りんご');
  expect(run('z')).toBe(true);
  expect(instance.status.value).toEqual({});
  expect(run('Z', true)).toBe(true);
  expect(rowTexts(0)[0]).toBe('品名');
  expect(rowTexts(1)[0]).not.toBe('りんご');
  expect(run('y')).toBe(true);
  expect(rowTexts(1)[0]).toBe('りんご');

  expect(run('y', true)).toBe(false);
});

test('範囲選択から Escape・Enter・F2 で入力に戻り、Alt＋矢印は端でもブラウザーに渡さない', () => {
  typeIntoActiveCell('品名');
  for (const key of ['Escape', 'Enter', 'F2']) {
    press(grid(), { key: 'ArrowRight', shiftKey: true });
    expect(address()).toBe('A1:B1');
    expect(document.activeElement).toBe(grid());
    expect(press(grid(), { key })).toBe(true);
    expect(address()).toBe('A1');
    expect(document.activeElement).toBe(getActiveTextarea());
  }

  expect(press(getActiveTextarea(), { key: 'ArrowLeft', altKey: true })).toBe(true);
  expect(press(grid(), { key: 'ArrowUp', altKey: true })).toBe(true);
  expect(address()).toBe('A1');
  expect(press(getActiveTextarea(), { key: 'Home', altKey: true })).toBe(false);
  press(getActiveTextarea(), { key: 'ArrowRight', altKey: true });
  expect(rowTexts(0)[1]).toBe('品名');
  press(grid(), { key: 'ArrowDown', altKey: true });
  expect(rowTexts(1)[1]).toBe('品名');
  expect(address()).toBe('B2');
});

test('見出しで続けて選んだ行・列を削除しても、最後の1行・1列と選択範囲は残る', () => {
  const clickHead = (selector: string, index: number, shiftKey = false) => {
    const head = host.querySelectorAll(selector)[index]!;
    act(() => {
      head.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    });
  };
  clickButtonByText('サンプルを入れる');
  clickHead('.tm-row-head', 3);
  expect(address()).toBe('A4:D4');
  clickHead('.tm-row-head', 2, true);
  expect(address()).toBe('A3:D4');
  clickButtonByText('行を削除');
  expect(address()).toBe('A2:D2');

  clickHead('.tm-col-head', 1);
  expect(address()).toBe('B1:B2');
  clickHead('.tm-col-head', 3, true);
  expect(address()).toBe('B1:D2');
  clickButtonByText('列を削除');
  expect(address()).toBe('A1:A2');
  expect([rowTexts(0), rowTexts(1)]).toEqual([['項目'], ['要件整理']]);

  clickButtonByText('行を削除');
  expect(instance.status.value.summary).toBe('1行 × 1列');
  expect(rowTexts(0)).toEqual(['要件整理']);
  expect(document.activeElement).toBe(getActiveTextarea());
  clickButtonByTitle('元に戻す');
  expect(instance.status.value.summary).toBe('2行 × 1列');
});

test('行・列の見出しをドラッグして並べ替えられ、別の軸の見出しには落とせない', () => {
  const drag = (type: string, selector: string, index: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    act(() => {
      host.querySelectorAll(selector)[index]!.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  clickButtonByText('サンプルを入れる');
  drag('dragstart', '.tm-row-head', 1);
  expect(drag('dragover', '.tm-col-head', 2)).toBe(false);
  expect(drag('dragover', '.tm-row-head', 3)).toBe(true);
  expect(host.querySelectorAll('tbody tr')[3]!.getAttribute('data-drop-edge')).toBe('after');
  drag('drop', '.tm-row-head', 3);
  expect([0, 1, 2, 3].map((row) => rowTexts(row)[0])).toEqual([
    '項目',
    '画面作成',
    '動作確認',
    '要件整理',
  ]);

  drag('dragstart', '.tm-col-head', 3);
  drag('dragover', '.tm-col-head', 0);
  expect(host.querySelector('.tm-col-head')!.getAttribute('data-drop-edge')).toBe('before');
  drag('drop', '.tm-col-head', 0);
  expect(rowTexts(0)).toEqual(['メモ', '項目', '担当', '工数（h）']);

  drag('dragstart', '.tm-row-head', 0);
  expect(host.querySelector('[data-drag-source]')).not.toBeNull();
  drag('dragend', '.tm-row-head', 0);
  expect(host.querySelector('[data-drag-source]')).toBeNull();
});

test('空の表に文章を貼っても列数を保ち、同じ内容の貼り直しは履歴に残さない', () => {
  expect(paste(document, 'りんご\nみかん')).toBe(true);
  expect(instance.status.value.summary).toBe('3行 × 3列');
  expect(rowTexts(1)[0]).toBe('みかん');
  paste(document, 'りんご\nみかん');
  clickButtonByTitle('元に戻す');
  expect(instance.status.value).toEqual({});
});

test('別の行を Shift で選択すると、直前に移動したセルから範囲が始まる', () => {
  select(1, 1);
  select(2, 2, true);
  expect(address()).toBe('B2:C3');
  expect(host.querySelectorAll('td[data-in-range]')).toHaveLength(4);
  expect(host.querySelector('textarea.tm-cell-input')).toBeNull();
});

test('サンプルの転置とクリアを取り消せる。クリアの知らせでは後から入力した内容を消さない', () => {
  clickButtonByText('サンプルを入れる');
  expect(host.querySelector('.tm-size-indicator')!.textContent).toContain('4行 × 4列');
  expect(instance.status.value.guard).toBe(true);

  clickButtonByText('転置');
  expect(rowTexts(0)).toEqual(['項目', '要件整理', '画面作成', '動作確認']);

  clickButtonByTitle('元に戻す');
  expect(rowTexts(0)).toEqual(['項目', '担当', '工数（h）', 'メモ']);

  const undoClear = () => act(() => vi.mocked(toast).mock.lastCall![1]!.action!.run());
  clickButtonByText('すべてクリア');
  expect(instance.status.value).toEqual({});
  undoClear();
  expect(rowTexts(0)[0]).toBe('項目');

  clickButtonByText('すべてクリア');
  typeIntoActiveCell('新しい表');
  undoClear();
  expect(getActiveTextarea().value).toBe('新しい表');
});

test('CSV の前後の空行はツール一覧から開くときだけ除き、セルの空白は残す', async () => {
  const text = '\r\n　品名,数量\r\nりんご,3 \r\n  \r\n';
  const input = { kind: 'text', text } as const;
  expect(tableMaker.intents[0]!.accepts(input)).toBe(true);
  await act(async () => instance.receive!('open-table', input));
  expect(rowTexts(0)).toEqual(['　品名', '数量']);
  expect(rowTexts(1)).toEqual(['りんご', '3 ']);

  // 同じ文章を編集中のセルに貼る場合、周りのセルを上書きしない。
  expect(paste(getActiveTextarea(), text)).toBe(false);
  expect(rowTexts(0)).toEqual(['　品名', '数量']);
});

test('TSV の貼り付けで行列が自動拡張され、非アクティブ時はショートカットや貼り付けに反応しない', async () => {
  // 空の表の A1 に 4行 × 4列 の TSV を貼り付けると自動で 4行 × 4列 に拡張される。
  const tsv = 'A\tB\tC\tD\n1\t2\t3\t4\n5\t6\t7\t8\n9\t10\t11\t12';
  expect(paste(getActiveTextarea(), tsv)).toBe(true);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(4);
  expect(host.querySelectorAll('thead th.tm-col-head')).toHaveLength(4);

  // 非アクティブ（active=false）の間はコピーショートカットや貼り付けに反応しない。
  show(false);
  expect(paste(document, tsv)).toBe(false);
  press(document, { key: 'm', shiftKey: true, ...mod });
  expect(copyText).not.toHaveBeenCalled();

  // receive で Markdown 表を受け取れる（既存データがあるため確認ダイアログを挟む）。
  show(true);
  await act(async () => {
    await instance.receive?.('open-table', {
      kind: 'text',
      text: '| 名前 | 値 |\n| --- | ---: |\n| テスト | 42 |',
    });
  });
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(host.querySelectorAll('thead th.tm-col-head')).toHaveLength(2);
});

test('末尾で Tab を押して追加した行と、Alt で移動した行に続けて入力できる', () => {
  select(2, 2);
  typeIntoActiveCell('末尾');
  const pressInCell = (key: string, init: KeyboardEventInit = {}) => {
    press(document.activeElement!, { key, ...init });
    expect(document.activeElement).toBe(getActiveTextarea());
  };
  // 日本語の変換を確定する Enter ではセルを移らない。
  pressInCell('Enter', { isComposing: true });
  expect(address()).toBe('C3');
  pressInCell('Tab');
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A4 セル');
  typeIntoActiveCell('追加');
  pressInCell('ArrowUp', { altKey: true });
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A3 セル');
  expect(getActiveTextarea().value).toBe('追加');
  pressInCell('Enter');
  expect(getActiveTextarea().getAttribute('aria-label')).toBe('A4 セル');
});

test('表のサイズ変更は上限を守り、入力を削る前に件数を示して1回で元に戻せる', () => {
  const dialog = stubDialog(host);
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
  select(1, 2);
  select(1, 1, true);
  expect(address()).toBe('B2:C2');
  expect(host.querySelector('.tm-alignment [aria-pressed="true"]')).toBeNull();
  clickButtonByTitle('選択範囲をコピー');
  await vi.waitFor(() => expect(copyHtml).toHaveBeenCalledTimes(1));
  expect(vi.mocked(copyHtml).mock.calls[0]![1]).toBe('佐藤\t4');

  clickButtonByTitle('選択範囲をクリア');
  expect(rowTexts(1)[0]).toBe('要件整理');
  expect(host.textContent).not.toContain('佐藤');
  expect(host.textContent).toContain('鈴木');
  clickButtonByTitle('元に戻す');
  expect(host.textContent).toContain('佐藤');
});
