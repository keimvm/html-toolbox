// 表のデータ構造と純粋な編集操作。常に 1行 × 1列以上を保ち、セル内改行は '\n' に統一する。

export type Align = 'left' | 'center' | 'right';

export interface TableData {
  /** rows[r][c] にセルの文字列。全行が alignments.length と同じ列数を持つ。 */
  readonly rows: readonly (readonly string[])[];
  /** 列ごとの揃え。列数と同じ長さ。 */
  readonly alignments: readonly Align[];
  /** 1行目を見出し行として扱うか。 */
  readonly hasHeader: boolean;
}

export interface CellPos {
  row: number;
  col: number;
}

export interface CellRange {
  start: CellPos;
  end: CellPos;
}

export interface NormalizedRange {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const DEFAULT_ROWS = 3;
export const DEFAULT_COLS = 3;
export const MAX_ROWS = 500;
export const MAX_COLS = 50;

export const normalizeNewlines = (text: string): string => text.replace(/\r\n?/gu, '\n');

export function normalizeTable(table: TableData): TableData {
  const maxRowCols = table.rows.reduce((max, row) => Math.max(max, row.length), 0);
  const colCount = Math.min(MAX_COLS, Math.max(1, table.alignments.length, maxRowCols));
  const alignments: Align[] = Array.from({ length: colCount }, (_, col) => {
    const align = table.alignments[col];
    return align === 'center' || align === 'right' ? align : 'left';
  });
  const sourceRows =
    table.rows.length > 0
      ? table.rows.slice(0, MAX_ROWS)
      : [Array.from({ length: colCount }, () => '')];
  const rows = sourceRows.map((row) =>
    Array.from({ length: colCount }, (_, col) => normalizeNewlines(row[col] ?? '')),
  );
  return {
    rows,
    alignments,
    hasHeader: Boolean(table.hasHeader),
  };
}

export function createEmptyTable(
  rowCount = DEFAULT_ROWS,
  colCount = DEFAULT_COLS,
  hasHeader = true,
): TableData {
  const rows = Math.min(MAX_ROWS, Math.max(1, rowCount));
  const cols = Math.min(MAX_COLS, Math.max(1, colCount));
  return {
    rows: Array.from({ length: rows }, () => Array.from({ length: cols }, () => '')),
    alignments: Array.from({ length: cols }, () => 'left' as const),
    hasHeader,
  };
}

/** 初めて使う人が1クリックで列揃え・セル内改行・コピー結果を試せる実用サンプル。 */
export function createSampleTable(): TableData {
  return {
    hasHeader: true,
    alignments: ['left', 'center', 'right', 'left'],
    rows: [
      ['項目', '担当', '工数（h）', 'メモ'],
      ['要件整理', '佐藤', '4', '関係者と認識合わせ\n優先度を確定'],
      ['画面作成', '鈴木', '12', 'ライト・ダーク両対応'],
      ['動作確認', '高橋', '6', 'Windows / Mac で検証'],
    ],
  };
}

export function isTableEmpty(table: TableData): boolean {
  return table.rows.every((row) => row.every((cell) => cell === ''));
}

/** 左上を基準にサイズを変える。表からはみ出す入力済みセルの数も確定前に知らせる。 */
export function resizeTable(table: TableData, rowCount: number, colCount: number) {
  const height = Math.min(MAX_ROWS, Math.max(1, rowCount));
  const width = Math.min(MAX_COLS, Math.max(1, colCount));
  let removed = 0;
  table.rows.forEach((row, r) => {
    for (let c = r < height ? width : 0; c < row.length; c++) {
      if (row[c] !== '') removed++;
    }
  });
  const rows = Array.from({ length: height }, (_, r) => {
    const row = table.rows[r];
    return row?.length === width ? row : Array.from({ length: width }, (_, c) => row?.[c] ?? '');
  });
  const alignments: readonly Align[] =
    width === table.alignments.length
      ? table.alignments
      : Array.from({ length: width }, (_, c) => table.alignments[c] ?? 'left');
  return { table: { ...table, rows, alignments }, removed };
}

/** 列番号（0始まり）を A..Z, AA..AZ 形式に変換する。 */
export function columnLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function normalizeRange(range: CellRange): NormalizedRange {
  return {
    top: Math.min(range.start.row, range.end.row),
    bottom: Math.max(range.start.row, range.end.row),
    left: Math.min(range.start.col, range.end.col),
    right: Math.max(range.start.col, range.end.col),
  };
}

export function isSingleCellRange(range: CellRange): boolean {
  return range.start.row === range.end.row && range.start.col === range.end.col;
}

export function clampPos(table: TableData, pos: CellPos): CellPos {
  const maxRow = Math.max(0, table.rows.length - 1);
  const maxCol = Math.max(0, table.alignments.length - 1);
  return {
    row: Math.min(maxRow, Math.max(0, pos.row)),
    col: Math.min(maxCol, Math.max(0, pos.col)),
  };
}

export function clampRange(table: TableData, range: CellRange): CellRange {
  return {
    start: clampPos(table, range.start),
    end: clampPos(table, range.end),
  };
}

export function setCell(table: TableData, row: number, col: number, value: string): TableData {
  const targetRow = table.rows[row];
  if (!targetRow || col < 0 || col >= table.alignments.length) return table;
  const nextValue = normalizeNewlines(value);
  if (targetRow[col] === nextValue) return table;
  const rows = table.rows.slice();
  const cells = targetRow.slice();
  cells[col] = nextValue;
  rows[row] = cells;
  return { ...table, rows };
}

export function clearRange(table: TableData, range: CellRange): TableData {
  const { top, bottom, left, right } = normalizeRange(clampRange(table, range));
  let changed = false;
  const rows = table.rows.map((cells, r) => {
    if (r < top || r > bottom) return cells;
    let rowChanged = false;
    const nextCells = cells.map((cell, c) => {
      if (c >= left && c <= right && cell !== '') {
        rowChanged = true;
        changed = true;
        return '';
      }
      return cell;
    });
    return rowChanged ? nextCells : cells;
  });
  return changed ? { ...table, rows } : table;
}

export function insertRow(
  table: TableData,
  at: number,
): { table: TableData; insertedAt: number; limited: boolean } {
  if (table.rows.length >= MAX_ROWS) {
    return { table, insertedAt: -1, limited: true };
  }
  const index = Math.min(table.rows.length, Math.max(0, at));
  const emptyRow = Array.from({ length: table.alignments.length }, () => '');
  const rows = [...table.rows.slice(0, index), emptyRow, ...table.rows.slice(index)];
  return { table: { ...table, rows }, insertedAt: index, limited: false };
}

export function deleteRow(table: TableData, index: number): TableData {
  if (table.rows.length <= 1 || index < 0 || index >= table.rows.length) return table;
  const rows = [...table.rows.slice(0, index), ...table.rows.slice(index + 1)];
  return { ...table, rows };
}

export function moveRow(table: TableData, from: number, to: number): TableData {
  if (from === to || from < 0 || to < 0 || from >= table.rows.length || to >= table.rows.length) {
    return table;
  }
  const rows = [...table.rows];
  const [moved] = rows.splice(from, 1);
  if (!moved) return table;
  rows.splice(to, 0, moved);
  return { ...table, rows };
}

export function insertCol(
  table: TableData,
  at: number,
): { table: TableData; insertedAt: number; limited: boolean } {
  if (table.alignments.length >= MAX_COLS) {
    return { table, insertedAt: -1, limited: true };
  }
  const index = Math.min(table.alignments.length, Math.max(0, at));
  const alignments: Align[] = [
    ...table.alignments.slice(0, index),
    'left',
    ...table.alignments.slice(index),
  ];
  const rows = table.rows.map((cells) => [...cells.slice(0, index), '', ...cells.slice(index)]);
  return { table: { ...table, rows, alignments }, insertedAt: index, limited: false };
}

export function deleteCol(table: TableData, index: number): TableData {
  if (table.alignments.length <= 1 || index < 0 || index >= table.alignments.length) return table;
  const alignments = [...table.alignments.slice(0, index), ...table.alignments.slice(index + 1)];
  const rows = table.rows.map((cells) => [...cells.slice(0, index), ...cells.slice(index + 1)]);
  return { ...table, rows, alignments };
}

export function moveCol(table: TableData, from: number, to: number): TableData {
  const colCount = table.alignments.length;
  if (from === to || from < 0 || to < 0 || from >= colCount || to >= colCount) return table;
  const alignments = [...table.alignments];
  const [movedAlign] = alignments.splice(from, 1);
  if (!movedAlign) return table;
  alignments.splice(to, 0, movedAlign);
  const rows = table.rows.map((cells) => {
    const next = [...cells];
    const [movedCell] = next.splice(from, 1);
    next.splice(to, 0, movedCell ?? '');
    return next;
  });
  return { ...table, rows, alignments };
}

export function setAlignment(table: TableData, col: number, align: Align): TableData {
  if (col < 0 || col >= table.alignments.length || table.alignments[col] === align) return table;
  const alignments = table.alignments.map((current, index) => (index === col ? align : current));
  return { ...table, alignments };
}

export function setRangeAlignment(table: TableData, range: CellRange, align: Align): TableData {
  const { left, right } = normalizeRange(clampRange(table, range));
  let changed = false;
  const alignments = table.alignments.map((current, index) => {
    if (index >= left && index <= right && current !== align) {
      changed = true;
      return align;
    }
    return current;
  });
  return changed ? { ...table, alignments } : table;
}

export function setHasHeader(table: TableData, hasHeader: boolean): TableData {
  if (table.hasHeader === hasHeader) return table;
  return { ...table, hasHeader };
}

/** 行と列を入れ替える。元の列揃えは行になるため既定（左揃え）に戻す。 */
export function transposeTable(table: TableData): { table: TableData; truncated: boolean } {
  const srcRows = table.rows.length;
  const srcCols = table.alignments.length;
  const nextRows = Math.min(MAX_ROWS, srcCols);
  const nextCols = Math.min(MAX_COLS, srcRows);
  const truncated = srcCols > MAX_ROWS || srcRows > MAX_COLS;
  const rows = Array.from({ length: nextRows }, (_, r) =>
    Array.from({ length: nextCols }, (_, c) => table.rows[c]?.[r] ?? ''),
  );
  const alignments: Align[] = Array.from({ length: nextCols }, () => 'left');
  return {
    table: { rows, alignments, hasHeader: table.hasHeader },
    truncated,
  };
}

/** 選択範囲だけを新しい TableData として切り出す（部分コピー用）。 */
export function sliceRange(table: TableData, range: CellRange): TableData {
  const { top, bottom, left, right } = normalizeRange(clampRange(table, range));
  const rows = table.rows.slice(top, bottom + 1).map((row) => row.slice(left, right + 1));
  const alignments = table.alignments.slice(left, right + 1);
  return {
    rows,
    alignments,
    hasHeader: table.hasHeader && top === 0,
  };
}

/** 取り込んだ2次元配列で表全体を置き換える。上限を超える分は切り詰める。 */
export function replaceWithGrid(
  grid: string[][],
  options: { alignments?: Align[]; hasHeader?: boolean } = {},
): { table: TableData; truncated: boolean } {
  const rawRows = grid.length;
  const rawCols = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const truncated = rawRows > MAX_ROWS || rawCols > MAX_COLS;
  const colCount = Math.min(MAX_COLS, Math.max(1, rawCols, options.alignments?.length ?? 0));
  const rowCount = Math.min(MAX_ROWS, Math.max(1, rawRows));
  const rows = Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: colCount }, (_, c) => normalizeNewlines(grid[r]?.[c] ?? '')),
  );
  const alignments: Align[] = Array.from({ length: colCount }, (_, c) => {
    const align = options.alignments?.[c];
    return align === 'center' || align === 'right' ? align : 'left';
  });
  return {
    table: {
      rows,
      alignments,
      hasHeader: options.hasHeader ?? true,
    },
    truncated,
  };
}

