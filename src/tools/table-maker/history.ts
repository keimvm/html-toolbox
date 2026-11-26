// 表の編集の取り消しとやり直し。変える前のスナップショットをメモリ内だけに積む（保存しない）。
import type { TableData } from './model';

/** 取り消せる回数。 */
const LIMIT = 100;

export interface History {
  past: TableData[];
  future: TableData[];
}

export const emptyHistory = (): History => ({ past: [], future: [] });

export const snapshot = (table: TableData): TableData => structuredClone(table);

export const sameTable = (a: TableData, b: TableData): boolean =>
  a.hasHeader === b.hasHeader &&
  a.alignments.length === b.alignments.length &&
  a.rows.length === b.rows.length &&
  a.alignments.every((align, index) => align === b.alignments[index]) &&
  a.rows.every((row, r) => row.every((cell, c) => cell === b.rows[r]?.[c]));

/** 変える前の状態を積む。新しく変えたら、やり直しの分は捨てる。 */
export function remember(history: History, before: TableData): void {
  history.past.push(snapshot(before));
  if (history.past.length > LIMIT) history.past.shift();
  history.future = [];
}

/** 一つ前の状態を返す（今の状態はやり直しの分に積む）。取り消せなければ null。 */
export function undo(history: History, current: TableData): TableData | null {
  const previous = history.past.pop();
  if (!previous) return null;
  history.future.push(snapshot(current));
  return previous;
}

/** 取り消した状態を返す（今の状態は取り消しの分に積む）。やり直せなければ null。 */
export function redo(history: History, current: TableData): TableData | null {
  const next = history.future.pop();
  if (!next) return null;
  history.past.push(snapshot(current));
  return next;
}
