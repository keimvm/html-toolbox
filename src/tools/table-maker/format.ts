// 表データを Markdown（GFM パイプテーブル）と Excel 向け形式（TSV・HTML）へ変換する。
import { normalizeNewlines, type Align, type TableData } from './model';

function alignSeparator(align: Align): string {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  return '---';
}

function escapeMarkdownCell(value: string): string {
  return normalizeNewlines(value).replace(/\|/gu, '\\|').replace(/\n/gu, '<br>');
}

function formatMarkdownRow(cells: readonly string[]): string {
  return `| ${cells.map(escapeMarkdownCell).join(' | ')} |`;
}

/**
 * GFM パイプテーブル形式の Markdown 文字列を生成する。
 * 見出しなし（hasHeader === false）の場合は、GFM 仕様上必須の先頭ヘッダー行を空行として補い、
 * すべての行をデータ行として出力する。
 */
export function toMarkdown(table: TableData): string {
  const separator = `| ${table.alignments.map(alignSeparator).join(' | ')} |`;
  if (table.hasHeader) {
    const header = formatMarkdownRow(table.rows[0] ?? []);
    const body = table.rows.slice(1).map(formatMarkdownRow);
    return [header, separator, ...body].join('\n');
  }
  const emptyHeader = `| ${table.alignments.map(() => '').join(' | ')} |`;
  const body = table.rows.map(formatMarkdownRow);
  return [emptyHeader, separator, ...body].join('\n');
}

/** Excel・スプレッドシートが数式として読む先頭の文字（全角は日本語版 Excel が半角に直して読む）。 */
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/u;
/** 符号付きの数値。数式の印は付けず、数値のまま貼れるようにする。 */
const SIGNED_NUMBER = /^[+-](?:\d[\d,]*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/iu;

/**
 * 数式として読まれる文字列の先頭に ' を付け、貼り付け先で文字列として扱わせる（' は表示されない）。
 * 取り込んだ CSV などに =HYPERLINK(…) のような式があっても、貼り付けた時点で計算・実行させない。
 */
function asText(value: string): string {
  return FORMULA_START.test(value) && !SIGNED_NUMBER.test(value) ? `'${value}` : value;
}

function escapeTsvCell(value: string): string {
  const normalized = asText(normalizeNewlines(value));
  if (/[\t\n"]/u.test(normalized)) {
    return `"${normalized.replace(/"/gu, '""')}"`;
  }
  return normalized;
}

/** Excel・スプレッドシートへそのまま貼れる RFC 4180 準拠の TSV（タブ区切り）を生成する。数式は文字列にする。 */
export function toTsv(table: TableData): string {
  return table.rows.map((row) => row.map(escapeTsvCell).join('\t')).join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

function formatExcelCellHtml(value: string): string {
  return escapeHtml(asText(normalizeNewlines(value))).replace(
    /\n/gu,
    '<br style="mso-data-placement:same-cell;">',
  );
}

function formatExcelRowHtml(
  tag: 'th' | 'td',
  row: readonly string[],
  alignments: readonly Align[],
): string {
  const cells = row
    .map((cell, col) => {
      const align = alignments[col] ?? 'left';
      return `<${tag} style="text-align:${align}">${formatExcelCellHtml(cell)}</${tag}>`;
    })
    .join('');
  return `<tr>${cells}</tr>`;
}

/**
 * Excel・スプレッドシート・Teams 等への貼り付け用 HTML テーブルを生成する。
 * セル内改行には mso-data-placement:same-cell を付け、Excel で行分割されるのを防ぐ。数式は文字列にする。
 */
export function toExcelHtml(table: TableData): string {
  if (table.hasHeader) {
    const thead = `<thead>${formatExcelRowHtml('th', table.rows[0] ?? [], table.alignments)}</thead>`;
    const bodyRows = table.rows.slice(1);
    const tbody = bodyRows.length
      ? `<tbody>${bodyRows.map((row) => formatExcelRowHtml('td', row, table.alignments)).join('')}</tbody>`
      : '';
    return `<meta charset="utf-8"><table>${thead}${tbody}</table>`;
  }
  const tbody = `<tbody>${table.rows.map((row) => formatExcelRowHtml('td', row, table.alignments)).join('')}</tbody>`;
  return `<meta charset="utf-8"><table>${tbody}</table>`;
}

export function toExcelClipboard(table: TableData): { html: string; tsv: string } {
  return {
    html: toExcelHtml(table),
    tsv: toTsv(table),
  };
}
