// 表の編集の取り消しとやり直し。変える前のスナップショットをメモリ内だけに積む（保存しない）。
import type { TableData } from './model';

/** 取り消せる回数。 */
const LIMIT = 100;

export interface History {
  past: TableData[];
  future: TableData[];
}

export const emptyHistory = (): History => ({ past: [], future: [] });

// 表は不変なので、履歴と編集中の表で変更のない行を共有できる。
export const sameTable = (a: TableData, b: TableData): boolean =>
  a.hasHeader === b.hasHeader &&
  a.alignments.length === b.alignments.length &&
  a.rows.length === b.rows.length &&
  (a.alignments === b.alignments ||
    a.alignments.every((align, index) => align === b.alignments[index])) &&
  a.rows.every((row, r) => row === b.rows[r] || row.every((cell, c) => cell === b.rows[r]?.[c]));

/** 変える前の状態を積む。新しく変えたら、やり直しの分は捨てる。 */
export function remember(history: History, before: TableData): void {
  history.past.push(before);
  if (history.past.length > LIMIT) history.past.shift();
  history.future = [];
}

/** 一つ前の状態を返す（今の状態はやり直しの分に積む）。取り消せなければ null。 */
export function undo(history: History, current: TableData): TableData | null {
  const previous = history.past.pop();
  if (!previous) return null;
  history.future.push(current);
  return previous;
}

/** 取り消した状態を返す（今の状態は取り消しの分に積む）。やり直せなければ null。 */
export function redo(history: History, current: TableData): TableData | null {
  const next = history.future.pop();
  if (!next) return null;
  history.past.push(current);
  return next;
}
