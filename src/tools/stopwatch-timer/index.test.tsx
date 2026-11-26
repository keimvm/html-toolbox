// @vitest-environment jsdom
// 時刻を偽物にして、ストップウォッチ・タイマーの画面操作と、ホーム・タブに出す状態を確かめる。音は鳴らさない（jsdom に AudioContext はない）。
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { ToolInstance } from '../../app/tool';

const toastMock = vi.fn().mockReturnValue(1);

vi.mock('../../app/frame', () => ({
  ToolFrame: ({ children }: { children: ComponentChildren }) => <div>{children}</div>,
}));

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return { ...original, toast: (...args: unknown[]) => toastMock(...args) };
});

let stopwatchTimer: typeof import('./index').stopwatchTimer;
let instance: ToolInstance;
let host: HTMLDivElement;

beforeAll(async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  ({ stopwatchTimer } = await import('./index'));
});

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'Date',
    ],
  });
  toastMock.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  instance = stopwatchTimer.create();
  show(true);
});

afterEach(() => {
  // 前のテストの画面がキー操作に反応しないよう、隠してから外す。
  show(false);
  act(() => render(null, host));
  host.remove();
  vi.useRealTimers();
});

function show(active: boolean) {
  const { View } = instance;
  act(() => render(<View active={active} />, host));
}

const digits = () => host.querySelector('.swt-digits')!.textContent;
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.swt-controls button')].find(
    (element) => element.textContent === label,
  )!;
const press = (key: string) =>
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

function chooseTimer() {
  act(() => host.querySelector<HTMLInputElement>('input[value="timer"]')!.click());
}

test('ストップウォッチ：計る・ラップ・一時停止・リセット', () => {
  expect(digits()).toBe('00:00.00');
  act(() => button('スタート').click());
  advance(1234);
  expect(digits()).toMatch(/^00:01\.2\d$/);
  act(() => button('ラップ').click());
  advance(2000);
  act(() => button('一時停止').click());
  const stopped = digits();
  advance(5000);
  // 止まっている間は進まない。
  expect(digits()).toBe(stopped);
  const laps = [...host.querySelectorAll('.swt-laps tbody tr')].map((row) => row.textContent);
  expect(laps).toHaveLength(1);
  expect(laps[0]).toMatch(/^100:01\.2\d00:01\.2\d$/);
  expect(instance.status.value).toMatchObject({
    summary: 'ストップウォッチ 一時停止 00:03',
    guard: true,
  });
  act(() => button('リセット').click());
  expect(digits()).toBe('00:00.00');
  expect(host.querySelector('.swt-laps')).toBeNull();
  expect(instance.status.value.guard).toBe(false);
});

test('ストップウォッチ：Space で動かし、L でラップを取る。ほかのツールを開いている間は反応しない', () => {
  press(' ');
  advance(1000);
  press('l');
  expect(host.querySelectorAll('.swt-laps tbody tr')).toHaveLength(2);
  expect(instance.status.value.title).toBe('00:01');
  show(false);
  press(' ');
  // 見えていない間も計り続け、ホームのタイルとタブの題名を書き直す。
  advance(2000);
  expect(instance.status.value.summary).toBe('ストップウォッチ 00:03');
  show(true);
  press(' ');
  expect(button('再開')).toBeTruthy();
});

test('タイマー：時間になったら知らせ、止めると決めた時間に戻る', () => {
  chooseTimer();
  expect(digits()).toBe('05:00');
  act(() =>
    [...host.querySelectorAll<HTMLButtonElement>('.swt-presets button')]
      .find((element) => element.textContent === '1分')!
      .click(),
  );
  expect(digits()).toBe('01:00');
  act(() => button('スタート').click());
  advance(400);
  expect(digits()).toBe('01:00');
  expect(instance.status.value.title).toBe('残り 01:00');
  advance(20_000);
  expect(digits()).toBe('00:40');
  act(() => button('一時停止').click());
  advance(60_000);
  expect(instance.status.value.summary).toBe('タイマー 一時停止 00:40');
  act(() => button('再開').click());
  advance(40_000);
  expect(host.querySelector('.swt-ring')?.textContent).toBe('時間です');
  expect(instance.status.value).toMatchObject({ title: '時間です', guard: true });
  // 画面を見ているので、どの画面にも出る知らせは出さない。
  expect(toastMock).not.toHaveBeenCalled();
  press('Escape');
  expect(host.querySelector('.swt-ring')).toBeNull();
  expect(digits()).toBe('01:00');
  expect(button('スタート')).toBeTruthy();
});

test('タイマー：ほかのツールを開いている間に時間になったら、止められる知らせを出す', () => {
  chooseTimer();
  const seconds = host.querySelectorAll<HTMLInputElement>('.swt-duration input')[2]!;
  const minutes = host.querySelectorAll<HTMLInputElement>('.swt-duration input')[1]!;
  act(() => {
    minutes.value = '0';
    minutes.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    seconds.value = '75';
    seconds.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // 秒は 59 までに収める。
  expect(digits()).toBe('00:59');
  act(() => {
    seconds.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  show(false);
  advance(59_000);
  expect(toastMock).toHaveBeenCalledTimes(1);
  const [message, options] = toastMock.mock.calls[0]! as [
    string,
    { action: { label: string; run: () => void } },
  ];
  expect(message).toBe('タイマーの時間です。');
  expect(options.action.label).toBe('止める');
  act(() => options.action.run());
  expect(instance.status.value).toMatchObject({ summary: undefined, guard: false });
});
