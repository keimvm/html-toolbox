// 比較結果（Comparison）を、行番号・左右アライメント・変更一覧・ミニマップ計算まで含めた表示モデルに整える。
import { graphemes } from '../../lib/graphemes';
import type { Block, Comparison, Part } from './compare';

/** 変わらない行のうち、違いの前後に見せておく行数。残りは畳む。 */
const CONTEXT = 3;

/** テキスト末尾の改行を除いた1行分の表示文字列。 */
const stripTrailingNewline = (line: string) => (line.endsWith('\n') ? line.slice(0, -1) : line);

export type CellTone = 'same' | 'removed' | 'added' | 'empty';
export type InlineTone = 'same' | 'removed' | 'added' | 'changed';

export interface SplitLine {
  beforeNumber: number | null;
  afterNumber: number | null;
  /** null はこの側に該当行がない（斜線で埋める）。空配列 [] は空行。 */
  beforeParts: Part[] | null;
  afterParts: Part[] | null;
  beforeTone: CellTone;
  afterTone: CellTone;
  changeIds: number[];
}

export interface InlineLine {
  beforeNumber: number | null;
  afterNumber: number | null;
  parts: Part[];
  tone: InlineTone;
  changeIds: number[];
}

export type ViewBlock =
  | {
      kind: 'same';
      index: number;
      beforeStart: number;
      afterStart: number;
      lines: string[];
    }
  | {
      kind: 'change';
      index: number;
      splitLines: SplitLine[];
      inlineLines: InlineLine[];
      changeIds: number[];
    };

export interface ChangeItem {
  id: number;
  kind: 'replace' | 'add' | 'remove';
  beforeLine: number | null;
  afterLine: number | null;
  removedText: string;
  addedText: string;
}

export interface DiffStats {
  changes: number;
  removedCount: number;
  addedCount: number;
  beforeLines: number;
}

export interface DiffViewModel {
  blocks: ViewBlock[];
  changeItems: ChangeItem[];
  stats: DiffStats;
  rough: boolean;
  /** 改行コードの違いだけで、本文に違いがない。 */
  eolOnlyDiff: boolean;
  /** 畳まれる対象となる「変わらない行」ブロックの添字。 */
  foldableIndices: number[];
}

export interface MinimapMark {
  id: number;
  kind: ChangeItem['kind'];
  /** 表示中の全体高さに対する相対位置（0〜1）。 */
  top: number;
  /** 表示中の全体高さに対する相対高さ（0〜1）。 */
  height: number;
}

/** 変わらない行のブロックを、先頭・折りたたみ・末尾のどこで区切るか計算する。 */
export function foldPlan(
  lineCount: number,
  { first, last, open }: { first: boolean; last: boolean; open: boolean },
): { head: number; hidden: number; tail: number } {
  const head = first ? 0 : CONTEXT;
  const tail = last ? 0 : CONTEXT;
  const hidden = lineCount - head - tail;
  if (open || hidden <= 2) return { head: lineCount, hidden: 0, tail: 0 };
  return { head, hidden, tail };
}

/**
 * change ブロック内の parts を、共通の改行（same 内の \n）の直後でサブグループに分ける。
 * 共通の改行は前と後の両方で確実に行が終わる境界なので、左右の行の高さを揃える基準になる。
 */
