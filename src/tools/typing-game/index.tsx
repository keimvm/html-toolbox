// タイピングゲーム。貼り付けた文章を見本にして、いつもの日本語入力（IME）で打つ。
// 打っている間は違う箇所を判定・表示せず、確定のたびに見本の進み具合だけを差分で求める（createLocator）。
// 違う箇所の判定は終了時の1回だけ（judge）。貼った文章・打った文章・結果は保存しない。
import { batch, computed, signal } from '@preact/signals';
import { Component } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { isTextFile, pickFiles } from '../../lib/files';
import { number } from '../../lib/format';
import { prefersReducedMotion } from '../../lib/platform';
import { Button, toast } from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { loadDiff } from '../../engine/diff';
import { Course } from './course';
import { countChars, createLocator, graphemes, isBlank, judge, type Judgement } from './judge';
import {
  eventShortcut,
  finishShortcut,
  ShortcutSettings,
  shortcutLabel,
  startShortcut,
} from './shortcuts';
import { formatClock, formatSpoken } from './time';
import icon from './icon.png';
import './style.css';

/** setup：文章を貼る、countdown：3秒、typing：打っている間、judging：判定中、result：結果。 */
type Phase = 'setup' | 'countdown' | 'typing' | 'judging' | 'result';
interface PracticeResult {
  elapsed: number;
  input: string;
  judgement: Judgement | undefined;
}

const COUNT_FROM = 3;
const EXAMPLE =
  '湖のほとりを、赤いマフラーの白猫が走っていく。鉄橋を渡る電車と、次の駅までかけっこだ。';
const motion = () => !prefersReducedMotion.matches;

/** 見本の文字の要素は、確定のたびに直接書き換える。Preact に描き直させない。 */
class Host extends Component<{ hostRef: (element: HTMLDivElement | null) => void }> {
  shouldComponentUpdate() {
    return false;
  }
  render() {
    return <div class="tg-text tg-sample tb-scroll" ref={this.props.hostRef} />;
  }
}

