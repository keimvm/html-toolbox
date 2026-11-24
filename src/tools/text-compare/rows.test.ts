import { beforeAll, describe, expect, test } from 'vitest';
import * as diff from '../../engine/diff';
import { compare } from './compare';
import { buildMinimapMarks, buildViewModel, foldPlan, formatChangePreview } from './rows';

beforeAll(() => diff.loadDiff());

/** SplitLines から前後の文章を組み立て直し、欠落や重複がないことを検証する。 */
function rebuildFromSplit(before: string, after: string) {
  const comparison = compare(before, after)!;
  const model = buildViewModel(comparison, before, after);
  const beforeLines: string[] = [];
  const afterLines: string[] = [];
  for (const block of model.blocks) {
    if (block.kind === 'same') {
      beforeLines.push(...block.lines);
      afterLines.push(...block.lines);
      continue;
    }
    for (const row of block.splitLines) {
      if (row.beforeParts !== null) {
        beforeLines.push(row.beforeParts.map((p) => (p.text === '\n' ? '' : p.text)).join(''));
      }
      if (row.afterParts !== null) {
        afterLines.push(row.afterParts.map((p) => (p.text === '\n' ? '' : p.text)).join(''));
      }
    }
  }
  return { model, beforeLines, afterLines };
}

describe('buildViewModel', () => {
  test('行番号・文字増減・変更一覧を正確に組み立てる', () => {
    const before = '第1条 目的\n甲は乙に支払う。\n第2条 期間\n';
    const after = '第1条 目的\n甲は丙に支払う。\n第2条 期間\n';
    const comparison = compare(before, after)!;
    const model = buildViewModel(comparison, before, after);

    expect(model.stats).toEqual({
      changes: 1,
      removedCount: 1,
      addedCount: 1,
      beforeLines: 3,
      afterLines: 3,
      replaceChanges: 1,
      addChanges: 0,
      removeChanges: 0,
    });
    expect(model.eolOnlyDiff).toBe(false);
    expect(model.changeItems).toEqual([
      {
        id: 0,
        kind: 'replace',
        beforeLine: 2,
        afterLine: 2,
        removedText: '乙',
        addedText: '丙',
        blockIndex: 1,
      },
    ]);

    const changeBlock = model.blocks[1]!;
    expect(changeBlock.kind).toBe('change');
    if (changeBlock.kind === 'change') {
      expect(changeBlock.splitLines).toHaveLength(1);
      expect(changeBlock.splitLines[0]!.beforeNumber).toBe(2);
      expect(changeBlock.splitLines[0]!.afterNumber).toBe(2);
      expect(changeBlock.splitLines[0]!.beforeTone).toBe('removed');
      expect(changeBlock.splitLines[0]!.afterTone).toBe('added');
      expect(changeBlock.inlineLines).toHaveLength(1);
      expect(changeBlock.inlineLines[0]!.beforeNumber).toBe(2);
      expect(changeBlock.inlineLines[0]!.afterNumber).toBe(2);
      expect(changeBlock.inlineLines[0]!.tone).toBe('changed');
    }
  });

  test('行の追加・削除で片側が空セルになり、行番号が前と後で独立して進む', () => {
    const before = '一\n二\n三\n';
    const after = '一\n三\n四\n五\n';
    const { model, beforeLines, afterLines } = rebuildFromSplit(before, after);

    expect(beforeLines).toEqual(['一', '二', '三']);
    expect(afterLines).toEqual(['一', '三', '四', '五']);
    expect(model.stats.beforeLines).toBe(3);
    expect(model.stats.afterLines).toBe(4);
    expect(model.stats.removeChanges).toBe(1);
    expect(model.stats.addChanges).toBe(1);

    const removeBlock = model.blocks[1]!;
    expect(removeBlock.kind).toBe('change');
    if (removeBlock.kind === 'change') {
      expect(removeBlock.splitLines[0]!.beforeNumber).toBe(2);
      expect(removeBlock.splitLines[0]!.afterNumber).toBeNull();
      expect(removeBlock.splitLines[0]!.afterTone).toBe('empty');
      expect(removeBlock.inlineLines[0]!.tone).toBe('removed');
      expect(removeBlock.inlineLines[0]!.beforeNumber).toBe(2);
      expect(removeBlock.inlineLines[0]!.afterNumber).toBeNull();
    }

    const addBlock = model.blocks[3]!;
    expect(addBlock.kind).toBe('change');
    if (addBlock.kind === 'change') {
      expect(addBlock.splitLines).toHaveLength(2);
      expect(addBlock.splitLines[0]!.beforeNumber).toBeNull();
      expect(addBlock.splitLines[0]!.afterNumber).toBe(3);
      expect(addBlock.splitLines[1]!.afterNumber).toBe(4);
      expect(addBlock.inlineLines.map((l) => l.afterNumber)).toEqual([3, 4]);
      expect(addBlock.inlineLines.every((l) => l.tone === 'added')).toBe(true);
    }
  });

  test('1行が改行の追加で2行に分かれても、左右とインラインの行番号が一致する', () => {
    const before = '甲乙\n丙\n';
    const after = '甲\n乙\n丙\n';
    const { model, beforeLines, afterLines } = rebuildFromSplit(before, after);

    expect(beforeLines).toEqual(['甲乙', '丙']);
    expect(afterLines).toEqual(['甲', '乙', '丙']);
    expect(model.stats.beforeLines).toBe(2);
    expect(model.stats.afterLines).toBe(3);

    const changeBlock = model.blocks[0]!;
    expect(changeBlock.kind).toBe('change');
    if (changeBlock.kind === 'change') {
      expect(changeBlock.splitLines.map((r) => [r.beforeNumber, r.afterNumber])).toEqual([
        [1, 1],
        [null, 2],
      ]);
      expect(changeBlock.inlineLines.map((r) => [r.beforeNumber, r.afterNumber])).toEqual([
        [1, 1],
        [null, 2],
      ]);
    }
    const lastSame = model.blocks[1]!;
    expect(lastSame.kind).toBe('same');
    if (lastSame.kind === 'same') {
      expect(lastSame.beforeStart).toBe(2);
      expect(lastSame.afterStart).toBe(3);
    }
  });

  test('改行コードの違いだけのときは eolOnlyDiff が真になる', () => {
    const before = '一\r\n二\r\n';
    const after = '一\n二\n';
    const comparison = compare(before, after)!;
    const model = buildViewModel(comparison, before, after);
    expect(model.stats.changes).toBe(0);
    expect(model.eolOnlyDiff).toBe(true);
  });

  test('長い変わらない行は折りたたみ対象として検出され、ミニマップが全変更を収める', () => {
    const middle = Array.from({ length: 12 }, (_, i) => `共通${i + 1}`).join('\n');
    const before = `旧先頭\n${middle}\n旧末尾\n`;
    const after = `新先頭\n${middle}\n新末尾\n`;
    const comparison = compare(before, after)!;
    const model = buildViewModel(comparison, before, after);

    expect(model.foldableIndices).toEqual([1]);

    const collapsedMarks = buildMinimapMarks(model, 'split', new Set());
    const expandedMarks = buildMinimapMarks(model, 'split', new Set([1]));
    expect(collapsedMarks).toHaveLength(2);
    expect(expandedMarks).toHaveLength(2);
    expect(collapsedMarks[0]!.top).toBe(0);
    expect(collapsedMarks[1]!.top).toBeGreaterThan(collapsedMarks[0]!.top);
    // 折りたたみを展開すると、全体の行数が伸びるため1行分の相対高さは小さくなる。
    expect(expandedMarks[0]!.height).toBeLessThan(collapsedMarks[0]!.height);
  });
});

describe('foldPlan と formatChangePreview', () => {
  test('折りたたみ境界（前後3行＋隠れる行が2行以下なら畳まない）', () => {
    expect(foldPlan(8, { first: false, last: false, open: false })).toEqual({
      head: 8,
      hidden: 0,
      tail: 0,
    });
    expect(foldPlan(9, { first: false, last: false, open: false })).toEqual({
      head: 3,
      hidden: 3,
      tail: 3,
    });
    expect(foldPlan(9, { first: false, last: false, open: true })).toEqual({
      head: 9,
      hidden: 0,
      tail: 0,
    });
  });

  test('不可視文字を見やすい記号に置き換え、長文は省略する', () => {
    expect(formatChangePreview('a b　c\td\n')).toBe('a·b□c→d↵');
    expect(formatChangePreview('あ'.repeat(40), 10)).toBe(`${'あ'.repeat(9)}…`);
  });
});
