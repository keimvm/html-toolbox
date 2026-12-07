// ストップウォッチとタイマーの状態と表示。時刻（Date.now() のミリ秒）を引数で受け取り、
// 刻みを数えずに「動き始めた時刻」と「それまでに計った時間」から求める（タブが裏にあっても時間がずれない）。

// ── ストップウォッチ ──

export interface Stopwatch {
  /** 動いているなら、動き始めた時刻。止まっているなら null。 */
  startedAt: number | null;
  /** 一時停止までに計った時間。 */
  carried: number;
  /** ラップを取ったときの合計時間。古い順。 */
  laps: number[];
}

export const stopwatchIdle = (): Stopwatch => ({ startedAt: null, carried: 0, laps: [] });

export const stopwatchElapsed = (watch: Stopwatch, now: number) =>
  watch.carried + (watch.startedAt === null ? 0 : Math.max(0, now - watch.startedAt));

export const startStopwatch = (watch: Stopwatch, now: number): Stopwatch =>
  watch.startedAt === null ? { ...watch, startedAt: now } : watch;

export const pauseStopwatch = (watch: Stopwatch, now: number): Stopwatch =>
  watch.startedAt === null
    ? watch
    : { ...watch, startedAt: null, carried: stopwatchElapsed(watch, now) };

/** 動いている間だけラップを取る。 */
export const lapStopwatch = (watch: Stopwatch, now: number): Stopwatch =>
  watch.startedAt === null
    ? watch
    : { ...watch, laps: [...watch.laps, stopwatchElapsed(watch, now)] };

export interface LapRow {
  number: number;
  /** その区間の時間。 */
  split: number;
  total: number;
}

/** ラップの一覧。新しい順。 */
export function lapRows(laps: readonly number[]): LapRow[] {
  return laps
    .map((total, index) => ({ number: index + 1, split: total - (laps[index - 1] ?? 0), total }))
    .reverse();
}

/**
 * ラップのコピー用の文章。見出しの行と、古い順のラップを、タブ区切り・改行区切りで並べる（表計算ソフトに貼れる）。
 * 時間は画面と同じ形（0.01 秒まで、切り捨て）で書く。ラップがなければ空文字。
 */
export function lapsText(laps: readonly number[]): string {
  if (laps.length === 0) return '';
  const rows = lapRows(laps)
    .reverse()
    .map((row) => [row.number, formatStopwatch(row.split), formatStopwatch(row.total)].join('\t'));
  return [['ラップ', '区間', '合計'].join('\t'), ...rows].join('\n') + '\n';
}

// ── タイマー ──

/** idle：時間を決める、running：動いている、paused：一時停止、ringing：時間になった。 */
export type CountdownPhase = 'idle' | 'running' | 'paused' | 'ringing';

export interface Countdown {
  phase: CountdownPhase;
  /** 決めた時間。 */
  duration: number;
  /** running のときの、終わる時刻。 */
  endsAt: number;
  /** idle・paused のときの残り時間。 */
  left: number;
}

/** 決められる最長の時間（99:59:59）。 */
export const MAX_DURATION = ((99 * 60 + 59) * 60 + 59) * 1000;

const clampDuration = (ms: number) =>
  Math.min(MAX_DURATION, Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0)));

export const countdownIdle = (duration: number): Countdown => {
  const ms = clampDuration(duration);
  return { phase: 'idle', duration: ms, endsAt: 0, left: ms };
};

export function countdownLeft(countdown: Countdown, now: number) {
  if (countdown.phase === 'running') return Math.max(0, countdown.endsAt - now);
  if (countdown.phase === 'ringing') return 0;
  return countdown.left;
}

/** 時間を決め直す。動いている間・一時停止中・鳴っている間は変えない。 */
export const setCountdownDuration = (countdown: Countdown, duration: number): Countdown =>
  countdown.phase === 'idle' ? countdownIdle(duration) : countdown;

export const startCountdown = (countdown: Countdown, now: number): Countdown =>
  (countdown.phase === 'idle' || countdown.phase === 'paused') && countdown.left > 0
    ? { ...countdown, phase: 'running', endsAt: now + countdown.left }
    : countdown;

export const pauseCountdown = (countdown: Countdown, now: number): Countdown =>
  countdown.phase === 'running'
    ? { ...countdown, phase: 'paused', left: countdownLeft(countdown, now) }
    : countdown;

export const ringCountdown = (countdown: Countdown): Countdown =>
  countdown.phase === 'running' ? { ...countdown, phase: 'ringing', left: 0 } : countdown;

/** 決めた時間に戻す。 */
export const resetCountdown = (countdown: Countdown) => countdownIdle(countdown.duration);

// ── 時間の分け方と表示 ──

export function splitDuration(ms: number) {
  const seconds = Math.floor(clampDuration(ms) / 1000);
  return {
    hours: Math.floor(seconds / 3600),
    minutes: Math.floor(seconds / 60) % 60,
    seconds: seconds % 60,
  };
}

/** 時・分・秒からミリ秒にする。分・秒は 0〜59、時は 0〜99 に収める。 */
export function joinDuration(hours: number, minutes: number, seconds: number) {
  const part = (value: number, max: number) =>
    Math.min(max, Math.max(0, Math.floor(Number.isFinite(value) ? value : 0)));
  return ((part(hours, 99) * 60 + part(minutes, 59)) * 60 + part(seconds, 59)) * 1000;
}

const pad = (value: number) => String(value).padStart(2, '0');

function clock(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const rest = `${pad(Math.floor(totalSeconds / 60) % 60)}:${pad(totalSeconds % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
}

/** ストップウォッチの表示。「00:12.34」「1:02:03.45」。切り捨てる。centiseconds が偽なら秒まで。 */
export function formatStopwatch(ms: number, { centiseconds = true } = {}): string {
  const hundredths = Math.floor(Math.max(0, ms) / 10);
  const text = clock(Math.floor(hundredths / 100));
  return centiseconds ? `${text}.${pad(hundredths % 100)}` : text;
}

/** タイマーの残り時間の表示。「04:59」「1:00:00」。切り上げ、ちょうど終わったときに 00:00 になる。 */
export const formatCountdown = (ms: number): string => clock(Math.ceil(Math.max(0, ms) / 1000));
