// 文章比較。2つの文章を貼ると、違う箇所を色分けして示す。
// 行ごとに差分を取り、変わった行の中を文字ごとに比べ直す（compare.ts）。
// 表示用の行アライメント・行番号・変更一覧・ミニマップは rows.ts で組み立てる。貼った文章も結果も保存しない。
import { batch, computed, effect, signal } from '@preact/signals';
import { Fragment, type JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { loadDiff } from '../../engine/diff';
import { isTextFile, pickFiles } from '../../lib/files';
import { isEditable, modKey, prefersReducedMotion } from '../../lib/platform';
import { Button, IconButton, Menu, Segmented, toast } from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon } from '../../ui/icons';
import { compare, type Comparison, type Part } from './compare';
import icon from './icon.png';
import {
  buildMinimapMarks,
  buildViewModel,
  DEFAULT_CONTEXT,
  foldPlan,
  formatChangePreview,
  type ChangeItem,
  type DiffViewModel,
  type InlineLine,
  type MinimapMark,
  type SplitLine,
  type ViewBlock,
} from './rows';
import './style.css';

type Side = 'before' | 'after';
/** split：前と後を左右に並べる、inline：1つの文章に削除と追加を差し込む。 */
type Layout = 'split' | 'inline';
type ListFilter = 'all' | 'unreviewed';

const LABELS: Record<Side, string> = { before: '前の文章', after: '後の文章' };
/** 打っている間は比べず、手を止めてからこの時間（ミリ秒）で比べる。 */
const DELAY = 200;
const TEXT_ACCEPT = '.txt,.md,.markdown,.csv,.log,text/*';

/** 初めて使う人が1クリックで比較体験を確かめられる実用サンプル（業務委託契約書の抜粋）。 */
const SAMPLE_BEFORE = [
  '業務委託契約書（抜粋）',
  '',
  '第1条（目的）',
  '甲は乙に対し、別紙仕様書に定める業務を委託し、乙はこれを受託する。',
  '',
  '第2条（委託料および支払方法）',
  '1. 甲は乙に対し、本業務の対価として月額金30万円（税別）を支払う。',
  '2. 支払期日は、毎月末日締め、翌月20日払いとする。',
  '3. 振込手数料は甲の負担とする。',
  '',
  '第3条（秘密保持）',
  '甲および乙は、本契約の履行に関して知り得た相手方の機密情報を、',
  '事前の書面による承諾なく第三者に開示または漏洩してはならない。',
  '本条の義務は、本契約終了後も3年間存続するものとする。',
  '',
  '第4条（権利の帰属）',
  '本業務の遂行により生じた成果物の著作権は、',
  '委託料の全額が支払われた時点で甲に移転する。',
  '',
  '第5条（契約期間）',
  '本契約の有効期間は、締結日から6か月間とする。',
  '期間満了の1か月前までに双方から書面による申出がない場合、',
  '同一条件で自動的に更新されるものとする。',
  '',
  '第6条（協議事項）',
  '本契約に定めのない事項については、甲乙誠意をもって協議のうえ解決する。',
].join('\n');

const SAMPLE_AFTER = [
  '業務委託契約書（抜粋）',
  '',
  '第1条（目的）',
  '甲は乙に対し、別紙仕様書に定める業務を委託し、乙はこれを受託する。',
  '',
  '第2条（委託料および支払方法）',
  '1. 甲は乙に対し、本業務の対価として月額金35万円（税込）を支払う。',
  '2. 支払期日は、毎月末日締め、翌月末日払いとする。',
  '3. 振込手数料は甲の負担とする。',
  '',
  '第3条（秘密保持）',
  '甲および乙は、本契約の履行に関して知り得た相手方の機密情報を、',
  '事前の書面による承諾なく第三者に開示または漏洩してはならない。',
  '本条の義務は、本契約終了後も3年間存続するものとする。',
  '',
  '第4条（権利の帰属）',
  '本業務の遂行により生じた成果物の著作権は、',
  '委託料の全額が支払われた時点で甲に移転する。',
  '',
  '第5条（契約期間および解約）',
  '1. 本契約の有効期間は、締結日から1年間とする。',
  '2. 期間満了の1か月前までに双方から書面または電磁的方法による申出がない場合、',
  '同一条件で自動的に更新されるものとする。',
  '3. 甲または乙は、30日前までに通知することで本契約を中途解約できる。',
  '',
  '第6条（協議事項）',
  '本契約に定めのない事項については、甲乙誠意をもって協議のうえ解決する。',
].join('\n');

/** empty：両方とも空、waiting：片方だけ、loading：読み込み中、failed：読み込めない、overflow：比べきれない。 */
type Outcome =
  | { kind: 'empty' | 'waiting' | 'loading' | 'failed' | 'overflow' }
  | { kind: 'done'; comparison: Comparison; view: DiffViewModel };

const isBlankText = (text: string) => !text.trim();
/** 改行・空白を除いた文字（コードポイント）の数。 */
const countChars = (text: string) => [...text.replace(/\s/gu, '')].length;
/** 行数。空なら 0。 */
const countLines = (text: string) => (text ? text.replace(/\r\n?/gu, '\n').split('\n').length : 0);
/** コンパクトバー用の1行抜粋。 */
function snippetOf(text: string) {
  const first = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find(Boolean);
  if (!first) return '';
  return first.length > 28 ? `${first.slice(0, 27)}…` : first;
}

const CHANGE_KIND_LABEL: Record<ChangeItem['kind'], string> = {
  replace: '変更',
  add: '追加',
  remove: '削除',
};

