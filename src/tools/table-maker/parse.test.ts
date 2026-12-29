// @vitest-environment jsdom
// 表パーサー（Markdown 表・HTML テーブル・TSV・CSV・ホーム受け取り判定・ラウンドトリップ）の単体テスト。
import { expect, test } from 'vitest';
import { toExcelHtml, toMarkdown, toTsv } from './format';
import { MAX_COLS, type TableData } from './model';
import {
  looksLikeTableText,
  parseDelimited,
  parseHtmlTable,
  parseMarkdownTable,
  parseTableInput,
} from './parse';

test('parseMarkdownTable は列揃え・パイプ・<br> を復元し、toMarkdown とラウンドトリップできる', () => {
  const original: TableData = {
    hasHeader: true,
    alignments: ['left', 'center', 'right'],
    rows: [
      ['項目', '担当', '工数'],
      ['A|B', '佐藤', '4'],
      ['1行目\n2行目', '鈴木', '12'],
    ],
  };

  const md = toMarkdown(original);
  const parsed = parseMarkdownTable(md);
  expect(parsed).toEqual({
    rows: original.rows,
    alignments: original.alignments,
    hasHeader: true,
    format: 'markdown',
  });
});

test('parseMarkdownTable は見出しなし出力（空ヘッダー行）を hasHeader=false として復元する', () => {
  const original: TableData = {
    hasHeader: false,
    alignments: ['left', 'right'],
    rows: [
      ['りんご', '120'],
      ['みかん', '80'],
    ],
  };

  const parsed = parseMarkdownTable(toMarkdown(original));
  expect(parsed).toEqual({
    rows: original.rows,
    alignments: original.alignments,
    hasHeader: false,
    format: 'markdown',
  });
});

test('Markdown でコピーして貼り戻しても、セルに元からある \\ を消さない', () => {
  const original: TableData = {
    hasHeader: true,
    alignments: ['left', 'left', 'left'],
    rows: [
      ['1つ', '2つ', '末尾'],
      ['A\\|B', 'A\\\\|B', 'C:\\'],
    ],
  };
  expect(parseMarkdownTable(toMarkdown(original))?.rows).toEqual(original.rows);
});

test('parseMarkdownTable は空のセルと足りないセルを空欄にし、列をずらさない', () => {
  expect(
    parseMarkdownTable('| A | B | C |\r\n| :--- | :---: | --- |\r\n| 1 |  | 3 |\r\n| 4 |\r\n'),
  ).toEqual({
    rows: [
      ['A', 'B', 'C'],
      ['1', '', '3'],
      ['4', '', ''],
    ],
    alignments: ['left', 'center', 'left'],
    hasHeader: true,
    format: 'markdown',
  });
  // 空の見出しだけの表は、データ行がないので見出しを残す。
  expect(parseMarkdownTable('|  |  |\n| --- | ---: |')).toEqual({
    rows: [['', '']],
    alignments: ['left', 'right'],
    hasHeader: true,
    format: 'markdown',
  });
});

test('表が2つある Markdown は、strict では表とみなさず、strict でなければ先頭の表だけを読む', () => {
  const text = '| A |\n| --- |\n| 1 |\n\n| B |\n| ---: |\n| 2 |';
  expect(parseMarkdownTable(text)).toBeNull();
  expect(parseMarkdownTable(text, { strict: false })).toEqual({
    rows: [['A'], ['1']],
    alignments: ['left'],
    hasHeader: true,
    format: 'markdown',
  });
});

test('parseHtmlTable は toExcelHtml の出力（見出し・揃え・セル内改行）と結合セルを正しく読み込む', () => {
  const original: TableData = {
    hasHeader: true,
    alignments: ['left', 'center', 'right'],
    rows: [
      ['項目', '担当', '件数'],
      ['1行目\n2行目', '佐藤', '10'],
    ],
  };

  const parsed = parseHtmlTable(toExcelHtml(original));
  expect(parsed).toEqual({
    rows: original.rows,
    alignments: original.alignments,
    hasHeader: true,
    format: 'html',
  });

  // colspan / rowspan がある外部 HTML でも列が崩れずに展開される。
  const merged = parseHtmlTable(
    '<table><tr><th colspan="2">見出し</th></tr><tr><td rowspan="2">左</td><td>右上</td></tr><tr><td>右下</td></tr></table>',
  );
  expect(merged?.rows).toEqual([
    ['見出し', ''],
    ['左', '右上'],
    ['', '右下'],
  ]);
  expect(merged?.hasHeader).toBe(true);
});

