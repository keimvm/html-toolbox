// 外部の表データ（HTML テーブル・Markdown 表・TSV・CSV）の解析。
// Markdown 表の解析には既存依存の markdown-it、HTML の解析にはブラウザー標準の DOMParser を使う。
import MarkdownIt from 'markdown-it';
import { MAX_COLS, MAX_ROWS, normalizeNewlines, type Align } from './model';

export type InputFormat = 'html' | 'markdown' | 'tsv' | 'csv' | 'lines';

export interface ParsedTable {
  rows: string[][];
  alignments?: Align[];
  hasHeader?: boolean;
  format: InputFormat;
}

const markdownParser = new MarkdownIt({ html: false, linkify: false, typographer: false });

const stripBom = (text: string): string => text.replace(/^\uFEFF/u, '');

function parseAlignValue(raw: string | null | undefined): Align | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === 'left' || value === 'center' || value === 'right') return value;
  return undefined;
}

function unescapeMarkdownCell(content: string): string {
  return content.replace(/<br\s*\/?>/giu, '\n').replace(/\\\|/gu, '|');
}

/**
 * markdown-it の GFM テーブルパーサーで Markdown 表を解析する。
 * strict=true のときはテキスト全体が1つの表だけで構成されている場合のみ返す。
 */
export function parseMarkdownTable(
  text: string,
  { strict = true }: { strict?: boolean } = {},
): ParsedTable | null {
  // 見出しの縦棒と区切り行のハイフンがなければ、全文の Markdown 解析は不要。
  if (!text.includes('|') || !text.includes('-')) return null;
  const normalized = normalizeNewlines(stripBom(text)).trim();
  if (!normalized) return null;

  const tokens = markdownParser.parse(normalized, {});
  const startIndex = tokens.findIndex((token) => token.type === 'table_open');
  if (startIndex < 0) return null;

  let endIndex = -1;
  let depth = 0;
  for (let i = startIndex; i < tokens.length; i += 1) {
    const type = tokens[i]!.type;
    if (type === 'table_open') depth += 1;
    else if (type === 'table_close') {
      depth -= 1;
      if (depth === 0) {
        endIndex = i;
        break;
      }
    }
  }
  if (endIndex < 0) return null;
  if (strict && (startIndex !== 0 || endIndex !== tokens.length - 1)) return null;

  const headRows: string[][] = [];
  const bodyRows: string[][] = [];
  const alignments: Align[] = [];
  let inHead = false;
  let currentRow: string[] | null = null;
  let currentCell = '';
  let colIndex = 0;

  for (let i = startIndex + 1; i < endIndex; i += 1) {
    const token = tokens[i]!;
    if (token.type === 'thead_open') inHead = true;
    else if (token.type === 'thead_close') inHead = false;
    else if (token.type === 'tr_open') {
      currentRow = [];
      colIndex = 0;
    } else if (token.type === 'tr_close') {
      if (currentRow) {
        if (inHead) headRows.push(currentRow);
        else bodyRows.push(currentRow);
      }
      currentRow = null;
    } else if (token.type === 'th_open' || token.type === 'td_open') {
      currentCell = '';
      if (alignments[colIndex] === undefined) {
        const style = token.attrGet('style');
        const matched = style?.match(/text-align\s*:\s*(left|center|right)/iu)?.[1];
        alignments[colIndex] = parseAlignValue(matched) ?? 'left';
      }
    } else if (token.type === 'inline') {
      currentCell += unescapeMarkdownCell(token.content);
    } else if (token.type === 'th_close' || token.type === 'td_close') {
      currentRow?.push(currentCell);
      colIndex += 1;
    }
  }

  const allRows = [...headRows, ...bodyRows];
  if (!allRows.length) return null;

  // 見出しなし出力（空のヘッダー行）だった場合は空行を省いて hasHeader=false として復元する。
  if (headRows.length === 1 && bodyRows.length > 0 && headRows[0]!.every((cell) => cell === '')) {
    return {
      rows: bodyRows,
      alignments: alignments.length ? alignments : undefined,
      hasHeader: false,
      format: 'markdown',
    };
  }

  return {
    rows: allRows,
    alignments: alignments.length ? alignments : undefined,
    hasHeader: headRows.length > 0,
    format: 'markdown',
  };
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE']);

function extractHtmlCellText(cell: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      // HTML ソースの整形改行はスペースとして扱い、明示的な <br> とブロック要素で改行を作る。
      const raw = node.textContent ?? '';
      if (/^[\r\n\t ]+$/u.test(raw) && /[\r\n]/u.test(raw)) return;
      parts.push(
        raw
          .replace(/^\r?\n[ \t]*/gu, '')
          .replace(/\r?\n[ \t]*$/gu, '')
          .replace(/\r?\n[ \t]*/gu, ' '),
      );
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }
    if (tag === 'STYLE' || tag === 'SCRIPT') return;
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock && parts.length > 0 && !parts.at(-1)?.endsWith('\n')) {
      parts.push('\n');
    }
    for (const child of Array.from(el.childNodes)) walk(child);
    if (isBlock && parts.length > 0 && !parts.at(-1)?.endsWith('\n')) {
      parts.push('\n');
    }
  };
  walk(cell);
  const combined = parts.join('');
  // Excel が空セルとして出力する単独の &nbsp; は空文字に戻す。
  if (combined === '\u00A0') return '';
  // HTML ソース由来の先頭・末尾の改行のみ取り除き、内部のセル内改行は保つ。
  return combined.replace(/^\n+|\n+$/gu, '');
}

