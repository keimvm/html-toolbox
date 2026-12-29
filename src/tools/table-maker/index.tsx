// 表作成。簡易的な表を作成・編集し、Markdown 形式や Excel 形式（TSV＋HTML）でコピーできる。
// Excel・Markdown 表・CSV・TSV の貼り付けやファイル読み込みにも対応する。入力内容は保存しない。
import { batch, computed, signal } from '@preact/signals';
import type { JSX } from 'preact';
import { useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { copyHtml, copyText } from '../../lib/clipboard';
import { pickFiles } from '../../lib/files';
import { hasMod, isComposingKey, isEditable, modKey } from '../../lib/platform';
import {
  Button,
  confirmAction,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  toast,
} from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon, type IconName } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { toExcelClipboard, toMarkdown } from './format';
import { emptyHistory, redo, remember, sameTable, undo } from './history';
import icon from './icon.png';
import {
  applyPasteGrid,
  clampRange,
  clearRange,
  columnLabel,
  createEmptyTable,
  createSampleTable,
  DEFAULT_COLS,
  DEFAULT_ROWS,
  deleteCol,
  deleteRow,
  insertCol,
  insertRow,
  isSingleCellRange,
  isTableEmpty,
  MAX_COLS,
  MAX_ROWS,
  moveCol,
  moveRow,
  normalizeRange,
  replaceWithGrid,
  setCell,
  setHasHeader,
  setRangeAlignment,
  sliceRange,
  transposeTable,
  type Align,
  type CellPos,
  type CellRange,
  type NormalizedRange,
  type TableData,
} from './model';
import { looksLikeTableText, parseTableInput, type ParsedTable } from './parse';
import { SizeForm } from './SizeForm';
import './style.css';

const TABLE_FILE_ACCEPT = '.csv,.tsv,.md,.markdown,.txt,text/csv,text/tab-separated-values';
const EDIT_COMMIT_DELAY = 800;

const isTableFile = (file: Blob & { name?: string }): boolean =>
  file.type === 'text/csv' ||
  file.type === 'text/tab-separated-values' ||
  file.type === 'text/markdown' ||
  file.type === 'text/plain' ||
  /\.(csv|tsv|md|markdown|txt)$/iu.test(file.name ?? '');

const isHomeTableFile = (file: Blob & { name?: string }): boolean =>
  file.type === 'text/csv' ||
  file.type === 'text/tab-separated-values' ||
  /\.(csv|tsv)$/iu.test(file.name ?? '');

const ALIGN_OPTIONS: readonly { value: Align; label: string; icon: IconName }[] = [
  { value: 'left', label: '左揃え', icon: 'align-left' },
  { value: 'center', label: '中央揃え', icon: 'align-center' },
  { value: 'right', label: '右揃え', icon: 'align-right' },
];

type DragReorderState = {
  axis: 'row' | 'col';
  from: number;
  over: number;
};

const singleSelection = (row: number, col: number): CellRange => ({
  start: { row, col },
  end: { row, col },
});