function create() {
  const phase = signal<Phase>('setup');
  const source = signal('');
  const sourceCount = computed(() => countChars(source.value));
  const note = signal('');
  const countNumber = signal('');
  const elapsedText = signal('');
  const composing = signal(false);
  const progress = signal({ done: 0, total: 0 });
  const result = signal<PracticeResult | null>(null);
  const announce = signal('');
  let active = false;
  // 打っている間の進み具合に使う差分の WebAssembly を、開いたときに読み込んでおく。
  // 使えない環境では進み具合を確定した文字数で進め、失敗は判定のとき（judge）に記録する。
  loadDiff().catch(() => {});

  /** 打っている見本（前後の改行・空白を除いたもの）。 */
  let sampleText = '';
  /** 見本の文字（改行・空白を除く）の要素。確定した入力が見本のどこまで進んだかに合わせ、先頭から色を変える。 */
  let chars: HTMLElement[] = [];
  let locate: (input: string) => number = () => 0;
  let done = 0;
  let startedAt = 0;
  let clockTimer = 0;
  let countdownTimer = 0;
  /** 1回ごとに増やし、前の回の判定結果やタイマーを無視する。 */
  let attempt = 0;
  const elements: {
    sample?: HTMLDivElement | null;
    source?: HTMLTextAreaElement | null;
    typed?: HTMLTextAreaElement | null;
    start?: HTMLButtonElement | null;
    retry?: HTMLButtonElement | null;
    countdown?: HTMLDivElement | null;
    countNumber?: HTMLSpanElement | null;
    ring?: SVGCircleElement | null;
    samplePane?: HTMLElement | null;
    diffs?: HTMLElement | null;
  } = {};

  const status = computed(() => {
    switch (phase.value) {
      case 'typing':
        return {
          summary: `打っている途中（${progress.value.done} / ${progress.value.total} 文字）`,
          unsaved: false,
        };
      case 'result':
        return result.value
          ? { summary: `前回 ${formatClock(result.value.elapsed, { tenths: true })}` }
          : {};
      default:
        return sourceCount.value ? { summary: `見本 ${number(sourceCount.value)} 文字` } : {};
    }
  });

  function stopTimers() {
    clearTimeout(countdownTimer);
    clearInterval(clockTimer);
    countdownTimer = clockTimer = 0;
  }

  function focusLater(element: () => HTMLElement | null | undefined, select = false) {
    requestAnimationFrame(() => {
      const target = element();
      if (!target || !active) return;
      target.focus({ preventScroll: true });
      if (select && target instanceof HTMLTextAreaElement) {
        target.select();
        target.scrollTop = 0;
      }
    });
  }

  function toSetup({ message = '', select = false } = {}) {
    attempt++;
    stopTimers();
    batch(() => {
      composing.value = false;
      phase.value = 'setup';
      note.value = message;
      announce.value = '';
      result.value = null;
      progress.value = { done: 0, total: 0 };
    });
    if (elements.typed) elements.typed.value = '';
    focusLater(() => (select || !sourceCount.value ? elements.source : elements.start), select);
  }

  /** 新しい見本を受け取ったら、枠を一瞬光らせて知らせる。 */
  function acknowledge() {
    if (!motion()) return;
    elements.samplePane?.animate(
      [
        { boxShadow: '0 0 0 4px color-mix(in srgb, var(--tb-accent) 18%, transparent)' },
        { boxShadow: '0 0 0 4px transparent' },
      ],
      { duration: 700, easing: 'ease-out' },
    );
  }

  function setSample(text: string) {
    if (phase.value !== 'setup') toSetup();
    source.value = text;
    note.value = '';
    if (elements.source) {
      elements.source.value = text;
      elements.source.scrollTop = 0;
    }
    acknowledge();
    focusLater(() => elements.start);
  }

  // ── カウントダウン ──

  function renderSample(text: string) {
    const host = elements.sample;
    if (!host) return;
    const fragment = document.createDocumentFragment();
    chars = [];
    let blank = '';
    for (const unit of graphemes(text)) {
      if (isBlank(unit)) {
        blank += unit;
        continue;
      }
      if (blank) fragment.append(blank);
      blank = '';
      const span = document.createElement('span');
      span.className = 'tg-ch';
      span.textContent = unit;
      chars.push(span);
      fragment.append(span);
    }
    host.replaceChildren(fragment);
    host.scrollTop = 0;
    locate = createLocator(text);
    done = 0;
    chars[0]?.classList.add('is-next');
    renderProgress();
  }

  function showCount(n: number) {
    countNumber.value = String(n);
    if (!motion()) return;
    elements.countNumber?.animate(
      [
        { transform: 'scale(1.6)', opacity: 0, filter: 'blur(6px)' },
        { transform: 'scale(1)', opacity: 1, filter: 'blur(0)' },
      ],
      { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    elements.ring?.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
      duration: 1000,
      easing: 'cubic-bezier(0.4, 0, 0.6, 1)',
      fill: 'forwards',
    });
  }

  function startCountdown() {
    const text = phase.value === 'setup' ? source.value.trim() : sampleText;
    if ((phase.value !== 'setup' && phase.value !== 'result') || countChars(text) === 0) return;
    attempt++;
    stopTimers();
    sampleText = text;
    batch(() => {
      phase.value = 'countdown';
      composing.value = false;
      note.value = '';
      result.value = null;
      announce.value = '';
      elapsedText.value = formatClock(0);
    });
    if (elements.typed) {
      elements.typed.value = '';
      elements.typed.readOnly = false;
    }
    renderSample(sampleText);
    focusLater(() => elements.countdown);
    const begin = performance.now();
    const tick = (n: number) => {
      if (n === 0) {
        startTyping();
        return;
      }
      showCount(n);
      const next = begin + (COUNT_FROM - n + 1) * 1000;
      countdownTimer = window.setTimeout(() => tick(n - 1), next - performance.now());
    };
    tick(COUNT_FROM);
  }

  function startTyping() {
    phase.value = 'typing';
    startedAt = performance.now();
    clockTimer = window.setInterval(() => {
      elapsedText.value = formatClock(performance.now() - startedAt);
    }, 250);
    announce.value = 'スタート。見本を入力してください。';
    focusLater(() => elements.typed);
  }

  // ── 打っている間 ──

  function renderProgress() {
    const total = chars.length;
    progress.value = { done, total };
  }

  /** 次に打つ文字が見本の枠の上のほうに来るよう、見本をスクロールする。 */
  function keepInView() {
    const host = elements.sample;
    const target = chars[done] ?? chars.at(-1);
    if (!host || !target) return;
    const top = target.offsetTop;
    const height = host.clientHeight;
    if (top < host.scrollTop + height * 0.15 || top > host.scrollTop + height * 0.6)
      host.scrollTo({ top: top - height * 0.35, behavior: motion() ? 'smooth' : 'auto' });
  }

  /** 見本の next 文字目まで色を変える。まとめて確定した文字は、少しずつずらして波のように変える。 */
  function setDone(next: number) {
    if (next === done) return;
    chars[done]?.classList.remove('is-next');
    if (next > done) {
      const added = next - done;
      const spread = Math.min(added * 34, 380);
      for (let k = done; k < next; k++) {
        const char = chars[k]!;
        const delay = added > 1 ? ((k - done) / (added - 1)) * spread : 0;
        char.style.setProperty('--tg-delay', `${Math.round(delay)}ms`);
        char.classList.add('is-done');
      }
    } else {
      for (let k = next; k < done; k++) chars[k]!.classList.remove('is-done');
    }
    done = next;
    chars[done]?.classList.add('is-next');
    renderProgress();
    keepInView();
  }

  /** 変換中の文字は数えない。確定のたびに、余分に打った文字・抜かした文字の分を合わせてまとめて進む。 */
  function updateProgress() {
    if (phase.value !== 'typing' || !elements.typed) return;
    setDone(Math.min(locate(elements.typed.value), chars.length));
  }

  // ── 終了と結果 ──

  async function finish() {
    const elapsed = performance.now() - startedAt;
    stopTimers();
    const input = elements.typed?.value ?? '';
    if (countChars(input) === 0) {
      toSetup({ message: '1文字も確定していなかったため、結果は出さずに戻りました。' });
      return;
    }
    elapsedText.value = formatClock(elapsed, { tenths: true });
    if (elements.typed) elements.typed.readOnly = true;
    phase.value = 'judging';
    const current = attempt;
    const judgement = await judge(sampleText, input);
    if (current !== attempt || phase.value !== 'judging') return;
    batch(() => {
      result.value = { elapsed, input, judgement };
      phase.value = 'result';
    });
    // 結果では両方の文章を先頭から見比べられるようにする。
    if (elements.sample) elements.sample.scrollTop = 0;
    const differences = judgement?.differences;
    announce.value =
      `終了しました。かかった時間は${formatSpoken(elapsed)}。` +
      (differences === undefined
        ? '見本との違いを判定できませんでした。'
        : differences === 0
          ? '見本との違いはありません。'
          : `見本との違いは${differences}か所です。`);
    if (differences === 0) requestAnimationFrame(celebrate);
    focusLater(() => elements.retry);
  }

  /** 違いがなかったときに、数字のまわりへ小さな光を散らす。 */
  function celebrate() {
    const stat = elements.diffs;
    if (!motion() || !stat) return;
    const sparks = 12;
    for (let i = 0; i < sparks; i++) {
      const spark = document.createElement('span');
      spark.className = 'tg-spark';
      const angle = (i / sparks) * Math.PI * 2 + (i % 2) * 0.25;
      const distance = 52 + (i % 3) * 18;
      spark.style.setProperty('--x', `${Math.cos(angle) * distance}px`);
      spark.style.setProperty('--y', `${Math.sin(angle) * distance * 0.7}px`);
      spark.style.setProperty('--d', `${180 + (i % 4) * 50}ms`);
      spark.addEventListener('animationend', () => spark.remove());
      stat.append(spark);
    }
  }

  // ── キー操作・貼り付け ──

  function onKeyDown(event: KeyboardEvent) {
    // 変換中のキーは日本語入力に任せる。
    if (event.defaultPrevented || event.isComposing || composing.value || event.keyCode === 229)
      return;
    if (phase.value === 'countdown' && event.key === 'Escape') {
      event.preventDefault();
      toSetup();
      return;
    }
    const shortcut = phase.value === 'setup' ? startShortcut : finishShortcut;
    if (
      (phase.value === 'setup' || phase.value === 'typing') &&
      eventShortcut(event) === shortcut.value
    ) {
      event.preventDefault();
      if (event.repeat) return;
      if (phase.value === 'setup') startCountdown();
      else void finish();
      return;
    }
    // 入力欄の外をクリックした後でも、打ち始めれば入力欄に戻る。
    if (
      phase.value === 'typing' &&
      document.activeElement !== elements.typed &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !['Tab', 'Shift'].includes(event.key)
    )
      elements.typed?.focus();
  }
  // 欄の外にいても、そのまま貼り付けられるようにする。
  function onPaste(event: ClipboardEvent) {
    if (phase.value !== 'setup' || event.target === elements.source) return;
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    event.preventDefault();
    setSample(text);
  }

  async function readTextFile(file: File | undefined) {
    if (!file || !isTextFile(file)) {
      toast('見本にできるのはテキストファイル（.txt・.md など）です。', { tone: 'error' });
      return;
    }
    const current = attempt;
    const before = source.value;
    try {
      const text = await file.text();
      // 読み込んでいる間に開始した練習や、新しく入力した見本を置き換えない。
      if (current === attempt && before === source.value) setSample(text);
    } catch {
      toast(`「${file.name}」を読めませんでした。`, { tone: 'error' });
    }
  }

  async function openSample() {
    const [file] = await pickFiles({
      accept: 'text/*,.txt,.md,.markdown,.csv,.tsv,.log',
      multiple: false,
    });
    if (file) await readTextFile(file);
  }

  function View({ active: visible }: { active: boolean }) {
    active = visible;
    usePageInput(visible, 'keydown', onKeyDown, 'window');
    usePageInput(visible, 'paste', onPaste);
    useEffect(() => {
      const inputs = [elements.typed!, elements.source!];
      const start = () => (composing.value = true);
      const end = () => {
        composing.value = false;
        updateProgress();
      };
      // composition イベントには oncompositionend などの DOM プロパティがなく、
      // Preact の JSX ではイベント名の大文字・小文字が一致しない場合がある。
      // 最後の input が isComposing=true でも、確定の通知で必ず進み具合を更新する。
      for (const input of inputs) {
        input.addEventListener('compositionstart', start);
        input.addEventListener('compositionend', end);
      }
      return () => {
        for (const input of inputs) {
          input.removeEventListener('compositionstart', start);
          input.removeEventListener('compositionend', end);
        }
      };
    }, []);
    useEffect(() => {
      // カウントダウン中にほかの画面へ移ったら、開始をやめる。打っている間はそのまま時間を数える。
      if (!visible && phase.value === 'countdown') toSetup();
      if (visible && phase.value === 'setup') focusLater(() => elements.source);
      if (visible && phase.value === 'typing') focusLater(() => elements.typed);
    }, [visible]);
    const current = phase.value;
    const { done: doneCount, total } = progress.value;
    const setup = current === 'setup';
    const complete = total > 0 && doneCount === total;
    const sourceTotal = sourceCount.value;
    const perfect = result.value?.judgement?.differences === 0;
    const greeting = sourceTotal ? '準備できたよ！' : '例文でも遊べるよ！';
    const finishKey = shortcutLabel(finishShortcut.value);
    const drop = useDropZone<HTMLDivElement>({
      enabled: () => visible && phase.value === 'setup',
      label: () => 'テキストファイルを見本にする',
      onDrop: ({ files }) => void readTextFile(files.find(isTextFile)),
    });
    return (
      <ToolFrame actions={setup && visible ? <ShortcutSettings /> : undefined}>
        <div class="tg" data-state={current} data-complete={complete ? '' : undefined} ref={drop}>
          <div class="tg-board">
            <Course
              done={doneCount}
              total={total}
              message={setup ? greeting : perfect ? 'ぴったり！' : undefined}
            />
            {current === 'result' && result.value && (
              <Result
                result={result.value}
                diffsRef={(element) => {
                  elements.diffs = element;
                }}
                retryRef={(element) => {
                  elements.retry = element;
                }}
                onRetry={startCountdown}
                onNew={() => toSetup({ select: true })}
              />
            )}
            <div class="tg-fields">
              <section class="tg-pane" aria-labelledby="tg-sample-title">
                <div class="tg-pane-head">
                  <h2 id="tg-sample-title">
                    <Icon name="file-text" />
                    {setup ? '練習する文章' : '見本'}
                  </h2>
                  {!setup && (
                    <span class="tg-count">
                      <strong>{number(doneCount)}</strong> / {number(total)} 文字
                    </span>
                  )}
                  {setup && (
                    <div class="tg-tools">
                      {!sourceTotal && (
                        <Button
                          size="small"
                          icon="sparkle"
                          class="tg-example"
                          onClick={() => setSample(EXAMPLE)}
                        >
                          例文を使う
                        </Button>
                      )}
                      <Button size="small" icon="folder-open" onClick={openSample}>
                        ファイルを開く
                      </Button>
                    </div>
                  )}
                </div>
                <div
                  class="tg-source"
                  hidden={!setup}
                  ref={(element) => {
                    elements.samplePane = element;
                  }}
                >
                  <textarea
                    ref={(element) => {
                      elements.source = element;
                    }}
                    class="tb-input tg-text tb-scroll"
                    aria-labelledby="tg-sample-title"
                    placeholder="ここに文章を貼り付けてください"
                    spellcheck={false}
                    autocomplete="off"
                    // 画面を描く前に受け取った見本（ホームから渡したもの）も、欄に出す。
                    value={source.value}
                    onInput={(event) => {
                      source.value = event.currentTarget.value;
                      note.value = '';
                    }}
                    onPaste={() => requestAnimationFrame(acknowledge)}
                  />
                  <div class="tg-source-foot">
                    <span>テキストファイルをドロップできます</span>
                    <span class="tg-count">{number(sourceTotal)} 文字</span>
                  </div>
                </div>
                <div hidden={setup} class="tg-sample-wrap">
                  <Host
                    hostRef={(element) => {
                      elements.sample = element;
                    }}
                  />
                </div>
              </section>

              <section class="tg-pane" aria-labelledby="tg-input-title" hidden={setup}>
                <div class="tg-pane-head">
                  <h2 id="tg-input-title">
                    <Icon name="keyboard" />
                    {current === 'result' ? '入力した文章' : '入力'}
                  </h2>
                  {current === 'typing' && composing.value && (
                    <span class="tg-converting">変換中</span>
                  )}
                  {current !== 'result' && (
                    <span class="tg-elapsed" role="timer">
                      <Icon name="timer" label="経過時間" />
                      {elapsedText.value}
                    </span>
                  )}
                </div>
                <div class="tg-input-body">
                  <textarea
                    ref={(element) => {
                      elements.typed = element;
                    }}
                    class="tb-input tg-text tb-scroll"
                    aria-labelledby="tg-input-title"
                    aria-describedby="tg-end-hint"
                    placeholder="見本を見ながら、ここに入力"
                    spellcheck={false}
                    autocomplete="off"
                    autocapitalize="off"
                    hidden={current !== 'typing' && current !== 'judging'}
                    onInput={(event) => {
                      if (composing.value || (event as InputEvent).isComposing) return;
                      updateProgress();
                    }}
                  />
                  <div
                    class="tg-countdown"
                    tabIndex={-1}
                    hidden={current !== 'countdown'}
                    ref={(element) => {
                      elements.countdown = element;
                    }}
                  >
                    <svg class="tg-ring" viewBox="0 0 120 120" aria-hidden="true">
                      <circle class="tg-ring-track" cx="60" cy="60" r="56" />
                      <circle
                        class="tg-ring-bar"
                        cx="60"
                        cy="60"
                        r="56"
                        pathLength="1"
                        ref={(element) => {
                          elements.ring = element;
                        }}
                      />
                    </svg>
                    <span
                      class="tg-count-number"
                      role="status"
                      ref={(element) => {
                        elements.countNumber = element;
                      }}
                    >
                      {countNumber.value}
                    </span>
                  </div>
                  {current === 'judging' && <p class="tg-judging">判定しています…</p>}
                  {current === 'result' && result.value && (
                    <Diff input={result.value.input} judgement={result.value.judgement} />
                  )}
                </div>
              </section>
            </div>

            {setup && (
              <div class="tg-controls">
                <div class="tg-guide">
                  {note.value && (
                    <p class="tg-note" role="status">
                      {note.value}
                    </p>
                  )}
                  <span>
                    <Icon name="timer" />
                    開始を押すと3秒後にスタート
                  </span>
                  <span>
                    入力を確定して <kbd>{finishKey}</kbd> で終了
                  </span>
                </div>
                <Button
                  class="tg-start"
                  variant="primary"
                  size="large"
                  icon="play"
                  buttonRef={(element) => {
                    elements.start = element;
                  }}
                  disabled={sourceTotal === 0}
                  onClick={startCountdown}
                >
                  練習を開始 <kbd>{shortcutLabel(startShortcut.value)}</kbd>
                </Button>
              </div>
            )}
            {current === 'countdown' && (
              <p class="tg-hint">
                <kbd>Esc</kbd> で開始を取り消す
              </p>
            )}
            {current === 'typing' && (
              <p
                class="tg-hint tg-end-hint"
                id="tg-end-hint"
                data-composing={composing.value ? '' : undefined}
              >
                {complete && !composing.value && (
                  <span>
                    <Icon name="flag" />
                    見本の最後です
                  </span>
                )}
                入力を確定して <kbd>{finishKey}</kbd> で終了
              </p>
            )}
            {current === 'result' && !!result.value?.judgement?.differences && (
              <p class="tg-legend">
                <span>
                  <del class="tg-wrong">転</del> 打ち間違い・余分な文字
                </span>
                <span>
                  <ins class="tg-missing">天</ins> 抜けた文字・正しい文字
                </span>
              </p>
            )}
            {current === 'result' && !result.value?.judgement && (
              <p class="tg-result-note">
                違いを判定できなかったため、入力した文章をそのまま表示しています。
              </p>
            )}
          </div>
          <p class="tb-sr" role="status">
            {announce.value}
          </p>
        </div>
      </ToolFrame>
    );
  }

  return {
    View,
    status,
    async receive(_intent: string, input: Incoming) {
      if (input.kind === 'text') setSample(input.text);
      else if (input.kind === 'files' && input.files[0]) await readTextFile(input.files[0]);
    },
  };
}

