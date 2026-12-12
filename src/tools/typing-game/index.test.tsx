// @vitest-environment jsdom
// IME 自体ではなく、ブラウザーから届くイベントと画面の更新を確かめる。
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import '../../engine/diff/jsdom.test-support';
import * as files from '../../lib/files';
import { isMac } from '../../lib/platform';
import { typingGame } from './index';

const defaultKeys = { key: 'Enter', ...(isMac ? { metaKey: true } : { ctrlKey: true }) };
let host: HTMLDivElement;
let typed: HTMLTextAreaElement;
let source: HTMLTextAreaElement;

beforeEach(async () => {
  vi.useFakeTimers();
  const game = typingGame.create();
  await game.receive!('sample', { kind: 'text', text: '今日はいい天気' });
  ({ host } = mountTool(typingGame, game));
  typed = host.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="tg-input-title"]')!;
  source = host.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="tg-sample-title"]')!;
});

function beginTyping() {
  act(() => host.querySelector<HTMLButtonElement>('.tg-start')!.click());
  act(() => {
    vi.advanceTimersByTime(3000);
  });
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('見本が空のときだけ例文を選べ、編集した文章で開始できる', () => {
  expect(host.querySelector('.tg-example')).toBeNull();
  act(() => {
    source.value = '　\n';
    source.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  expect(host.querySelector<HTMLButtonElement>('.tg-start')!.disabled).toBe(true);
  act(() => host.querySelector<HTMLButtonElement>('.tg-example')!.click());
  expect(source.value.trim()).not.toBe('');
  expect(host.querySelector('.tg-example')).toBeNull();
  const edited = source.value + '明日も走ろう。';
  act(() => {
    source.value = edited;
    source.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  beginTyping();
  expect(host.querySelector('.tg-sample')!.textContent).toBe(edited);
});

test('ファイル選択を取り消すと見本を保ち、選択すると本文を練習に使える', async () => {
  const file = Object.assign(new File([], 'sample.md'), { text: async () => '晴れた朝' });
  const pick = vi.spyOn(files, 'pickFiles').mockResolvedValueOnce([]).mockResolvedValueOnce([file]);
  const open = () =>
    act(async () => {
      host.querySelector<HTMLButtonElement>('.tg-tools button')!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  await open();
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ multiple: false }));
  expect(source.value).toBe('今日はいい天気');
  await open();
  expect(source.value).toBe('晴れた朝');
  beginTyping();
  expect(host.querySelector('.tg-sample')!.textContent).toBe('晴れた朝');
});

test('入力中は違いを出さず、終了後に見本と入力を並べ、再挑戦では進み具合を戻す', async () => {
  beginTyping();
  act(() => {
    typed.value = '今日いい転気';
    typed.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  expect(host.querySelector('.tg')!.hasAttribute('data-complete')).toBe(true);
  expect(host.querySelector('.tg-wrong, .tg-missing')).toBeNull();
  await act(async () => {
    typed.dispatchEvent(new KeyboardEvent('keydown', { ...defaultKeys, bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(host.querySelector('.tg-sample')!.textContent).toBe('今日はいい天気');
  expect(host.querySelector('.tg-diffs')!.textContent).toBe('2か所');
  expect(host.querySelector('.tg-diff .tg-wrong')!.textContent).toBe('転');
  const missing = host.querySelectorAll('.tg-diff .tg-missing');
  expect([...missing].map((item) => item.textContent)).toEqual(['は', '天']);
  act(() => host.querySelector<HTMLButtonElement>('.tg-actions .tb-primary')!.click());
  expect(host.querySelector('.tg')!.getAttribute('data-state')).toBe('countdown');
  expect(host.querySelector('.tg')!.hasAttribute('data-complete')).toBe(false);
  expect(host.querySelector('.tg-result, .tg-diff')).toBeNull();
  expect(host.querySelector('.tg-ch.is-next')!.textContent).toBe('今');
  expect(typed.value).toBe('');
});

test.each(['before', 'after'] as const)(
  '確定の input が compositionend の %s に届いても、追加の Enter なしで進む',
  (order) => {
    beginTyping();
    act(() => {
      typed.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      typed.value = 'きょう';
      typed.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    expect(host.querySelectorAll('.tg-ch.is-done')).toHaveLength(0);
    expect(host.querySelector('.tg-end-hint')!.hasAttribute('data-composing')).toBe(true);

    act(() => {
      typed.value = '今日';
      if (order === 'before')
        typed.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
      typed.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '今日' }));
      if (order === 'after')
        typed.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: false }));
    });
    expect(host.querySelectorAll('.tg-ch.is-done')).toHaveLength(2);
    expect(host.querySelector('.tg-end-hint')!.hasAttribute('data-composing')).toBe(false);

    // 次の変換でも確定するまで進めず、isComposing のない input でも同じ扱いにする。
    act(() => {
      typed.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      typed.value = '今日は';
      typed.dispatchEvent(new InputEvent('input', { bubbles: true }));
      typed.dispatchEvent(
        new KeyboardEvent('keydown', {
          ...defaultKeys,
          bubbles: true,
        }),
      );
    });
    expect(host.querySelectorAll('.tg-ch.is-done')).toHaveLength(2);
    expect(host.querySelector('.tg')!.getAttribute('data-state')).toBe('typing');
    act(() => {
      typed.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    expect(host.querySelectorAll('.tg-ch.is-done')).toHaveLength(3);
  },
);

test('IME を使わない確定済みの入力も、その input だけで進む', () => {
  beginTyping();
  act(() => {
    typed.value = '今日';
    typed.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('.tg-ch.is-done')).toHaveLength(2);
});

test('確定後の ⌘ / Ctrl + Enter で終了し、Esc では終了しない', () => {
  beginTyping();
  act(() => {
    typed.value = '今日';
    typed.dispatchEvent(new InputEvent('input', { bubbles: true }));
    typed.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(host.querySelector('.tg')!.getAttribute('data-state')).toBe('typing');
  act(() => {
    typed.dispatchEvent(
      new KeyboardEvent('keydown', {
        ...defaultKeys,
        bubbles: true,
      }),
    );
  });
  expect(host.querySelector('.tg')!.getAttribute('data-state')).toMatch(/^(judging|result)$/);
});

test('設定したキーを保存し、開始前と入力中でそれぞれのキーだけに反応する', () => {
  // jsdom には dialog の開閉処理がない。
  const dialog = host.querySelector('dialog')!;
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => (dialog.open = false);
  const press = (target: EventTarget, keys: KeyboardEventInit) => {
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...keys }),
      );
    });
  };
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!;
  const phase = () => host.querySelector('.tg')!.getAttribute('data-state');
  try {
    act(() => button('ショートカット設定').click());
    const [start, finish] = dialog.querySelectorAll('input');
    press(start!, { key: 'F8' });
    press(finish!, { key: 'j', ctrlKey: true });
    press(finish!, { key: 'a' });
    expect(dialog.querySelector('[role="alert"]')).toBeTruthy();
    expect(finish!.value).toBe('Ctrl + J');
    expect(localStorage.getItem('toolbox-typing-game-start-shortcut')).toBe('F8');
    expect(localStorage.getItem('toolbox-typing-game-finish-shortcut')).toBe('Ctrl+J');
    expect(phase()).toBe('setup');
    act(() => button('閉じる').click());

    press(window, defaultKeys);
    press(window, { key: 'F8', isComposing: true });
    expect(phase()).toBe('setup');
    press(window, { key: 'F8' });
    expect(phase()).toBe('countdown');
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(host.querySelector('.tg-end-hint')!.textContent).toContain('Ctrl + J');
    press(typed, defaultKeys);
    press(typed, { key: 'j', ctrlKey: true, shiftKey: true });
    press(typed, { key: 'j', ctrlKey: true, keyCode: 229 });
    press(typed, { key: 'j', ctrlKey: true, repeat: true });
    expect(phase()).toBe('typing');
    press(typed, { key: 'j', ctrlKey: true });
    expect(phase()).toBe('setup'); // 何も打たずに終了した。
  } finally {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage'));
  }
});
