// 外部の表データ（HTML テーブル・Markdown 表・TSV・CSV）の解析。
// Markdown 表の解析には既存依存の markdown-it、HTML の解析にはブラウザー標準の DOMParser を使う。
import MarkdownIt from 'markdown-it';
import { MAX_COLS, MAX_ROWS, normalizeNewlines, type Align } from './model';

export interface ParsedTable {
  rows: string[][];
  alignments?: Align[];
  hasHeader?: boolean;
  format: 'html' | 'markdown' | 'tsv' | 'csv' | 'lines';
}

const markdownParser = new MarkdownIt({ html: false, linkify: false, typographer: false });

const stripBom = (text: string): string => text.replace(/^\uFEFF/u, '');

function parseAlignValue(raw: string | null | undefined): Align | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === 'left' || value === 'center' || value === 'right') return value;
  return undefined;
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
  const tokens = markdownParser.parse(stripBom(text).trim(), {});
  const start = tokens.findIndex((token) => token.type === 'table_open');
  const end = tokens.findIndex((token) => token.type === 'table_close');
  if (start < 0 || (strict && (start !== 0 || end !== tokens.length - 1))) return null;

  // markdown-it の表は入れ子にならず、見出しは先頭の1行だけ。空のセルにも inline が1つ入る。
  const rows: string[][] = [];
  const alignments: Align[] = [];
  for (const token of tokens.slice(start, end)) {
    if (token.type === 'tr_open') {
      rows.push([]);
    } else if (token.type === 'th_open') {
      const align = token.attrGet('style')?.replace('text-align:', '');
      alignments.push(parseAlignValue(align) ?? 'left');
    } else if (token.type === 'inline') {
      // \| は markdown-it が | に戻している。もう一度外すと、セルに元からある \ まで消える。
      rows.at(-1)!.push(token.content.replace(/<br\s*\/?>/giu, '\n'));
    }
  }

  // 見出しなし出力（空のヘッダー行）だった場合は空行を省いて hasHeader=false として復元する。
  const hasHeader = rows.length === 1 || rows[0]!.some((cell) => cell !== '');
  return { rows: hasHeader ? rows : rows.slice(1), alignments, hasHeader, format: 'markdown' };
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

/** 結合セルの幅・高さを、表の残りの枠に収めて読む。数値でない値や 0 以下は 1 とみなす。 */
function readSpan(cell: Element, name: 'colspan' | 'rowspan', available: number): number {
  const span = Number.parseInt(cell.getAttribute(name) ?? '', 10) || 1;
  return Math.min(available, Math.max(1, span));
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

      const colSpan = readSpan(cell, 'colspan', MAX_COLS - col);
      const rowSpan = readSpan(cell, 'rowspan', MAX_ROWS - r);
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
export function parseDelimited(
  text: string,
  delimiter: '\t' | ',',
  { rejectBareTabs = false } = {},
): string[][] {
  let source = normalizeNewlines(stripBom(text));
  // 末尾の1個だけの改行は行末終端とみなして除く（空行の増加を防ぐ）。
  if (source.endsWith('\n')) source = source.slice(0, -1);
  if (source === '') return [];
  if (!source.includes('"')) {
    if (rejectBareTabs && source.includes('\t')) return [];
    return source.split('\n').map((line) => line.split(delimiter));
  }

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

    if (rejectBareTabs && ch === '\t') return [];
    if (atCellStart && ch === '"') {
      inQuotes = true;
      atCellStart = false;
      continue;
    }
    if (ch === delimiter || ch === '\n') {
      row.push(cell);
      cell = '';
      atCellStart = true;
      if (ch === '\n') {
        rows.push(row);
        row = [];
      }
      continue;
    }
    cell += ch;
    atCellStart = false;
  }

  row.push(cell);
  rows.push(row);
  return rows;
}

function csvRows(text: string, fromHome: boolean): string[][] | null {
  if (!text.includes(',')) return null;
  if (fromHome) {
    // 先頭・末尾のセルに含まれる空白や、引用符内の改行は残す。
    const lines = normalizeNewlines(text).split('\n');
    const first = lines.findIndex((line) => line.trim());
    const last = lines.findLastIndex((line) => line.trim());
    text = lines.slice(first, last + 1).join('\n');
  }
  const rows = parseDelimited(text, ',', { rejectBareTabs: true });
  if (rows.length < 2) return null;
  const firstCols = rows[0]!.length;
  if (firstCols < 2) return null;
  return rows.every((row) => row.length === firstCols) ? rows : null;
}

/** ホームでの貼り付け時に「表として開く」を候補に出すべきか判定する。 */
export function looksLikeTableText(text: string): boolean {
  // 引用符のない TSV は、候補の表示だけなら全セルを作らずに済む。
  if (!text.includes('"') && text.trim().includes('\t')) return true;
  return parseTableInput({ text, pasteTarget: 'home' }) !== null;
}

interface ParseInputOptions {
  html?: string;
  text?: string;
  fileName?: string;
  /** ツール一覧では表だけを受け取り、グリッドでは通常の文章も1列にする。セル内は指定しない。 */
  pasteTarget?: 'home' | 'grid';
}

/** クリップボード・ファイルの中身から形式を判別して表データを抽出する。 */
export function parseTableInput(options: ParseInputOptions): ParsedTable | null {
  const { html = '', text = '', fileName = '', pasteTarget } = options;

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
  const trimmed = normalized.trim();
  if (!trimmed) return null;

  const fromMarkdown = parseMarkdownTable(normalized, { strict: !fileName });
  if (fromMarkdown) return fromMarkdown;

  const fromHome = pasteTarget === 'home';
  const hasTab = (fromHome ? trimmed : normalized).includes('\t');
  // CSV の2列目以降にある引用符を解釈するには、カンマで区切って読む必要がある。
  // 引用の外にタブがあれば、従来どおり TSV を優先する。
  if (!hasTab || (fromHome && normalized.includes('"'))) {
    const csv = csvRows(normalized, fromHome);
    if (csv) return { rows: csv, format: 'csv' };
  }
  if (hasTab) {
    const rows = parseDelimited(normalized, '\t');
    // ツール一覧では、引用符の中にしかないタブを列の区切りとみなさない。
    if (!fromHome || rows.some((row) => row.length > 1)) return { rows, format: 'tsv' };
  }

  if (pasteTarget !== 'grid') return null;

  const lines = normalizeNewlines(normalized).replace(/\n$/u, '').split('\n');
  return { rows: lines.map((line) => [line]), format: 'lines' };
}
