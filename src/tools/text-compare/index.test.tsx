// @vitest-environment jsdom
// 文章比較の主要な画面操作（入力・比較・折りたたみ・一覧・確認済み・入れ替え・クリア・キーボード）を確かめる。
import { act } from 'preact/test-utils';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ToolInstance } from '../../app/tool';
import { enter, mountTool } from '../../app/tool.test-support';
import '../../engine/diff/jsdom.test-support';
import { textCompare } from './index';

let host: HTMLDivElement;
let instance: ToolInstance;
let show: (active: boolean) => void;

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  vi.useFakeTimers();
  ({ host, show, instance } = mountTool(textCompare));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const field = (side: 'before' | 'after') =>
  host.querySelector<HTMLTextAreaElement>(`textarea[aria-labelledby="tc-${side}-title"]`)!;

function setText(side: 'before' | 'after', value: string) {
  enter(field(side), value);
}

test('貼り付けた文章は画面を移っても離脱時に確認し、入れ替えてから消すと解除する', async () => {
  expect(instance.status.value.guard).toBe(false);
  await act(async () => {
    await instance.receive!('compare', { kind: 'text', text: '下書き' });
  });
  show(false);
  expect(instance.status.value.guard).toBe(true);
  show(true);
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="入れ替える"]')!.click());
  setText('after', '');
  expect(instance.status.value.guard).toBe(false);
});

test('ファイルを開くだけでは確認せず、編集後は比較が始まる前から確認する', async () => {
  const file = new File(['元の文'], '文.txt');
  file.text = async () => '元の文';
  await act(async () => {
    await instance.receive!('compare', { kind: 'files', files: [file] });
  });
  expect(instance.status.value.guard).toBe(false);
  setText('before', '直した文');
  expect(instance.status.value.guard).toBe(true);
  setText('before', '');
  expect(instance.status.value.guard).toBe(false);
});

test('画面を離れるとドロップを受け付けず、戻ると空いている前の欄より落とした欄を優先する', async () => {
  const file = new File(['新版'], '新版.txt');
  file.text = async () => '新版';
  const dataTransfer = { types: ['Files'], items: [], files: [file], dropEffect: '' };
  function drag(type: string) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    field('after').dispatchEvent(Object.assign(event, { dataTransfer }));
  }

  show(false);
  drag('dragover');
  expect(dataTransfer.dropEffect).toBe('none');
  show(true);
  drag('dragover');
  expect(dataTransfer.dropEffect).toBe('copy');
  drag('drop');
  await vi.waitFor(() => expect(field('after').value).toBe('新版'));
  expect(field('before').value).toBe('');
});

test('前後の文章を入力すると遅延後に比較結果が行番号付きで表示され、確認済みと一覧が動く', () => {
  setText('before', '第1条\n甲は乙に支払う。\n第2条\n期限は10日。\n');
  setText('after', '第1条\n甲は丙に支払う。\n第2条\n期限は20日。\n');

  act(() => {
    vi.advanceTimersByTime(250);
  });

  expect(host.querySelector('.tc-count-badge')!.textContent).toBe('2 か所');
  expect(host.querySelectorAll('del.tc-removed')).toHaveLength(2);
  expect(host.querySelectorAll('ins.tc-added')).toHaveLength(2);

  // J キーで最初の違いを選択し、C キーで確認済みにすると次の違いへ進む。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
  });
  expect(host.querySelector('.tc-position')!.textContent).toBe('1 / 2');

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
  });
  expect(host.querySelector('.tc-position')!.textContent).toBe('2 / 2');
  expect(host.querySelector('.tc-review-pill')!.textContent).toContain('確認 1 / 2');

  // L キーで変更一覧パネルを開き、未確認タブで残り1件だけになる。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
  });
  expect(host.querySelectorAll('.tc-list-item')).toHaveLength(2);
  const unreviewedTab = Array.from(host.querySelectorAll<HTMLButtonElement>('.tc-list-tab')).find(
    (b) => b.textContent?.includes('未確認'),
  )!;
  act(() => unreviewedTab.click());
  expect(host.querySelectorAll('.tc-list-item')).toHaveLength(1);
});

test('同じ行の複数の違いを別々に確認でき、再比較で本文・一覧・ミニマップの状態が消える', () => {
  const press = (key: string) => {
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  };
  setText('before', '担当は甲で、引き渡し日は月曜です。');
  setText('after', '担当は乙で、引き渡し日は木曜です。');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  press('l');
  press('j');
  press('c');
  expect(host.querySelector('.tc-rows .is-current')?.getAttribute('data-change')).toBe('1');
  expect(host.querySelector('.tc-list-item.is-current')?.getAttribute('data-list-change')).toBe(
    '1',
  );
  expect(host.querySelectorAll('.tc-minimap-mark.is-reviewed')).toHaveLength(1);
  expect(host.querySelector('.tc-change-group.is-reviewed')).toBeNull();
  expect(host.querySelector('.tc-change-group .is-current-row')).not.toBeNull();
  press('v');
  press('c');
  expect(host.querySelector('.tc-change-group.is-reviewed .is-current-row')).not.toBeNull();
  expect(host.querySelectorAll('.tc-list-item.is-reviewed')).toHaveLength(2);

  setText('after', '担当は丙で、引き渡し日は金曜です。');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(host.querySelectorAll('.tc-list-item')).toHaveLength(2);
  expect(host.querySelector('.is-current, .is-current-row, .is-reviewed')).toBeNull();
  expect(host.querySelector('progress')!.value).toBe(0);
});