/** 指定セルを左上起点として2次元配列を貼り付け、はみ出す分は上限まで自動拡張する。 */
export function applyPasteGrid(
  table: TableData,
  at: CellPos,
  grid: string[][],
  options: { alignments?: Align[] } = {},
): { table: TableData; range: CellRange; truncated: boolean } {
  const start = clampPos(table, at);
  const pasteRows = grid.length;
  const pasteCols = grid.reduce((max, row) => Math.max(max, row.length), 0);
  if (pasteRows === 0 || pasteCols === 0) {
    return { table, range: { start, end: start }, truncated: false };
  }

  const wantedRows = Math.max(table.rows.length, start.row + pasteRows);
  const wantedCols = Math.max(table.alignments.length, start.col + pasteCols);
  const nextRowCount = Math.min(MAX_ROWS, wantedRows);
  const nextColCount = Math.min(MAX_COLS, wantedCols);
  const truncated = wantedRows > MAX_ROWS || wantedCols > MAX_COLS;

  const alignments: readonly Align[] =
    nextColCount === table.alignments.length
      ? table.alignments
      : Array.from({ length: nextColCount }, (_, c) => {
          if (c < table.alignments.length) return table.alignments[c] ?? 'left';
          const imported = options.alignments?.[c - start.col];
          return imported === 'center' || imported === 'right' ? imported : 'left';
        });

  const endRow = Math.min(nextRowCount - 1, start.row + pasteRows - 1);
  const endCol = Math.min(nextColCount - 1, start.col + pasteCols - 1);
  const rows = Array.from({ length: nextRowCount }, (_, r) => {
    const row = table.rows[r];
    if ((r < start.row || r > endRow) && row?.length === nextColCount) return row;
    const sourceRow = grid[r - start.row];
    return Array.from({ length: nextColCount }, (_, c) =>
      sourceRow && c >= start.col && c <= endCol
        ? normalizeNewlines(sourceRow[c - start.col] ?? '')
        : (row?.[c] ?? ''),
    );
  });

  return {
    table: { ...table, rows, alignments },
    range: { start, end: { row: endRow, col: endCol } },
    truncated,
  };
}
