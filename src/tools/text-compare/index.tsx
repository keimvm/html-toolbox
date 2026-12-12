// 文章比較。2つの文章を貼ると、違う箇所を色分けして示す。
// 行ごとに差分を取り、変わった行の中を文字ごとに比べ直す（compare.ts）。
// 表示用の行アライメント・行番号・変更一覧・ミニマップは rows.ts で組み立てる。貼った文章も結果も保存しない。
import { batch, computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { Fragment, type JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { loadDiff } from '../../engine/diff';
import { isTextFile, pickFiles } from '../../lib/files';
import { isEditable, modKey, prefersReducedMotion } from '../../lib/platform';
import { Button, IconButton, Menu, Segmented, toast } from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { compare, splitLines, type Comparison, type Part } from './compare';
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

type ChangeState = {
  current: ReadonlySignal<boolean>;
  reviewed: ReadonlySignal<boolean>;
};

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

function sourceInfo(text: string, fileName: string) {
  return {
    text,
    fileName,
    title:
      fileName ||
      text
        .trim()
        .split(/[\r\n]/u, 1)[0]
        ?.slice(0, 80),
    chars: countChars(text),
    lines: splitLines(text).length,
  };
}
type SourceInfo = ReturnType<typeof sourceInfo>;
const SIDES = ['before', 'after'] as const;

const CHANGE_KIND_LABEL: Record<ChangeItem['kind'], string> = {
  replace: '変更',
  add: '追加',
  remove: '削除',
};

function create() {
  const texts = { before: signal(''), after: signal('') };
  const fileNames = { before: signal(''), after: signal('') };
  const sources = {
    before: computed(() => sourceInfo(texts.before.value, fileNames.before.value)),
    after: computed(() => sourceInfo(texts.after.value, fileNames.after.value)),
  };
  const layout = signal<Layout>('split');
  const ready = signal<'loading' | 'ready' | 'failed'>('loading');
  const outcome = signal<Outcome>({ kind: 'empty' });
  /** 開いた「変わらない行」のまとまり（blocks の添字）。比べ直すと閉じる。 */
  const opened = signal<ReadonlySet<number>>(new Set());
  /** 前へ・次へ、またはクリックで選んでいる違い。 */
  const current = signal(-1);
  /** 確認済みにした違い（セッション内のみ・保存しない）。 */
  const reviewed = signal<ReadonlySet<number>>(new Set());
  // 本文・一覧・ミニマップで同じ違いを参照し、選択や確認が変わった箇所だけを更新する。
  const states = computed(() => {
    const result = outcome.value;
    const count = result.kind === 'done' ? result.comparison.changes : 0;
    return Array.from({ length: count }, (_, id) => ({
      current: signal(false),
      reviewed: computed(() => reviewed.value.has(id)),
    }));
  });
  // 移動前と移動先の2か所だけに通知する。再比較でも前の選択を解除する。
  effect(() => {
    const selected = states.value[current.value];
    if (!selected) return;
    selected.current.value = true;
    return () => {
      selected.current.value = false;
    };
  });
  /** 上部の入力欄をコンパクトなバーに畳んで結果を広く見ているか。 */
  const inputsCollapsed = signal(false);
  /** ドラッグで調整した入力欄の高さ（px）。null なら既定。 */
  const inputsHeight = signal<number | null>(null);
  /** 変更一覧サイドパネルを開いているか。 */
  const showList = signal(false);
  const listFilter = signal<ListFilter>('all');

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
    const fits = resultBody.scrollHeight <= resultBody.clientHeight;
    minimapViewport.parentElement?.toggleAttribute('hidden', fits);
    if (fits) return;
    // ミニマップを出すと本文の折り返しが変わるため、表示後の高さを使う。
    const { scrollTop, scrollHeight, clientHeight } = resultBody;
    const height = Math.min(1, Math.max(0.04, clientHeight / scrollHeight));
    const top = Math.min(1 - height, Math.max(0, scrollTop / scrollHeight));
    minimapViewport.style.setProperty('--tc-vp-top', `${top * 100}%`);
    minimapViewport.style.setProperty('--tc-vp-height', `${height * 100}%`);
  }

  function run() {
    // サンプルと2ファイルは即時比較する。入力の変更で予約された再比較を残さない。
    clearTimeout(timer);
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
      if (next.kind !== 'done' || !next.comparison.changes) showList.value = false;
      if (next.kind === 'empty' || next.kind === 'waiting') inputsCollapsed.value = false;
    });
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

  function focusEditor(side: Side) {
    const opening = inputsCollapsed.value;
    inputsCollapsed.value = false;
    requestAnimationFrame(() => {
      const field = fieldRefs[side];
      if (!field) return;
      // 末尾が改行のファイルでも、開いた直後に空の最終行だけが見えるのを防ぐ。
      if (opening) field.setSelectionRange(0, 0);
      field.focus();
    });
  }

  /** 指定した違い（id）を選び、見える位置までスクロールする。 */
  function selectChange(id: number, { scroll = true } = {}) {
    const result = outcome.value;
    if (result.kind !== 'done' || id < 0 || id >= result.comparison.changes) return;
    current.value = id;
    const behavior = prefersReducedMotion.matches ? 'auto' : 'smooth';
    if (scroll) {
      resultBody?.querySelector(`[data-change="${id}"]`)?.scrollIntoView({
        block: 'center',
        behavior,
      });
    }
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
    if (next.size === total) return;
    for (let offset = 1; offset < total; offset += 1) {
      const candidate = (id + offset) % total;
      if (!next.has(candidate)) {
        selectChange(candidate);
        return;
      }
    }
  }

  function reviewCurrent() {
    if (current.value < 0) selectChange(0);
    else toggleReview(current.value, { advance: true });
  }

  /** 変わらない行の折りたたみを一括で開く／閉じる。 */
  function toggleFoldAll() {
    const result = outcome.value;
    if (result.kind !== 'done') return;
    const foldables = result.view.foldableIndices;
    if (!foldables.length) return;
    const allOpen = foldables.every((idx) => opened.value.has(idx));
    opened.value = allOpen ? new Set() : new Set(foldables);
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

  // 表示切り替えのラジオボタンにフォーカスがあっても、本文の入力中とは扱わない。
  function isWriting(target: EventTarget | null) {
    return isEditable(target) && !(target instanceof HTMLInputElement && target.type === 'radio');
  }

  // 欄の外で貼り付けても、空いている欄に入れる。
  function onPaste(event: ClipboardEvent) {
    if (isWriting(event.target)) return;
    const text = event.clipboardData?.getData('text/plain');
    if (!text || isBlankText(text)) return;
    event.preventDefault();
    putFree(text);
  }

  // 入力欄の外でのキーボードショートカット（ブラウザーの矢印・Space スクロールとは競合させない）。
  function onKeyDown(event: KeyboardEvent) {
    if (isWriting(event.target) || event.isComposing) return;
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
        reviewCurrent();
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
  }

  // 文章を入力している間は、前回の比較結果とミニマップをそのまま表示する。
  function Rows() {
    return (
      <ResultBody
        outcome={outcome.value}
        layout={layout.value}
        opened={opened.value}
        states={states.value}
        onOpen={(index) => {
          opened.value = new Set(opened.value).add(index);
        }}
      />
    );
  }

  function Overview() {
    const result = outcome.value;
    if (result.kind !== 'done') return null;
    const marks = buildMinimapMarks(result.view, layout.value, opened.value);
    if (!marks.length) return null;
    return (
      <Minimap
        marks={marks}
        states={states.value}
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
    );
  }

  function View({ active }: { active: boolean }) {
    usePageInput(active, 'keydown', onKeyDown);
    usePageInput(active, 'paste', onPaste);
    useDropZone<HTMLDivElement>({
      element: () => rootElement,
      enabled: () => active,
      label: () => 'テキストファイルを比べる',
      onDrop: ({ files }) => void readFiles(files),
    });

    const result = outcome.value;
    const done = result.kind === 'done';
    const view = done ? result.view : null;
    const changes = view?.stats.changes ?? 0;
    const before = sources.before.value;
    const after = sources.after.value;
    const hasInput = !!(before.text || after.text || before.fileName || after.fileName);
    const waitingFor = !before.chars ? 'before' : !after.chars ? 'after' : null;
    const isComparing = done || result.kind === 'overflow';
    const collapsed = isComparing && inputsCollapsed.value;
    const charDelta = waitingFor ? 0 : after.chars - before.chars;
    const foldableCount = view?.foldableIndices.length ?? 0;
    const allExpanded =
      foldableCount > 0 && view!.foldableIndices.every((idx) => opened.value.has(idx));

    useLayoutEffect(() => {
      if (resultBody) resultBody.scrollTop = 0;
      if (listBody) listBody.scrollTop = 0;
    }, [result]);

    // 列幅や行の折り返しが変わっても、選択中の違いを見失わないようにする。
    useLayoutEffect(() => {
      if (!active || !resultBody) return;
      if (listBody) resultBody.closest('.tc-result')?.scrollIntoView({ block: 'nearest' });
      const id = current.peek();
      if (id < 0) return;
      resultBody.querySelector(`[data-change="${id}"]`)?.scrollIntoView({ block: 'nearest' });
      listBody?.querySelector(`[data-list-change="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [active, layout.value, collapsed, showList.value, allExpanded]);

    useLayoutEffect(() => {
      syncMinimapViewport();
      // 本文幅はミニマップの開閉でも変わる。両方を含む枠を監視して再通知を防ぐ。
      const stage = resultBody?.closest('.tc-result-stage');
      if (!stage || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(syncMinimapViewport);
      observer.observe(stage);
      return () => observer.disconnect();
    }, [result, layout.value, opened.value, collapsed, showList.value]);

    const gridStyle: JSX.CSSProperties | undefined =
      !collapsed && inputsHeight.value !== null && isComparing
        ? ({ '--tc-inputs-height': `${inputsHeight.value}px` } as JSX.CSSProperties)
        : undefined;

    return (
      <ToolFrame
        class="tc-frame"
        actions={
          <>
            <Button
              icon="refresh"
              variant="quiet"
              disabled={!hasInput}
              onClick={swap}
              title="前の文章と後の文章を入れ替える"
              aria-label="入れ替える"
            >
              <span>入れ替える</span>
            </Button>
            <Button
              icon="trash"
              variant="quiet"
              disabled={!hasInput}
              onClick={clear}
              title="前後の文章と比較結果をすべて消す"
              aria-label="すべてクリア"
            >
              <span>すべてクリア</span>
            </Button>
            <ShortcutHelp />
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
          {!isComparing && (
            <div class="tc-intro">
              <h2>2つの文章を比べる</h2>
              <span>
                <Icon name="shield" />
                このPC内で処理し、文章は保存しません
              </span>
            </div>
          )}
          {!collapsed && (
            <div class="tc-inputs">
              {SIDES.map((side) => (
                <Pane
                  key={side}
                  side={side}
                  source={sources[side].value}
                  charDelta={side === 'after' ? charDelta : 0}
                  waitingHere={waitingFor === side && !!(before.chars || after.chars)}
                  visible={active}
                  fieldRef={(el) => {
                    fieldRefs[side] = el;
                  }}
                  onText={(text) => put(text, side)}
                  onFiles={(files) => void readFiles(files, side)}
                  onPickFile={() => void pickFileFor(side)}
                />
              ))}
            </div>
          )}
          {!isComparing && (
            <StartGuide
              kind={result.kind}
              empty={!hasInput}
              waitingFor={waitingFor}
              onLoadSample={loadSample}
              onFocus={focusEditor}
            />
          )}
          {isComparing && !collapsed && (
            <div
              class="tc-splitter"
              role="separator"
              tabIndex={0}
              aria-orientation="horizontal"
              aria-label="入力欄の高さを調整。ダブルクリックで入力欄を畳む"
              onPointerDown={startResize}
              onDblClick={() => (inputsCollapsed.value = true)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  inputsCollapsed.value = true;
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  const delta = event.key === 'ArrowUp' ? -32 : 32;
                  const base = rootElement?.querySelector('.tc-inputs')?.clientHeight ?? 220;
                  inputsHeight.value = Math.max(120, base + delta);
                }
              }}
            />
          )}
          {isComparing && (
            <section class="tc-result" aria-labelledby="tc-result-title">
              <div class="tc-result-head">
                <div class="tc-result-title-group" role="status">
                  <h2 id="tc-result-title">{changes ? '違い' : '比較結果'}</h2>
                  {view && (
                    <span class="tc-count-badge">
                      {changes ? `${changes.toLocaleString()} か所` : '一致'}
                    </span>
                  )}
                  {view && changes > 0 && (
                    <DiffBalance removed={view.stats.removedCount} added={view.stats.addedCount} />
                  )}
                </div>
                {changes > 0 && (
                  <div class="tc-result-tools">
                    <Button
                      size="small"
                      variant="quiet"
                      icon="list"
                      aria-pressed={showList.value}
                      onClick={() => (showList.value = !showList.value)}
                      title="違いの一覧を開閉する（L）"
                    >
                      一覧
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
                      >
                        {allExpanded ? '畳む' : '全文'}
                      </Button>
                    )}
                    <Segmented
                      label="表示"
                      value={layout.value}
                      options={[
                        {
                          value: 'split',
                          label: (
                            <>
                              <Icon name="columns" />
                              並べる
                            </>
                          ),
                          title: '前と後を並べる（V）',
                        },
                        {
                          value: 'inline',
                          label: (
                            <>
                              <Icon name="align-left" />
                              まとめる
                            </>
                          ),
                          title: '1つの文章に削除と追加を差し込む（V）',
                        },
                      ]}
                      onChange={(value) => (layout.value = value)}
                    />
                  </div>
                )}
                <Button
                  size="small"
                  class="tc-expand"
                  icon={collapsed ? 'pencil' : 'fit'}
                  title={
                    collapsed ? '入力欄を開いて編集する（E）' : '入力欄を畳んで結果を広く見る（E）'
                  }
                  onClick={() => (inputsCollapsed.value = !collapsed)}
                >
                  {collapsed ? '文章を編集' : '結果を広く見る'}
                </Button>
              </div>
              <div class="tc-result-workspace" data-list-open={showList.value ? '' : undefined}>
                {done && changes > 0 && showList.value && view && (
                  <ChangeListPanel
                    items={view.changeItems}
                    states={states.value}
                    reviewed={reviewed}
                    filter={listFilter.value}
                    listRef={(el) => {
                      listBody = el;
                    }}
                    onFilter={(f) => (listFilter.value = f)}
                    onSelect={selectChange}
                    onToggleReview={toggleReview}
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
                    {(collapsed || changes > 0) && (
                      <SourceHead
                        before={before}
                        after={after}
                        charDelta={charDelta}
                        showLegend={changes > 0}
                        collapsed={collapsed}
                        onEdit={focusEditor}
                      />
                    )}
                    <Rows />
                  </div>

                  {changes > 0 && <Overview />}
                </div>
              </div>
              {changes > 0 && view && (
                <ReviewBar
                  items={view.changeItems}
                  current={current}
                  reviewed={reviewed}
                  onGo={go}
                  onReview={reviewCurrent}
                />
              )}
            </section>
          )}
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

/** 入力中は文章の見本と実際の比較結果を混在させない。 */
function StartGuide({
  kind,
  empty,
  waitingFor,
  onLoadSample,
  onFocus,
}: {
  kind: Outcome['kind'];
  empty: boolean;
  waitingFor: Side | null;
  onLoadSample: () => void;
  onFocus: (side: Side) => void;
}) {
  if (empty) {
    return (
      <div class="tc-example">
        <div>
          <strong>比較結果の例</strong>
          <p>
            支払期日は翌月<del class="tc-removed">20</del>
            <ins class="tc-added">末</ins>日です。
          </p>
        </div>
        <Button variant="primary" onClick={onLoadSample}>
          サンプルで試す <Icon name="arrow-right" />
        </Button>
      </div>
    );
  }
  if (waitingFor) {
    return (
      <div class="tc-guide">
        <p role="status">「{LABELS[waitingFor]}」を入力すると、自動で比較します。</p>
        <Button size="small" onClick={() => onFocus(waitingFor)}>
          {LABELS[waitingFor]}を入力
          <Icon name="pencil" />
        </Button>
      </div>
    );
  }
  return (
    <p class="tc-guide" role="status">
      {kind === 'failed'
        ? '比較の準備ができませんでした。ページを読み込み直してから、もう一度お試しください。'
        : '比較しています…'}
    </p>
  );
}

function SourceCount({ source, delta }: { source: SourceInfo; delta: number }) {
  return (
    <span class="tc-count" title="空白と改行を除いた文字数・行数">
      {source.chars.toLocaleString()} 文字
      <span>{source.lines.toLocaleString()} 行</span>
      {delta !== 0 && (
        <b class={delta > 0 ? 'tc-plus' : 'tc-minus'}>
          {delta > 0 ? '+' : ''}
          {delta.toLocaleString()}
        </b>
      )}
    </span>
  );
}

/** 入力欄を畳んだときは、固定の列見出しから直接その文章を開ける。 */
function SourceHead({
  before,
  after,
  charDelta,
  showLegend,
  collapsed,
  onEdit,
}: {
  before: SourceInfo;
  after: SourceInfo;
  charDelta: number;
  showLegend: boolean;
  collapsed: boolean;
  onEdit: (side: Side) => void;
}) {
  return (
    <div class={`tc-columns-head${collapsed ? ' tc-source-bar' : ''}`}>
      {SIDES.map((side) => {
        const source = side === 'before' ? before : after;
        const name = collapsed ? source.title : source.fileName;
        const content = (
          <>
            {showLegend && (
              <span class="tc-legend">
                <Icon name={side === 'before' ? 'minus' : 'plus'} />
                {side === 'before' ? '削除' : '追加'}
              </span>
            )}
            <span class="tc-col-label">{LABELS[side]}</span>
            {name && <span class="tc-source-title">{name}</span>}
            {collapsed && <SourceCount source={source} delta={side === 'after' ? charDelta : 0} />}
          </>
        );
        return collapsed ? (
          <button
            key={side}
            type="button"
            class="tc-col-head"
            data-side={side}
            onClick={() => onEdit(side)}
            aria-label={`${LABELS[side]}を編集（${name}）`}
            title={`${LABELS[side]}を編集（${name}）`}
          >
            {content}
          </button>
        ) : (
          <div key={side} class="tc-col-head" data-side={side}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function ChangePreview({ item }: { item: ChangeItem }) {
  return (
    <span class="tc-preview">
      {item.removedText && <del>{formatChangePreview(item.removedText)}</del>}
      {item.kind === 'replace' && <Icon name="arrow-right" />}
      {item.addedText && <ins>{formatChangePreview(item.addedText)}</ins>}
    </span>
  );
}

/** 違いごとの操作と進捗は本文をスクロールしても同じ位置に保つ。 */
function ReviewBar({
  items,
  current: selection,
  reviewed: checks,
  onGo,
  onReview,
}: {
  items: ChangeItem[];
  current: ReadonlySignal<number>;
  reviewed: ReadonlySignal<ReadonlySet<number>>;
  onGo: (step: 1 | -1) => void;
  onReview: () => void;
}) {
  const current = selection.value;
  const reviewed = checks.value;
  const selected = items[current];
  const checked = reviewed.has(current);
  const total = items.length.toLocaleString();
  const complete = reviewed.size === items.length;
  const action = !selected
    ? '最初の違いへ'
    : checked
      ? '確認を取り消す'
      : reviewed.size + 1 === items.length
        ? '確認済みにする'
        : '確認して次へ';
  return (
    <div class="tc-review-bar">
      <div class={`tc-review-pill${complete ? ' is-complete' : ''}`}>
        <progress value={reviewed.size} max={items.length} aria-label="確認済みの割合" />
        <span role="status">
          {complete ? 'すべて確認済み' : `確認 ${reviewed.size.toLocaleString()} / ${total}`}
        </span>
      </div>
      <div class="tc-selection" aria-live="polite">
        {selected && <ChangePreview item={selected} />}
      </div>
      <div class="tc-nav" role="group" aria-label="違いの移動と確認">
        <IconButton icon="chevron-up" label="前の違いへ（K）" onClick={() => onGo(-1)} />
        <span class="tc-position" aria-live="polite">
          {`${selected ? (current + 1).toLocaleString() : '—'} / ${total}`}
        </span>
        <IconButton icon="chevron-down" label="次の違いへ（J）" onClick={() => onGo(1)} />
        <Button
          icon={!selected ? 'arrow-down' : checked ? 'undo' : 'check'}
          variant={checked ? 'secondary' : 'primary'}
          class="tc-check-btn"
          title={`${action}（C）`}
          onClick={onReview}
        >
          {action}
        </Button>
      </div>
    </div>
  );
}

function DiffBalance({ removed, added }: { removed: number; added: number }) {
  return (
    <div class="tc-balance">
      {removed > 0 && (
        <span class="tc-minus" title="削除した文字数">
          <span class="tb-sr">削除</span>−{removed.toLocaleString()} 字
        </span>
      )}
      {added > 0 && (
        <span class="tc-plus" title="追加した文字数">
          <span class="tb-sr">追加</span>+{added.toLocaleString()} 字
        </span>
      )}
    </div>
  );
}

/** キーボード操作の案内ポップオーバー。 */
function ShortcutHelp() {
  const items: [string, string][] = [
    ['J / K', '次・前の違いへ移動'],
    ['C', '最初の違いへ移動・確認の切り替え'],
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
  states,
  reviewed: checks,
  filter,
  listRef,
  onFilter,
  onSelect,
  onToggleReview,
  onResetReviews,
  onClose,
}: {
  items: ChangeItem[];
  states: ChangeState[];
  reviewed: ReadonlySignal<ReadonlySet<number>>;
  filter: ListFilter;
  listRef: (el: HTMLElement | null) => void;
  onFilter: (filter: ListFilter) => void;
  onSelect: (id: number) => void;
  onToggleReview: (id: number) => void;
  onResetReviews: () => void;
  onClose: () => void;
}) {
  const reviewed = checks.value;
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
          <IconButton
            icon="undo"
            size="small"
            label="確認済みをすべて戻す"
            onClick={onResetReviews}
          />
        )}
        <IconButton icon="x" size="small" label="一覧を閉じる" onClick={onClose} />
      </div>
      <div class="tc-list-body tb-scroll" ref={listRef}>
        {visibleItems.length === 0 ? (
          <p class="tc-list-empty">未確認の違いはありません。</p>
        ) : (
          <ul class="tc-list-items">
            {visibleItems.map((item) => (
              <ChangeListItem
                key={item.id}
                item={item}
                state={states[item.id]!}
                onSelect={onSelect}
                onToggleReview={onToggleReview}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function ChangeListItem({
  item,
  state,
  onSelect,
  onToggleReview,
}: {
  item: ChangeItem;
  state: ChangeState;
  onSelect: (id: number) => void;
  onToggleReview: (id: number) => void;
}) {
  const isCurrent = state.current.value;
  const isDone = state.reviewed.value;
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
      data-list-change={item.id}
      class={`tc-list-item${isCurrent ? ' is-current' : ''}${isDone ? ' is-reviewed' : ''}`}
    >
      <button type="button" class="tc-list-jump" onClick={() => onSelect(item.id)}>
        <span class="tc-list-meta">
          <span class={`tc-list-kind is-${item.kind}`}>{CHANGE_KIND_LABEL[item.kind]}</span>
          <span class="tc-list-index">#{item.id + 1}</span>
          {lineLabel && <span class="tc-list-line">{lineLabel}</span>}
        </span>
        <ChangePreview item={item} />
      </button>
      <button
        type="button"
        class="tc-list-check"
        aria-pressed={isDone}
        aria-label={
          isDone ? `#${item.id + 1} の確認済みを外す` : `#${item.id + 1} を確認済みにする`
        }
        title={isDone ? '確認済みを外す' : '確認済みにする'}
        onClick={() => onToggleReview(item.id)}
      >
        <Icon name="check" />
      </button>
    </li>
  );
}

/** 結果の右端に置く変更オーバービュー・ミニマップ。クリック・ドラッグで全体を見渡しながら移動できる。 */
function Minimap({
  marks,
  states,
  viewportRef,
  onJumpRatio,
  onSelectChange,
}: {
  marks: MinimapMark[];
  states: ChangeState[];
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
        <MarkButton
          key={mark.id}
          mark={mark}
          state={states[mark.id]!}
          onSelectChange={onSelectChange}
        />
      ))}
    </div>
  );
}

