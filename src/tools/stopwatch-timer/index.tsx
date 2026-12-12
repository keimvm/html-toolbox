// タイマー。ラップ付きのストップウォッチと、時間になると音と表示で知らせるタイマー。
// 時間は刻みを数えず時刻の差（Date.now()）で求め、画面が見えている間だけ毎フレーム描き直す。
// ほかのツールに移っても、タブが裏にあっても動き続ける。計った時間・ラップ・決めた時間は保存しない（ラップはコピーできる）。
import { batch, computed, signal } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { ToolDefinition } from '../../app/tool';
import { copyText } from '../../lib/clipboard';
import { isEditable } from '../../lib/platform';
import { Button, dismissToast, Segmented, toast } from '../../ui/components';
import { usePageInput } from '../../ui/input';
import { createAlarm } from './alarm';
import {
  countdownIdle,
  countdownLeft,
  formatCountdown,
  formatStopwatch,
  joinDuration,
  lapRows,
  lapsText,
  lapStopwatch,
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
import icon from './icon.png';
import './style.css';

type Mode = 'stopwatch' | 'timer';
/** タイマーの時間をすぐ決めるボタン（分）。 */
const PRESETS = [1, 3, 5, 10, 15, 30];
const FIRST_DURATION = 5 * 60_000;
/** 画面が見えていない間の、ホームのタイルとタブの題名を書き直す間隔。 */
const BACKGROUND_TICK = 500;
/**
 * 今の時刻。PC のスリープ中も進む Date.now() を使う（Mac の Chrome の performance.now() はスリープ中に止まり、
 * スリープした分だけタイマーが遅れるため）。
 */
const clockNow = () => Date.now();

function create() {
  const mode = signal<Mode>('stopwatch');
  const watch = signal(stopwatchIdle());
  const countdown = signal(countdownIdle(FIRST_DURATION));
  const sound = signal(true);
  /** 表示に使う今の時刻。動いている間だけ進める。 */
  const now = signal(clockNow());
  const alarm = createAlarm();
  let active = false;
  let frame = 0;
  let backgroundTimer = 0;
  let endTimer = 0;
  let ringToast = 0;

  const watchRunning = computed(() => watch.value.startedAt !== null);
  const timerPhase = computed(() => countdown.value.phase);
  const elapsed = computed(() => stopwatchElapsed(watch.value, now.value));
  const watchText = computed(() => formatStopwatch(elapsed.value));
  const watchSeconds = computed(() => formatStopwatch(elapsed.value, { centiseconds: false }));
  const lapText = computed(() => formatStopwatch(elapsed.value - (watch.value.laps.at(-1) ?? 0)));
  const timerText = computed(() => formatCountdown(countdownLeft(countdown.value, now.value)));

  const status = computed(() => {
    const phase = timerPhase.value;
    const timer =
      phase === 'ringing'
        ? '時間です'
        : phase === 'running'
          ? `残り ${timerText.value}`
          : phase === 'paused'
            ? `一時停止 ${timerText.value}`
            : undefined;
    const stopwatch = watchRunning.value
      ? watchSeconds.value
      : watch.value.carried > 0
        ? `一時停止 ${watchSeconds.value}`
        : undefined;
    const parts: string[] = [];
    if (timer) parts.push(`タイマー ${timer}`);
    if (stopwatch) parts.push(`ストップウォッチ ${stopwatch}`);
    // タブの題名には動いている方を優先して出し、どちらも同じならタイマーを出す。ほかの画面にいる間も出す。
    const title = phase === 'paused' && watchRunning.value ? stopwatch : (timer ?? stopwatch);
    // 計っている途中は、閉じる前にブラウザーの確認を出す。
    return {
      title,
      ongoing: title,
      summary: parts.join('・') || undefined,
      guard: parts.length > 0,
    };
  });

  // ── 時刻を進める ──

  /** 動いている間、見えていれば毎フレーム、見えていなければ間をあけて今の時刻を進める。 */
  function tick() {
    cancelAnimationFrame(frame);
    clearTimeout(backgroundTimer);
    frame = backgroundTimer = 0;
    now.value = clockNow();
    // スリープから戻ったときなど、終わりの setTimeout より先に時間を過ぎていたら、ここで知らせる。
    if (timerPhase.value === 'running' && countdownLeft(countdown.value, now.value) <= 0)
      return ring();
    if (!watchRunning.value && timerPhase.value !== 'running') return;
    if (active && document.visibilityState === 'visible') frame = requestAnimationFrame(tick);
    else backgroundTimer = window.setTimeout(tick, BACKGROUND_TICK);
  }

  /** タイマーの終わりは、表示の刻みとは別に1回の setTimeout で待つ（裏のタブでも遅れにくい）。 */
  function scheduleEnd() {
    clearTimeout(endTimer);
    endTimer = 0;
    const current = countdown.value;
    if (current.phase !== 'running') return;
    endTimer = window.setTimeout(
      () => {
        if (countdownLeft(countdown.value, clockNow()) > 0) scheduleEnd();
        else ring();
      },
      Math.max(0, current.endsAt - clockNow()),
    );
  }

  /** タイマーの画面（「時間です」と「止める」）が見えているか。 */
  const timerShown = () => active && mode.value === 'timer';

  function ring() {
    if (countdown.value.phase !== 'running') return;
    clearTimeout(endTimer);
    endTimer = 0;
    countdown.value = ringCountdown(countdown.value);
    if (sound.value) alarm.ring();
    // ほかのツールやストップウォッチを開いている間は、どの画面にも出る知らせから止められるようにする。
    if (!timerShown())
      ringToast = toast('タイマーの時間です。', {
        duration: 0,
        action: { label: '止める', run: stopRinging },
      });
    tick();
  }

  function stopRinging() {
    alarm.stop();
    if (ringToast) dismissToast(ringToast);
    ringToast = 0;
    if (countdown.value.phase === 'ringing') countdown.value = resetCountdown(countdown.value);
  }

  // ── 操作 ──

  function toggleWatch() {
    const at = clockNow();
    watch.value = watchRunning.value
      ? pauseStopwatch(watch.value, at)
      : startStopwatch(watch.value, at);
    tick();
  }
  function lap() {
    watch.value = lapStopwatch(watch.value, clockNow());
  }
  function resetWatch() {
    watch.value = stopwatchIdle();
    tick();
  }
  /** 取ったラップを古い順にコピーする。計っている途中の区間は入れない。 */
  async function copyLaps() {
    if (await copyText(lapsText(watch.value.laps)))
      toast('ラップをコピーしました。', { tone: 'success' });
    else
      toast('コピーできませんでした。クリップボードの権限を確認してください。', { tone: 'error' });
  }

  function toggleTimer() {
    const current = countdown.value;
    if (current.phase === 'ringing') return stopRinging();
    const at = clockNow();
    if (current.phase === 'running') {
      // 時間を過ぎてから終わりの処理より先に押されたら、残り 0 で止めずに時間切れにする。
      if (countdownLeft(current, at) <= 0) return ring();
      countdown.value = pauseCountdown(current, at);
    } else {
      // 押した操作の中で、時間になったときに音を出せるようにしておく。
      alarm.prepare();
      countdown.value = startCountdown(current, at);
    }
    scheduleEnd();
    tick();
  }
  function resetTimer() {
    batch(() => {
      stopRinging();
      countdown.value = resetCountdown(countdown.value);
    });
    scheduleEnd();
    tick();
  }
  function setDuration(ms: number) {
    countdown.value = setCountdownDuration(countdown.value, ms);
  }

  // ── キー操作 ──
  // Space：スタート・一時停止、L：ラップ、Esc：鳴っている音を止める。ボタンや入力欄にいるときはそちらに譲る。

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape' && timerPhase.value === 'ringing') {
      event.preventDefault();
      stopRinging();
      return;
    }
    const target = event.target;
    // 計り方の切り替え（ラジオボタン）を押した後でも、Space で動かせるようにする。
    const radio = target instanceof HTMLInputElement && target.type === 'radio';
    if (isEditable(target) && !radio) return;
    // ボタン・リンクでは Space をその要素の操作に譲る（開いた直後にフォーカスがある見出しは譲らない）。
    if (target instanceof Element && target.closest('button, a[href], summary')) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (event.repeat) return;
      if (mode.value === 'stopwatch') toggleWatch();
      else toggleTimer();
    } else if ((event.key === 'l' || event.key === 'L') && mode.value === 'stopwatch') {
      if (event.repeat || !watchRunning.value) return;
      event.preventDefault();
      lap();
    }
  }

  // ── 画面 ──

  function StopwatchPanel() {
    const current = watch.value;
    const running = watchRunning.value;
    const rows = lapRows(current.laps);
    const started = running || current.carried > 0;
    return (
      <section class="swt-panel" aria-label="ストップウォッチ">
        <div class="swt-digits" role="timer" aria-label="経過時間">
          {watchText}
        </div>
        <div class="swt-controls">
          <Button
            variant={running ? 'secondary' : 'primary'}
            size="large"

            onClick={toggleWatch}
          >
            {running ? '一時停止' : started ? '再開' : 'スタート'}
          </Button>
          <Button size="large" onClick={lap} disabled={!running}>
            ラップ
          </Button>
          <Button size="large" onClick={resetWatch} disabled={running || !started}>
            リセット
          </Button>
        </div>
        <p class="swt-hint">
          <kbd>Space</kbd> スタート・一時停止{'　'}
          <kbd>L</kbd> ラップ
        </p>
        {rows.length > 0 && (
          <div class="swt-laps-frame">
            <table class="swt-laps">
              <thead>
                <tr>
                  <th scope="col">ラップ</th>
                  <th scope="col">区間</th>
                  <th scope="col">合計</th>
                </tr>
              </thead>
              <tbody>
                {running && (
                  <tr class="swt-lap-current">
                    <td>{rows.length + 1}</td>
                    <td>{lapText}</td>
                    <td>{watchText}</td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.number}>
                    <td>{row.number}</td>
                    <td>{formatStopwatch(row.split)}</td>
                    <td>{formatStopwatch(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 0 && (
          <Button size="small" icon="copy" onClick={copyLaps}>
            ラップをコピー
          </Button>
        )}
      </section>
    );
  }

  function DurationInput({
    label,
    value,
    max,
    onValue,
  }: {
    label: string;
    value: number;
    max: number;
    onValue: (value: number) => void;
  }) {
    return (
      <label class="swt-unit">
        <input
          type="number"
          class="tb-input"
          inputMode="numeric"
          min={0}
          max={max}
          value={value}
          onInput={(event) => onValue(Number(event.currentTarget.value))}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.isComposing &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey
            ) {
              event.preventDefault();
              toggleTimer();
            }
          }}
        />
        <span>{label}</span>
      </label>
    );
  }

  function TimerPanel() {
    const current = countdown.value;
    const phase = current.phase;
    const { hours, minutes, seconds } = splitDuration(current.duration);
    return (
      <section class="swt-panel" aria-label="タイマー">
        <div
          class="swt-digits"
          data-ringing={phase === 'ringing' ? '' : undefined}
          role="timer"
          aria-label="残り時間"
        >
          {timerText}
        </div>
        {phase === 'ringing' ? (
          <p class="swt-ring" role="alert">
            時間です
          </p>
        ) : phase === 'idle' ? (
          <div class="swt-setting">
            <fieldset class="swt-duration">
              <legend class="tb-sr">タイマーの時間</legend>
              <DurationInput
                label="時間"
                value={hours}
                max={99}
                onValue={(value) => setDuration(joinDuration(value, minutes, seconds))}
              />
              <DurationInput
                label="分"
                value={minutes}
                max={59}
                onValue={(value) => setDuration(joinDuration(hours, value, seconds))}
              />
              <DurationInput
                label="秒"
                value={seconds}
                max={59}
                onValue={(value) => setDuration(joinDuration(hours, minutes, value))}
              />
            </fieldset>
            <div class="swt-presets" role="group" aria-label="よく使う時間">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  class="tb-chip"
                  aria-pressed={current.duration === preset * 60_000}
                  onClick={() => setDuration(preset * 60_000)}
                >
                  {preset}分
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p class="swt-of">{formatCountdown(current.duration)} のタイマー</p>
        )}
        <div class="swt-controls">
          {phase === 'ringing' ? (
            <Button variant="primary" size="large" onClick={stopRinging}>
              止める
            </Button>
          ) : (
            <Button
              variant={phase === 'running' ? 'secondary' : 'primary'}
              size="large"

              onClick={toggleTimer}
              disabled={current.left <= 0}
            >
              {phase === 'running' ? '一時停止' : phase === 'paused' ? '再開' : 'スタート'}
            </Button>
          )}
          <Button size="large" onClick={resetTimer} disabled={phase === 'idle'}>
            リセット
          </Button>
        </div>
        <label class="swt-sound">
          <input
            type="checkbox"
            checked={sound.value}
            onChange={(event) => {
              sound.value = event.currentTarget.checked;
              if (!sound.value) alarm.stop();
            }}
          />
          時間になったら音を鳴らす
        </label>
        <p class="swt-hint">
          <kbd>Space</kbd> スタート・一時停止{'　'}
          <kbd>Esc</kbd> 音を止める
        </p>
      </section>
    );
  }

  const live = (on: boolean) =>
    on ? <span class="swt-live" role="img" aria-label="（動いています）" /> : null;

  function View({ active: visible }: { active: boolean }) {
    active = visible;
    usePageInput(visible, 'keydown', onKeyDown, 'window');
    useEffect(() => {
      document.addEventListener('visibilitychange', tick);
      return () => document.removeEventListener('visibilitychange', tick);
    }, []);
    useEffect(() => {
      tick();
    }, [visible]);
    // タイマーの画面に戻ってきたら、画面の「止める」で止められるため、知らせは閉じる。
    useEffect(() => {
      if (visible && mode.value === 'timer' && ringToast) {
        dismissToast(ringToast);
        ringToast = 0;
      }
    }, [visible, mode.value]);
    const options: { value: Mode; label: JSX.Element }[] = [
      { value: 'stopwatch', label: <>ストップウォッチ{live(watchRunning.value)}</> },
      {
        value: 'timer',
        label: (
          <>タイマー{live(timerPhase.value === 'running' || timerPhase.value === 'ringing')}</>
        ),
      },
    ];
    return (
      <ToolFrame>
        <div class="swt">
          <Segmented
            label="計り方"
            value={mode.value}
            options={options}
            onChange={(value) => {
              mode.value = value;
            }}
          />
          {mode.value === 'stopwatch' ? <StopwatchPanel /> : <TimerPanel />}
        </div>
      </ToolFrame>
    );
  }

  return { View, status };
}

export const stopwatchTimer: ToolDefinition = {
  id: 'stopwatch-timer',
  name: 'タイマー',
  description: 'ラップ付きのストップウォッチと、時間になると音で知らせるタイマー',
  icon,
  intents: [],
  create,
};