function create() {
  const texts = { before: signal(''), after: signal('') };
  const fileNames = { before: signal(''), after: signal('') };
  const layout = signal<Layout>('split');
  const ready = signal<'loading' | 'ready' | 'failed'>('loading');
  const outcome = signal<Outcome>({ kind: 'empty' });
  /** 開いた「変わらない行」のまとまり（blocks の添字）。比べ直すと閉じる。 */
  const opened = signal<ReadonlySet<number>>(new Set());
  /** 前へ・次へ、またはクリックで選んでいる違い。 */
  const current = signal(-1);
  /** 確認済みにした違い（セッション内のみ・保存しない）。 */
  const reviewed = signal<ReadonlySet<number>>(new Set());
  /** 上部の入力欄をコンパクトなバーに畳んで結果を広く見ているか。 */
  const inputsCollapsed = signal(false);
  /** ドラッグで調整した入力欄の高さ（px）。null なら既定。 */
  const inputsHeight = signal<number | null>(null);
  /** 変更一覧サイドパネルを開いているか。 */
  const showList = signal(false);
  const listFilter = signal<ListFilter>('all');

  let active = false;
  let rootElement: HTMLDivElement | null = null;
  let resultBody: HTMLElement | null = null;
  let listBody: HTMLElement | null = null;
  let minimapViewport: HTMLDivElement | null = null;
  const fieldRefs: Record<Side, HTMLTextAreaElement | null> = { before: null, after: null };
  let hoveredChange = -1;

  loadDiff().then(
    () => (ready.value = 'ready'),
    (error: unknown) => {
      console.error(error);
      ready.value = 'failed';
    },
  );

  function setHoverHighlight(id: number) {
    if (hoveredChange === id) return;
    if (hoveredChange >= 0 && resultBody) {
      for (const el of resultBody.querySelectorAll(`[data-change="${hoveredChange}"]`))
        el.classList.remove('is-hover');
    }
    hoveredChange = id;
    if (id >= 0 && resultBody) {
      for (const el of resultBody.querySelectorAll(`[data-change="${id}"]`))
        el.classList.add('is-hover');
    }
  }

  function syncMinimapViewport() {
    if (!resultBody || !minimapViewport) return;
    const { scrollTop, scrollHeight, clientHeight } = resultBody;
    if (scrollHeight <= 0) return;
    const top = Math.min(1, Math.max(0, scrollTop / scrollHeight));
    const height = Math.min(1, Math.max(0.04, clientHeight / scrollHeight));
    minimapViewport.style.setProperty('--tc-vp-top', `${top * 100}%`);
    minimapViewport.style.setProperty('--tc-vp-height', `${height * 100}%`);
  }

  function run() {
    const before = texts.before.value;
    const after = texts.after.value;
    let next: Outcome;
    if (isBlankText(before) && isBlankText(after)) next = { kind: 'empty' };
    else if (isBlankText(before) || isBlankText(after)) next = { kind: 'waiting' };
    else if (ready.value !== 'ready') next = { kind: ready.value };
    else {
      const comparison = compare(before, after);
      next = comparison
        ? { kind: 'done', comparison, view: buildViewModel(comparison, before, after) }
        : { kind: 'overflow' };
    }
    setHoverHighlight(-1);
    batch(() => {
      outcome.value = next;
      opened.value = new Set();
      current.value = -1;
      reviewed.value = new Set();
      listFilter.value = 'all';
      if (next.kind === 'empty' || next.kind === 'waiting') inputsCollapsed.value = false;
    });
    requestAnimationFrame(syncMinimapViewport);
  }

  let timer = 0;
  effect(() => {
    void texts.before.value;
    void texts.after.value;
    void ready.value;
    clearTimeout(timer);
    timer = window.setTimeout(run, DELAY);
  });

  const status = computed(() => {
    const result = outcome.value;
    if (result.kind === 'done') {
      const { changes } = result.comparison;
      return { summary: changes ? `違い ${changes.toLocaleString()} か所` : '違いなし' };
    }
    if (result.kind === 'waiting') return { summary: 'もう一方の文章を待っています' };
    return {};
  });

  function put(text: string, side: Side, fileName?: string) {
    batch(() => {
      texts[side].value = text;
      if (fileName !== undefined) fileNames[side].value = fileName;
      else if (!text) fileNames[side].value = '';
    });
  }

  /** 空いている欄（前の文章から）に入れる。両方に入っていれば、後の文章を置き換える。 */
  function putFree(text: string, fileName?: string) {
    if (isBlankText(texts.before.value)) {
      put(text, 'before', fileName ?? '');
      return;
    }
    if (!isBlankText(texts.after.value)) toast('後の文章を置き換えました。');
    put(text, 'after', fileName ?? '');
  }

  /** テキストファイルを1つか2つ読む。2つなら、更新日時の古いほうを前の文章にする。 */
  async function readFiles(files: File[], side?: Side) {
    if (!files.length || files.length > 2 || !files.every(isTextFile)) {
      toast('比べられるのは、テキストファイル（.txt・.md など）1つか2つです。', { tone: 'error' });
      return;
    }
    const sorted = [...files].sort(
      (a, b) =>
        a.lastModified - b.lastModified || a.name.localeCompare(b.name, 'ja', { numeric: true }),
    );
    let contents: string[];
    try {
      contents = await Promise.all(sorted.map((file) => file.text()));
    } catch {
      toast(`「${sorted.map((file) => file.name).join('」「')}」を読めませんでした。`, {
        tone: 'error',
      });
      return;
    }
    if (contents.length === 2) {
      clearTimeout(timer);
      batch(() => {
        texts.before.value = contents[0]!;
        texts.after.value = contents[1]!;
        fileNames.before.value = sorted[0]!.name;
        fileNames.after.value = sorted[1]!.name;
        inputsCollapsed.value = true;
      });
      run();
    } else if (side) put(contents[0]!, side, sorted[0]!.name);
    else putFree(contents[0]!, sorted[0]!.name);
  }

  async function pickFileFor(side: Side) {
    const files = await pickFiles({ accept: TEXT_ACCEPT, multiple: false });
    if (files.length) await readFiles(files, side);
  }

  function loadSample() {
    clearTimeout(timer);
    batch(() => {
      texts.before.value = SAMPLE_BEFORE;
      texts.after.value = SAMPLE_AFTER;
      fileNames.before.value = 'サンプル（旧版）';
      fileNames.after.value = 'サンプル（新版）';
      inputsCollapsed.value = true;
    });
    run();
  }

  function swap() {
    const before = texts.before.value;
    const beforeName = fileNames.before.value;
    batch(() => {
      texts.before.value = texts.after.value;
      texts.after.value = before;
      fileNames.before.value = fileNames.after.value;
      fileNames.after.value = beforeName;
    });
  }

  function clear() {
    clearTimeout(timer);
    batch(() => {
      texts.before.value = '';
      texts.after.value = '';
      fileNames.before.value = '';
      fileNames.after.value = '';
      inputsCollapsed.value = false;
      inputsHeight.value = null;
      showList.value = false;
      listFilter.value = 'all';
      run();
    });
  }

  function focusEditor(side?: Side) {
    inputsCollapsed.value = false;
    if (!side) return;
    requestAnimationFrame(() => fieldRefs[side]?.focus());
  }

  /** 指定した違い（id）を選び、見える位置までスクロールする。 */
  function selectChange(id: number, { scroll = true } = {}) {
    const result = outcome.value;
    if (result.kind !== 'done' || id < 0 || id >= result.comparison.changes) return;
    current.value = id;
    if (!scroll) return;
    const behavior = prefersReducedMotion.matches ? 'auto' : 'smooth';
    resultBody?.querySelector(`[data-change="${id}"]`)?.scrollIntoView({
      block: 'center',
      behavior,
    });
    listBody?.querySelector(`[data-list-change="${id}"]`)?.scrollIntoView({
      block: 'nearest',
      behavior,
    });
  }

  /** 前・次の違いへ移る。 */
  function go(step: 1 | -1) {
    const result = outcome.value;
    if (result.kind !== 'done' || !result.comparison.changes) return;
    const total = result.comparison.changes;
    const next =
      current.value < 0 ? (step > 0 ? 0 : total - 1) : (current.value + step + total) % total;
    selectChange(next);
  }

  /** 違いを確認済み／未確認に切り替える。advance が真なら確認後に次の未確認へ進む。 */
  function toggleReview(id: number, { advance = false } = {}) {
    const result = outcome.value;
    if (result.kind !== 'done' || id < 0 || id >= result.comparison.changes) return;
    const next = new Set(reviewed.value);
    const marking = !next.has(id);
    if (marking) next.add(id);
    else next.delete(id);
    reviewed.value = next;

    if (!marking || !advance) return;
    const total = result.comparison.changes;
    if (next.size === total) {
      toast('すべての違いを確認済みにしました。', { tone: 'success' });
      return;
    }
    for (let offset = 1; offset < total; offset += 1) {
      const candidate = (id + offset) % total;
      if (!next.has(candidate)) {
        selectChange(candidate);
        return;
      }
    }
  }

  /** 変わらない行の折りたたみを一括で開く／閉じる。 */
  function toggleFoldAll() {
    const result = outcome.value;
    if (result.kind !== 'done') return;
    const foldables = result.view.foldableIndices;
    if (!foldables.length) return;
    const allOpen = foldables.every((idx) => opened.value.has(idx));
    opened.value = allOpen ? new Set() : new Set(foldables);
    requestAnimationFrame(syncMinimapViewport);
  }

  /** リサイズバーのドラッグ開始。 */
  function startResize(event: PointerEvent) {
    if (event.button !== 0 || !rootElement) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const rootRect = rootElement.getBoundingClientRect();
    const minHeight = 120;
    const maxHeight = Math.max(220, Math.round(rootRect.height * 0.65));
    const startY = event.clientY;
    const currentInputEl = rootElement.querySelector<HTMLElement>('.tc-inputs');
    const startHeight = currentInputEl?.getBoundingClientRect().height ?? 220;
    if (inputsCollapsed.value) inputsCollapsed.value = false;
    rootElement.setAttribute('data-resizing', '');

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.round(
        Math.min(maxHeight, Math.max(minHeight, startHeight + (moveEvent.clientY - startY))),
      );
      inputsHeight.value = next;
    };
    const onEnd = () => {
      rootElement?.removeAttribute('data-resizing');
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      requestAnimationFrame(syncMinimapViewport);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  }

  // 欄の外で貼り付けても、空いている欄に入れる。
  document.addEventListener('paste', (event) => {
    if (!active || isEditable(event.target) || document.querySelector('dialog[open]')) return;
    const text = event.clipboardData?.getData('text/plain');
    if (!text || isBlankText(text)) return;
    event.preventDefault();
    putFree(text);
  });

  // 入力欄の外でのキーボードショートカット（ブラウザーの矢印・Space スクロールとは競合させない）。
  document.addEventListener('keydown', (event) => {
    if (!active || isEditable(event.target) || document.querySelector('dialog[open]')) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const result = outcome.value;
    const key = event.key.toLowerCase();

    if (key === 'j' || key === 'n' || key === ']') {
      if (result.kind === 'done' && result.comparison.changes > 0) {
        event.preventDefault();
        go(1);
      }
    } else if (key === 'k' || key === 'p' || key === '[') {
      if (result.kind === 'done' && result.comparison.changes > 0) {
        event.preventDefault();
        go(-1);
      }
    } else if (key === 'c') {
      if (result.kind === 'done' && result.comparison.changes > 0) {
        event.preventDefault();
        if (current.value < 0) selectChange(0);
        else toggleReview(current.value, { advance: true });
      }
    } else if (key === 'v') {
      event.preventDefault();
      layout.value = layout.value === 'split' ? 'inline' : 'split';
    } else if (key === 'e') {
      if (result.kind === 'done' || result.kind === 'overflow') {
        event.preventDefault();
        inputsCollapsed.value = !inputsCollapsed.value;
      }
    } else if (key === 'l') {
      if (result.kind === 'done' && result.comparison.changes > 0) {
        event.preventDefault();
        showList.value = !showList.value;
      }
    } else if (key === 'f') {
      if (result.kind === 'done' && result.view.foldableIndices.length > 0) {
        event.preventDefault();
        toggleFoldAll();
      }
    }
  });

  function View({ active: visible }: { active: boolean }) {
    active = visible;
    useDropZone<HTMLDivElement>({
      element: () => rootElement,
      enabled: () => visible,
      label: () => 'テキストファイルを比べる',
      onDrop: ({ files }) => void readFiles(files),
    });

    const result = outcome.value;
    const done = result.kind === 'done';
    const view = done ? result.view : null;
    const changes = view?.stats.changes ?? 0;
    const hasText = !isBlankText(texts.before.value) || !isBlankText(texts.after.value);
    const isComparing = done || result.kind === 'overflow';
    const collapsed = isComparing && inputsCollapsed.value;
    const beforeChars = countChars(texts.before.value);
    const afterChars = countChars(texts.after.value);
    const charDelta = beforeChars && afterChars ? afterChars - beforeChars : 0;
    const foldableCount = view?.foldableIndices.length ?? 0;
    const allExpanded =
      foldableCount > 0 && view!.foldableIndices.every((idx) => opened.value.has(idx));
    const reviewedCount = reviewed.value.size;
    const allReviewed = changes > 0 && reviewedCount === changes;

    const minimapMarks =
      view && changes > 0 ? buildMinimapMarks(view, layout.value, opened.value) : [];

    // 結果ボディのリサイズ・折りたたみ変化でミニマップのビューポート枠を追従させる。
    useEffect(() => {
      syncMinimapViewport();
      if (!resultBody || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(syncMinimapViewport);
      observer.observe(resultBody);
      return () => observer.disconnect();
    }, [result, layout.value, opened.value, collapsed, showList.value]);

    const gridStyle: JSX.CSSProperties | undefined =
      !collapsed && inputsHeight.value !== null && isComparing
        ? ({ '--tc-inputs-height': `${inputsHeight.value}px` } as JSX.CSSProperties)
        : undefined;

    return (
      <ToolFrame
        actions={
          <>
            <Segmented
              label="表示"
              value={layout.value}
              options={[
                { value: 'split', label: '並べる', title: '前と後を左右に並べる（V）' },
                {
                  value: 'inline',
                  label: 'まとめる',
                  title: '1つの文章に削除と追加を差し込む（V）',
                },
              ]}
              onChange={(value) => (layout.value = value)}
            />
            <Button
              icon="refresh"
              disabled={!hasText}
              onClick={swap}
              title="前の文章と後の文章を入れ替える"
            >
              入れ替える
            </Button>
            <Button
              icon="trash"
              disabled={!texts.before.value && !texts.after.value}
              onClick={clear}
              title="前後の文章と比較結果をすべて消す"
            >
              すべてクリア
            </Button>
          </>
        }
      >
        <div
          class="tc"
          data-layout={layout.value}
          data-stage={isComparing ? (collapsed ? 'focused' : 'comparing') : 'input'}
          style={gridStyle}
          ref={(el) => {
            rootElement = el;
          }}
        >
          {collapsed ? (
            <CompactSourceBar
              beforeText={texts.before.value}
              afterText={texts.after.value}
              beforeName={fileNames.before.value}
              afterName={fileNames.after.value}
              beforeChars={beforeChars}
              afterChars={afterChars}
              charDelta={charDelta}
              onExpand={focusEditor}
              onSwap={swap}
            />
          ) : (
            <div class="tc-inputs">
              {(['before', 'after'] as const).map((side) => {
                const otherHasText = !isBlankText(
                  texts[side === 'before' ? 'after' : 'before'].value,
                );
                const waitingHere = isBlankText(texts[side].value) && otherHasText;
                return (
                  <Pane
                    key={side}
                    side={side}
                    text={texts[side].value}
                    fileName={fileNames[side].value}
                    charDelta={side === 'after' ? charDelta : 0}
                    waitingHere={waitingHere}
                    visible={visible}
                    fieldRef={(el) => {
                      fieldRefs[side] = el;
                    }}
                    onText={(text) => put(text, side)}
                    onFiles={(files) => void readFiles(files, side)}
                    onPickFile={() => void pickFileFor(side)}
                  />
                );
              })}
            </div>
          )}

          {isComparing && (
            <div
              class="tc-splitter"
              role="separator"
              tabIndex={0}
              aria-orientation="horizontal"
              aria-label="入力欄と結果欄の境界。ドラッグで高さ調整、ダブルクリックで開閉"
              onPointerDown={startResize}
              onDblClick={() => (inputsCollapsed.value = !inputsCollapsed.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  inputsCollapsed.value = !inputsCollapsed.value;
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (inputsCollapsed.value) inputsCollapsed.value = false;
                  const delta = event.key === 'ArrowUp' ? -32 : 32;
                  const currentEl = rootElement?.querySelector<HTMLElement>('.tc-inputs');
                  const base =
                    inputsHeight.value ?? currentEl?.getBoundingClientRect().height ?? 220;
                  inputsHeight.value = Math.max(120, Math.min(520, Math.round(base + delta)));
                }
              }}
            >
              <button
                type="button"
                class="tc-splitter-toggle"
                title={
                  collapsed ? '入力欄を開いて編集する（E）' : '入力欄を畳んで結果を広く見る（E）'
                }
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => (inputsCollapsed.value = !inputsCollapsed.value)}
              >
                <Icon name={collapsed ? 'chevron-down' : 'chevron-up'} />
                <span>{collapsed ? '文章を編集' : '結果を広く見る'}</span>
              </button>
            </div>
          )}

          <section class="tc-result" aria-labelledby="tc-result-title">
            <div class="tc-result-head">
              <div class="tc-result-title-group">
                <h2 id="tc-result-title">違い</h2>
                {done && (
                  <>
                    <span
                      class="tb-badge tc-count-badge"
                      data-tone={changes === 0 ? 'success' : allReviewed ? 'accent' : undefined}
                      role="status"
                    >
                      {changes ? `${changes.toLocaleString()} か所` : '一致'}
                    </span>
                    {changes > 0 && view && (
                      <DiffBalance
                        removed={view.stats.removedCount}
                        added={view.stats.addedCount}
                      />
                    )}
                  </>
                )}
              </div>

              {done && changes > 0 && (
                <div class="tc-result-tools">
                  {reviewedCount > 0 && (
                    <span
                      class={`tc-review-pill${allReviewed ? ' is-complete' : ''}`}
                      title="この画面で確認済みにした違いの数（保存はしません）"
                    >
                      <Icon name="check" />
                      <span>
                        {allReviewed
                          ? 'すべて確認済み'
                          : `確認 ${reviewedCount.toLocaleString()} / ${changes.toLocaleString()}`}
                      </span>
                    </span>
                  )}
                  <Button
                    size="small"
                    variant="quiet"
                    icon="list"
                    aria-pressed={showList.value}
                    onClick={() => (showList.value = !showList.value)}
                    title="違いの一覧を開閉する（L）"
                    class="tc-tool-btn"
                  >
                    <span class="tc-tool-label">一覧</span>
                  </Button>
                  {foldableCount > 0 && (
                    <Button
                      size="small"
                      variant="quiet"
                      icon={allExpanded ? 'shrink' : 'fit'}
                      onClick={toggleFoldAll}
                      title={
                        allExpanded
                          ? '変わらない行を前後3行だけ残して畳む（F）'
                          : '畳まれている変わらない行をすべて表示する（F）'
                      }
                      class="tc-tool-btn"
                    >
                      <span class="tc-tool-label">{allExpanded ? '畳む' : '全文'}</span>
                    </Button>
                  )}
                  <div class="tc-nav" role="group" aria-label="違いの移動と確認">
                    <span class="tc-position">
                      {current.value < 0
                        ? `— / ${changes.toLocaleString()}`
                        : `${(current.value + 1).toLocaleString()} / ${changes.toLocaleString()}`}
                    </span>
                    <IconButton
                      icon="chevron-up"
                      label="前の違いへ（K）"
                      size="small"
                      onClick={() => go(-1)}
                    />
                    <IconButton
                      icon="chevron-down"
                      label="次の違いへ（J）"
                      size="small"
                      onClick={() => go(1)}
                    />
                    <IconButton
                      icon="check"
                      size="small"
                      label={
                        current.value >= 0 && reviewed.value.has(current.value)
                          ? '確認済みを外す（C）'
                          : 'この違いを確認済みにする（C）'
                      }
                      aria-pressed={current.value >= 0 && reviewed.value.has(current.value)}
                      disabled={current.value < 0}
                      class="tc-check-btn"
                      onClick={() => toggleReview(current.value, { advance: true })}
                    />
                  </div>
                  <ShortcutHelp />
                </div>
              )}

              {done && changes > 0 && reviewedCount > 0 && (
                <div
                  class="tc-review-progress"
                  aria-hidden="true"
                  style={{ '--tc-progress': reviewedCount / changes } as JSX.CSSProperties}
                />
              )}
            </div>

            <div class="tc-result-workspace" data-list-open={showList.value ? '' : undefined}>
              {done && changes > 0 && showList.value && view && (
                <ChangeListPanel
                  items={view.changeItems}
                  current={current.value}
                  reviewed={reviewed.value}
                  filter={listFilter.value}
                  listRef={(el) => {
                    listBody = el;
                  }}
                  onFilter={(f) => (listFilter.value = f)}
                  onSelect={(id) => selectChange(id)}
                  onToggleReview={(id) => toggleReview(id)}
                  onResetReviews={() => (reviewed.value = new Set())}
                  onClose={() => (showList.value = false)}
                />
              )}

              <div class="tc-result-stage">
                <div
                  class="tc-result-body tb-scroll"
                  ref={(element) => {
                    resultBody = element;
                  }}
                  onScroll={syncMinimapViewport}
                  onMouseOver={(event) => {
                    const hit = (event.target as Element | null)?.closest<HTMLElement>(
                      '[data-change]',
                    );
                    setHoverHighlight(hit ? Number(hit.dataset.change) : -1);
                  }}
                  onMouseLeave={() => setHoverHighlight(-1)}
                  onClick={(event) => {
                    const hit = (event.target as Element | null)?.closest<HTMLElement>(
                      '[data-change]',
                    );
                    if (hit) selectChange(Number(hit.dataset.change), { scroll: false });
                  }}
                >
                  <ResultBody
                    outcome={result}
                    layout={layout.value}
                    opened={opened.value}
                    current={current.value}
                    reviewed={reviewed.value}
                    beforeName={fileNames.before.value}
                    afterName={fileNames.after.value}
                    onOpen={(index) => {
                      opened.value = new Set(opened.value).add(index);
                      requestAnimationFrame(syncMinimapViewport);
                    }}
                    onLoadSample={loadSample}
                  />
                </div>

                {done && changes > 0 && minimapMarks.length > 0 && (
                  <Minimap
                    marks={minimapMarks}
                    current={current.value}
                    reviewed={reviewed.value}
                    viewportRef={(el) => {
                      minimapViewport = el;
                    }}
                    onJumpRatio={(ratio) => {
                      if (!resultBody) return;
                      const target = Math.max(
                        0,
                        ratio * resultBody.scrollHeight - resultBody.clientHeight * 0.45,
                      );
                      resultBody.scrollTo({
                        top: target,
                        behavior: prefersReducedMotion.matches ? 'auto' : 'smooth',
                      });
                    }}
                    onSelectChange={(id) => selectChange(id)}
                  />
                )}
              </div>
            </div>
          </section>
        </div>
      </ToolFrame>
    );
  }

  return {
    View,
    status,
    async receive(_intent: string, input: Incoming) {
      if (input.kind === 'text') putFree(input.text);
      else if (input.kind === 'files') await readFiles(input.files);
    },
  };
}