function create() {
  const initialTable = createEmptyTable();
  const table = signal<TableData>(initialTable);
  const selection = signal<CellRange>(singleSelection(0, 0));
  const history = emptyHistory();
  const historyTick = signal(0);
  const dragReorder = signal<DragReorderState | null>(null);

  let gridElement: HTMLDivElement | null = null;
  let activeTextarea: HTMLTextAreaElement | null = null;
  let pointerSelecting = false;
  let pendingFocus: 'cell-end' | 'cell' | 'grid' | null = null;

  /** 文字入力の開始前スナップショット。セル移動や操作確定時に1つの履歴として積む。 */
  let editBaseline: TableData | null = null;
  let editTimer = 0;

  const hasPendingEdit = () => editBaseline !== null && !sameTable(editBaseline, table.value);
  const canUndo = computed(() => {
    void historyTick.value;
    return history.past.length > 0 || hasPendingEdit();
  });
  const canRedo = computed(() => {
    void historyTick.value;
    // やり直しの分を捨てるのは入力の確定時なので、それまでは表が変わったかで判断する。
    return history.future.length > 0 && !hasPendingEdit();
  });

  const status = computed(() => {
    const current = table.value;
    if (isTableEmpty(current)) return {};
    return {
      summary: `${current.rows.length}行 × ${current.alignments.length}列`,
      unsaved: true,
      guard: true,
    };
  });

  function commitPendingEdit() {
    clearTimeout(editTimer);
    if (!editBaseline) return;
    const before = editBaseline;
    editBaseline = null;
    if (!sameTable(before, table.value)) remember(history, before);
    historyTick.value += 1;
  }

  function showTable(next: TableData, range: CellRange) {
    batch(() => {
      table.value = next;
      selection.value = range;
      historyTick.value += 1;
    });
  }

  function mutateTable(
    updater: (current: TableData) => TableData,
    nextSelection?: CellRange,
  ): boolean {
    commitPendingEdit();
    const before = table.value;
    const next = updater(before);
    const range = nextSelection && clampRange(next, nextSelection);
    if (range) pendingFocus = isSingleCellRange(range) ? 'cell-end' : 'grid';
    if (sameTable(before, next)) {
      if (range) selection.value = range;
      return false;
    }
    remember(history, before);
    showTable(next, range ?? clampRange(next, selection.value));
    return true;
  }

  function selectRange(next: CellRange, focusMode: 'cell-end' | 'cell' | 'grid' | null = null) {
    const clamped = clampRange(table.value, next);
    const current = selection.value;
    pendingFocus = focusMode;
    if (
      clamped.start.row !== current.start.row ||
      clamped.start.col !== current.start.col ||
      clamped.end.row !== current.end.row ||
      clamped.end.col !== current.end.col
    ) {
      commitPendingEdit();
      selection.value = clamped;
    } else {
      flushFocus();
    }
  }

  function selectCell(pos: CellPos, focusMode: 'cell-end' | 'cell' | null = 'cell-end') {
    selectRange(singleSelection(pos.row, pos.col), focusMode);
  }

  function flushFocus() {
    const mode = pendingFocus;
    if (!mode) return;
    pendingFocus = null;
    if (mode === 'grid') {
      gridElement?.focus({ preventScroll: false });
      return;
    }
    const area = activeTextarea;
    if (!area) return;
    area.focus({ preventScroll: false });
    if (mode === 'cell-end') {
      const len = area.value.length;
      area.setSelectionRange(len, len);
    }
  }

  function onCellInput(row: number, col: number, value: string) {
    const next = setCell(table.value, row, col, value);
    if (next === table.value) return;
    editBaseline ??= table.value;
    table.value = next;
    historyTick.value += 1;
    clearTimeout(editTimer);
    editTimer = window.setTimeout(commitPendingEdit, EDIT_COMMIT_DELAY);
  }

  /** 取り消し・やり直しで戻した表を、今の選択位置のまま表示する。 */
  function restoreTable(operation: typeof undo) {
    commitPendingEdit();
    const next = operation(history, table.value);
    if (!next) return;
    const range = clampRange(next, selection.value);
    pendingFocus = isSingleCellRange(range) ? 'cell-end' : 'grid';
    showTable(next, range);
  }

  const runUndo = () => restoreTable(undo);
  const runRedo = () => restoreTable(redo);

  function addRowAt(at: number, col = selection.value.start.col) {
    const result = insertRow(table.value, at);
    if (result.limited) {
      toast(`行数は最大 ${MAX_ROWS} 行までです。`, { tone: 'error' });
      return;
    }
    mutateTable(() => result.table, singleSelection(result.insertedAt, col));
  }

  function addColAt(at: number) {
    const result = insertCol(table.value, at);
    if (result.limited) {
      toast(`列数は最大 ${MAX_COLS} 列までです。`, { tone: 'error' });
      return;
    }
    mutateTable(() => result.table, singleSelection(selection.value.start.row, result.insertedAt));
  }

  // 最後の1行・1列は deleteRow・deleteCol が残し、削除後の選択範囲は mutateTable が表の中に収める。
  function removeSelectedRow() {
    const { top, bottom, left, right } = normalizeRange(selection.value);
    mutateTable(
      (prev) => {
        let next = prev;
        for (let row = top; row <= bottom; row += 1) next = deleteRow(next, top);
        return next;
      },
      { start: { row: top, col: left }, end: { row: top, col: top === bottom ? left : right } },
    );
  }

  function removeSelectedCol() {
    const { top, bottom, left, right } = normalizeRange(selection.value);
    mutateTable(
      (prev) => {
        let next = prev;
        for (let col = left; col <= right; col += 1) next = deleteCol(next, left);
        return next;
      },
      { start: { row: top, col: left }, end: { row: left === right ? top : bottom, col: left } },
    );
  }

  function shiftSelectedRow(delta: -1 | 1) {
    const from = selection.value.start.row;
    const to = from + delta;
    if (to < 0 || to >= table.value.rows.length) return;
    mutateTable((prev) => moveRow(prev, from, to), {
      start: { row: to, col: selection.value.start.col },
      end: { row: to, col: selection.value.end.col },
    });
  }

  function shiftSelectedCol(delta: -1 | 1) {
    const from = selection.value.start.col;
    const to = from + delta;
    if (to < 0 || to >= table.value.alignments.length) return;
    mutateTable((prev) => moveCol(prev, from, to), {
      start: { row: selection.value.start.row, col: to },
      end: { row: selection.value.end.row, col: to },
    });
  }

  function reorderRow(from: number, to: number) {
    if (from === to) return;
    mutateTable((prev) => moveRow(prev, from, to), {
      start: { row: to, col: 0 },
      end: { row: to, col: table.value.alignments.length - 1 },
    });
  }

  function reorderCol(from: number, to: number) {
    if (from === to) return;
    mutateTable((prev) => moveCol(prev, from, to), {
      start: { row: 0, col: to },
      end: { row: table.value.rows.length - 1, col: to },
    });
  }

  /** 行・列の見出しに共通のドラッグ並べ替え。 */
  function dragHandlers(axis: DragReorderState['axis'], index: number, draggable: boolean) {
    return {
      draggable,
      onDragStart(event: DragEvent) {
        if (!draggable) return;
        event.dataTransfer?.setData('text/plain', `${axis}:${index}`);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        dragReorder.value = { axis, from: index, over: index };
      },
      onDragOver(event: DragEvent) {
        const state = dragReorder.value;
        if (state?.axis !== axis) return;
        event.preventDefault();
        if (state.over !== index) dragReorder.value = { ...state, over: index };
      },
      onDrop(event: DragEvent) {
        const state = dragReorder.value;
        if (state?.axis !== axis) return;
        event.preventDefault();
        dragReorder.value = null;
        if (axis === 'row') reorderRow(state.from, index);
        else reorderCol(state.from, index);
      },
      onDragEnd() {
        dragReorder.value = null;
      },
    };
  }

  function applyAlignment(align: Align) {
    mutateTable((prev) => setRangeAlignment(prev, selection.value, align));
  }

  function toggleHeaderRow() {
    mutateTable((prev) => setHasHeader(prev, !prev.hasHeader));
  }

  function transpose() {
    commitPendingEdit();
    const { table: next, truncated } = transposeTable(table.value);
    if (sameTable(table.value, next)) return;
    remember(history, table.value);
    const { row, col } = selection.value.start;
    showTable(next, clampRange(next, singleSelection(col, row)));
    if (truncated) {
      toast(`サイズ上限（${MAX_ROWS}行 × ${MAX_COLS}列）を超えた部分は省略しました。`, {
        tone: 'info',
      });
    } else {
      toast('行と列を入れ替えました。', { tone: 'success' });
    }
  }

  function clearSelectedCells() {
    mutateTable((prev) => clearRange(prev, selection.value));
  }

  function clearAll() {
    const before = table.value;
    if (!mutateTable(() => initialTable, singleSelection(0, 0))) return;
    toast('表をクリアしました。', {
      action: {
        label: '元に戻す',
        run() {
          if (history.past.at(-1) === before && sameTable(table.value, initialTable)) runUndo();
          else toast('クリア後に表が変わったため、ここからは戻せません。');
        },
      },
    });
  }

  function loadSample() {
    mutateTable(() => createSampleTable(), singleSelection(0, 0));
    toast('サンプルの表を入れました。', { tone: 'success' });
  }

  async function copyAsMarkdown() {
    commitPendingEdit();
    const markdown = toMarkdown(table.value);
    if (await copyText(markdown)) {
      toast('Markdown 形式でコピーしました。', { tone: 'success' });
    } else {
      toast('クリップボードへコピーできませんでした。', { tone: 'error' });
    }
  }

  async function copyAsExcel(range?: CellRange) {
    commitPendingEdit();
    const { html, tsv } = toExcelClipboard(range ? sliceRange(table.value, range) : table.value);
    if (await copyHtml(html, tsv)) {
      toast(range ? '選択範囲をコピーしました。' : 'Excel 形式でコピーしました。', {
        tone: 'success',
      });
    } else {
      toast('クリップボードへコピーできませんでした。', { tone: 'error' });
    }
  }

  function applyImportedTable(parsed: ParsedTable, mode: 'replace' | 'paste') {
    commitPendingEdit();
    const current = table.value;
    const at = normalizeRange(selection.value);

    // 空の表の左上（または全体置換モード）に表データを流し込むときは、サイズ・見出し・揃えをそのまま反映する。
    const shouldReplace =
      mode === 'replace' ||
      (isTableEmpty(current) && at.top === 0 && at.left === 0 && parsed.format !== 'lines');

    if (shouldReplace) {
      const { table: next, truncated } = replaceWithGrid(parsed.rows, {
        alignments: parsed.alignments,
        hasHeader: parsed.hasHeader ?? current.hasHeader,
      });
      if (!sameTable(current, next)) remember(history, current);
      showTable(next, singleSelection(0, 0));
      const sizeText = `${next.rows.length}行 × ${next.alignments.length}列`;
      toast(
        truncated
          ? `${sizeText} で読み込みました（上限を超えた部分は省略しました）。`
          : `${sizeText} の表を読み込みました。`,
        { tone: truncated ? 'info' : 'success' },
      );
      return;
    }

    const {
      table: next,
      range,
      truncated,
    } = applyPasteGrid(current, { row: at.top, col: at.left }, parsed.rows, {
      alignments: parsed.alignments,
    });
    if (!sameTable(current, next)) remember(history, current);
    showTable(next, range);
    if (truncated) {
      toast(`サイズ上限（${MAX_ROWS}行 × ${MAX_COLS}列）を超えた部分は省略して貼り付けました。`, {
        tone: 'info',
      });
    } else if (!isSingleCellRange(range)) {
      const pastedRows = range.end.row - range.start.row + 1;
      const pastedCols = range.end.col - range.start.col + 1;
      toast(`${pastedRows}行 × ${pastedCols}列 を貼り付けました。`, { tone: 'success' });
    }
  }

  async function importWithConfirm(parsed: ParsedTable, sourceLabel?: string) {
    commitPendingEdit();
    if (!isTableEmpty(table.value)) {
      const ok = await confirmAction(
        '今の表を置き換えますか？',
        sourceLabel
          ? `「${sourceLabel}」の内容で現在の表を置き換えます（元に戻すこともできます）。`
          : '取り込んだ内容で現在の表を置き換えます（元に戻すこともできます）。',
        { ok: '置き換える' },
      );
      if (!ok) return;
    }
    applyImportedTable(parsed, 'replace');
  }

  async function readTableFiles(files: File[]) {
    if (files.length !== 1 || !isTableFile(files[0]!)) {
      toast('読み込めるのは、CSV・TSV・Markdown・テキストファイル1つです。', { tone: 'error' });
      return;
    }
    const file = files[0]!;
    let text: string;
    try {
      text = await file.text();
    } catch {
      toast(`「${file.name}」を読めませんでした。`, { tone: 'error' });
      return;
    }
    const parsed = parseTableInput({ text, fileName: file.name });
    if (!parsed) {
      toast(`「${file.name}」から表を見つけられませんでした。`, { tone: 'error' });
      return;
    }
    await importWithConfirm(parsed, file.name);
  }

  async function pickTableFile() {
    const files = await pickFiles({ accept: TABLE_FILE_ACCEPT, multiple: false });
    if (files.length) await readTableFiles(files);
  }

  async function receive(_intent: string, input: Incoming) {
    if (input.kind === 'files') {
      await readTableFiles(input.files);
      return;
    }
    if (input.kind === 'text') {
      const parsed = parseTableInput({ text: input.text, pasteTarget: 'home' });
      if (!parsed) {
        toast('貼り付けた文章から表を読み込めませんでした。', { tone: 'error' });
        return;
      }
      await importWithConfirm(parsed);
    }
  }

  function moveByTab(reverse: boolean) {
    const current = table.value;
    const { row, col } = selection.value.start;
    const colCount = current.alignments.length;
    const rowCount = current.rows.length;
    if (reverse) {
      if (col > 0) selectCell({ row, col: col - 1 });
      else if (row > 0) selectCell({ row: row - 1, col: colCount - 1 });
      return;
    }
    if (col < colCount - 1) {
      selectCell({ row, col: col + 1 });
    } else if (row < rowCount - 1) {
      selectCell({ row: row + 1, col: 0 });
    } else if (rowCount < MAX_ROWS) {
      // 最終セルで Tab を押したら新しい行を追加し、先頭セルへ移る。
      addRowAt(rowCount, 0);
    }
  }

  function handleCellPaste(event: JSX.TargetedClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const parsed = parseTableInput({ html, text });
    if (!parsed) return;
    // 単一セルだけの HTML は、現在セル内のカーソル位置への通常テキスト貼り付けに任せる。
    const maxCols = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (parsed.format === 'html' && parsed.rows.length <= 1 && maxCols <= 1) return;
    event.preventDefault();
    applyImportedTable(parsed, 'paste');
    pendingFocus = isSingleCellRange(selection.value) ? 'cell-end' : 'grid';
  }

  /** 表のどこにいても使えるショートカット。処理したら真を返す。 */
  function handleShortcut(event: KeyboardEvent): boolean {
    if (!hasMod(event) || event.altKey) return false;
    const key = event.key.toLowerCase();
    let run: () => void | Promise<void>;
    if (key === 'z') run = event.shiftKey ? runRedo : runUndo;
    else if (key === 'y' && !event.shiftKey) run = runRedo;
    else if (key === 'm' && event.shiftKey) run = copyAsMarkdown;
    else if (key === 'e' && event.shiftKey) run = copyAsExcel;
    else return false;
    event.preventDefault();
    void run();
    return true;
  }

  /** Alt と矢印で選択中の行・列を動かす。端で動けないときも、ブラウザーの前後移動は止める。 */
  function handleMoveKey(event: KeyboardEvent): boolean {
    if (!event.altKey || event.shiftKey || hasMod(event)) return false;
    if (event.key === 'ArrowUp') shiftSelectedRow(-1);
    else if (event.key === 'ArrowDown') shiftSelectedRow(1);
    else if (event.key === 'ArrowLeft') shiftSelectedCol(-1);
    else if (event.key === 'ArrowRight') shiftSelectedCol(1);
    else return false;
    event.preventDefault();
    return true;
  }

  function handleCellKeyDown(
    event: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>,
    row: number,
    col: number,
  ) {
    if (isComposingKey(event)) return;
    const area = event.currentTarget;
    const mod = hasMod(event);

    if (handleShortcut(event)) return;

    if (event.key === 'Tab') {
      event.preventDefault();
      moveByTab(event.shiftKey);
      return;
    }

    if (event.key === 'Enter') {
      if (event.altKey && !mod) {
        // Excel と同じ Alt+Enter でセル内改行を挿入する。
        event.preventDefault();
        const start = area.selectionStart ?? area.value.length;
        const end = area.selectionEnd ?? area.value.length;
        const nextValue = `${area.value.slice(0, start)}\n${area.value.slice(end)}`;
        onCellInput(row, col, nextValue);
        requestAnimationFrame(() => {
          area.setSelectionRange(start + 1, start + 1);
        });
        return;
      }
      if (!event.shiftKey && !mod) {
        event.preventDefault();
        commitPendingEdit();
        if (row < table.value.rows.length - 1) {
          selectCell({ row: row + 1, col });
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      commitPendingEdit();
      gridElement?.focus();
      return;
    }

    if (handleMoveKey(event)) return;
    if (mod || event.altKey || event.shiftKey) return;

    const selStart = area.selectionStart ?? 0;
    const selEnd = area.selectionEnd ?? 0;
    const collapsed = selStart === selEnd;
    if (!collapsed) return;

    if (event.key === 'ArrowLeft' && selStart === 0 && col > 0) {
      event.preventDefault();
      selectCell({ row, col: col - 1 });
    } else if (
      event.key === 'ArrowRight' &&
      selEnd === area.value.length &&
      col < table.value.alignments.length - 1
    ) {
      event.preventDefault();
      selectCell({ row, col: col + 1 });
    } else if (
      event.key === 'ArrowUp' &&
      !area.value.slice(0, selStart).includes('\n') &&
      row > 0
    ) {
      event.preventDefault();
      selectCell({ row: row - 1, col });
    } else if (
      event.key === 'ArrowDown' &&
      !area.value.slice(selEnd).includes('\n') &&
      row < table.value.rows.length - 1
    ) {
      event.preventDefault();
      selectCell({ row: row + 1, col });
    }
  }

  function handleGridKeyDown(event: JSX.TargetedKeyboardEvent<HTMLDivElement>) {
    if (isComposingKey(event) || event.target !== event.currentTarget) return;
    const mod = hasMod(event);
    const current = table.value;
    const sel = selection.value;

    if (mod && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === 'c' && !event.shiftKey) {
        event.preventDefault();
        void copyAsExcel(selection.value);
        return;
      }
      if (lower === 'a' && !event.shiftKey) {
        event.preventDefault();
        selectRange(
          {
            start: { row: 0, col: 0 },
            end: { row: current.rows.length - 1, col: current.alignments.length - 1 },
          },
          'grid',
        );
        return;
      }
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      clearSelectedCells();
      return;
    }

    if (event.key === 'Escape' || event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      selectCell(sel.start);
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      moveByTab(event.shiftKey);
      return;
    }

    if (handleMoveKey(event)) return;
    const dRow = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    const dCol = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!dRow && !dCol) return;
    event.preventDefault();
    if (event.shiftKey) {
      const end = { row: sel.end.row + dRow, col: sel.end.col + dCol };
      selectRange({ start: sel.start, end }, 'grid');
    } else {
      selectCell({ row: sel.start.row + dRow, col: sel.start.col + dCol });
    }
  }

  // ツール内（入力欄の外）でのショートカット。非表示の間は反応しない。
  function onKeyDown(event: KeyboardEvent) {
    if (isComposingKey(event) || isEditable(event.target)) return;
    handleShortcut(event);
  }

  // セル入力欄の外で貼り付けたとき、選択セル起点（空なら表全体）へ表データを取り込む。
  function onPaste(event: ClipboardEvent) {
    if (isEditable(event.target)) return;
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const parsed = parseTableInput({ html, text, pasteTarget: 'grid' });
    if (!parsed) return;
    event.preventDefault();
    applyImportedTable(parsed, 'paste');
  }

  // 別の行の入力・選択で、この行のセルを作り直さない。操作の起点はイベント時に読む。
  function GridRow({
    row,
    current,
    norm,
    single,
    reordering,
  }: {
    row: number;
    current: TableData;
    norm: NormalizedRange;
    single: boolean;
    reordering: DragReorderState | null;
  }) {
    const cells = current.rows[row]!;
    const { alignments } = current;
    const colCount = alignments.length;
    const isHeaderRow = current.hasHeader && row === 0;
    const draggable = current.rows.length > 1;
    const inSelectedRow = row >= norm.top && row <= norm.bottom;
    const editing = single && inSelectedRow;
    const top = row === norm.top;
    const bottom = row === norm.bottom;
    const left = inSelectedRow ? norm.left : -1;
    const right = inSelectedRow ? norm.right : -1;
    const isDragSource = reordering?.axis === 'row' && reordering.from === row;
    const dropEdge =
      reordering?.axis === 'row' && reordering.over === row && reordering.from !== row
        ? reordering.from < row
          ? 'after'
          : 'before'
        : undefined;

    return useMemo(
      () => (
        <tr
          class={isHeaderRow ? 'tm-header-row' : undefined}
          data-short={
            cells.every((value) => value.length <= 7 && !/[\n\t]/u.test(value)) ? '' : undefined
          }
          data-range-top={top ? '' : undefined}
          data-range-bottom={bottom ? '' : undefined}
          data-drag-source={isDragSource ? '' : undefined}
          data-drop-edge={dropEdge}
        >
          <th
            scope="row"
            class="tm-row-head"
            data-selected={inSelectedRow ? '' : undefined}
            title={`${row + 1}行目（クリックで行選択、ドラッグで並べ替え）`}
            onClick={(event) =>
              selectRange(
                {
                  start: { row: event.shiftKey ? selection.value.start.row : row, col: 0 },
                  end: { row, col: colCount - 1 },
                },
                'grid',
              )
            }
            {...dragHandlers('row', row, draggable)}
          >
            {row + 1}
          </th>

          {cells.map((value, col) => {
            const align = alignments[col] ?? 'left';
            const isInRange = col >= left && col <= right;
            const isActiveCell = editing && isInRange;
            const placeholder = isHeaderRow ? `見出し ${col + 1}` : '';

            return (
              <td
                key={col}
                class="tm-cell"
                aria-selected={isInRange}
                data-align={align}
                data-active={isActiveCell ? '' : undefined}
                data-in-range={isInRange && !editing ? '' : undefined}
                onMouseDown={(event) => {
                  if (event.button !== 0) return;
                  if (event.shiftKey) {
                    event.preventDefault();
                    selectRange({ start: selection.value.start, end: { row, col } }, 'grid');
                    return;
                  }
                  // 文字入力中のアクティブセル内でのドラッグは、セル内の文字列選択を優先する。
                  const selectingTextInCell =
                    isActiveCell && document.activeElement === activeTextarea && value.length > 0;
                  pointerSelecting = !selectingTextInCell;
                  if (!isActiveCell || event.target !== activeTextarea) {
                    event.preventDefault();
                    selectCell({ row, col }, 'cell');
                  }
                }}
                onMouseEnter={() => {
                  if (!pointerSelecting) return;
                  const sel = selection.value;
                  if (row !== sel.end.row || col !== sel.end.col) {
                    selectRange({ start: sel.start, end: { row, col } }, 'grid');
                  }
                }}
              >
                {isActiveCell ? (
                  <div class="tm-cell-editor" data-value={value || ' '}>
                    <textarea
                      ref={(el) => {
                        activeTextarea = el;
                      }}
                      class="tm-cell-input"
                      rows={1}
                      value={value}
                      placeholder={placeholder}
                      aria-label={`${columnLabel(col)}${row + 1} セル`}
                      onInput={(event) =>
                        onCellInput(row, col, (event.currentTarget as HTMLTextAreaElement).value)
                      }
                      onBlur={commitPendingEdit}
                      onPaste={handleCellPaste}
                      onKeyDown={(event) => handleCellKeyDown(event, row, col)}
                    />
                  </div>
                ) : (
                  <div class={`tm-cell-display${!value && placeholder ? ' is-placeholder' : ''}`}>
                    {value
                      ? value.endsWith('\n')
                        ? `${value}\u200b`
                        : value
                      : placeholder || '\u200b'}
                  </div>
                )}
              </td>
            );
          })}
        </tr>
      ),
      [
        row,
        cells,
        alignments,
        isHeaderRow,
        draggable,
        inSelectedRow,
        editing,
        top,
        bottom,
        left,
        right,
        isDragSource,
        dropEdge,
      ],
    );
  }

  function View({ active }: { active: boolean }) {
    const [sizing, setSizing] = useState(false);
    usePageInput(active, 'keydown', onKeyDown);
    usePageInput(active, 'paste', onPaste);
    useLayoutEffect(() => {
      if (!active) return;
      const endSelection = () => {
        pointerSelecting = false;
      };
      window.addEventListener('mouseup', endSelection);
      return () => {
        window.removeEventListener('mouseup', endSelection);
        endSelection();
      };
    }, [active]);
    const root = useDropZone<HTMLDivElement>({
      enabled: () => active,
      label: () => 'CSV・TSV・Markdown の表を開く',
      onDrop: ({ files }) => void readTableFiles(files),
    });

    const current = table.value;
    const sel = selection.value;
    const norm = normalizeRange(sel);
    const single = isSingleCellRange(sel);
    const rowCount = current.rows.length;
    const colCount = current.alignments.length;
    const empty = isTableEmpty(current);
    const initialSize = rowCount === DEFAULT_ROWS && colCount === DEFAULT_COLS;
    const selectedAlignments = current.alignments.slice(norm.left, norm.right + 1);
    const selectedColumns =
      norm.left === norm.right
        ? columnLabel(norm.left)
        : `${columnLabel(norm.left)}〜${columnLabel(norm.right)}`;
    const firstCell = `${columnLabel(norm.left)}${norm.top + 1}`;
    const address = single
      ? firstCell
      : `${firstCell}:${columnLabel(norm.right)}${norm.bottom + 1}`;
    const reordering = dragReorder.value;

    const selectedRowCount = norm.bottom - norm.top + 1;
    const selectedColCount = norm.right - norm.left + 1;

    // 入力直後の Tab でも、移動元が外れて移動先の ref が付いた時点でフォーカスする。
    useLayoutEffect(() => {
      if (!active) {
        pendingFocus = null;
        setSizing(false);
      } else {
        flushFocus();
      }
    }, [active, sel, current]);

    const center = (
      <div class="tm-history" role="group" aria-label="履歴">
        <IconButton
          icon="undo"
          label={`元に戻す（${modKey}+Z）`}
          disabled={!canUndo.value}
          onClick={runUndo}
        />
        <IconButton
          icon="redo"
          label={`やり直す（${modKey}+Shift+Z）`}
          disabled={!canRedo.value}
          onClick={runRedo}
        />
      </div>
    );

    const actions = (
      <>
        <Button
          variant="quiet"
          icon="folder-open"
          onClick={() => void pickTableFile()}
          title="ファイルから読み込む（CSV・TSV・Markdown・テキスト）"
        >
          ファイルを開く
        </Button>
        <span class="tm-tool-sep" aria-hidden="true" />
        <Button
          icon="table"
          aria-label="Excel 形式で表全体をコピー"
          onClick={() => void copyAsExcel()}
          title={`Excel・スプレッドシートへ貼れる形式でコピー（${modKey}+Shift+E）`}
        >
          Excel コピー
        </Button>
        <Button
          variant="primary"
          icon="copy"
          aria-label="Markdown 形式で表全体をコピー"
          onClick={() => void copyAsMarkdown()}
          title={`Markdown 形式で表をコピー（${modKey}+Shift+M）`}
        >
          Markdown コピー
        </Button>
      </>
    );

    return (
      <ToolFrame actions={actions} center={center} class="tm-frame">
        <div class="tm" ref={root}>
          <section class="tm-sheet" aria-label="表の編集領域" style={{ '--tm-cols': colCount }}>
            <div class="tm-toolbar" role="toolbar" aria-label="表の編集操作">
              <Button
                class="tm-size-indicator"
                size="small"
                icon="table"
                title="表のサイズを変更"
                aria-haspopup="dialog"
                onClick={() => setSizing(true)}
              >
                {rowCount}行 × {colCount}列
                <Icon name="chevron-down" class="tb-menu-caret" />
              </Button>
              <span class="tm-tool-sep" aria-hidden="true" />
              <div class="tm-tool-group" role="group" aria-label="行・列の操作">
                <Menu
                  label="行の操作"
                  icon="rows"
                  text="行"
                  buttonClass="tb-small"
                  placement="bottom-start"
                >
                  <MenuItem
                    icon="plus"
                    disabled={rowCount >= MAX_ROWS}
                    onClick={() => addRowAt(norm.top)}
                  >
                    上に行を追加
                  </MenuItem>
                  <MenuItem
                    icon="plus"
                    disabled={rowCount >= MAX_ROWS}
                    onClick={() => addRowAt(norm.bottom + 1)}
                  >
                    下に行を追加
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon="arrow-up"
                    note="Alt+↑"
                    disabled={sel.start.row === 0}
                    onClick={() => shiftSelectedRow(-1)}
                  >
                    上へ移動
                  </MenuItem>
                  <MenuItem
                    icon="arrow-down"
                    note="Alt+↓"
                    disabled={sel.start.row >= rowCount - 1}
                    onClick={() => shiftSelectedRow(1)}
                  >
                    下へ移動
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon="trash"
                    class="tm-danger-item"
                    disabled={rowCount <= 1}
                    onClick={removeSelectedRow}
                  >
                    行を削除
                  </MenuItem>
                </Menu>
                <Menu
                  label="列の操作"
                  icon="columns"
                  text="列"
                  buttonClass="tb-small"
                  placement="bottom-start"
                >
                  <MenuItem
                    icon="plus"
                    disabled={colCount >= MAX_COLS}
                    onClick={() => addColAt(norm.left)}
                  >
                    左に列を追加
                  </MenuItem>
                  <MenuItem
                    icon="plus"
                    disabled={colCount >= MAX_COLS}
                    onClick={() => addColAt(norm.right + 1)}
                  >
                    右に列を追加
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon="arrow-left"
                    note="Alt+←"
                    disabled={sel.start.col === 0}
                    onClick={() => shiftSelectedCol(-1)}
                  >
                    左へ移動
                  </MenuItem>
                  <MenuItem
                    icon="arrow-right"
                    note="Alt+→"
                    disabled={sel.start.col >= colCount - 1}
                    onClick={() => shiftSelectedCol(1)}
                  >
                    右へ移動
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon="trash"
                    class="tm-danger-item"
                    disabled={colCount <= 1}
                    onClick={removeSelectedCol}
                  >
                    列を削除
                  </MenuItem>
                </Menu>
                <Button
                  size="small"
                  variant="quiet"
                  icon="transpose"
                  onClick={transpose}
                  title="行と列を入れ替える（転置）"
                >
                  転置
                </Button>
              </div>
              <span class="tm-tool-sep" aria-hidden="true" />
              <div class="tm-tool-group tm-alignment" role="group" aria-label="列の揃え">
                {ALIGN_OPTIONS.map((option) => (
                  <IconButton
                    key={option.value}
                    icon={option.icon}
                    size="small"
                    label={`${selectedColumns}列を${option.label}にする`}
                    aria-pressed={selectedAlignments.every((align) => align === option.value)}
                    onClick={() => applyAlignment(option.value)}
                  />
                ))}
              </div>
              <Button
                class="tm-heading"
                size="small"
                variant="quiet"
                aria-pressed={current.hasHeader}
                onClick={toggleHeaderRow}
                title="1行目を見出し行として扱う（Markdown のヘッダー・Excel の見出しに反映）"
              >
                <span class="tb-switch" aria-hidden="true" />
                1行目を見出し
              </Button>
              <span class="tm-tool-sep" aria-hidden="true" />
              <Menu label="表の操作" icon="more" buttonClass="tb-small">
                <MenuItem icon="sparkle" onClick={loadSample}>
                  サンプルを入れる
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  icon="trash"
                  disabled={sameTable(current, initialTable)}
                  class="tm-danger-item"
                  onClick={clearAll}
                >
                  すべてクリア
                </MenuItem>
              </Menu>
            </div>
            <div class="tm-grid-inner" data-range={single ? undefined : ''}>
              <div
                class="tm-grid-scroll tb-scroll"
                tabIndex={0}
                ref={(el) => {
                  gridElement = el;
                }}
                onKeyDown={handleGridKeyDown}
              >
                <table
                  class="tm-table"
                  role="grid"
                  aria-label="編集中の表"
                  aria-multiselectable="true"
                >
                  <thead>
                    <tr>
                      <th class="tm-corner" scope="col">
                        <button
                          type="button"
                          class="tm-corner-btn"
                          title="すべてのセルを選択"
                          aria-label="すべてのセルを選択"
                          onClick={() =>
                            selectRange(
                              {
                                start: { row: 0, col: 0 },
                                end: { row: rowCount - 1, col: colCount - 1 },
                              },
                              'grid',
                            )
                          }
                        >
                          <Icon name="fit" />
                        </button>
                      </th>
                      {current.alignments.map((align, col) => {
                        const inSelectedCol = col >= norm.left && col <= norm.right;
                        const isDragSource = reordering?.axis === 'col' && reordering.from === col;
                        const dropEdge =
                          reordering?.axis === 'col' &&
                          reordering.over === col &&
                          reordering.from !== col
                            ? reordering.from < col
                              ? 'after'
                              : 'before'
                            : undefined;
                        return (
                          <th
                            key={col}
                            scope="col"
                            class="tm-col-head"
                            data-selected={inSelectedCol ? '' : undefined}
                            data-drag-source={isDragSource ? '' : undefined}
                            data-drop-edge={dropEdge}
                            title={`${columnLabel(col)}列（クリックで列選択、ドラッグで並べ替え）`}
                            onClick={(event) =>
                              selectRange(
                                {
                                  start: { row: 0, col: event.shiftKey ? sel.start.col : col },
                                  end: { row: rowCount - 1, col },
                                },
                                'grid',
                              )
                            }
                            {...dragHandlers('col', col, colCount > 1)}
                          >
                            <span class="tm-col-head-inner">
                              {columnLabel(col)}
                              {align !== 'left' && (
                                <Icon
                                  name={align === 'center' ? 'align-center' : 'align-right'}
                                  class="tm-col-align-mark"
                                />
                              )}
                            </span>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {current.rows.map((_, row) => (
                      <GridRow
                        key={row}
                        row={row}
                        current={current}
                        norm={norm}
                        single={single}
                        reordering={reordering}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                class="tm-add-col-btn"
                disabled={colCount >= MAX_COLS}
                title="右端に列を追加"
                aria-label="右端に列を追加"
                onClick={() => addColAt(colCount)}
              >
                <Icon name="plus" />
                <span>列を追加</span>
              </button>
              <button
                type="button"
                class="tm-add-row-bar"
                disabled={rowCount >= MAX_ROWS}
                onClick={() => addRowAt(rowCount)}
              >
                <Icon name="plus" />
                <span>行を追加</span>
              </button>
            </div>
          </section>

          {empty && initialSize && (
            <div class="tm-start">
              <PasteIllustration />
              <div>
                <strong>
                  表をそのまま貼り付け <kbd>{modKey} + V</kbd>
                </strong>
                <p>Excel・Markdown・CSV・TSV に対応</p>
              </div>
              <Button icon="sparkle" onClick={loadSample}>
                サンプルを入れる
              </Button>
            </div>
          )}

          <footer class="tm-status">
            <span class="tm-address" aria-live="polite">
              <Icon name="scan-text" />
              {address}
            </span>
            {single ? (
              <div class="tm-key-hints">
                <span>
                  <kbd>Tab</kbd> 次のセル
                </span>
                <span>
                  <kbd>Enter</kbd> 下のセル
                </span>
                <span>
                  <kbd>Shift</kbd> + <kbd>Enter</kbd> セル内改行
                </span>
              </div>
            ) : (
              <div class="tm-selection">
                <span>
                  {selectedRowCount}行 × {selectedColCount}列
                </span>
                <Button
                  icon="copy"
                  size="small"
                  variant="quiet"
                  title="選択範囲をコピー"
                  onClick={() => void copyAsExcel(selection.value)}
                >
                  範囲をコピー
                </Button>
                <Button
                  size="small"
                  variant="quiet"
                  title="選択範囲をクリア"
                  onClick={clearSelectedCells}
                >
                  クリア
                </Button>
              </div>
            )}
            <span class="tm-note">入力内容は保存されません</span>
            <ShortcutHelp />
          </footer>

          <Dialog
            open={active && sizing}
            title="表のサイズを変更"
            initialFocus="input"
            onClose={() => setSizing(false)}
          >
            <SizeForm
              table={current}
              onClose={() => setSizing(false)}
              onApply={(next) => {
                mutateTable(() => next, selection.value);
                setSizing(false);
              }}
            />
          </Dialog>
        </div>
      </ToolFrame>
    );
  }

  return { View, status, receive };
}

/** コピーした表を重ねる様子。 */
const PasteIllustration = () => (
  <svg class="tm-paste-art" viewBox="0 0 72 56" stroke-width="1.3" aria-hidden="true">
    <path d="M4.5 4.5h46v34h-46zM4.5 13.5h46M4.5 26h46M20 13.5v25" stroke-dasharray="3 3" />
    <path d="M20.5 16.5h46v34h-46zM20.5 25.5h46M20.5 38h46M36 25.5v25M51.5 25.5v25" />
  </svg>
);

function ShortcutHelp() {
  return (
    <Menu label="キーボード操作" icon="keyboard" class="tm-shortcut-menu">
      <MenuLabel>セルの移動・編集</MenuLabel>
      <div class="tm-shortcut-list">
        <div class="tm-shortcut-row">
          <span>次・前のセルへ（末尾で追加）</span>
          <span>
            <kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>確定して下のセルへ</span>
          <kbd>Enter</kbd>
        </div>
        <div class="tm-shortcut-row">
          <span>セル内改行</span>
          <span>
            <kbd>Shift</kbd>+<kbd>Enter</kbd> / <kbd>Alt</kbd>+<kbd>Enter</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>行・列を移動</span>
          <span>
            <kbd>Alt</kbd>+<kbd>↑↓←→</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>範囲選択</span>
          <span>
            ドラッグ / <kbd>Shift</kbd>+クリック
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>選択範囲をクリア</span>
          <span>
            <kbd>Delete</kbd> / <kbd>Backspace</kbd>
          </span>
        </div>
      </div>
      <MenuSeparator />
      <MenuLabel>コピー・履歴</MenuLabel>
      <div class="tm-shortcut-list">
        <div class="tm-shortcut-row">
          <span>Markdown コピー</span>
          <span>
            <kbd>{modKey}</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>Excel 形式でコピー</span>
          <span>
            <kbd>{modKey}</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>選択範囲をコピー</span>
          <span>
            <kbd>{modKey}</kbd>+<kbd>C</kbd>
          </span>
        </div>
        <div class="tm-shortcut-row">
          <span>元に戻す / やり直す</span>
          <span>
            <kbd>{modKey}</kbd>+<kbd>Z</kbd> / <kbd>{modKey}</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd>
          </span>
        </div>
      </div>
    </Menu>
  );
}

export const tableMaker: ToolDefinition = {
  id: 'table-maker',
  name: '表作成',
  description: '表を Markdown や Excel 用にコピー',
  icon,
  colors: ['#0a9460', '#37d39a'],
  intents: [
    {
      id: 'open-table',
      label: '表として開く',
      detail: '表作成：表として編集し、Markdown や Excel 形式でコピー',
      accepts: (input) =>
        (input.kind === 'text' && looksLikeTableText(input.text)) ||
        (input.kind === 'files' && input.files.length === 1 && isHomeTableFile(input.files[0]!)),
      mayAccept: (hint) =>
        hint.count === 1 &&
        hint.types.some((type) => type === 'text/csv' || type === 'text/tab-separated-values'),
    },
  ],
  create,
};
