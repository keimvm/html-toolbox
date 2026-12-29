// Markdown・TSV・Excel HTML 出力の単体テスト。
import { expect, test } from 'vitest';
import { toExcelClipboard, toExcelHtml, toMarkdown, toTsv } from './format';
import type { TableData } from './model';

test('toMarkdown は列揃え・パイプのエスケープ・セル内改行（<br>）を正しく出力する', () => {
  const table: TableData = {
    hasHeader: true,
    alignments: ['left', 'center', 'right'],
    rows: [
      ['項目', '区分', '金額'],
      ['A|B', '重要', '1,000'],
      ['1行目\n2行目', '', '2,500'],
    ],
  };

  expect(toMarkdown(table)).toBe(
    [
      '| 項目 | 区分 | 金額 |',
      '| --- | :---: | ---: |',
      '| A\\|B | 重要 | 1,000 |',
      '| 1行目<br>2行目 |  | 2,500 |',
    ].join('\n'),
  );
});

test('toMarkdown は見出しなし（hasHeader=false）のとき空ヘッダー行を補い全行をデータ行として出力する', () => {
  const table: TableData = {
    hasHeader: false,
    alignments: ['left', 'right'],
    rows: [
      ['りんご', '120'],
      ['みかん', '80'],
    ],
  };

  expect(toMarkdown(table)).toBe(
    ['|  |  |', '| --- | ---: |', '| りんご | 120 |', '| みかん | 80 |'].join('\n'),
  );
});

test('toTsv はタブ・改行・ダブルクォートを含むセルを RFC 4180 形式でクォートする', () => {
  const table: TableData = {
    hasHeader: true,
    alignments: ['left', 'left', 'left'],
    rows: [
      ['通常', '1行目\n2行目', '引用"付き"'],
      ['タブ\t入り', '', 'OK'],
    ],
  };

  expect(toTsv(table)).toBe('通常\t"1行目\n2行目"\t"引用""付き"""\n"タブ\t入り"\t\tOK');
});

test('toExcelHtml は見出しの thead/th・列揃え・HTML エスケープ・セル内改行用スタイルを出力する', () => {
  const withHeader: TableData = {
    hasHeader: true,
    alignments: ['left', 'center', 'right'],
    rows: [
      ['項目', '担当', '件数'],
      ['<script>&"1"\n2行目', '佐藤', '10'],
    ],
  };

  const html = toExcelHtml(withHeader);
  expect(html).toBe(
    '<meta charset="utf-8"><table>' +
      '<thead><tr><th style="text-align:left">項目</th><th style="text-align:center">担当</th><th style="text-align:right">件数</th></tr></thead>' +
      '<tbody><tr><td style="text-align:left">&lt;script&gt;&amp;&quot;1&quot;<br style="mso-data-placement:same-cell;">2行目</td><td style="text-align:center">佐藤</td><td style="text-align:right">10</td></tr></tbody>' +
      '</table>',
  );

  const withoutHeader: TableData = {
    hasHeader: false,
    alignments: ['left', 'right'],
    rows: [
      ['A', '1'],
      ['B', '2'],
    ],
  };
  expect(toExcelHtml(withoutHeader)).toBe(
    '<meta charset="utf-8"><table><tbody>' +
      '<tr><td style="text-align:left">A</td><td style="text-align:right">1</td></tr>' +
      '<tr><td style="text-align:left">B</td><td style="text-align:right">2</td></tr>' +
      '</tbody></table>',
  );

  const clip = toExcelClipboard(withoutHeader);
  expect(clip.tsv).toBe('A\t1\nB\t2');
  expect(clip.html).toContain('<table>');
});

test('見出しだけの表では、Markdown は区切り行まで、Excel 向け HTML は空の tbody を付けずに出力する', () => {
  const table: TableData = { hasHeader: true, alignments: ['right'], rows: [['件数']] };
  expect(toMarkdown(table)).toBe('| 件数 |\n| ---: |');
  expect(toExcelHtml(table)).toBe(
    '<meta charset="utf-8"><table><thead><tr><th style="text-align:right">件数</th></tr></thead></table>',
  );
});

test('Excel 向けの形式では、数式として読まれるセルを文字列にし、数値はそのまま渡す', () => {
  const table: TableData = {
    hasHeader: false,
    alignments: ['left', 'left', 'left', 'left'],
    rows: [
      ['=HYPERLINK("https://example.com","開く")', "+cmd|' /C calc'!A0", '@SUM(1,2)', '＝1+1'],
      ['-5', '+3.5', '-10%', '1-2'],
    ],
  };
  expect(toTsv(table)).toBe(
    `"'=HYPERLINK(""https://example.com"",""開く"")"\t'+cmd|' /C calc'!A0\t'@SUM(1,2)\t'＝1+1\n` +
      '-5\t+3.5\t-10%\t1-2',
  );
  const html = toExcelHtml(table);
  expect(html).toContain('>&#39;=HYPERLINK(&quot;https://example.com&quot;,&quot;開く&quot;)</td>');
  expect(html).toContain('>-5</td>');
  // Markdown はそのまま。
  expect(toMarkdown(table)).toContain('| =HYPERLINK(');
});
