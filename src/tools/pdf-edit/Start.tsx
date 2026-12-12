import { Button } from '../../ui/components';
import { Icon } from '../../ui/icons';

/** ページの並べ替えと、紙面から画像を選ぶ操作を示す。 */
function Papers() {
  return (
    <svg class="pe-papers" viewBox="0 0 280 172" aria-hidden="true">
      <defs>
        <linearGradient id="pe-sky" x2="0" y2="1">
          <stop stop-color="#96ceff" />
          <stop offset="1" stop-color="#ecf3ff" />
        </linearGradient>
        <linearGradient id="pe-stamp" x2="0" y2="1">
          <stop stop-color="#ff695a" />
          <stop offset="1" stop-color="#e92a46" />
        </linearGradient>
        <rect id="pe-sheet" width="100" height="128" rx="7" fill="white" stroke="#ced8ec" />
        <rect
          id="pe-handle"
          width="6"
          height="6"
          rx="1"
          stroke="#3358eb"
          stroke-width="1.5"
          fill="white"
        />
      </defs>
      <g transform="translate(45 34) rotate(-15 50 64) scale(.88)">
        <use href="#pe-sheet" />
        <path stroke="#627aad" stroke-width="7" d="M13 20h52" />
        <path
          stroke="#d2dcef"
          stroke-width="4"
          d="M13 35h74M13 45h70M13 55h54M13 85h74M13 95h68M13 105h57"
        />
        <path stroke="#ffa751" stroke-width="6" d="M13 70h34" />
      </g>
      <g transform="translate(151 34) rotate(15 50 64) scale(.88)">
        <use href="#pe-sheet" />
        <path stroke="#627aad" stroke-width="7" d="M13 20h71" />
        <path stroke="#d2dcef" stroke-width="4" d="M13 35h74M13 45h61M13 110h74" />
        <path fill="#97abff" d="M29 81h11v16H29zM45 70h11v27H45z" />
        <path fill="#4666ee" d="M61 57h11v40H61z" />
        <path fill="#ffa751" d="M77 76h11v21H77z" />
      </g>
      <g transform="translate(90 16)">
        <use href="#pe-sheet" />
        <path stroke="#a6b4cc" stroke-width="4" d="M13 96h74M13 105h65M13 114h40" />
        <rect x="-11" y="9" width="50" height="25" rx="5" fill="url(#pe-stamp)" />
        <text
          x="14"
          y="26.5"
          text-anchor="middle"
          font-family="Arial, sans-serif"
          font-weight="bold"
          font-size="15"
          fill="white"
        >
          PDF
        </text>
        <path stroke="#a6b4cc" stroke-width="4" d="M50 17h37M50 26h27" />
        <path d="M13 44h74v41H13z" fill="url(#pe-sky)" />
        <circle cx="65" cy="56" r="7" fill="#ffbb4b" />
        <path d="M13 79 40 53 72 85H13" fill="#6682f7" />
        <path d="M13 83 28 73 45 78 72 62 87 74V85H13" fill="#294ed8" />
        <path d="M13 44h74v41H13z" stroke="#3358eb" stroke-width="1.6" fill="none" />
        <use href="#pe-handle" x="10" y="41" />
        <use href="#pe-handle" x="84" y="41" />
        <use href="#pe-handle" x="10" y="82" />
        <use href="#pe-handle" x="84" y="82" />
      </g>
      <path
        d="m181 106 31 18-14 3 8 14-8 4-8-14-9 11Z"
        stroke="white"
        stroke-width="3"
        stroke-linejoin="round"
        fill="#18305b"
      />
    </svg>
  );
}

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
      <section class="pe-welcome" aria-labelledby="pe-start-title">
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