test('空になった行と片側にない行を区別し、どちらのセルにも行の高さを保つ文字を入れる', () => {
  setText('before', '甲\n共通\n');
  setText('after', '\n共通\n追加\n');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  const cells = Array.from(host.querySelectorAll('.tc-change .tc-cell'), (cell) => [
    cell.className,
    cell.querySelector('.tc-ln')!.textContent,
    cell.querySelector('.tc-code')!.textContent,
  ]);
  expect(cells).toEqual([
    ['tc-cell is-removed', '1', '甲'],
    ['tc-cell is-same', '1', '\u200b'],
    ['tc-cell is-empty', '', '\u200b'],
    ['tc-cell is-added', '3', '追加↵'],
  ]);
});

test('サンプルで試すと即座に集中表示（コンパクトソースバー）になり、すべてクリアで初期状態へ戻る', () => {
  const sampleButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('サンプルで試す'),
  )!;
  act(() => sampleButton.click());

  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('focused');
  expect(host.querySelector('.tc-source-bar')).not.toBeNull();
  expect(instance.status.value.guard).toBe(false);
  expect(host.querySelector('.tc-fold')).not.toBeNull();

  // E キーで入力欄を再展開できる。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
  });
  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('comparing');
  expect(host.querySelectorAll('textarea.tc-field')).toHaveLength(2);

  setText('after', '編集したサンプル');
  expect(instance.status.value.guard).toBe(true);
  // すべてクリアで入力・結果・集中状態がすべて初期状態に戻る。
  const clearButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('すべてクリア'),
  )!;
  act(() => clearButton.click());
  expect(instance.status.value.guard).toBe(false);
  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('input');
  expect(host.querySelector('.tc-count-badge')).toBeNull();
});

test('サンプルを開いてすぐに違いを確認しても、遅延比較で選択と進捗が消えない', () => {
  const sample = Array.from(host.querySelectorAll('button')).find((button) =>
    button.textContent?.includes('サンプルで試す'),
  )!;
  act(() => sample.click());
  const review = () => host.querySelector<HTMLButtonElement>('.tc-check-btn')!.click();
  act(review);
  expect(host.querySelector('.tc-rows .is-current')!.getAttribute('data-change')).toBe('0');
  act(review);
  act(() => {
    vi.advanceTimersByTime(250);
  });

  expect(host.querySelector('.tc-rows .is-current')!.getAttribute('data-change')).toBe('1');
  expect(host.querySelector('.tc-rows [data-change="0"].is-reviewed')).not.toBeNull();
  expect(host.querySelector('progress')!.value).toBe(1);
});

test('最後の違いの確認を取り消せる。一覧を開いたまま本文を一致させると確認状態も消える', () => {
  setText('before', '担当は甲。\n');
  setText('after', '担当は乙。\n');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  act(() => host.querySelector<HTMLElement>('ins.tc-added')!.click());
  const review = () => host.querySelector<HTMLButtonElement>('.tc-check-btn')!.click();
  act(review);
  expect(host.querySelector('progress')!.position).toBe(1);
  act(review);
  expect(host.querySelector('progress')!.position).toBe(0);
  act(review);
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
  });
  expect(host.querySelector('.tc-list-check')!.getAttribute('aria-pressed')).toBe('true');

  setText('after', '担当は甲。\n');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(host.querySelector('.tc-equal')).not.toBeNull();
  expect(host.querySelector('.tc-list')).toBeNull();
  expect(host.querySelector('.tc-result-workspace')!.hasAttribute('data-list-open')).toBe(false);
  expect(host.querySelector('progress')).toBeNull();
});

test('F キーで折りたたみを一括開閉でき、入れ替えでファイル名も一緒に入れ替わる', () => {
  const sampleButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('サンプルで試す'),
  )!;
  act(() => sampleButton.click());

  expect(host.querySelector('.tc-fold')).not.toBeNull();
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
  });
  expect(host.querySelector('.tc-fold')).toBeNull();

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
  });
  expect(host.querySelector('.tc-fold')).not.toBeNull();

  // 入れ替えでコンパクトソースバーのファイル名も入れ替わる。
  const titlesBefore = Array.from(host.querySelectorAll('.tc-source-title')).map(
    (el) => el.textContent,
  );
  expect(titlesBefore).toEqual(['サンプル（旧版）', 'サンプル（新版）']);
  const swapButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('入れ替える'),
  )!;
  act(() => swapButton.click());
  const titlesAfter = Array.from(host.querySelectorAll('.tc-source-title')).map(
    (el) => el.textContent,
  );
  expect(titlesAfter).toEqual(['サンプル（新版）', 'サンプル（旧版）']);
});

test('表示を切り替えた直後も J で移動でき、本文入力中と変換中には反応しない', () => {
  setText('before', '甲は乙に支払う。');
  setText('after', '甲は丙に支払う。');
  act(() => {
    vi.advanceTimersByTime(250);
  });
  const inline = host.querySelector<HTMLInputElement>('input[value="inline"]')!;
  act(() => inline.click());
  const move = (target: Element, isComposing = false) => {
    act(() => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true, isComposing }));
    });
  };
  move(host.querySelector('textarea')!);
  move(inline, true);
  expect(host.querySelector('.tc-position')!.textContent).toBe('— / 1');
  move(inline);
  expect(host.querySelector('.tc-position')!.textContent).toBe('1 / 1');
});

test('非アクティブ（active=false）の間はキーボードショートカットに反応しない', () => {
  setText('before', '甲は乙に支払う。\n');
  setText('after', '甲は丙に支払う。\n');
  act(() => {
    vi.advanceTimersByTime(250);
  });

  show(false);

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
  });

  show(true);
  expect(host.querySelector('.tc-position')!.textContent).toBe('— / 1');
  expect(host.querySelector('.tc-list')).toBeNull();
});
