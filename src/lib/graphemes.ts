const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

/** 結合文字や複数の文字からなる絵文字も、見た目の1文字として扱う。 */
export function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}