function MarkButton({
  mark,
  state,
  onSelectChange,
}: {
  mark: MinimapMark;
  state: ChangeState;
  onSelectChange: (id: number) => void;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      class={`tc-minimap-mark is-${mark.kind}${state.current.value ? ' is-current' : ''}${state.reviewed.value ? ' is-reviewed' : ''}`}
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
  );
}

function Pane({
  side,
  source,
  charDelta,
  waitingHere,
  visible,
  fieldRef,
  onText,
  onFiles,
  onPickFile,
}: {
  side: Side;
  source: SourceInfo;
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
  const { text, fileName } = source;
  const prompt = side === 'before' ? '元の文章を貼り付け' : '比べる文章を貼り付け';
  return (
    <section
      class={`tc-pane${waitingHere ? ' is-waiting' : ''}`}
      data-side={side}
      aria-labelledby={id}
      ref={drop}
    >
      <div class="tc-pane-head">
        <h2 id={id}>
          <span class="tc-side-mark" aria-hidden="true">
            {side === 'before' ? 'A' : 'B'}
          </span>
          {LABELS[side]}
        </h2>
        {fileName && (
          <span class="tc-filename" title={fileName}>
            {fileName}
          </span>
        )}
        <div class="tc-pane-actions">
          <Button
            icon="folder-open"
            size="small"
            variant="quiet"
            aria-label={`${LABELS[side]}にファイルを開く`}
            title={`${LABELS[side]}にファイルを開く`}
            onClick={onPickFile}
          >
            <span>ファイルを開く</span>
          </Button>
          {(text || fileName) && (
            <IconButton
              icon="x"
              size="small"
              label={`${LABELS[side]}を消す`}
              onClick={() => onText('')}
            />
          )}
        </div>
      </div>
      <div class="tc-writing">
        <textarea
          ref={fieldRef}
          class="tb-input tb-scroll tc-field"
          aria-labelledby={id}
          placeholder={prompt}
          spellcheck={false}
          autocomplete="off"
          value={text}
          onInput={(event) => onText(event.currentTarget.value)}
        />
        {!text && (
          <div class="tc-prompt" aria-hidden="true">
            <svg viewBox="0 0 104 88" fill="none">
              <rect
                x="25"
                y="9"
                width="54"
                height="68"
                rx="8"
                fill="currentColor"
                opacity=".12"
                transform={`rotate(${side === 'before' ? -12 : 12} 52 44)`}
              />
              <rect
                x="25"
                y="9"
                width="54"
                height="68"
                rx="8"
                fill="var(--tb-raised)"
                stroke="var(--tb-line-strong)"
                stroke-width="1.5"
              />
              <path
                d="M37 24h16M37 33h30M37 53h30M37 62h18"
                stroke="var(--tb-line-strong)"
                stroke-width="3.5"
                stroke-linecap="round"
              />
              <rect x="32" y="38" width="40" height="10" rx="3" fill="currentColor" opacity=".17" />
              <path d="M37 43h26" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
              <circle
                cx="78"
                cy="67"
                r="12"
                fill="currentColor"
                stroke="var(--tb-surface)"
                stroke-width="3"
              />
              <path
                d={side === 'before' ? 'M73.5 67h9' : 'M73.5 67h9M78 62.5v9'}
                stroke="var(--tb-surface)"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
            <strong>
              {prompt} <kbd>{modKey}+V</kbd>
            </strong>
            <span>またはテキストファイルをドロップ</span>
          </div>
        )}
      </div>
      <SourceCount source={source} delta={charDelta} />
    </section>
  );
}

function ResultBody({
  outcome,
  layout,
  opened,
  states,
  onOpen,
}: {
  outcome: Outcome;
  layout: Layout;
  opened: ReadonlySet<number>;
  states: ChangeState[];
  onOpen: (index: number) => void;
}) {
  if (outcome.kind !== 'done') {
    return (
      <p class="tc-message" role="status">
        違いが大きすぎて比較できませんでした。範囲を短くしてお試しください。
      </p>
    );
  }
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
            <ChangeBlock key={block.index} block={block} split={split} states={states} />
          ),
        )}
      </div>
    </>
  );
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

