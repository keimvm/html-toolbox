import { codePoints } from './codec';

/** プレビューの文字組みをブラウザーで描画し、表示領域だけを PNG にする。 */
export async function previewPng(preview: HTMLElement): Promise<Blob> {
  const width = preview.clientWidth;
  const height = preview.scrollHeight;
  // 手入力に文字数制限はないため、極端に長い文章で巨大な描画領域を確保しない。
  if (width * height > 32_000_000 || height > 32_767) {
    throw new Error('表示領域が大きすぎます。');
  }
  const style = getComputedStyle(preview);
  const box = document.createElement('div');
  box.lang = preview.lang;
  for (const property of [
    'display',
    'place-items',
    'box-sizing',
    'padding',
    'border-radius',
    'background-color',
    'color',
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'text-align',
    'white-space',
    'overflow-wrap',
    'text-rendering',
  ]) {
    box.style.setProperty(property, style.getPropertyValue(property));
  }
  box.style.width = '100%';
  box.style.height = '100%';

  // CSS の文字列にコードポイントで渡す。改行・結合文字を保ち、記号や制御文字も XML に混ぜない。
  const content = codePoints(preview.textContent ?? '')
    .map((point) => `\\${point.toString(16)} `)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <style>div::before { content: "${content}" }</style>
    <foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(box)}</foreignObject>
  </svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('画像を作成できませんでした。');
  context.drawImage(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}