/** 入力欄を畳んだときの上部バー。ファイル名・抜粋・文字数増減を示し、ワンクリックで編集に戻る。 */
function CompactSourceBar({
  beforeText,
  afterText,
  beforeName,
  afterName,
  beforeChars,
  afterChars,
  charDelta,
  onExpand,
  onSwap,
}: {
  beforeText: string;
  afterText: string;
  beforeName: string;
  afterName: string;
  beforeChars: number;
  afterChars: number;
  charDelta: number;
  onExpand: (side?: Side) => void;
  onSwap: () => void;
}) {
  const beforeLines = countLines(beforeText);
  const afterLines = countLines(afterText);
  return (
    <div class="tc-source-bar" role="region" aria-label="比べている文章の概要">
      <button
        type="button"
        class="tc-source-chip"
        onClick={() => onExpand('before')}
        title="前の文章を編集する（E）"
      >
        <span class="tc-side-dot is-before" aria-hidden="true" />
        <span class="tc-source-label">前</span>
        <span class="tc-source-title">{beforeName || snippetOf(beforeText)}</span>
        <span class="tc-source-meta">
          {beforeChars.toLocaleString()}字 · {beforeLines.toLocaleString()}行
        </span>
      </button>

      <IconButton
        icon="refresh"
        size="small"
        label="前の文章と後の文章を入れ替える"
        class="tc-source-swap"
        onClick={onSwap}
      />

      <button
        type="button"
        class="tc-source-chip"
        onClick={() => onExpand('after')}
        title="後の文章を編集する（E）"
      >
        <span class="tc-side-dot is-after" aria-hidden="true" />
        <span class="tc-source-label">後</span>
        <span class="tc-source-title">{afterName || snippetOf(afterText)}</span>
        <span class="tc-source-meta">
          {afterChars.toLocaleString()}字 · {afterLines.toLocaleString()}行
          {charDelta !== 0 && (
            <span class={`tc-delta ${charDelta > 0 ? 'is-plus' : 'is-minus'}`}>
              {charDelta > 0 ? `+${charDelta.toLocaleString()}` : charDelta.toLocaleString()}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

/** 削除と追加の文字数バランスを示す極細ゲージ。 */
function DiffBalance({ removed, added }: { removed: number; added: number }) {
  const total = removed + added;
  const removedPct = total ? Math.round((removed / total) * 100) : 0;
  const addedPct = total ? 100 - removedPct : 0;
  return (
    <div
      class="tc-balance"
      title={`削除 ${removed.toLocaleString()} 文字・追加 ${added.toLocaleString()} 文字`}
    >
      {removed > 0 && <span class="tc-balance-removed">-{removed.toLocaleString()}</span>}
      {added > 0 && <span class="tc-balance-added">+{added.toLocaleString()}</span>}
      {total > 0 && (
        <span class="tc-balance-bar" aria-hidden="true">
          {removed > 0 && <span class="is-removed" style={{ width: `${removedPct}%` }} />}
          {added > 0 && <span class="is-added" style={{ width: `${addedPct}%` }} />}
        </span>
      )}
    </div>
  );
}

/** キーボード操作の案内ポップオーバー。 */
function ShortcutHelp() {
  const items: [string, string][] = [
    ['J / K', '次・前の違いへ移動'],
    ['C', '選択中の違いを確認済みにする'],
    ['E', '入力欄の開閉（結果を広く見る）'],
    ['V', '並べる・まとめるを切り替え'],
    ['L', '変更一覧パネルの開閉'],
    ['F', '変わらない行をすべて展開・畳む'],
    [`${modKey}+V`, '欄外で貼り付け（空いている欄へ）'],
  ];
  return (
    <Menu
      label="キーボード操作の案内"
      icon="keyboard"
      buttonClass="tb-small"
      class="tc-shortcuts-menu"
    >
      <div class="tb-menu-label">キーボード操作（入力欄の外）</div>
      <dl class="tc-shortcuts-list">
        {items.map(([keys, desc]) => (
          <div key={keys} class="tc-shortcut-row">
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{desc}</dd>
          </div>
        ))}
      </dl>
    </Menu>
  );
}

/** 変更箇所の一覧とクイックジャンプのサイドパネル。 */
function ChangeListPanel({
  items,
  current,
  reviewed,
  filter,
  listRef,
  onFilter,
  onSelect,
  onToggleReview,
  onResetReviews,
  onClose,
}: {
  items: ChangeItem[];
  current: number;
  reviewed: ReadonlySet<number>;
  filter: ListFilter;
  listRef: (el: HTMLElement | null) => void;
  onFilter: (filter: ListFilter) => void;
  onSelect: (id: number) => void;
  onToggleReview: (id: number) => void;
  onResetReviews: () => void;
  onClose: () => void;
}) {
  const visibleItems =
    filter === 'unreviewed' ? items.filter((item) => !reviewed.has(item.id)) : items;
  const unreviewedCount = items.length - reviewed.size;

  return (
    <aside class="tc-list" aria-label="違いの一覧">
      <div class="tc-list-head">
        <div class="tc-list-tabs" role="tablist" aria-label="一覧の表示">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            class="tc-list-tab"
            onClick={() => onFilter('all')}
          >
            すべて <span class="tc-list-tab-num">{items.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'unreviewed'}
            class="tc-list-tab"
            onClick={() => onFilter('unreviewed')}
          >
            未確認 <span class="tc-list-tab-num">{unreviewedCount}</span>
          </button>
        </div>
        {reviewed.size > 0 && (
          <button
            type="button"
            class="tc-list-reset"
            onClick={onResetReviews}
            title="確認済みをすべて戻す"
          >
            戻す
          </button>
        )}
        <IconButton icon="x" size="small" label="一覧を閉じる" onClick={onClose} />
      </div>
      <div class="tc-list-body tb-scroll" ref={listRef}>
        {visibleItems.length === 0 ? (
          <p class="tc-list-empty">未確認の違いはありません。</p>
        ) : (
          <ul class="tc-list-items">
            {visibleItems.map((item) => {
              const isCurrent = item.id === current;
              const isDone = reviewed.has(item.id);
              const lineLabel =
                item.beforeLine !== null && item.afterLine !== null
                  ? item.beforeLine === item.afterLine
                    ? `${item.beforeLine}行目`
                    : `${item.beforeLine}→${item.afterLine}行目`
                  : item.beforeLine !== null
                    ? `前 ${item.beforeLine}行目`
                    : item.afterLine !== null
                      ? `後 ${item.afterLine}行目`
                      : '';
              return (
                <li
                  key={item.id}
                  data-list-change={item.id}
                  class={`tc-list-item${isCurrent ? ' is-current' : ''}${isDone ? ' is-reviewed' : ''}`}
                >
                  <button type="button" class="tc-list-jump" onClick={() => onSelect(item.id)}>
                    <span class="tc-list-meta">
                      <span class={`tc-list-kind is-${item.kind}`}>
                        {CHANGE_KIND_LABEL[item.kind]}
                      </span>
                      <span class="tc-list-index">#{item.id + 1}</span>
                      {lineLabel && <span class="tc-list-line">{lineLabel}</span>}
                    </span>
                    <span class="tc-list-preview">
                      {item.removedText && (
                        <span class="tc-list-del">{formatChangePreview(item.removedText)}</span>
                      )}
                      {item.addedText && (
                        <span class="tc-list-ins">{formatChangePreview(item.addedText)}</span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="tc-list-check"
                    aria-pressed={isDone}
                    aria-label={
                      isDone
                        ? `#${item.id + 1} の確認済みを外す`
                        : `#${item.id + 1} を確認済みにする`
                    }
                    title={isDone ? '確認済みを外す' : '確認済みにする'}
                    onClick={() => onToggleReview(item.id)}
                  >
                    <Icon name="check" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}

/** 結果の右端に置く変更オーバービュー・ミニマップ。クリック・ドラッグで全体を見渡しながら移動できる。 */
function Minimap({
  marks,
  current,
  reviewed,
  viewportRef,
  onJumpRatio,
  onSelectChange,
}: {
  marks: MinimapMark[];
  current: number;
  reviewed: ReadonlySet<number>;
  viewportRef: (el: HTMLDivElement | null) => void;
  onJumpRatio: (ratio: number) => void;
  onSelectChange: (id: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  const jumpFromPointer = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    onJumpRatio(ratio);
  };

  return (
    <div
      ref={trackRef}
      class="tc-minimap"
      aria-hidden="true"
      title="クリックまたはドラッグで移動"
      onPointerDown={(event) => {
        if ((event.target as Element).closest('.tc-minimap-mark')) return;
        const el = event.currentTarget;
        el.setPointerCapture(event.pointerId);
        jumpFromPointer(event.clientY);
        const onMove = (e: PointerEvent) => jumpFromPointer(e.clientY);
        const onEnd = () => {
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', onEnd);
          el.removeEventListener('pointercancel', onEnd);
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onEnd);
        el.addEventListener('pointercancel', onEnd);
      }}
    >
      <div class="tc-minimap-viewport" ref={viewportRef} />
      {marks.map((mark) => (
        <button
          key={mark.id}
          type="button"
          tabIndex={-1}
          class={`tc-minimap-mark is-${mark.kind}${mark.id === current ? ' is-current' : ''}${reviewed.has(mark.id) ? ' is-reviewed' : ''}`}
          style={{
            top: `${mark.top * 100}%`,
            height: `max(4px, ${mark.height * 100}%)`,
          }}
          title={`違い #${mark.id + 1}（${CHANGE_KIND_LABEL[mark.kind]}）へ移動`}
          onClick={(event) => {
            event.stopPropagation();
            onSelectChange(mark.id);
          }}
        />
      ))}
    </div>
  );
}

function Pane({
  side,
  text,
  fileName,
  charDelta,
  waitingHere,
  visible,
  fieldRef,
  onText,
  onFiles,
  onPickFile,
}: {
  side: Side;
  text: string;
  fileName: string;
  charDelta: number;
  waitingHere: boolean;
  visible: boolean;
  fieldRef: (el: HTMLTextAreaElement | null) => void;
  onText: (text: string) => void;
  onFiles: (files: File[]) => void;
  onPickFile: () => void;
}) {
  const drop = useDropZone<HTMLElement>({
    enabled: () => visible,
    label: () => `${LABELS[side]}にする`,
    onDrop: ({ files }) => onFiles(files),
  });
  const id = `tc-${side}-title`;
  const chars = countChars(text);
  const lines = countLines(text);
  return (
    <section
      class={`tc-pane${waitingHere ? ' is-waiting' : ''}`}
      data-side={side}
      aria-labelledby={id}
      ref={drop}
    >
      <div class="tc-pane-head">
        <span class={`tc-side-dot is-${side}`} aria-hidden="true" />
        <h2 id={id}>{LABELS[side]}</h2>
        {fileName && (
          <span class="tc-file-chip" title={fileName}>
            <Icon name="file-text" />
            <span>{fileName}</span>
          </span>
        )}
        <span class="tc-count">
          {chars > 0 && (
            <>
              {chars.toLocaleString()}文字 · {lines.toLocaleString()}行
              {charDelta !== 0 && (
                <span class={`tc-delta ${charDelta > 0 ? 'is-plus' : 'is-minus'}`}>
                  {charDelta > 0 ? `+${charDelta.toLocaleString()}` : charDelta.toLocaleString()}
                </span>
              )}
            </>
          )}
        </span>
        <div class="tc-pane-actions">
          <IconButton
            icon="file-text"
            size="small"
            label={`${LABELS[side]}にファイルを開く`}
            onClick={onPickFile}
          />
          {text && (
            <IconButton
              icon="x"
              size="small"
              label={`${LABELS[side]}を消す`}
              onClick={() => onText('')}
            />
          )}
        </div>
      </div>
      <textarea
        ref={fieldRef}
        class="tb-input tc-field"
        aria-labelledby={id}
        placeholder={
          side === 'before'
            ? '元の文章を貼り付け、またはファイルをドロップ（旧版・書き換え前など）'
            : waitingHere
              ? 'もう一方の文章を貼り付けると、すぐ違いを表示します'
              : '比べる文章を貼り付け、またはファイルをドロップ（新版・書き換え後など）'
        }
        spellcheck={false}
        autocomplete="off"
        value={text}
        onInput={(event) => onText((event.target as HTMLTextAreaElement).value)}
      />
    </section>
  );
}

function ResultBody({
  outcome,
  layout,
  opened,
  current,
  reviewed,
  beforeName,
  afterName,
  onOpen,
  onLoadSample,
}: {
  outcome: Outcome;
  layout: Layout;
  opened: ReadonlySet<number>;
  current: number;
  reviewed: ReadonlySet<number>;
  beforeName: string;
  afterName: string;
  onOpen: (index: number) => void;
  onLoadSample: () => void;
}) {
  if (outcome.kind !== 'done') return <Message kind={outcome.kind} onLoadSample={onLoadSample} />;
  const { view } = outcome;
  if (!view.stats.changes) {
    return (
      <div class="tc-equal">
        <div class="tc-equal-mark" aria-hidden="true">
          <Icon name="check" />
        </div>
        <h3>2つの文章は同じです</h3>
        <p class="tc-equal-detail">
          {view.stats.beforeLines.toLocaleString()} 行すべてが一致しています。
          {view.eolOnlyDiff && '（改行コードの違いは除いています）'}
        </p>
      </div>
    );
  }
  const split = layout === 'split';
  return (
    <>
      {view.rough && (
        <p class="tc-note">変更が大きい箇所は行単位の差し替えとして表示しています。</p>
      )}
      {split && (
        <div class="tc-columns-head" aria-hidden="true">
          <div class="tc-col-head is-before">
            <span class="tc-side-dot is-before" />
            <span class="tc-col-label">前の文章</span>
            {beforeName && <span class="tc-col-file">{beforeName}</span>}
            <span class="tc-legend-chip is-removed">削除</span>
          </div>
          <div class="tc-col-head is-after">
            <span class="tc-side-dot is-after" />
            <span class="tc-col-label">後の文章</span>
            {afterName && <span class="tc-col-file">{afterName}</span>}
            <span class="tc-legend-chip is-added">追加</span>
          </div>
        </div>
      )}
      {!split && (
        <div class="tc-columns-head is-inline" aria-hidden="true">
          <div class="tc-col-head">
            <span class="tc-col-label">前 → 後のまとめ表示</span>
            <span class="tc-inline-legend">
              <span class="tc-legend-chip is-removed">削除</span>
              <span class="tc-legend-chip is-added">追加</span>
            </span>
          </div>
        </div>
      )}
      <div class="tc-rows">
        {view.blocks.map((block, index) =>
          block.kind === 'same' ? (
            <SameBlock
              key={block.index}
              block={block}
              split={split}
              first={index === 0}
              last={index === view.blocks.length - 1}
              open={opened.has(block.index)}
              onOpen={() => onOpen(block.index)}
            />
          ) : (
            <ChangeBlock
              key={block.index}
              block={block}
              split={split}
              current={current}
              reviewed={reviewed}
            />
          ),
        )}
      </div>
    </>
  );
}

function Message({
  kind,
  onLoadSample,
}: {
  kind: Exclude<Outcome['kind'], 'done'>;
  onLoadSample: () => void;
}) {
  switch (kind) {
    case 'empty':
      return (
        <div class="tc-guide">
          <div class="tc-guide-text">
            <strong>2つの文章の違いを、色分けでひと目に</strong>
            <span>上の欄へ貼り付けるか、テキストファイル（.txt・.md など）をドロップ。</span>
          </div>
          <Button variant="secondary" size="small" icon="sparkle" onClick={onLoadSample}>
            サンプルで試す
          </Button>
        </div>
      );
    case 'waiting':
      return (
        <div class="tc-guide is-waiting">
          <div class="tc-guide-text">
            <strong>もう一方にも文章を入れると、すぐ違いを表示します</strong>
            <span>欄の外で {modKey}+V で貼り付けても、空の欄に入ります。</span>
          </div>
        </div>
      );
    case 'loading':
      return <p class="tc-message">準備しています…</p>;
    case 'failed':
      return (
        <p class="tc-message">
          比べる処理を読み込めませんでした。ページを読み込み直してから、もう一度お試しください。
        </p>
      );
    case 'overflow':
      return (
        <p class="tc-message">
          違いが大きすぎて比較できませんでした。範囲を短くしてお試しください。
        </p>
      );
  }
}

/** 変わらない行のまとまり。長いときは違いの前後だけを出して畳む。 */
function SameBlock({
  block,
  split,
  first,
  last,
  open,
  onOpen,
}: {
  block: Extract<ViewBlock, { kind: 'same' }>;
  split: boolean;
  first: boolean;
  last: boolean;
  open: boolean;
  onOpen: () => void;
}) {
  const { lines, beforeStart, afterStart } = block;
  const plan = foldPlan(lines.length, { first, last, open, context: DEFAULT_CONTEXT });

  const renderSlice = (start: number, end: number) => {
    const rows = [];
    for (let i = start; i < end; i += 1) {
      const text = lines[i]!;
      const bNum = beforeStart + i;
      const aNum = afterStart + i;
      rows.push(
        split ? (
          <div class="tc-row tc-same-row" key={i}>
            <div class="tc-cell">
              <span class="tc-ln" aria-hidden="true">
                {bNum}
              </span>
              <span class="tc-code">{text || '\u200b'}</span>
            </div>
            <div class="tc-cell" aria-hidden="true">
              <span class="tc-ln">{aNum}</span>
              <span class="tc-code">{text || '\u200b'}</span>
            </div>
          </div>
        ) : (
          <div class="tc-row tc-same-row" key={i}>
            <div class="tc-cell is-inline">
              <span class="tc-ln" aria-hidden="true">
                {bNum}
              </span>
              <span class="tc-ln" aria-hidden="true">
                {aNum}
              </span>
              <span class="tc-code">{text || '\u200b'}</span>
            </div>
          </div>
        ),
      );
    }
    return rows;
  };

  if (plan.hidden === 0) return <>{renderSlice(0, lines.length)}</>;

  const foldStart = beforeStart + plan.head;
  const foldEnd = beforeStart + plan.head + plan.hidden - 1;
  return (
    <>
      {plan.head > 0 && renderSlice(0, plan.head)}
      <div class="tc-fold">
        <button type="button" class="tb-button tc-fold-button" onClick={onOpen}>
          <span class="tc-fold-range">
            {foldStart}–{foldEnd}行目
          </span>
          <span>変わらない {plan.hidden.toLocaleString()} 行を表示</span>
        </button>
      </div>
      {plan.tail > 0 && renderSlice(lines.length - plan.tail, lines.length)}
    </>
  );
}

/** 変わった行のまとまり。左右揃えまたはインライン行で描画する。 */
function ChangeBlock({
  block,
  split,
  current,
  reviewed,
}: {
  block: Extract<ViewBlock, { kind: 'change' }>;
  split: boolean;
  current: number;
  reviewed: ReadonlySet<number>;
}) {
  const isAllReviewed =
    block.changeIds.length > 0 && block.changeIds.every((id) => reviewed.has(id));
  const hasCurrent = current >= 0 && block.changeIds.includes(current);

  if (split) {
    return (
      <div
        class={`tc-change-group${hasCurrent ? ' has-current' : ''}${isAllReviewed ? ' is-reviewed' : ''}`}
      >
        {block.splitLines.map((row, idx) => (
          <SplitRow key={idx} row={row} current={current} reviewed={reviewed} />
        ))}
      </div>
    );
  }
  return (
    <div
      class={`tc-change-group${hasCurrent ? ' has-current' : ''}${isAllReviewed ? ' is-reviewed' : ''}`}
    >
      {block.inlineLines.map((row, idx) => (
        <InlineRow key={idx} row={row} current={current} reviewed={reviewed} />
      ))}
    </div>
  );
}

function SplitRow({
  row,
  current,
  reviewed,
}: {
  row: SplitLine;
  current: number;
  reviewed: ReadonlySet<number>;
}) {
  const isRowCurrent = current >= 0 && row.changeIds.includes(current);
  const isRowReviewed = row.changeIds.length > 0 && row.changeIds.every((id) => reviewed.has(id));
  return (
    <div
      class={`tc-row tc-change${isRowCurrent ? ' is-current-row' : ''}${isRowReviewed ? ' is-reviewed-row' : ''}`}
    >
      <div class={`tc-cell is-${row.beforeTone}`}>
        <span class="tc-ln" aria-hidden="true">
          {row.beforeNumber ?? ''}
        </span>
        <span class="tc-code">
          {row.beforeParts === null
            ? '\u200b'
            : row.beforeParts.length === 0
              ? '\u200b'
              : row.beforeParts.map((part, i) => (
                  <PartView key={i} part={part} current={current} reviewed={reviewed} />
                ))}
        </span>
      </div>
      <div class={`tc-cell is-${row.afterTone}`}>
        <span class="tc-ln" aria-hidden="true">
          {row.afterNumber ?? ''}
        </span>
        <span class="tc-code">
          {row.afterParts === null
            ? '\u200b'
            : row.afterParts.length === 0
              ? '\u200b'
              : row.afterParts.map((part, i) => (
                  <PartView key={i} part={part} current={current} reviewed={reviewed} />
                ))}
        </span>
      </div>
    </div>
  );
}

function InlineRow({
  row,
  current,
  reviewed,
}: {
  row: InlineLine;
  current: number;
  reviewed: ReadonlySet<number>;
}) {
  const isRowCurrent = current >= 0 && row.changeIds.includes(current);
  const isRowReviewed = row.changeIds.length > 0 && row.changeIds.every((id) => reviewed.has(id));
  return (
    <div
      class={`tc-row tc-change${isRowCurrent ? ' is-current-row' : ''}${isRowReviewed ? ' is-reviewed-row' : ''}`}
    >
      <div class={`tc-cell is-inline is-${row.tone}`}>
        <span class="tc-ln" aria-hidden="true">
          {row.beforeNumber ?? ''}
        </span>
        <span class="tc-ln" aria-hidden="true">
          {row.afterNumber ?? ''}
        </span>
        <span class="tc-code">
          {row.parts.length === 0
            ? '\u200b'
            : row.parts.map((part, i) => (
                <PartView key={i} part={part} current={current} reviewed={reviewed} />
              ))}
        </span>
      </div>
    </div>
  );
}

/** 変更部分の中の半角空白・全角空白・タブ・改行を、コピーを汚さずに可視化して描く。 */
const WHITESPACE_RE = /( |\u3000|\t|\n)/gu;

function PartView({
  part,
  current,
  reviewed,
}: {
  part: Part;
  current: number;
  reviewed: ReadonlySet<number>;
}) {
  if (part.kind === 'same') return <>{part.text}</>;
  const removed = part.kind === 'removed';
  const Tag = removed ? 'del' : 'ins';
  const isCurrent = part.change === current;
  const isReviewed = part.change !== undefined && reviewed.has(part.change);
  const segments = part.text.split(WHITESPACE_RE);

  return (
    <Tag
      class={`${removed ? 'tc-removed' : 'tc-added'}${isCurrent ? ' is-current' : ''}${isReviewed ? ' is-reviewed' : ''}`}
      data-change={part.change}
    >
      {segments.map((seg, index) => {
        if (!seg) return null;
        if (seg === '\n') {
          return (
            <span key={index} class="tc-break" aria-hidden="true" title="改行">
              ↵
            </span>
          );
        }
        if (seg === ' ') {
          return (
            <span key={index} class="tc-ws is-space" data-mark="·" title="半角スペース">
              {' '}
            </span>
          );
        }
        if (seg === '\u3000') {
          return (
            <span key={index} class="tc-ws is-full" data-mark="□" title="全角スペース">
              {'\u3000'}
            </span>
          );
        }
        if (seg === '\t') {
          return (
            <span key={index} class="tc-ws is-tab" data-mark="→" title="タブ">
              {'\t'}
            </span>
          );
        }
        return <Fragment key={index}>{seg}</Fragment>;
      })}
    </Tag>
  );
}

export const textCompare: ToolDefinition = {
  id: 'text-compare',
  name: '文章比較',
  description: '2つの文章を並べて、違いを色分けでひと目に',
  icon,
  intents: [
    {
      id: 'compare',
      label: '別の文章と比べる',
      detail: '文章比較：もう1つの文章と並べて違いを見る',
      icon: 'files',
      accepts: (input) =>
        (input.kind === 'text' && !isBlankText(input.text)) ||
        (input.kind === 'files' &&
          input.files.length >= 1 &&
          input.files.length <= 2 &&
          input.files.every(isTextFile)),
      mayAccept: (hint) =>
        hint.count >= 1 && hint.count <= 2 && hint.types.some((type) => type.startsWith('text/')),
    },
  ],
  create,
};
