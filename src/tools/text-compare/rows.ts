// 比較結果（Comparison）を、行番号・左右アライメント・変更一覧・ミニマップ計算まで含めた表示モデルに整える。
import type { Block, Comparison, Part } from './compare';

/** 変わらない行のうち、違いの前後に見せておく既定の行数。残りは畳む。 */
export const DEFAULT_CONTEXT = 3;

const graphemeSegmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
const countGraphemes = (text: string) => Array.from(graphemeSegmenter.segment(text)).length;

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
  blockIndex: number;
}

export interface DiffStats {
  changes: number;
  removedCount: number;
  addedCount: number;
  beforeLines: number;
  afterLines: number;
  replaceChanges: number;
  addChanges: number;
  removeChanges: number;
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
  {
    first,
    last,
    open,
    context = DEFAULT_CONTEXT,
  }: { first: boolean; last: boolean; open: boolean; context?: number },
): { head: number; hidden: number; tail: number } {
  const head = first ? 0 : context;
  const tail = last ? 0 : context;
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

/** 片側（前または後）の parts を行ごとに分ける。削除・追加の改行は \n のパーツとして行末に残す。 */
function splitSideLines(parts: Part[]): Part[][] {
  if (parts.length === 0) return [];
  const lines: Part[][] = [];
  let current: Part[] = [];
  for (const part of parts) {
    const chunks = part.text.split('\n');
    for (let i = 0; i < chunks.length; i += 1) {
      const chunk = chunks[i]!;
      if (chunk) current.push({ ...part, text: chunk });
      if (i < chunks.length - 1) {
        if (part.kind !== 'same') current.push({ ...part, text: '\n' });
        lines.push(current);
        current = [];
      }
    }
  }
  if (current.length > 0) lines.push(current);
  return lines;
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
    let current: Part[] = [];
    let beforeOpen = true;
    let afterOpen = true;

    const pushLine = (breakKind: Part['kind'] | null) => {
      let hasBefore = false;
      let hasAfter = false;
      let hasRemoved = false;
      let hasAdded = false;
      let hasSame = false;
      const ids = new Set<number>();

      for (const p of current) {
        if (p.kind === 'same') {
          hasSame = true;
          hasBefore = true;
          hasAfter = true;
        } else if (p.kind === 'removed') {
          hasRemoved = true;
          hasBefore = true;
        } else {
          hasAdded = true;
          hasAfter = true;
        }
        if (p.change !== undefined) ids.add(p.change);
      }
      if (breakKind === 'same') {
        hasSame = true;
        hasBefore = true;
        hasAfter = true;
      } else if (breakKind === 'removed') {
        hasRemoved = true;
        hasBefore = true;
      } else if (breakKind === 'added') {
        hasAdded = true;
        hasAfter = true;
      }

      const beforeNumber = hasBefore && beforeOpen ? beforeLine++ : null;
      const afterNumber = hasAfter && afterOpen ? afterLine++ : null;
      if (hasBefore) beforeOpen = false;
      if (hasAfter) afterOpen = false;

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
      current = [];

      if (breakKind === 'same') {
        beforeOpen = true;
        afterOpen = true;
      } else if (breakKind === 'removed') {
        beforeOpen = true;
      } else if (breakKind === 'added') {
        afterOpen = true;
      }
    };

    for (const part of group) {
      const chunks = part.text.split('\n');
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i]!;
        if (chunk) current.push({ ...part, text: chunk });
        if (i < chunks.length - 1) {
          if (part.kind !== 'same') current.push({ ...part, text: '\n' });
          pushLine(part.kind);
        }
      }
    }
    if (current.length > 0) pushLine(null);
  }
  return result;
}

