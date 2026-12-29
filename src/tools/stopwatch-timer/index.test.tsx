// @vitest-environment jsdom
// 時刻と終了音を模擬し、画面操作とホーム・タブに出す状態を確かめる。
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { enter, mountTool } from '../../app/tool.test-support';
import type { ToolInstance } from '../../app/tool';
import { copyText } from '../../lib/clipboard';
import { dismissToast, toast } from '../../ui/components';
import { stopwatchTimer } from './index';

const alarm = { prepare: vi.fn(), ring: vi.fn(), stop: vi.fn() };

vi.mock('./alarm', () => ({ createAlarm: () => alarm }));
vi.mock('../../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }));
vi.mock('../../ui/components', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ui/components')>()),
  toast: vi.fn(() => 1),
  dismissToast: vi.fn(),
}));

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
  vi.clearAllMocks();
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
  act(() =>
    [...host.querySelectorAll<HTMLButtonElement>('.swt-presets button')]
      .find((element) => element.textContent === '1分')!
      .click(),
  );
  expect(digits()).toBe('01:00');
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
  await act(async () => copyButton()!.click());
  expect(copyText).toHaveBeenCalledTimes(1);
  const [header, first, second, ...rest] = vi.mocked(copyText).mock.calls[0]![0].split('\n');
  expect(header).toBe('ラップ\t区間\t合計');
  expect(first).toMatch(/^1\t00:01\.\d\d\t00:01\.\d\d$/);
  expect(second).toMatch(/^2\t00:0[12]\.\d\d\t00:03\.\d\d$/);
  expect(rest).toEqual(['']);
  expect(toast).toHaveBeenLastCalledWith('ラップをコピーしました。', { tone: 'success' });
  // 止めた後もコピーでき、書き込めなければ知らせる。
  act(() => button('一時停止').click());
  vi.mocked(copyText).mockResolvedValueOnce(false);
  await act(async () => copyButton()!.click());
  expect(toast).toHaveBeenLastCalledWith(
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
  act(() => button('一時停止').click());
  act(() => button('リセット').click());
  expect(digits()).toBe('01:00');
  expect(instance.status.value.guard).toBe(false);
});

test('タイマー：時間になったら知らせ、止めると決めた時間に戻る', () => {
  startOneMinute();
  expect(alarm.prepare).toHaveBeenCalledOnce();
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
  // 鳴っている間は「止める」だけを出し、リセットは出さない。
  expect(button('リセット')).toBeUndefined();
  // 画面を見ているので、どの画面にも出る知らせは出さない。
  expect(toast).not.toHaveBeenCalled();
  expect(alarm.ring).toHaveBeenCalledOnce();
  expect(alarm.stop).not.toHaveBeenCalled();
  press('Escape');
  expect(alarm.stop).toHaveBeenCalledOnce();
  expect(host.querySelector('.swt-ring')).toBeNull();
  expect(digits()).toBe('01:00');
  expect(button('スタート')).toBeTruthy();
});

test('タイマー：終了音をオフにしても、ほかのツールで止められる知らせを出す', () => {
  act(() => host.querySelector<HTMLButtonElement>('.swt-sound')!.click());
  const seconds = host.querySelectorAll<HTMLInputElement>('.swt-duration input')[2]!;
  const minutes = host.querySelectorAll<HTMLInputElement>('.swt-duration input')[1]!;
  enter(minutes, '0');
  enter(seconds, '75');
  // 秒は 59 までに収める。
  expect(digits()).toBe('00:59');
  act(() => {
    seconds.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  show(false);
  advance(59_000);
  expect(alarm.ring).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledTimes(1);
  const [message, options] = vi.mocked(toast).mock.calls[0]!;
  expect(message).toBe('タイマーの時間です。');
  const action = options!.action!;
  expect(action.label).toBe('止める');
  act(() => action.run());
  expect(instance.status.value).toMatchObject({ summary: undefined, guard: false });
});

test('タイマー：ストップウォッチを見ている間に時間になったら知らせを出し、タイマーに切り替えると閉じる', () => {
  startOneMinute();
  chooseStopwatch();
  advance(60_000);
  expect(toast).toHaveBeenCalledTimes(1);
  expect(instance.status.value.summary).toBe('タイマー 時間です');
  chooseTimer();
  expect(dismissToast).toHaveBeenCalledWith(1);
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
  expect(toast).toHaveBeenCalledTimes(1);
});

test('タイマー：時間を過ぎた直後に一時停止を押したら、残り 0 で止めずに時間切れにする', () => {
  startOneMinute();
  sleep(60_000);
  act(() => button('一時停止').click());
  expect(host.querySelector('.swt-ring')?.textContent).toBe('時間です');
  act(() => button('止める').click());
  expect(digits()).toBe('01:00');
});
