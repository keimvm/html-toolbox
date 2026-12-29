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
      },
    ]);

    expect(model.blocks[1]).toMatchObject({
      kind: 'change',
      splitLines: [{ beforeNumber: 2, afterNumber: 2, beforeTone: 'removed', afterTone: 'added' }],
      inlineLines: [{ beforeNumber: 2, afterNumber: 2, tone: 'changed' }],
    });
  });

  test('行の追加・削除で片側が空セルになり、行番号が前と後で独立して進む', () => {
    const before = '一\n二\n三\n';
    const after = '一\n三\n四\n五\n';
    const { model, beforeLines, afterLines } = rebuildFromSplit(before, after);

    expect(beforeLines).toEqual(['一', '二', '三']);
    expect(afterLines).toEqual(['一', '三', '四', '五']);
    expect(model.stats.beforeLines).toBe(3);
    expect(model.changeItems).toMatchObject([
      { kind: 'remove', beforeLine: 2, afterLine: null, removedText: '二\n', addedText: '' },
      { kind: 'add', beforeLine: null, afterLine: 3, removedText: '', addedText: '四\n五\n' },
    ]);
    expect(model.blocks[1]).toMatchObject({
      kind: 'change',
      splitLines: [{ beforeNumber: 2, afterNumber: null, afterTone: 'empty' }],
      inlineLines: [{ beforeNumber: 2, afterNumber: null, tone: 'removed' }],
    });
    expect(model.blocks[3]).toMatchObject({
      kind: 'change',
      splitLines: [
        { beforeNumber: null, afterNumber: 3 },
        { beforeNumber: null, afterNumber: 4 },
      ],
      inlineLines: [
        { afterNumber: 3, tone: 'added' },
        { afterNumber: 4, tone: 'added' },
      ],
    });
  });

  test('1行が改行の追加で2行に分かれても、左右とインラインの行番号が一致する', () => {
    const before = '甲乙\n丙\n';
    const after = '甲\n乙\n丙\n';
    const { model, beforeLines, afterLines } = rebuildFromSplit(before, after);

    expect(beforeLines).toEqual(['甲乙', '丙']);
    expect(afterLines).toEqual(['甲', '乙', '丙']);
    expect(model.stats.beforeLines).toBe(2);

    const numbers = [
      { beforeNumber: 1, afterNumber: 1 },
      { beforeNumber: null, afterNumber: 2 },
    ];
    expect(model.blocks).toMatchObject([
      { kind: 'change', splitLines: numbers, inlineLines: numbers },
      { kind: 'same', beforeStart: 2, afterStart: 3 },
    ]);
  });

  test.each([
    {
      name: '改行を消して2行をつなげた行',
      before: '甲\n乙\n',
      after: '甲乙\n',
      split: ['1/1', '2/-'],
      inline: ['1/1', '2/-'],
      tones: ['changed', 'same'],
    },
    {
      name: '前に行を差し込んで書き足した行',
      before: '甲は\n',
      after: '序\n甲は。\n',
      split: ['1/1', '-/2'],
      inline: ['-/1', '1/2'],
      tones: ['added', 'changed'],
    },
    {
      name: '文字をすべて消して改行だけ残した行',
      before: '甲\n乙\n',
      after: '\n乙\n',
      split: ['1/1'],
      inline: ['1/1'],
      tones: ['changed'],
    },
  ])('$name の番号は、前と後で別々に進む', ({ before, after, split, inline, tones }) => {
    const { model, beforeLines, afterLines } = rebuildFromSplit(before, after);
    expect(beforeLines).toEqual(before.split('\n').slice(0, -1));
    expect(afterLines).toEqual(after.split('\n').slice(0, -1));

    const numbers = (lines: { beforeNumber: number | null; afterNumber: number | null }[]) =>
      lines.map((line) => `${line.beforeNumber ?? '-'}/${line.afterNumber ?? '-'}`);
    const changeBlock = model.blocks[0]!;
    expect(changeBlock.kind).toBe('change');
    if (changeBlock.kind === 'change') {
      expect(numbers(changeBlock.splitLines)).toEqual(split);
      expect(numbers(changeBlock.inlineLines)).toEqual(inline);
      expect(changeBlock.inlineLines.map((line) => line.tone)).toEqual(tones);
    }
  });

  test('1行に複数の違いがあっても、前後の文字を同じ番号の違いにまとめる', () => {
    const before = '担当は甲で、引き渡し日は月曜です。';
    const after = '担当は乙で、引き渡し日は木曜です。';
    const { model } = rebuildFromSplit(before, after);
    expect(model.stats).toEqual({ changes: 2, removedCount: 2, addedCount: 2, beforeLines: 1 });
    expect(model.changeItems).toMatchObject([
      { id: 0, removedText: '甲', addedText: '乙' },
      { id: 1, removedText: '月', addedText: '木' },
    ]);
    expect(model.blocks[0]).toMatchObject({
      kind: 'change',
      changeIds: [0, 1],
      splitLines: [{ changeIds: [0, 1] }],
      inlineLines: [{ changeIds: [0, 1] }],
    });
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