function Result({
  result,
  diffsRef,
  retryRef,
  onRetry,
  onNew,
}: {
  result: PracticeResult;
  diffsRef: (element: HTMLElement | null) => void;
  retryRef: (element: HTMLButtonElement | null) => void;
  onRetry: () => void;
  onNew: () => void;
}) {
  const { elapsed, judgement } = result;
  const differences = judgement?.differences;
  const time = useRef<HTMLSpanElement>(null);
  // かかった時間を、0から数え上げるように出す。
  useEffect(() => {
    const final = formatClock(elapsed, { tenths: true });
    const element = time.current;
    if (!element) return;
    if (!motion()) {
      element.textContent = final;
      return;
    }
    const duration = Math.min(900, 360 + elapsed / 200);
    const begin = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - begin) / duration);
      const eased = 1 - (1 - t) ** 3;
      element.textContent = t < 1 ? formatClock(elapsed * eased, { tenths: true }) : final;
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [result]);
  return (
    <div class="tg-result" data-perfect={differences === 0 ? '' : undefined}>
      <Icon class="tg-result-icon" name={differences === 0 ? 'sparkle' : 'flag'} />
      <div class="tg-stat">
        <span class="tg-stat-label">かかった時間</span>
        <span class="tg-stat-value" aria-label={formatSpoken(elapsed)} ref={time} />
      </div>
      <div class="tg-stat" ref={diffsRef}>
        <span class="tg-stat-label">見本との違い</span>
        <span
          class="tg-stat-value tg-diffs"
          data-kind={differences === undefined ? 'unknown' : differences === 0 ? 'none' : 'some'}
        >
          {differences === undefined ? (
            <small>判定できず</small>
          ) : differences === 0 ? (
            'なし'
          ) : (
            <>
              {number(differences)}
              <small>か所</small>
            </>
          )}
        </span>
      </div>
      <div class="tg-actions">
        <Button variant="primary" icon="rotate-ccw" buttonRef={retryRef} onClick={onRetry}>
          もう一度
        </Button>
        <Button onClick={onNew}>別の文章を貼る</Button>
      </div>
    </div>
  );
}