function splitSubGroups(parts: Part[]): Part[][] {
  const groups: Part[][] = [];
  let current: Part[] = [];
  for (const part of parts) {
    if (part.kind !== 'same' || !part.text.includes('\n')) {
      current.push(part);
      continue;
    }
    const segments = part.text.split('\n');
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const hasNewline = i < segments.length - 1;
      if (hasNewline) {
        current.push({ kind: 'same', text: `${seg}\n` });
        groups.push(current);
        current = [];
      } else if (seg) {
        current.push({ kind: 'same', text: seg });
      }
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/** 左右表示でもインライン表示でも、削除・追加の改行は行末に残し、共通の改行は区切りにだけ使う。 */
function forEachLine(parts: Part[], visit: (line: Part[], breakKind: Part['kind'] | null) => void) {
  let current: Part[] = [];
  for (const part of parts) {
    const chunks = part.text.split('\n');
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      if (chunk) current.push({ ...part, text: chunk });
      if (i < chunks.length - 1) {
        if (part.kind !== 'same') current.push({ ...part, text: '\n' });
        visit(current, part.kind);
        current = [];
      }
    }
  }
  if (current.length > 0) visit(current, null);
}

/** 1つの文章にまとめる表示用の行リストを作る。 */
function buildInlineLines(
  subGroups: Part[][],
  startBefore: number,
  startAfter: number,
): InlineLine[] {
  const result: InlineLine[] = [];
  let beforeLine = startBefore;
  let afterLine = startAfter;

  for (const group of subGroups) {
    let beforeOpen = true;
    let afterOpen = true;

    forEachLine(group, (current, breakKind) => {
      // 共通の改行は parts に残らない。文字がない行も、改行だけで前と後の1行に数える。
      let hasSame = breakKind === 'same';
      let hasRemoved = breakKind === 'removed';
      let hasAdded = breakKind === 'added';
      const ids = new Set<number>();
      for (const p of current) {
        if (p.kind === 'same') hasSame = true;
        else if (p.kind === 'removed') hasRemoved = true;
        else hasAdded = true;
        if (p.change !== undefined) ids.add(p.change);
      }

      const hasBefore = hasSame || hasRemoved;
      const hasAfter = hasSame || hasAdded;
      const beforeNumber = hasBefore && beforeOpen ? beforeLine++ : null;
      const afterNumber = hasAfter && afterOpen ? afterLine++ : null;
      // 改行した側は次の番号へ進み、同じ行の続きには再度番号を出さない。
      // まだ文字も改行もない側は、番号を次の表示行へ持ち越す。
      beforeOpen = breakKind === 'same' || breakKind === 'removed' || (beforeOpen && !hasBefore);
      afterOpen = breakKind === 'same' || breakKind === 'added' || (afterOpen && !hasAfter);

      let tone: InlineTone = 'same';
      if (hasRemoved && !hasAdded && !hasSame) tone = 'removed';
      else if (hasAdded && !hasRemoved && !hasSame) tone = 'added';
      else if (hasRemoved || hasAdded) tone = 'changed';

      result.push({
        beforeNumber,
        afterNumber,
        parts: current,
        tone,
        changeIds: Array.from(ids),
      });
    });
  }
  return result;
}

/** 左右に分けた片側の行の色分け。前には追加、後には削除が混ざらない。 */
const cellTone = (parts: Part[] | null): CellTone =>
  parts === null ? 'empty' : (parts.find((p) => p.kind !== 'same')?.kind ?? 'same');

/** Comparison から画面表示用の構造化モデルを組み立てる。 */
export function buildViewModel(
  comparison: Comparison,
  beforeRaw: string,
  afterRaw: string,
): DiffViewModel {
  const blocks: ViewBlock[] = [];
  const foldableIndices: number[] = [];
  const changeMap = new Map<number, Omit<ChangeItem, 'id' | 'kind'>>();

  let beforeLine = 1;
  let afterLine = 1;
  let removedCount = 0;
  let addedCount = 0;

  const totalBlocks = comparison.blocks.length;

  for (let index = 0; index < totalBlocks; index += 1) {
    const block: Block = comparison.blocks[index]!;
    if (block.kind === 'same') {
      const lines = block.lines.map(stripTrailingNewline);
      blocks.push({
        kind: 'same',
        index,
        beforeStart: beforeLine,
        afterStart: afterLine,
        lines,
      });
      const plan = foldPlan(lines.length, {
        first: index === 0,
        last: index === totalBlocks - 1,
        open: false,
      });
      if (plan.hidden > 0) foldableIndices.push(index);
      beforeLine += lines.length;
      afterLine += lines.length;
      continue;
    }

    const subGroups = splitSubGroups(block.parts);
    const blockStartBefore = beforeLine;
    const blockStartAfter = afterLine;
    const splitLines: SplitLine[] = [];
    const blockChangeIds = new Set<number>();

    for (const group of subGroups) {
      const leftLines: Part[][] = [];
      const rightLines: Part[][] = [];
      forEachLine(
        group.filter((p) => p.kind !== 'added'),
        (line) => leftLines.push(line),
      );
      forEachLine(
        group.filter((p) => p.kind !== 'removed'),
        (line) => rightLines.push(line),
      );
      const rowCount = Math.max(leftLines.length, rightLines.length);

      for (let r = 0; r < rowCount; r += 1) {
        const left = leftLines[r] ?? null;
        const right = rightLines[r] ?? null;
        const leftNum = left !== null ? beforeLine++ : null;
        const rightNum = right !== null ? afterLine++ : null;
        const rowIds = new Set<number>();

        for (const parts of [left, right]) {
          for (const { kind, text, change } of parts ?? []) {
            if (kind === 'same' || change === undefined) continue;
            rowIds.add(change);
            blockChangeIds.add(change);
            let entry = changeMap.get(change);
            if (!entry) {
              entry = { removedText: '', addedText: '', beforeLine: leftNum, afterLine: rightNum };
              changeMap.set(change, entry);
            }
            const count = graphemes(text).length;
            if (kind === 'removed') {
              removedCount += count;
              entry.removedText += text;
              entry.beforeLine ??= leftNum;
            } else {
              addedCount += count;
              entry.addedText += text;
              entry.afterLine ??= rightNum;
            }
          }
        }

        splitLines.push({
          beforeNumber: leftNum,
          afterNumber: rightNum,
          beforeParts: left,
          afterParts: right,
          beforeTone: cellTone(left),
          afterTone: cellTone(right),
          changeIds: Array.from(rowIds),
        });
      }
    }

    const inlineLines = buildInlineLines(subGroups, blockStartBefore, blockStartAfter);
    blocks.push({
      kind: 'change',
      index,
      splitLines,
      inlineLines,
      changeIds: Array.from(blockChangeIds),
    });
  }

  const changeItems: ChangeItem[] = [];
  for (let id = 0; id < comparison.changes; id += 1) {
    const entry = changeMap.get(id);
    if (!entry) continue;
    const kind: ChangeItem['kind'] =
      entry.removedText && entry.addedText ? 'replace' : entry.addedText ? 'add' : 'remove';
    changeItems.push({ id, kind, ...entry });
  }

  return {
    blocks,
    changeItems,
    stats: {
      changes: comparison.changes,
      removedCount,
      addedCount,
      beforeLines: beforeLine - 1,
    },
    rough: comparison.rough,
    eolOnlyDiff: comparison.changes === 0 && beforeRaw !== afterRaw,
    foldableIndices,
  };
}

/** 現在の表示状態（レイアウト・折りたたみ）に合わせて、ミニマップ上のマーカー位置を計算する。 */
export function buildMinimapMarks(
  model: DiffViewModel,
  layout: 'split' | 'inline',
  opened: ReadonlySet<number>,
): MinimapMark[] {
  const totalBlocks = model.blocks.length;
  const spans = new Map<number, { start: number; end: number }>();
  let cursor = 0;

  for (let i = 0; i < totalBlocks; i += 1) {
    const block = model.blocks[i]!;
    if (block.kind === 'same') {
      const plan = foldPlan(block.lines.length, {
        first: i === 0,
        last: i === totalBlocks - 1,
        open: opened.has(block.index),
      });
      cursor += plan.head + (plan.hidden > 0 ? 1.5 : 0) + plan.tail;
      continue;
    }
    const rows = layout === 'split' ? block.splitLines : block.inlineLines;
    for (let r = 0; r < rows.length; r += 1) {
      const row = rows[r]!;
      for (const id of row.changeIds) {
        const existing = spans.get(id);
        if (!existing) spans.set(id, { start: cursor + r, end: cursor + r + 1 });
        else existing.end = Math.max(existing.end, cursor + r + 1);
      }
    }
    cursor += rows.length;
  }

  if (cursor <= 0) return [];
  const marks: MinimapMark[] = [];
  for (const item of model.changeItems) {
    const span = spans.get(item.id);
    if (!span) continue;
    marks.push({
      id: item.id,
      kind: item.kind,
      top: span.start / cursor,
      height: (span.end - span.start) / cursor,
    });
  }
  return marks;
}

/** 変更一覧のプレビュー用に、不可視文字を見やすい記号に変えて短く整える。 */
export function formatChangePreview(text: string, maxLength = 34): string {
  if (!text) return '';
  const visible = text
    .replace(/\n/gu, '↵')
    .replace(/\t/gu, '→')
    .replace(/ /gu, '·')
    .replace(/\u3000/gu, '□');
  const chars = graphemes(visible);
  if (chars.length <= maxLength) return visible;
  return `${chars.slice(0, maxLength - 1).join('')}…`;
}
