import { expect, test } from 'vitest';
import {
  countdownIdle,
  countdownLeft,
  formatCountdown,
  formatStopwatch,
  joinDuration,
  lapRows,
  lapsText,
  lapStopwatch,
  MAX_DURATION,
  pauseCountdown,
  pauseStopwatch,
  resetCountdown,
  ringCountdown,
  setCountdownDuration,
  splitDuration,
  startCountdown,
  startStopwatch,
  stopwatchElapsed,
  stopwatchIdle,
} from './clock';

test('ストップウォッチは一時停止をはさんでも、動いていた時間だけを足す', () => {
  let watch = startStopwatch(stopwatchIdle(), 1000);
  expect(stopwatchElapsed(watch, 3500)).toBe(2500);
  watch = pauseStopwatch(watch, 3500);
  // 止まっている間は時刻が進んでも変わらない。
  expect(stopwatchElapsed(watch, 60_000)).toBe(2500);
  watch = startStopwatch(watch, 10_000);
  expect(stopwatchElapsed(watch, 10_750)).toBe(3250);
  // 動いている間にもう一度スタートしても、始めた時刻は変えない。
  expect(startStopwatch(watch, 99_999)).toBe(watch);
});

test('ラップは動いている間だけ取り、区間と合計を新しい順に並べる', () => {
  let watch = startStopwatch(stopwatchIdle(), 0);
  watch = lapStopwatch(watch, 1200);
  watch = lapStopwatch(watch, 3000);
  watch = pauseStopwatch(watch, 3500);
  expect(lapStopwatch(watch, 4000)).toBe(watch);
  expect(lapRows(watch.laps)).toEqual([
    { number: 2, split: 1800, total: 3000 },
    { number: 1, split: 1200, total: 1200 },
  ]);
});

test('ラップのコピー用の文章は、見出しと古い順のラップをタブ区切りで並べる', () => {
  expect(lapsText([])).toBe('');
  expect(lapsText([1234, 3000, 3_723_450])).toBe(
    'ラップ\t区間\t合計\n' +
      '1\t00:01.23\t00:01.23\n' +
      '2\t00:01.76\t00:03.00\n' +
      '3\t1:02:00.45\t1:02:03.45\n',
  );
});

test('タイマーは終わる時刻から残りを求め、一時停止で残りを持ち越す', () => {
  let timer = startCountdown(countdownIdle(60_000), 1000);
  expect(timer.phase).toBe('running');
  expect(countdownLeft(timer, 21_000)).toBe(40_000);
  timer = pauseCountdown(timer, 21_000);
  expect(countdownLeft(timer, 500_000)).toBe(40_000);
  timer = startCountdown(timer, 100_000);
  expect(countdownLeft(timer, 139_000)).toBe(1000);
  expect(countdownLeft(timer, 150_000)).toBe(0);
  timer = ringCountdown(timer);
  expect(timer.phase).toBe('ringing');
  expect(countdownLeft(timer, 0)).toBe(0);
  // 止めると、決めた時間に戻る。
  expect(resetCountdown(timer)).toEqual(countdownIdle(60_000));
});

test('時間が 0 のタイマーは始めず、動いている間は時間を決め直さない', () => {
  const empty = countdownIdle(0);
  expect(startCountdown(empty, 0)).toBe(empty);
  const running = startCountdown(countdownIdle(5000), 0);
  expect(setCountdownDuration(running, 9000)).toBe(running);
  expect(setCountdownDuration(countdownIdle(5000), 9000).left).toBe(9000);
  expect(countdownIdle(MAX_DURATION + 5000).duration).toBe(MAX_DURATION);
  expect(countdownIdle(-1).duration).toBe(0);
});

test('時・分・秒は範囲に収めてミリ秒にし、分け直せる', () => {
  expect(joinDuration(1, 2, 3)).toBe(3_723_000);
  expect(joinDuration(120, 75, -4)).toBe(joinDuration(99, 59, 0));
  expect(joinDuration(Number.NaN, 5, 0)).toBe(300_000);
  expect(splitDuration(3_723_999)).toEqual({ hours: 1, minutes: 2, seconds: 3 });
});

test('ストップウォッチは 0.01 秒まで切り捨て、タイマーは秒に切り上げて出す', () => {
  expect(formatStopwatch(0)).toBe('00:00.00');
  expect(formatStopwatch(12_349)).toBe('00:12.34');
  expect(formatStopwatch(754_560)).toBe('12:34.56');
  expect(formatStopwatch(3_723_450)).toBe('1:02:03.45');
  expect(formatStopwatch(3_723_450, { centiseconds: false })).toBe('1:02:03');
  expect(formatCountdown(300_000)).toBe('05:00');
  expect(formatCountdown(299_001)).toBe('05:00');
  expect(formatCountdown(299_000)).toBe('04:59');
  expect(formatCountdown(1)).toBe('00:01');
  expect(formatCountdown(0)).toBe('00:00');
  expect(formatCountdown(MAX_DURATION)).toBe('99:59:59');
});
