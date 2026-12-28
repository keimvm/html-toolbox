import { Button } from '../../ui/components';
import { Icon } from '../../ui/icons';

/** 重ねた紙。色は style.css で枠とそろえる。 */
const Papers = () => (
  <svg class="pe-papers" viewBox="0 0 216 128" stroke-width="1.3" aria-hidden="true">
    <path d="M14.5 18.5h76v102h-76zM125.5 18.5h76v102h-76z" />
    <path d="M24 34.5h26M24 46.5h30M24 58.5h30M24 70.5h30M24 82.5h30M24 94.5h22M171 34.5h20M165 104.5h26M168.5 104V84.5h7V104M180.5 104V66.5h7V104" />
    <path d="M65.5 4.5h85v118h-85z" />
    <path d="M77 20.5h38M77.5 32.5h61v42h-61zM77.5 68l17-16 15 14 9-8 20 15M77 88.5h62M77 98.5h62M77 108.5h36" />
    <circle cx="125" cy="45" r="4.5" />
  </svg>
);

export function Start({
  busy,
  choose,
  maxSize,
}: {
  busy: boolean;
  choose: () => void;
  maxSize: string;
}) {
  return (
    <div class="pe-start tb-scroll">
      <section class="pe-welcome" data-flock-group="" aria-labelledby="pe-start-title">
        <div class="pe-drop" aria-busy={busy}>
          <Papers />
          <h2 id="pe-start-title">PDFをここにドロップ</h2>
          <p>複数のPDFをまとめて開くと、1つに結合できます。</p>
          <Button
            variant="primary"
            size="large"
            icon="folder-open"
            disabled={busy}
            onClick={choose}
          >
            {busy ? '読み込み中…' : 'PDFを選ぶ'}
          </Button>
          <span class="tb-hint">1ファイルあたり約{maxSize}まで</span>
        </div>
        <ul class="pe-features">
          <li>
            <Icon name="files" />
            <strong>ページを整理</strong>並べ替え・回転・削除・結合
          </li>
          <li>
            <Icon name="image" />
            <strong>画像や文字を抽出</strong>画像の保存・文字のコピー
          </li>
          <li>
            <Icon name="cursor" />
            <strong>不要な要素を削除</strong>文字・図形・画像を選んで削除
          </li>
        </ul>
        <p class="pe-privacy">
          <Icon name="shield" />
          このPC内で処理し、元のファイルは変更しません。
        </p>
      </section>
    </div>
  );
}
