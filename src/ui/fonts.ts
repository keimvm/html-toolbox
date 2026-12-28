// 配布版も開発中も、埋め込んだ WOFF2 のバイト列を直接渡す。外部フォントの読み込みは不要。
import { fromBase64 } from '../lib/payload';
import latin from './fonts/console-latin.woff2?inline';
import medium from './fonts/ZenMaruGothic-Medium.woff2?inline';
import bold from './fonts/ZenMaruGothic-Bold.woff2?inline';

// 端末に入っている同名の書体を文書で選んだときに、画面用の抜粋版を使わないよう別名で登録する。
function register(family: string, weight: string, data: string) {
  const bytes = fromBase64(data.slice(data.indexOf(',') + 1));
  const face = new FontFace(family, bytes, { weight, display: 'swap' });
  document.fonts.add(face);
}

register('Toolbox Latin', '300 700', latin);
register('Toolbox Japanese', '500', medium);
register('Toolbox Japanese', '700', bold);
