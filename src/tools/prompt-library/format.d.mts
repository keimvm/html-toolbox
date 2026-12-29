export const LIBRARY_FORMAT: 'toolbox-prompt-library';
export const LIBRARY_VERSION: 2;

export interface Prompt {
  /** 追加時に決め、以後変えない。編集・削除の対象を保存ファイルの中で探すのに使う。 */
  id: string;
  title: string;
  /** 一覧のカードに出す概要。空なら本文の先頭を出す。 */
  summary: string;
  body: string;
  tags: string[];
  /** 一覧に出さない。並び替え・表示の画面でだけ出す。 */
  hidden: boolean;
}

export interface Library {
  format: typeof LIBRARY_FORMAT;
  version: typeof LIBRARY_VERSION;
  prompts: Prompt[];
}

type LegacyLibrary = {
  format: typeof LIBRARY_FORMAT;
  version: 1;
  prompts: Omit<Prompt, 'summary' | 'hidden'>[];
};

export function emptyLibrary(): Library;
export function validLibrary(value: unknown): value is Library;
export function inspectLibrary(
  value: unknown,
  allowLegacy?: boolean,
):
  | { error: 'format' | 'future' | 'invalid' }
  | { error: 'prompt' | 'duplicate'; index: number }
  | { error?: never; value: Library | LegacyLibrary };