function allReviewed(ids: number[], states: ChangeState[]) {
  return ids.length > 0 && ids.every((id) => states[id]!.reviewed.value);
}

function hasCurrentChange(ids: number[], states: ChangeState[]) {
  return ids.some((id) => states[id]!.current.value);
}

/** 変わった行のまとまり。左右揃えまたはインライン行で描画する。 */
function ChangeBlock({
  block,
  split,
  states,
}: {
  block: Extract<ViewBlock, { kind: 'change' }>;
  split: boolean;
  states: ChangeState[];
}) {
  const isAllReviewed = allReviewed(block.changeIds, states);
  const hasCurrent = hasCurrentChange(block.changeIds, states);

  if (split) {
    return (
      <div
        class={`tc-change-group${hasCurrent ? ' has-current' : ''}${isAllReviewed ? ' is-reviewed' : ''}`}
      >
        {block.splitLines.map((row, idx) => (
          <SplitRow key={idx} row={row} states={states} />
        ))}
      </div>
    );
  }
  return (
    <div
      class={`tc-change-group${hasCurrent ? ' has-current' : ''}${isAllReviewed ? ' is-reviewed' : ''}`}
    >
      {block.inlineLines.map((row, idx) => (
        <InlineRow key={idx} row={row} states={states} />
      ))}
    </div>
  );
}