/** Comparison から画面表示用の構造化モデルを組み立てる。 */
export function buildViewModel(
  comparison: Comparison,
  beforeRaw: string,
  afterRaw: string,
  context = DEFAULT_CONTEXT,
): DiffViewModel {
  const blocks: ViewBlock[] = [];
  const foldableIndices: number[] = [];
  const changeMap = new Map<
    number,
    {
      removedText: string;
      addedText: string;
      beforeLine: number | null;
      afterLine: number | null;
      blockIndex: number;
    }
  >();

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
        context,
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
      const beforeParts = group.filter((p) => p.kind !== 'added');
      const afterParts = group.filter((p) => p.kind !== 'removed');
      const leftLines = splitSideLines(beforeParts);
      const rightLines = splitSideLines(afterParts);
      const rowCount = Math.max(leftLines.length, rightLines.length);

      for (let r = 0; r < rowCount; r += 1) {
        const left = r < leftLines.length ? leftLines[r]! : null;
        const right = r < rightLines.length ? rightLines[r]! : null;
        const leftNum = left !== null ? beforeLine++ : null;
        const rightNum = right !== null ? afterLine++ : null;
        const rowIds = new Set<number>();

        let leftRemoved = false;
        if (left) {
          for (const p of left) {
            if (p.kind === 'removed') {
              leftRemoved = true;
              removedCount += countGraphemes(p.text);
              if (p.change !== undefined) {
                rowIds.add(p.change);
                blockChangeIds.add(p.change);
                const entry = changeMap.get(p.change) ?? {
                  removedText: '',
                  addedText: '',
                  beforeLine: leftNum,
                  afterLine: rightNum,
                  blockIndex: index,
                };
                entry.removedText += p.text;
                if (entry.beforeLine === null && leftNum !== null) entry.beforeLine = leftNum;
                changeMap.set(p.change, entry);
              }
            }
          }
        }

        let rightAdded = false;
        if (right) {
          for (const p of right) {
            if (p.kind === 'added') {
              rightAdded = true;
              addedCount += countGraphemes(p.text);
              if (p.change !== undefined) {
                rowIds.add(p.change);
                blockChangeIds.add(p.change);
                const entry = changeMap.get(p.change) ?? {
                  removedText: '',
                  addedText: '',
                  beforeLine: leftNum,
                  afterLine: rightNum,
                  blockIndex: index,
                };
                entry.addedText += p.text;
                if (entry.afterLine === null && rightNum !== null) entry.afterLine = rightNum;
                changeMap.set(p.change, entry);
              }
            }
          }
        }

        splitLines.push({
          beforeNumber: leftNum,
          afterNumber: rightNum,
          beforeParts: left,
          afterParts: right,
          beforeTone: left === null ? 'empty' : leftRemoved ? 'removed' : 'same',
          afterTone: right === null ? 'empty' : rightAdded ? 'added' : 'same',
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

  let replaceChanges = 0;
  let addChanges = 0;
  let removeChanges = 0;
  const changeItems: ChangeItem[] = [];
  for (let id = 0; id < comparison.changes; id += 1) {
    const entry = changeMap.get(id);
    if (!entry) continue;
    const hasRemoved = entry.removedText.length > 0;
    const hasAdded = entry.addedText.length > 0;
    const kind: ChangeItem['kind'] =
      hasRemoved && hasAdded ? 'replace' : hasAdded ? 'add' : 'remove';
    if (kind === 'replace') replaceChanges += 1;
    else if (kind === 'add') addChanges += 1;
    else removeChanges += 1;
    changeItems.push({
      id,
      kind,
      beforeLine: entry.beforeLine,
      afterLine: entry.afterLine,
      removedText: entry.removedText,
      addedText: entry.addedText,
      blockIndex: entry.blockIndex,
    });
  }

  return {
    blocks,
    changeItems,
    stats: {
      changes: comparison.changes,
      removedCount,
      addedCount,
      beforeLines: beforeLine - 1,
      afterLines: afterLine - 1,
      replaceChanges,
      addChanges,
      removeChanges,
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
  context = DEFAULT_CONTEXT,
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
        context,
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
  const chars = Array.from(graphemeSegmenter.segment(visible), (s) => s.segment);
  if (chars.length <= maxLength) return visible;
  return `${chars.slice(0, maxLength - 1).join('')}…`;
}