function Diff({ input, judgement }: { input: string; judgement: Judgement | undefined }) {
  let mark = 0;
  return (
    <div class="tg-text tg-diff tb-scroll">
      {judgement
        ? judgement.pieces.map((piece, index) =>
            piece.kind === 'typed' ? (
              piece.text
            ) : piece.kind === 'wrong' ? (
              <del
                key={index}
                class="tg-wrong"
                title="見本と違う・余分な文字"
                style={{ '--tg-order': String(Math.min(mark++, 24)) }}
              >
                {piece.text}
              </del>
            ) : (
              <ins
                key={index}
                class="tg-missing"
                title="抜けた文字（見本）"
                style={{ '--tg-order': String(Math.min(mark++, 24)) }}
              >
                {piece.text}
              </ins>
            ),
          )
        : input}
    </div>
  );
}

export const typingGame: ToolDefinition = {
  id: 'typing-game',
  name: 'タイピングゲーム',
  description: '好きな文章を見本に日本語入力を練習',
  icon,
  intents: [
    {
      id: 'sample',
      label: 'タイピングの見本にする',
      detail: 'タイピングゲーム：この文章を見本にタイピング練習',
      icon: 'keyboard',
      accepts: (input) =>
        (input.kind === 'text' && countChars(input.text) > 0) ||
        (input.kind === 'files' && input.files.length === 1 && isTextFile(input.files[0]!)),
      mayAccept: (hint) => hint.count === 1 && hint.types.some((type) => type.startsWith('text/')),
    },
  ],
  create,
};