function SplitRow({ row, states }: { row: SplitLine; states: ChangeState[] }) {
  const isRowCurrent = hasCurrentChange(row.changeIds, states);
  const isRowReviewed = allReviewed(row.changeIds, states);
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
              : row.beforeParts.map((part, i) => <PartView key={i} part={part} states={states} />)}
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
              : row.afterParts.map((part, i) => <PartView key={i} part={part} states={states} />)}
        </span>
      </div>
    </div>
  );
}

function InlineRow({ row, states }: { row: InlineLine; states: ChangeState[] }) {
  const isRowCurrent = hasCurrentChange(row.changeIds, states);
  const isRowReviewed = allReviewed(row.changeIds, states);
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
            : row.parts.map((part, i) => <PartView key={i} part={part} states={states} />)}
        </span>
      </div>
    </div>
  );
}

/** 変更部分の中の半角空白・全角空白・タブ・改行を、コピーを汚さずに可視化して描く。 */
const WHITESPACE_RE = /( |\u3000|\t|\n)/gu;

function PartView({ part, states }: { part: Part; states: ChangeState[] }) {
  if (part.kind === 'same') return <>{part.text}</>;
  const removed = part.kind === 'removed';
  const Tag = removed ? 'del' : 'ins';
  const state = part.change === undefined ? undefined : states[part.change];
  const isCurrent = state?.current.value;
  const isReviewed = state?.reviewed.value;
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
  description: '2つの文章を並べて違いを色分け',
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
