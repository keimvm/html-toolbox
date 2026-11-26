// クリップボードへのコピー。file:// も Chrome・Edge では安全なコンテキストのため、標準の Clipboard API を使う。
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * HTML とプレーンテキストの両方をクリップボードに入れる（Excel などへの貼り付け用）。
 * HTML の書き込みができない環境では、プレーンテキストのみへフォールバックする。
 */
export async function copyHtml(html: string, plainText: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function') {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plainText], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
  } catch {
    // プレーンテキストへのフォールバックへ進む。
  }
  return copyText(plainText);
}

/**
 * 画像をクリップボードに入れる。Chrome・Edge が書き込める画像は PNG だけ。
 * 作るのに時間がかかっても操作の直後に書き込みを始められるよう、作っている途中の Promise のまま渡せる。
 */
export async function copyImage(png: Blob | Promise<Blob>): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  } catch {
    return false;
  }
}
