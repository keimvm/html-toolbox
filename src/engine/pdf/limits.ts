// PDF エンジンに渡す大きさの上限。PDF編集と画像変換で共有し、画面と Worker のどちらからも読む（PDFium は読み込まない）。

/** 開ける PDF の1ファイルの大きさ。超えるものはブラウザーのメモリーを使い切らないよう読み込まない。 */
export const MAX_PDF_BYTES = 150 * 1024 * 1024;
/** ページを描画するときに一度に確保する画素数の上限。 */
export const MAX_RENDER_PIXELS = 16_000_000;

/** scale（1 で 72 dpi）で描いたときの画素数。巨大なページは MAX_RENDER_PIXELS まで縮めて描く。 */
export function renderPixels(size: { width: number; height: number }, scale: number) {
  return Math.min(size.width * size.height * scale * scale, MAX_RENDER_PIXELS);
}
