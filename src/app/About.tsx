// 「このアプリについて」。版、データの扱い（外部と通信しないこと）、ライブラリと書体のライセンス。
import { signal } from '@preact/signals';
import { licenses } from 'virtual:toolbox/licenses';
import { decodePayload } from '../lib/payload';
import { Button, Dialog } from '../ui/components';
import { Icon } from '../ui/icons';
import { versionLabel } from './frame';

export const aboutOpen = signal(false);

const licenseText = signal<string | undefined>(undefined);
let loading: Promise<void> | undefined;

/** ライセンス文は HTML の末尾に gzip で置いてあるため、初めて開いたときに展開する。 */
function loadLicenses() {
  loading ??= Promise.resolve()
    .then(() => decodePayload(licenses()))
    .then(
      (data) => {
        licenseText.value = new TextDecoder().decode(data);
      },
      () => {
        loading = undefined;
        licenseText.value = 'ライセンス文を読み込めませんでした。画面を開き直してください。';
      },
    );
}

export function About() {
  return (
    <Dialog
      open={aboutOpen.value}
      onClose={() => (aboutOpen.value = false)}
      class="about"
      title="toolbox について"
      actions={
        <Button variant="primary" onClick={() => (aboutOpen.value = false)}>
          閉じる
        </Button>
      }
    >
      {aboutOpen.value && (
        <div class="about-body">
          <p class="about-version">
            版 <strong>{versionLabel}</strong>
          </p>
          <section class="about-promise">
            <Icon name="shield" />
            <div>
              <h3>すべて、この PC の中で完結します</h3>
              <p>
                ファイルも入力内容も外部へ送りません。CSP
                で通信そのものを遮断しており、インストールもネット接続も不要です。
              </p>
            </div>
          </section>
          <section class="about-promise">
            <Icon name="folder" />
            <div>
              <h3>元のファイルを上書きしません</h3>
              <p>
                画像や PDF
                は別ファイルとしてダウンロード保存します。ローカルノートとプロンプト集のみ、選んだフォルダのファイルへ保存確定時に書き込みます。
              </p>
            </div>
          </section>
          <details
            class="about-licenses"
            onToggle={(event) => {
              if (event.currentTarget.open) loadLicenses();
            }}
          >
            <summary>使っているライブラリと書体のライセンス</summary>
            <pre class="tb-scroll">{licenseText.value ?? '読み込み中…'}</pre>
          </details>
        </div>
      )}
    </Dialog>
  );
}
