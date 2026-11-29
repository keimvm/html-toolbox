// @vitest-environment jsdom
// 文章比較の主要な画面操作（入力・比較・折りたたみ・一覧・確認済み・入れ替え・クリア・キーボード）を確かめる。
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ToolInstance } from '../../app/tool';
import { loadDiff } from '../../engine/diff';

vi.mock('../../app/frame', () => ({
  ToolFrame: ({
    children,
    actions,
  }: {
    children: ComponentChildren;
    actions?: ComponentChildren;
  }) => (
    <div>
      <div class="mock-actions">{actions}</div>
      {children}
    </div>
  ),
}));

vi.mock('../../engine/diff/wasm/target/wasm32-unknown-unknown/release/text_diff.wasm?init', () => ({
  default: async (imports: WebAssembly.Imports) => {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const bytes = await readFile(
      join(
        process.cwd(),
        'src/engine/diff/wasm/target/wasm32-unknown-unknown/release/text_diff.wasm',
      ),
    );
    const { instance } = await WebAssembly.instantiate(new Uint8Array(bytes), imports);
    return instance;
  },
}));

let textCompare: typeof import('./index').textCompare;
let instance: ToolInstance;
let host: HTMLDivElement;

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = vi.fn();
  ({ textCompare } = await import('./index'));
  await loadDiff();
});

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  instance = textCompare.create();
  const { View } = instance;
  act(() => render(<View active={true} />, host));
});

afterEach(() => {
  const { View } = instance;
  act(() => render(<View active={false} />, host));
  act(() => render(null, host));
  host.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

afterAll(() => vi.unstubAllGlobals());

function setText(side: 'before' | 'after', value: string) {
  const area = host.querySelector<HTMLTextAreaElement>(
    `textarea[aria-labelledby="tc-${side}-title"]`,
  )!;
  act(() => {
    area.value = value;
    area.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
}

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

test('サンプルで試すと即座に集中表示（コンパクトソースバー）になり、すべてクリアで初期状態へ戻る', () => {
  const sampleButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('サンプルで試す'),
  )!;
  act(() => sampleButton.click());

  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('focused');
  expect(host.querySelector('.tc-source-bar')).not.toBeNull();
  expect(host.querySelector('.tc-fold')).not.toBeNull();

  // E キーで入力欄を再展開できる。
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
  });
  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('comparing');
  expect(host.querySelectorAll('textarea.tc-field')).toHaveLength(2);

  // すべてクリアで入力・結果・集中状態がすべて初期状態に戻る。
  const clearButton = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('すべてクリア'),
  )!;
  act(() => clearButton.click());
  expect(host.querySelector('.tc')!.getAttribute('data-stage')).toBe('input');
  expect(host.querySelector('.tc-count-badge')).toBeNull();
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

test('非アクティブ（active=false）の間はキーボードショートカットに反応しない', () => {
  setText('before', '甲は乙に支払う。\n');
  setText('after', '甲は丙に支払う。\n');
  act(() => {
    vi.advanceTimersByTime(250);
  });

  const { View } = instance;
  act(() => render(<View active={false} />, host));

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
  });

  act(() => render(<View active={true} />, host));
  expect(host.querySelector('.tc-position')!.textContent).toBe('— / 1');
  expect(host.querySelector('.tc-list')).toBeNull();
});
