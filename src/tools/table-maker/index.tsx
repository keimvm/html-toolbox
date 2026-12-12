// 表作成。簡易的な表を作成・編集し、Markdown 形式や Excel 形式（TSV＋HTML）でコピーできる。
// Excel・Markdown 表・CSV・TSV の貼り付けやファイル読み込みにも対応する。入力内容は保存しない。
import { batch, computed, signal } from '@preact/signals';
import type { JSX } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { copyHtml, copyText } from '../../lib/clipboard';
import { pickFiles } from '../../lib/files';
import { hasMod, isEditable, modKey } from '../../lib/platform';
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
import { emptyHistory, redo, remember, sameTable, snapshot, undo } from './history';
import icon from './icon.png';
import {
  applyPasteGrid,
  clampPos,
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

  let rootElement: HTMLDivElement | null = null;
  let gridElement: HTMLDivElement | null = null;
  let activeTextarea: HTMLTextAreaElement | null = null;
  let pointerSelecting = false;
  let pendingFocus: 'cell-end' | 'cell' | 'grid' | null = null;

  /** 文字入力の開始前スナップショット。セル移動や操作確定時に1つの履歴として積む。 */
  let editBaseline: TableData | null = null;
  let editTimer = 0;

  const canUndo = computed(() => {
    void historyTick.value;
    return history.past.length > 0 || editBaseline !== null;
  });
  const canRedo = computed(() => {
    void historyTick.value;
    return history.future.length > 0;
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
    batch(() => {
      table.value = next;
      selection.value = range ?? clampRange(next, selection.value);
      historyTick.value += 1;
    });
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
    if (!editBaseline) editBaseline = snapshot(table.value);
    const next = setCell(table.value, row, col, value);
    if (next === table.value) return;
    table.value = next;
    historyTick.value += 1;
    clearTimeout(editTimer);
    editTimer = window.setTimeout(commitPendingEdit, EDIT_COMMIT_DELAY);
  }

  function runUndo() {
    clearTimeout(editTimer);
    if (editBaseline) {
      const target = editBaseline;
      editBaseline = null;
      if (!sameTable(target, table.value)) {
        history.future.push(snapshot(table.value));
        batch(() => {
          table.value = target;
          selection.value = clampRange(target, selection.value);
          historyTick.value += 1;
        });
        pendingFocus = isSingleCellRange(selection.value) ? 'cell-end' : 'grid';
        return;
      }
      historyTick.value += 1;
    }
    const previous = undo(history, table.value);
    if (!previous) return;
    batch(() => {
      table.value = previous;
      selection.value = clampRange(previous, selection.value);
      historyTick.value += 1;
    });
    pendingFocus = isSingleCellRange(selection.value) ? 'cell-end' : 'grid';
  }

  function runRedo() {
    commitPendingEdit();
    const next = redo(history, table.value);
    if (!next) return;
    batch(() => {
      table.value = next;
      selection.value = clampRange(next, selection.value);
      historyTick.value += 1;
    });
    pendingFocus = isSingleCellRange(selection.value) ? 'cell-end' : 'grid';
  }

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

  function removeSelectedRow() {
    const current = table.value;
    if (current.rows.length <= 1) return;
    const { top, bottom, left, right } = normalizeRange(selection.value);
    const singleRow = top === bottom;
    const removeCount = Math.min(bottom - top + 1, current.rows.length - 1);
    mutateTable(
      (prev) => {
        let next = prev;
        for (let i = 0; i < removeCount; i += 1) {
          next = deleteRow(next, top);
        }
        return next;
      },
      singleRow
        ? singleSelection(Math.min(top, current.rows.length - 2), left)
        : {
            start: { row: Math.min(top, current.rows.length - 1 - removeCount), col: left },
            end: { row: Math.min(top, current.rows.length - 1 - removeCount), col: right },
          },
    );
  }

  function removeSelectedCol() {
    const current = table.value;
    if (current.alignments.length <= 1) return;
    const { top, bottom, left, right } = normalizeRange(selection.value);
    const singleCol = left === right;
    const removeCount = Math.min(right - left + 1, current.alignments.length - 1);
    mutateTable(
      (prev) => {
        let next = prev;
        for (let i = 0; i < removeCount; i += 1) {
          next = deleteCol(next, left);
        }
        return next;
      },
      singleCol
        ? singleSelection(top, Math.min(left, current.alignments.length - 2))
        : {
            start: { row: top, col: Math.min(left, current.alignments.length - 1 - removeCount) },
            end: { row: bottom, col: Math.min(left, current.alignments.length - 1 - removeCount) },
          },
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
    batch(() => {
      table.value = next;
      selection.value = clampRange(next, singleSelection(col, row));
      historyTick.value += 1;
    });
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
    const changed = mutateTable(() => initialTable, singleSelection(0, 0));
    if (changed) {
      toast('表をクリアしました。', { action: { label: '元に戻す', run: runUndo } });
    }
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

  async function copyAsExcel() {
    commitPendingEdit();
    const { html, tsv } = toExcelClipboard(table.value);
    if (await copyHtml(html, tsv)) {
      toast('Excel 形式でコピーしました。', { tone: 'success' });
    } else {
      toast('クリップボードへコピーできませんでした。', { tone: 'error' });
    }
  }

  async function copySelectedRange() {
    commitPendingEdit();
    const sub = sliceRange(table.value, selection.value);
    const { html, tsv } = toExcelClipboard(sub);
    if (await copyHtml(html, tsv)) {
      toast('選択範囲をコピーしました。', { tone: 'success' });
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
      (isTableEmpty(current) &&
        at.top === 0 &&
        at.left === 0 &&
        (parsed.format === 'html' ||
          parsed.format === 'markdown' ||
          parsed.format === 'tsv' ||
          parsed.format === 'csv'));

    if (shouldReplace) {
      const { table: next, truncated } = replaceWithGrid(parsed.rows, {
        alignments: parsed.alignments,
        hasHeader: parsed.hasHeader ?? current.hasHeader,
      });
      remember(history, current);
      batch(() => {
        table.value = next;
        selection.value = singleSelection(0, 0);
        historyTick.value += 1;
      });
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
    remember(history, current);
    batch(() => {
      table.value = next;
      selection.value = range;
      historyTick.value += 1;
    });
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
    const parsed = parseTableInput({ text, fileName: file.name, allowPlainLines: false });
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
      const parsed = parseTableInput({ text: input.text, allowPlainLines: false });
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
    const parsed = parseTableInput({ html, text, allowPlainLines: false });
    if (!parsed) return;
    // 単一セルだけの HTML は、現在セル内のカーソル位置への通常テキスト貼り付けに任せる。
    const maxCols = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (parsed.format === 'html' && parsed.rows.length <= 1 && maxCols <= 1) return;
    event.preventDefault();
    applyImportedTable(parsed, 'paste');
    pendingFocus = isSingleCellRange(selection.value) ? 'cell-end' : 'grid';
  }

  function handleCellKeyDown(
    event: JSX.TargetedKeyboardEvent<HTMLTextAreaElement>,
    row: number,
    col: number,
  ) {
    if (event.isComposing || event.keyCode === 229) return;
    const area = event.currentTarget;
    const mod = hasMod(event);

    if (mod && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === 'z' && !event.shiftKey) {
        event.preventDefault();
        runUndo();
        return;
      }
      if ((lower === 'z' && event.shiftKey) || (lower === 'y' && !event.shiftKey)) {
        event.preventDefault();
        runRedo();
        return;
      }
      if (event.shiftKey && lower === 'm') {
        event.preventDefault();
        void copyAsMarkdown();
        return;
      }
      if (event.shiftKey && lower === 'e') {
        event.preventDefault();
        void copyAsExcel();
        return;
      }
    }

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

    if (event.altKey && !mod && !event.shiftKey) {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        shiftSelectedRow(-1);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        shiftSelectedRow(1);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        shiftSelectedCol(-1);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        shiftSelectedCol(1);
        return;
      }
    }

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
    if (event.isComposing || event.keyCode === 229 || event.target !== event.currentTarget) return;
    const mod = hasMod(event);
    const current = table.value;
    const sel = selection.value;

    if (mod && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === 'c' && !event.shiftKey) {
        event.preventDefault();
        void copySelectedRange();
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

    if (event.key === 'Escape') {
      event.preventDefault();
      selectCell(sel.start, 'cell-end');
      return;
    }

    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      selectCell(sel.start, 'cell-end');
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      moveByTab(event.shiftKey);
      return;
    }

    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight'
    ) {
      event.preventDefault();
      const dRow = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      const dCol = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (event.altKey && !mod && !event.shiftKey) {
        if (dRow !== 0) shiftSelectedRow(dRow as -1 | 1);
        else if (dCol !== 0) shiftSelectedCol(dCol as -1 | 1);
        return;
      }
      if (event.shiftKey) {
        const nextEnd = clampPos(current, { row: sel.end.row + dRow, col: sel.end.col + dCol });
        selectRange({ start: sel.start, end: nextEnd }, 'grid');
      } else {
        const nextPos = clampPos(current, {
          row: sel.start.row + dRow,
          col: sel.start.col + dCol,
        });
        selectCell(nextPos, 'cell-end');
      }
    }
  }

  // ツール内（入力欄の外）でのショートカット。非表示の間は反応しない。
  function onKeyDown(event: KeyboardEvent) {
    if (isEditable(event.target)) return;
    const mod = hasMod(event);
    if (!mod || event.altKey) return;
    const lower = event.key.toLowerCase();
    if (lower === 'z' && !event.shiftKey) {
      event.preventDefault();
      runUndo();
    } else if ((lower === 'z' && event.shiftKey) || (lower === 'y' && !event.shiftKey)) {
      event.preventDefault();
      runRedo();
    } else if (event.shiftKey && lower === 'm') {
      event.preventDefault();
      void copyAsMarkdown();
    } else if (event.shiftKey && lower === 'e') {
      event.preventDefault();
      void copyAsExcel();
    }
  }

  // セル入力欄の外で貼り付けたとき、選択セル起点（空なら表全体）へ表データを取り込む。
  function onPaste(event: ClipboardEvent) {
    if (isEditable(event.target)) return;
    const html = event.clipboardData?.getData('text/html') ?? '';
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const parsed = parseTableInput({ html, text, allowPlainLines: true });
    if (!parsed) return;
    event.preventDefault();
    applyImportedTable(parsed, 'paste');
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
    useDropZone<HTMLDivElement>({
      element: () => rootElement,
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
          class="tm-excel-btn"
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
        <div
          class="tm"
          ref={(el) => {
            rootElement = el;
          }}
        >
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
                <span class="tm-switch" aria-hidden="true" />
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
            <div class="tm-grid-inner">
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
                            draggable={colCount > 1}
                            title={`${columnLabel(col)}列（クリックで列選択、ドラッグで並べ替え）`}
                            onClick={(event) => {
                              if (event.shiftKey) {
                                selectRange(
                                  {
                                    start: { row: 0, col: sel.start.col },
                                    end: { row: rowCount - 1, col },
                                  },
                                  'grid',
                                );
                              } else {
                                selectRange(
                                  {
                                    start: { row: 0, col },
                                    end: { row: rowCount - 1, col },
                                  },
                                  'grid',
                                );
                              }
                            }}
                            onDragStart={(event) => {
                              if (colCount <= 1) return;
                              event.dataTransfer?.setData('text/plain', `col:${col}`);
                              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                              dragReorder.value = { axis: 'col', from: col, over: col };
                            }}
                            onDragOver={(event) => {
                              if (dragReorder.value?.axis !== 'col') return;
                              event.preventDefault();
                              if (dragReorder.value.over !== col) {
                                dragReorder.value = { ...dragReorder.value, over: col };
                              }
                            }}
                            onDrop={(event) => {
                              const state = dragReorder.value;
                              if (state?.axis !== 'col') return;
                              event.preventDefault();
                              dragReorder.value = null;
                              reorderCol(state.from, col);
                            }}
                            onDragEnd={() => {
                              dragReorder.value = null;
                            }}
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
                    {current.rows.map((cells, row) => {
                      const isHeaderRow = current.hasHeader && row === 0;
                      const inSelectedRow = row >= norm.top && row <= norm.bottom;
                      const isDragSource = reordering?.axis === 'row' && reordering.from === row;
                      const dropEdge =
                        reordering?.axis === 'row' &&
                        reordering.over === row &&
                        reordering.from !== row
                          ? reordering.from < row
                            ? 'after'
                            : 'before'
                          : undefined;
                      return (
                        <tr
                          key={row}
                          class={isHeaderRow ? 'tm-header-row' : undefined}
                          data-range-top={row === norm.top ? '' : undefined}
                          data-range-bottom={row === norm.bottom ? '' : undefined}
                          data-drag-source={isDragSource ? '' : undefined}
                          data-drop-edge={dropEdge}
                        >
                          <th
                            scope="row"
                            class="tm-row-head"
                            data-selected={inSelectedRow ? '' : undefined}
                            draggable={rowCount > 1}
                            title={`${row + 1}行目（クリックで行選択、ドラッグで並べ替え）`}
                            onClick={(event) => {
                              if (event.shiftKey) {
                                selectRange(
                                  {
                                    start: { row: sel.start.row, col: 0 },
                                    end: { row, col: colCount - 1 },
                                  },
                                  'grid',
                                );
                              } else {
                                selectRange(
                                  {
                                    start: { row, col: 0 },
                                    end: { row, col: colCount - 1 },
                                  },
                                  'grid',
                                );
                              }
                            }}
                            onDragStart={(event) => {
                              if (rowCount <= 1) return;
                              event.dataTransfer?.setData('text/plain', `row:${row}`);
                              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                              dragReorder.value = { axis: 'row', from: row, over: row };
                            }}
                            onDragOver={(event) => {
                              if (dragReorder.value?.axis !== 'row') return;
                              event.preventDefault();
                              if (dragReorder.value.over !== row) {
                                dragReorder.value = { ...dragReorder.value, over: row };
                              }
                            }}
                            onDrop={(event) => {
                              const state = dragReorder.value;
                              if (state?.axis !== 'row') return;
                              event.preventDefault();
                              dragReorder.value = null;
                              reorderRow(state.from, row);
                            }}
                            onDragEnd={() => {
                              dragReorder.value = null;
                            }}
                          >
                            {row + 1}
                          </th>

                          {cells.map((value, col) => {
                            const align = current.alignments[col] ?? 'left';
                            const isActiveCell =
                              single && sel.start.row === row && sel.start.col === col;
                            const isInRange =
                              row >= norm.top &&
                              row <= norm.bottom &&
                              col >= norm.left &&
                              col <= norm.right;
                            const placeholder = isHeaderRow ? `見出し ${col + 1}` : '';

                            return (
                              <td
                                key={col}
                                class="tm-cell"
                                aria-selected={isInRange}
                                data-align={align}
                                data-active={isActiveCell ? '' : undefined}
                                data-in-range={isInRange && !single ? '' : undefined}
                                onMouseDown={(event) => {
                                  if (event.button !== 0) return;
                                  if (event.shiftKey) {
                                    event.preventDefault();
                                    selectRange({ start: sel.start, end: { row, col } }, 'grid');
                                    return;
                                  }
                                  // 文字入力中のアクティブセル内でのドラッグは、セル内の文字列選択を優先する。
                                  const selectingTextInCell =
                                    isActiveCell &&
                                    document.activeElement === activeTextarea &&
                                    value.length > 0;
                                  pointerSelecting = !selectingTextInCell;
                                  if (!isActiveCell || event.target !== activeTextarea) {
                                    event.preventDefault();
                                    selectCell({ row, col }, 'cell');
                                  }
                                }}
                                onMouseEnter={() => {
                                  if (!pointerSelecting) return;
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
                                        onCellInput(
                                          row,
                                          col,
                                          (event.currentTarget as HTMLTextAreaElement).value,
                                        )
                                      }
                                      onBlur={commitPendingEdit}
                                      onPaste={handleCellPaste}
                                      onKeyDown={(event) => handleCellKeyDown(event, row, col)}
                                    />
                                  </div>
                                ) : (
                                  <div
                                    class={`tm-cell-display${!value && placeholder ? ' is-placeholder' : ''}`}
                                  >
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
                      );
                    })}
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
                  onClick={() => void copySelectedRange()}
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

function PasteIllustration() {
  return (
    <svg class="tm-paste-art" viewBox="0 0 96 72" fill="none" aria-hidden="true">
      <title>表の貼り付け</title>
      <desc>コピーした表を別の表に重ねる様子</desc>
      <g transform="rotate(-12 34 31)" stroke="var(--tb-accent)">
        <rect
          x="12"
          y="10"
          width="46"
          height="38"
          rx="5"
          fill="var(--tb-accent-tint)"
          strokeDasharray="4 3"
        />
        <path d="M12 21h46M12 34h46M28 21v27M43 21v27" opacity=".5" />
      </g>
      <g transform="rotate(7 57 42)">
        <rect x="31" y="21" width="52" height="40" rx="5" fill="var(--tb-raised)" />
        <path d="M31 31h52v-5a5 5 0 0 0-5-5H36a5 5 0 0 0-5 5z" fill="var(--tb-accent)" />
        <path d="M31 41h52M31 51h52M48 31v30M65 31v30" stroke="var(--tb-accent)" opacity=".45" />
        <rect
          x="31"
          y="21"
          width="52"
          height="40"
          rx="5"
          stroke="var(--tb-accent)"
          strokeWidth="1.5"
        />
      </g>
      <path
        d="M72 5v10m-5-5h10M15 55v7m-3.5-3.5h7"
        stroke="var(--tb-accent)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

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
  intents: [
    {
      id: 'open-table',
      label: '表として開く',
      detail: '表作成：表として編集し、Markdown や Excel 形式でコピー',
      icon: 'table',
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