test('結合セルの幅・高さが 0 や数値以外なら 1 とみなし、大きすぎる値は上限に収める', () => {
  const parsed = parseHtmlTable(
    '<table><tr><td colspan="0">A</td><td rowspan="x">B</td><td colspan="999">C</td></tr>' +
      '<tr><td rowspan="0">1</td><td>2</td><td rowspan="999">3</td></tr>' +
      '<tr><td>4</td><td>5</td></tr></table>',
  );
  expect(parsed?.rows).toEqual([
    ['A', 'B', 'C', ...Array.from({ length: MAX_COLS - 3 }, () => '')],
    ['1', '2', '3'],
    ['4', '5', ''],
  ]);
});

test('parseDelimited はクォート内改行・"" エスケープ・UTF-8 BOM を正しく解析する', () => {
  const original: TableData = {
    hasHeader: true,
    alignments: ['left', 'left'],
    rows: [
      ['項目', 'メモ'],
      ['A', '1行目\n"引用"あり'],
    ],
  };

  expect(parseDelimited(toTsv(original), '\t')).toEqual(original.rows);
  expect(parseDelimited('\uFEFF"a,b","c""d"\r\n"1\n2",3\r\n', ',')).toEqual([
    ['a,b', 'c"d'],
    ['1\n2', '3'],
  ]);
  // 引用符を含む入力でも、引用の外の区切りと改行で空欄を落とさない。
  expect(parseDelimited('a,"b,\n""c""",\n,"",', ',')).toEqual([
    ['a', 'b,\n"c"', ''],
    ['', '', ''],
  ]);
});

test('looksLikeTableText は表形式だけを true と判定し、通常の文章を誤認しない', () => {
  expect(looksLikeTableText('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
  expect(looksLikeTableText('A\tB\n1\t2')).toBe(true);
  expect(looksLikeTableText('品名,数量\nりんご,3\nみかん,5')).toBe(true);

  expect(looksLikeTableText('これは普通の日本語の文章です。')).toBe(false);
  expect(looksLikeTableText('1行目の文章\n2行目の文章')).toBe(false);
  expect(looksLikeTableText('Hello, world!')).toBe(false);
  expect(looksLikeTableText('"タブ\t入り"')).toBe(false);
  expect(looksLikeTableText('"タブ\t入り"\t値')).toBe(true);
  expect(looksLikeTableText('項目,金額\nりんご,100,備考')).toBe(false);
  expect(looksLikeTableText('見出し\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe(false);
});

test('引用符のない CSV・TSV は途中と行末の空欄を残し、末尾の改行を1つだけ除く', () => {
  const rows = [
    ['項目', '担当', '金額'],
    ['りんご', '', ''],
    ['', '鈴木', '100'],
  ];
  expect(parseTableInput({ text: '\uFEFF項目,担当,金額\r\nりんご,,\r\n,鈴木,100\r\n' })).toEqual({
    rows,
    format: 'csv',
  });
  expect(parseDelimited('項目\t担当\t金額\nりんご\t\t\n\t鈴木\t100\n\n', '\t')).toEqual([
    ...rows,
    [''],
  ]);
});

test('ツール一覧で、引用符内だけにタブがある CSV を正しい列で受け取る', () => {
  const text = '"左\t右",数量\nりんご,"3\t個"';
  expect(looksLikeTableText(text)).toBe(true);
  expect(parseTableInput({ text, pasteTarget: 'home' })).toEqual({
    rows: [
      ['左\t右', '数量'],
      ['りんご', '3\t個'],
    ],
    format: 'csv',
  });
  expect(looksLikeTableText(' "a,b",c\n1,2')).toBe(false);
  expect(parseTableInput({ text: 'A,B\tC\n"D",E\tF', pasteTarget: 'home' })?.format).toBe('tsv');
});

test('表と判別できない文章は、指定したときだけ引用符と途中の空行を残して1列にする', () => {
  const text = '"引用"のある文\n\n次の行\n';
  expect(parseTableInput({ text })).toBeNull();
  expect(parseTableInput({ text, pasteTarget: 'grid' })).toEqual({
    rows: [['"引用"のある文'], [''], ['次の行']],
    format: 'lines',
  });
});

test('parseTableInput はファイル名とクリップボードの優先順位で形式を自動判別する', () => {
  // Markdown ファイルは途中に説明文があっても最初の表を抽出できる。
  const fromMdFile = parseTableInput({
    fileName: 'memo.md',
    text: '# タイトル\n\n説明文\n\n| A | B |\n| --- | ---: |\n| x | 1 |\n',
  });
  expect(fromMdFile).toEqual({
    rows: [
      ['A', 'B'],
      ['x', '1'],
    ],
    alignments: ['left', 'right'],
    hasHeader: true,
    format: 'markdown',
  });

  // HTML と TSV が両方ある場合は HTML の構造（見出し・揃え）を優先する。
  const fromClipboard = parseTableInput({
    html: '<table><thead><tr><th style="text-align:center">A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>',
    text: 'A\n1',
  });
  expect(fromClipboard).toEqual({
    rows: [['A'], ['1']],
    alignments: ['center'],
    hasHeader: true,
    format: 'html',
  });
});