/** ブラウザー標準の DOMParser で HTML テーブルを解析する。 */
export function parseHtmlTable(html: string): ParsedTable | null {
  if (!html || typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tableEl = doc.querySelector('table');
  if (!tableEl) return null;

  const trs = Array.from(tableEl.querySelectorAll('tr')).filter(
    (tr) => tr.closest('table') === tableEl,
  );
  if (!trs.length) return null;

  const rows: string[][] = [];
  const occupied = new Set<string>();
  const alignments: (Align | undefined)[] = [];
  let firstRowAllTh = false;
  let firstRowInThead = false;
  let hasLaterTd = false;

  for (let r = 0; r < trs.length && r < MAX_ROWS; r += 1) {
    const tr = trs[r]!;
    const cells = Array.from(tr.children).filter(
      (child) => child.tagName === 'TD' || child.tagName === 'TH',
    );
    if (r === 0) {
      firstRowAllTh = cells.length > 0 && cells.every((cell) => cell.tagName === 'TH');
      firstRowInThead = tr.parentElement?.tagName === 'THEAD';
    } else if (cells.some((cell) => cell.tagName === 'TD')) {
      hasLaterTd = true;
    }

    const row: string[] = [];
    let col = 0;
    for (const cell of cells) {
      while (occupied.has(`${r}:${col}`) && col < MAX_COLS) {
        row[col] = '';
        col += 1;
      }
      if (col >= MAX_COLS) break;

      const text = extractHtmlCellText(cell);
      row[col] = text;

      if (alignments[col] === undefined) {
        const styleAlign = (cell as HTMLElement).style?.textAlign;
        const attrAlign = cell.getAttribute('align');
        alignments[col] = parseAlignValue(styleAlign || attrAlign);
      }

      const rawColSpan = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10);
      const rawRowSpan = Number.parseInt(cell.getAttribute('rowspan') ?? '1', 10);
      const colSpan = Math.min(
        MAX_COLS - col,
        Math.max(1, Number.isNaN(rawColSpan) ? 1 : rawColSpan),
      );
      const rowSpan = Math.min(
        MAX_ROWS - r,
        Math.max(1, Number.isNaN(rawRowSpan) ? 1 : rawRowSpan),
      );
      for (let dr = 0; dr < rowSpan; dr += 1) {
        for (let dc = 0; dc < colSpan; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          occupied.add(`${r + dr}:${col + dc}`);
          if (dr === 0) row[col + dc] = '';
        }
      }
      col += colSpan;
    }
    while (occupied.has(`${r}:${col}`) && col < MAX_COLS) {
      row[col] = '';
      col += 1;
    }
    rows.push(row);
  }

  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (colCount === 0) return null;

  const hasAlignments = alignments.some((align) => align !== undefined);
  const resolvedAlignments: Align[] | undefined = hasAlignments
    ? Array.from({ length: colCount }, (_, c) => alignments[c] ?? 'left')
    : undefined;

  return {
    rows,
    alignments: resolvedAlignments,
    hasHeader: firstRowAllTh || (firstRowInThead && hasLaterTd),
    format: 'html',
  };
}

