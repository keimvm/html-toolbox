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
import { Button, dismissToast, Segmented, TimeDigits, toast } from '../../ui/components';
import { Icon } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { createAlarm } from './alarm';
import {
  type CountdownPhase,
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
const ACTIONS = { idle: 'スタート', running: '一時停止', paused: '再開', ringing: '止める' };
/** 画面が見えていない間の、ホームのタイルとタブの題名を書き直す間隔。 */
const BACKGROUND_TICK = 500;
/**
 * 今の時刻。PC のスリープ中も進む Date.now() を使う（Mac の Chrome の performance.now() はスリープ中に止まり、
 * スリープした分だけタイマーが遅れるため）。
 */
const clockNow = () => Date.now();

function create() {
  const mode = signal<Mode>('timer');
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
  const displayPhase = computed<CountdownPhase>(() => {
    if (mode.value === 'timer') return timerPhase.value;
    if (watchRunning.value) return 'running';
    return watch.value.carried > 0 ? 'paused' : 'idle';
  });
  const elapsed = computed(() => stopwatchElapsed(watch.value, now.value));
  const watchText = computed(() => formatStopwatch(elapsed.value));
  const watchSeconds = computed(() => formatStopwatch(elapsed.value, { centiseconds: false }));
  const fraction = computed(() => watchText.value.slice(-3));
  const lapText = computed(() => formatStopwatch(elapsed.value - (watch.value.laps.at(-1) ?? 0)));
  const left = computed(() => countdownLeft(countdown.value, now.value));
  const timerText = computed(() => formatCountdown(left.value));
  const mainDigits = computed(() =>
    mode.value === 'timer' ? timerText.value : watchSeconds.value,
  );
  const longTime = computed(() => mainDigits.value.length > 5);
  // タイマーは設定時間を一周として減らし、ストップウォッチは毎分一周する。
  const progress = computed(() => {
    if (mode.value === 'stopwatch') return (elapsed.value % 60_000) / 60_000;
    const { duration } = countdown.value;
    return duration ? Math.min(1, left.value / duration) : 0;
  });
  const offset = computed(() => 1 - progress.value);
  const rotation = computed(() => `rotate(${progress.value * 360})`);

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
    if (timerPhase.value === 'running' && left.value <= 0) return ring();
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
      if (!current.left) return;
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

  function Dial() {
    const timer = mode.value === 'timer';
    const phase = displayPhase.value;
    const label = timer ? (phase === 'idle' ? '設定時間' : '残り時間') : '経過時間';
    return (
      <div class="swt-dial" data-phase={phase}>
        <svg class="swt-scale" viewBox="-200 -200 400 400" aria-hidden="true">
          <circle r="190" class="swt-track" />
          <circle
            r="190"
            class="swt-arc"
            transform="rotate(-90)"
            pathLength="1"
            stroke-dasharray="1 1"
            stroke-dashoffset={offset}
          />
          <g transform={rotation}>
            <circle class="swt-hand" cy="-190" r="7" />
          </g>
        </svg>
        {phase === 'ringing' ? (
          <p class="swt-ring" role="alert">
            時間です
          </p>
        ) : (
          <div class="swt-caption">{phase === 'paused' ? '一時停止中' : label}</div>
        )}
        <div
          class="swt-digits"
          data-long={longTime.value || undefined}
          role="timer"
          aria-label={label}
        >
          <TimeDigits text={mainDigits} />
          {!timer && (
            <span class="swt-fraction">
              <TimeDigits text={fraction} />
            </span>
          )}
        </div>
        {timer ? (
          <Button
            class="swt-sound"
            variant="quiet"
            icon={sound.value ? 'bell' : 'bell-off'}
            aria-pressed={sound.value}
            aria-label="終了音"
            onClick={() => {
              sound.value = !sound.value;
              if (!sound.value) alarm.stop();
            }}
          >
            終了音 {sound.value ? 'オン' : 'オフ'}
          </Button>
        ) : (
          <div class="swt-count">
            <Icon name="flag" />
            ラップ {watch.value.laps.length} 件
          </div>
        )}
      </div>
    );
  }

  function Laps() {
    const current = watch.value;
    const running = watchRunning.value;
    const rows = lapRows(current.laps);
    return (
      <section class="swt-details" aria-label="ラップの記録">
        <div class="swt-heading">
          <h2>ラップ</h2>
          {rows.length > 0 && (
            <Button size="small" variant="quiet" icon="copy" onClick={copyLaps}>
              ラップをコピー
            </Button>
          )}
        </div>
        {running || rows.length > 0 ? (
          <div class="swt-laps-frame tb-scroll">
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
                    <td>計測中</td>
                    <td>
                      <TimeDigits text={lapText} />
                    </td>
                    <td>
                      <TimeDigits text={watchText} />
                    </td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.number}>
                    <td>{row.number}</td>
                    <td>
                      <TimeDigits text={formatStopwatch(row.split)} />
                    </td>
                    <td>
                      <TimeDigits text={formatStopwatch(row.total)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="swt-empty">
            <p>
              計測中に「ラップ」を押すと、
              <br />
              区間と合計の時間を記録できます。
            </p>
          </div>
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
          onFocus={(event) => event.currentTarget.select()}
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

  function TimerDetails() {
    const current = countdown.value;
    const { phase } = current;
    if (phase !== 'idle') {
      return (
        <dl class="swt-details swt-times">
          <div>
            <dt>設定時間</dt>
            <dd>{formatCountdown(current.duration)}</dd>
          </div>
          {phase === 'paused' ? (
            <div>
              <dt>経過時間</dt>
              <dd>{formatStopwatch(current.duration - current.left, { centiseconds: false })}</dd>
            </div>
          ) : (
            <div>
              <dt>{phase === 'running' ? '終了予定' : '終了時刻'}</dt>
              <dd>
                {new Date(current.endsAt).toLocaleString('ja-JP', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hourCycle: 'h23',
                })}
              </dd>
            </div>
          )}
        </dl>
      );
    }
    const { hours, minutes, seconds } = splitDuration(current.duration);
    return (
      <section class="swt-details" aria-label="タイマーの設定">
        <div class="swt-heading">
          <h2>時間を設定</h2>
          <Button
            size="small"
            variant="quiet"
            onClick={() => setDuration(0)}
            disabled={!current.duration}
          >
            クリア
          </Button>
        </div>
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
            <Button
              key={preset}
              aria-pressed={current.duration === preset * 60_000}
              onClick={() => setDuration(preset * 60_000)}
            >
              {preset}分
            </Button>
          ))}
        </div>
      </section>
    );
  }

  function Controls() {
    const timer = mode.value === 'timer';
    const phase = displayPhase.value;
    const running = phase === 'running';
    const ringing = phase === 'ringing';
    const action = ACTIONS[phase];
    return (
      <div class="swt-actions">
        <div class="swt-controls">
          <Button
            variant="primary"
            icon={ringing ? 'bell-off' : running ? 'pause' : 'play'}
            size="large"
            onClick={timer ? toggleTimer : toggleWatch}
            disabled={timer && phase === 'idle' && !countdown.value.duration}
          >
            {action}
          </Button>
          {phase === 'paused' || (timer && running) ? (
            <Button
              key="reset"
              size="large"
              icon="rotate-ccw"
              onClick={timer ? resetTimer : resetWatch}
            >
              リセット
            </Button>
          ) : !timer ? (
            <Button key="lap" size="large" icon="flag" onClick={lap} disabled={!running}>
              ラップ
            </Button>
          ) : null}
        </div>
        <p class="swt-hint">
          <kbd>Space</kbd> {action}
          {ringing && (
            <>
              <kbd>Esc</kbd> 止める
            </>
          )}
          {!timer && phase !== 'paused' && (
            <>
              <kbd>L</kbd> ラップ
            </>
          )}
        </p>
      </div>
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
      {
        value: 'timer',
        label: (
          <>
            <Icon name="hourglass" />
            タイマー{live(timerPhase.value === 'running' || timerPhase.value === 'ringing')}
          </>
        ),
      },
      {
        value: 'stopwatch',
        label: (
          <>
            <Icon name="timer" />
            ストップウォッチ{live(watchRunning.value)}
          </>
        ),
      },
    ];
    return (
      <ToolFrame>
        <div class="swt tb-scroll">
          <section
            class="swt-panel"
            data-mode={mode.value}
            onClickCapture={(event) => {
              // マウスで時間などを選んだ直後も Space・L を使えるようにする。
              // キーボードで押した場合は、引き続きボタンを操作できるようフォーカスを保つ。
              if (event.detail && event.target instanceof Element)
                event.target.closest('button')?.blur();
            }}
            aria-label={mode.value === 'timer' ? 'タイマー' : 'ストップウォッチ'}
          >
            <Segmented
              label="計り方"
              value={mode.value}
              options={options}
              onChange={(value) => {
                mode.value = value;
              }}
            />
            <Dial />
            {mode.value === 'timer' ? <TimerDetails /> : <Laps />}
            <Controls />
          </section>
        </div>
      </ToolFrame>
    );
  }

  return { View, status };
}

export const stopwatchTimer: ToolDefinition = {
  id: 'stopwatch-timer',
  name: 'タイマー',
  description: 'ストップウォッチとアラーム付きタイマー',
  icon,
  colors: ['#ee4f1a', '#ff8a5c'],
  intents: [],
  create,
};
