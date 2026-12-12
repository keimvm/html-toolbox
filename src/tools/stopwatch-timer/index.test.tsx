// @vitest-environment jsdom
// 時刻を偽物にして、ストップウォッチ・タイマーの画面操作と、ホーム・タブに出す状態を確かめる。音は鳴らさない（jsdom に AudioContext はない）。
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import type { ToolInstance } from '../../app/tool';
import { stopwatchTimer } from './index';

const toastMock = vi.fn().mockReturnValue(1);
const copyTextMock = vi.fn();

vi.mock('../../lib/clipboard', () => ({ copyText: (text: string) => copyTextMock(text) }));
const dismissMock = vi.fn();

vi.mock('../../ui/components', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../ui/components')>();
  return {
    ...original,
    toast: (...args: unknown[]) => toastMock(...args),
    dismissToast: (...args: unknown[]) => dismissMock(...args),
  };
});

let instance: ToolInstance;
let host: HTMLDivElement;
let show: (active: boolean) => void;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'Date',
    ],
  });
  toastMock.mockClear();
  dismissMock.mockClear();
  copyTextMock.mockReset();
  ({ host, instance, show } = mountTool(stopwatchTimer));
});

afterEach(() => {
  vi.useRealTimers();
});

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
function chooseStopwatch() {
  act(() => host.querySelector<HTMLInputElement>('input[value="stopwatch"]')!.click());
}
/** 1分のタイマーを始める。 */
function startOneMinute() {
  chooseTimer();
  act(() =>
    [...host.querySelectorAll<HTMLButtonElement>('.swt-presets button')]
      .find((element) => element.textContent === '1分')!
      .click(),
  );
  act(() => button('スタート').click());
}
/** PC のスリープのように、刻み（setTimeout など）を進めずに時計だけを進める。 */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);

test('ストップウォッチ：計る・ラップ・一時停止・リセット', () => {
  chooseStopwatch();
  expect(digits()).toBe('00:00.00');
  act(() => button('スタート').click());
  advance(1234);
  expect(digits()).toMatch(/^00:01\.2\d$/);
  expect(host.querySelector('.swt-lap-current td:nth-child(2)')?.textContent).toBe(digits());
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

test('ストップウォッチ：取ったラップを古い順にコピーする。計っている途中の区間は入れない', async () => {
  chooseStopwatch();
  const copyButton = () =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (element) => element.textContent === 'ラップをコピー',
    );
  expect(copyButton()).toBeUndefined();
  act(() => button('スタート').click());
  advance(1000);
  act(() => button('ラップ').click());
  advance(2000);
  act(() => button('ラップ').click());
  advance(500);
  copyTextMock.mockResolvedValue(true);
  await act(async () => copyButton()!.click());
  expect(copyTextMock).toHaveBeenCalledTimes(1);
  const [header, first, second, ...rest] = (copyTextMock.mock.calls[0]![0] as string).split('\n');
  expect(header).toBe('ラップ\t区間\t合計');
  expect(first).toMatch(/^1\t00:01\.\d\d\t00:01\.\d\d$/);
  expect(second).toMatch(/^2\t00:0[12]\.\d\d\t00:03\.\d\d$/);
  expect(rest).toEqual(['']);
  expect(toastMock).toHaveBeenLastCalledWith('ラップをコピーしました。', { tone: 'success' });
  // 止めた後もコピーでき、書き込めなければ知らせる。
  act(() => button('一時停止').click());
  copyTextMock.mockResolvedValue(false);
  await act(async () => copyButton()!.click());
  expect(toastMock).toHaveBeenLastCalledWith(
    'コピーできませんでした。クリップボードの権限を確認してください。',
    { tone: 'error' },
  );
  act(() => button('リセット').click());
  expect(copyButton()).toBeUndefined();
});

test('ストップウォッチ：Space で動かし、L でラップを取る。ほかのツールを開いている間は反応しない', () => {
  chooseStopwatch();
  press(' ');
  // 表示の刻み（偽の requestAnimationFrame は 16ms ごと）が 1 秒を過ぎるまで進める。
  advance(1100);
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

test('タイマー：初期値は5分。クリアした後は時間を選ぶまで開始できない', () => {
  expect(digits()).toBe('05:00');
  act(() => host.querySelector<HTMLButtonElement>('.swt-heading button')!.click());
  expect(digits()).toBe('00:00');
  expect(button('スタート').disabled).toBe(true);
  press(' ');
  expect(instance.status.value.guard).toBe(false);
  const preset = host.querySelector<HTMLButtonElement>('.swt-presets button')!;
  act(() => {
    preset.focus();
    preset.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
  expect(document.activeElement).not.toBe(preset);
  press(' ');
  expect(instance.status.value.title).toBe('残り 01:00');
  act(() => button('リセット').click());
  expect(digits()).toBe('01:00');
  expect(instance.status.value.guard).toBe(false);
});

test('タイマー：日をまたぐ終了予定を表示し、一時停止した分だけ再開時に延ばす', () => {
  vi.setSystemTime(new Date(2026, 11, 12, 23, 59, 50));
  startOneMinute();
  const detail = () => host.querySelector('.swt-times')!.textContent;
  expect(detail()).toContain('12/13 00:00:50');
  advance(10_000);
  press(' ');
  expect(detail()).toContain('経過時間00:10');
  advance(15_000);
  press(' ');
  expect(detail()).toContain('12/13 00:01:05');
  expect(digits()).toBe('00:50');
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

test('タイマー：ストップウォッチを見ている間に時間になったら知らせを出し、タイマーに切り替えると閉じる', () => {
  startOneMinute();
  chooseStopwatch();
  advance(60_000);
  expect(toastMock).toHaveBeenCalledTimes(1);
  expect(instance.status.value.summary).toBe('タイマー 時間です');
  chooseTimer();
  expect(dismissMock).toHaveBeenCalledWith(1);
  expect(host.querySelector('.swt-ring')?.textContent).toBe('時間です');
});

test('タブの題名：ほかの画面でも出し、一時停止中の時間も出す', () => {
  startOneMinute();
  show(false);
  advance(10_000);
  expect(instance.status.value).toMatchObject({ title: '残り 00:50', ongoing: '残り 00:50' });
  show(true);
  act(() => button('一時停止').click());
  expect(instance.status.value.title).toBe('一時停止 00:50');
  // 動いているストップウォッチを、一時停止中のタイマーより優先する。
  chooseStopwatch();
  act(() => button('スタート').click());
  advance(2000);
  expect(instance.status.value.title).toBe('00:02');
});

test('タイマー：スリープから戻ったら、終わりの setTimeout を待たずに時間切れにする', () => {
  startOneMinute();
  show(false);
  sleep(120_000);
  // 見えていない間の書き直しの刻み（500ms）で気づく。
  advance(500);
  expect(instance.status.value.title).toBe('時間です');
  expect(toastMock).toHaveBeenCalledTimes(1);
});

test('タイマー：時間を過ぎた直後に一時停止を押したら、残り 0 で止めずに時間切れにする', () => {
  startOneMinute();
  sleep(60_000);
  act(() => button('一時停止').click());
  expect(host.querySelector('.swt-ring')?.textContent).toBe('時間です');
  act(() => button('止める').click());
  expect(digits()).toBe('01:00');
});