/** RFC 4180 準拠で TSV または CSV を2次元配列へ解析する（クォート内改行・"" エスケープ対応）。 */
export function parseDelimited(text: string, delimiter: '\t' | ','): string[][] {
  let source = normalizeNewlines(stripBom(text));
  // 末尾の1個だけの改行は行末終端とみなして除く（空行の増加を防ぐ）。
  if (source.endsWith('\n')) source = source.slice(0, -1);
  if (source === '') return [];
  if (!source.includes('"')) return source.split('\n').map((line) => line.split(delimiter));

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let atCellStart = true;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (atCellStart && ch === '"') {
      inQuotes = true;
      atCellStart = false;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      atCellStart = true;
      continue;
    }
    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
      continue;
    }
    cell += ch;
    atCellStart = false;
  }

  row.push(cell);
  rows.push(row);
  return rows;
}

function csvRows(text: string): string[][] | null {
  if (!text.includes(',')) return null;
  const rows = parseDelimited(text, ',');
  if (rows.length < 2) return null;
  const firstCols = rows[0]!.length;
  if (firstCols < 2) return null;
  return rows.every((row) => row.length === firstCols) ? rows : null;
}

/** ホームでの貼り付け時に「表として開く」を候補に出すべきか判定する。 */
export function looksLikeTableText(text: string): boolean {
  const trimmed = stripBom(text).trim();
  if (!trimmed) return false;
  if (parseMarkdownTable(trimmed, { strict: true })) return true;
  if (trimmed.includes('\t')) {
    if (!trimmed.includes('"')) return true;
    const rows = parseDelimited(trimmed, '\t');
    if (rows.some((row) => row.length >= 2)) return true;
  }
  return csvRows(trimmed) !== null;
}

export interface ParseInputOptions {
  html?: string;
  text?: string;
  fileName?: string;
  /** 表形式と判別できないテキストも改行区切りの1列データとして取り込むか。 */
  allowPlainLines?: boolean;
}

/** クリップボード・ファイルの中身から形式を判別して表データを抽出する。 */
export function parseTableInput(options: ParseInputOptions): ParsedTable | null {
  const { html = '', text = '', fileName = '', allowPlainLines = false } = options;

  // ファイル名があるときは拡張子に合わせて優先形式を決める。
  if (fileName) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.csv')) {
      const rows = parseDelimited(text, ',');
      return rows.length ? { rows, format: 'csv' } : null;
    }
    if (lower.endsWith('.tsv')) {
      const rows = parseDelimited(text, '\t');
      return rows.length ? { rows, format: 'tsv' } : null;
    }
    if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
      return parseMarkdownTable(text, { strict: false });
    }
  }

  if (html) {
    const fromHtml = parseHtmlTable(html);
    if (fromHtml) return fromHtml;
  }

  const normalized = stripBom(text);
  if (!normalized.trim()) return null;

  const fromMarkdown = parseMarkdownTable(normalized, { strict: !fileName });
  if (fromMarkdown) return fromMarkdown;

  if (normalized.includes('\t')) {
    const rows = parseDelimited(normalized, '\t');
    if (rows.length) return { rows, format: 'tsv' };
  }

  const csv = csvRows(normalized);
  if (csv) return { rows: csv, format: 'csv' };

  if (allowPlainLines) {
    const lines = normalizeNewlines(normalized)
      .replace(/\n$/u, '')
      .split('\n')
      .map((line) => [line]);
    if (lines.length) return { rows: lines, format: 'lines' };
  }

  return null;
}
