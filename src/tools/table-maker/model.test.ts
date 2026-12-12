// 表モデル（追加・削除・移動・揃え・転置・範囲クリア・範囲貼り付けの自動拡張と上限）の単体テスト。
import { expect, test } from 'vitest';
import {
  applyPasteGrid,
  clearRange,
  columnLabel,
  createEmptyTable,
  deleteCol,
  deleteRow,
  insertCol,
  insertRow,
  isTableEmpty,
  MAX_COLS,
  MAX_ROWS,
  moveCol,
  moveRow,
  replaceWithGrid,
  resizeTable,
  setAlignment,
  setCell,
  setRangeAlignment,
  sliceRange,
  transposeTable,
  type TableData,
} from './model';

test('初期表は 3行 × 3列・見出しあり・空で作成され、列ラベルは Excel 形式になる', () => {
  const table = createEmptyTable();
  expect(table.rows).toHaveLength(3);
  expect(table.alignments).toEqual(['left', 'left', 'left']);
  expect(table.hasHeader).toBe(true);
  expect(isTableEmpty(table)).toBe(true);
  expect(columnLabel(0)).toBe('A');
  expect(columnLabel(25)).toBe('Z');
  expect(columnLabel(26)).toBe('AA');
  expect(columnLabel(27)).toBe('AB');
});

test('サイズ変更は左上のデータ・揃え・見出し設定を保ち、枠外の入力だけを重複なく数える', () => {
  const original: TableData = {
    hasHeader: false,
    alignments: ['center', 'right', 'left'],
    rows: [
      ['品名', '金額', ''],
      ['りんご', '100', '備考'],
    ],
  };
  const smaller = resizeTable(original, 1, 2);
  expect(smaller.removed).toBe(3);
  const larger = resizeTable(smaller.table, 2, 3);
  expect(larger.removed).toBe(0);
  expect(larger.table).toEqual({
    hasHeader: false,
    alignments: ['center', 'right', 'left'],
    rows: [
      ['品名', '金額', ''],
      ['', '', ''],
    ],
  });
  expect(original.rows[1]).toEqual(['りんご', '100', '備考']);
});

test('行・列の追加、削除、移動ができ、最後の1行・1列は削除されない', () => {
  let table: TableData = {
    hasHeader: true,
    alignments: ['left', 'right'],
    rows: [
      ['A1', 'B1'],
      ['A2', 'B2'],
    ],
  };

  table = insertRow(table, 1).table;
  expect(table.rows).toEqual([
    ['A1', 'B1'],
    ['', ''],
    ['A2', 'B2'],
  ]);

  table = setCell(table, 1, 0, 'X');
  table = moveRow(table, 1, 2);
  expect(table.rows).toEqual([
    ['A1', 'B1'],
    ['A2', 'B2'],
    ['X', ''],
  ]);

  table = insertCol(table, 1).table;
  expect(table.alignments).toEqual(['left', 'left', 'right']);
  expect(table.rows[0]).toEqual(['A1', '', 'B1']);

  table = moveCol(table, 2, 0);
  expect(table.alignments).toEqual(['right', 'left', 'left']);
  expect(table.rows[0]).toEqual(['B1', 'A1', '']);

  table = deleteCol(deleteCol(deleteCol(table, 2), 1), 0);
  expect(table.alignments).toHaveLength(1);

  table = deleteRow(deleteRow(deleteRow(table, 2), 1), 0);
  expect(table.rows).toHaveLength(1);
});

test('範囲クリア・範囲揃え変更・部分切り出しが矩形範囲に対して正しく動く', () => {
  const base: TableData = {
    hasHeader: true,
    alignments: ['left', 'left', 'left'],
    rows: [
      ['H1', 'H2', 'H3'],
      ['1', '2', '3'],
      ['4', '5', '6'],
    ],
  };

  // 逆向き（右下→左上）の範囲指定でも正規化して処理する。
  const cleared = clearRange(base, { start: { row: 2, col: 2 }, end: { row: 1, col: 1 } });
  expect(cleared.rows).toEqual([
    ['H1', 'H2', 'H3'],
    ['1', '', ''],
    ['4', '', ''],
  ]);

  const aligned = setRangeAlignment(
    setAlignment(base, 0, 'right'),
    { start: { row: 0, col: 1 }, end: { row: 2, col: 2 } },
    'center',
  );
  expect(aligned.alignments).toEqual(['right', 'center', 'center']);

  const subWithHeader = sliceRange(aligned, { start: { row: 0, col: 1 }, end: { row: 1, col: 2 } });
  expect(subWithHeader).toEqual({
    hasHeader: true,
    alignments: ['center', 'center'],
    rows: [
      ['H2', 'H3'],
      ['2', '3'],
    ],
  });

  const subWithoutHeader = sliceRange(aligned, {
    start: { row: 1, col: 1 },
    end: { row: 2, col: 2 },
  });
  expect(subWithoutHeader.hasHeader).toBe(false);
});

test('転置で行と列が入れ替わり、揃えは左揃えにリセットされる', () => {
  const base: TableData = {
    hasHeader: true,
    alignments: ['left', 'center', 'right'],
    rows: [
      ['A1', 'B1', 'C1'],
      ['A2', 'B2', 'C2'],
    ],
  };
  const { table, truncated } = transposeTable(base);
  expect(truncated).toBe(false);
  expect(table).toEqual({
    hasHeader: true,
    alignments: ['left', 'left'],
    rows: [
      ['A1', 'A2'],
      ['B1', 'B2'],
      ['C1', 'C2'],
    ],
  });
});

test('範囲貼り付けで既存サイズを超えるとき自動的に行列を拡張し、上限を超えたら切り詰める', () => {
  const base = createEmptyTable(2, 2);
  const { table, range, truncated } = applyPasteGrid(
    base,
    { row: 1, col: 1 },
    [
      ['P1', 'P2'],
      ['P3\r\nP3b', 'P4'],
    ],
    { alignments: ['center', 'right'] },
  );
  expect(truncated).toBe(false);
  expect(range).toEqual({ start: { row: 1, col: 1 }, end: { row: 2, col: 2 } });
  expect(table.rows).toEqual([
    ['', '', ''],
    ['', 'P1', 'P2'],
    ['', 'P3\nP3b', 'P4'],
  ]);
  expect(table.alignments).toEqual(['left', 'left', 'right']);

  const oversized = Array.from({ length: MAX_ROWS + 5 }, () =>
    Array.from({ length: MAX_COLS + 3 }, () => 'x'),
  );
  const replaced = replaceWithGrid(oversized);
  expect(replaced.truncated).toBe(true);
  expect(replaced.table.rows).toHaveLength(MAX_ROWS);
  expect(replaced.table.alignments).toHaveLength(MAX_COLS);
});
