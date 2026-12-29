// ツール一覧。入口のホームと同じ組み立て：背景の群れ、中央の大きな文字、1px の枠のカード、右上の設定。
import { modKey } from '../lib/platform';
import { sitePromptStore } from '../lib/site-prompts';
import { siteNavigation, siteWeb } from '../lib/site-shell';
import { StatusText } from '../ui/components';
import { Flock } from '../ui/flock/Flock';
import { Icon } from '../ui/icons';
import { aboutOpen } from './About';
import { toolColor } from './colors';
import { VERSION, versionLabel } from './frame';
import { Settings, SETTINGS_ID } from './Settings';
import toolboxIcon from './toolbox-icon.png';
import { useHome } from './useHome';

// 公開する HTML にサイト名を埋め込まず、開いた場所から先頭のラベルを除いて添える。
const domain = siteWeb ? location.hostname.replace(/^[^.]+/u, '') : '';

export function Home({ active }: { active: boolean }) {
  const home = useHome(active);
  return (
    <div class="home" ref={home.zone}>
      <Flock active={active} colors={home.items.map((item) => toolColor(item.tool))} />
      <header class="home-header">
        {siteNavigation && (
          <button
            type="button"
            data-site-switch=""
            data-flock-avoid="corner"
            aria-label="サイトを切り替える"
            aria-haspopup="dialog"
            aria-controls="site-menu"
          >
            <img src={toolboxIcon} alt="" />
            <Icon name="chevron-down" />
          </button>
        )}
        <h1 class="home-title">
          {!siteNavigation && <img src={toolboxIcon} alt="" data-flock-avoid="corner" />}
          <span data-flock-avoid="logo">
            toolbox{domain && <span class="home-domain">{domain}</span>}
          </span>
        </h1>
        <div class="home-corner" data-flock-avoid="corner">
          <Settings active={active} open={home.settingsOpen} />
        </div>
      </header>
      <main class="home-main">
        <div class="home-hint" data-flock-avoid="block">
          <p>
            <span>ファイルやフォルダを置くか、</span>
            <span>
              <kbd>{modKey}</kbd> + <kbd>V</kbd> で貼り付け
            </span>
          </p>
          <div class="home-picks">
            <button type="button" onClick={home.selectFiles}>
              ファイルを選ぶ
            </button>
            {home.canUseFolders && (
              <button type="button" onClick={home.selectFolder}>
                フォルダを選ぶ
              </button>
            )}
          </div>
        </div>
        {!home.items.length && (
          <p class="home-none" data-flock-avoid="block">
            表示するツールがありません。
            <button type="button" popovertarget={SETTINGS_ID}>
              設定で選ぶ
            </button>
          </p>
        )}
        <ul class="home-cards" data-flock-avoid="block">
          {home.items.map(({ id, tool, status, accepts, cell, link, iconStyle }) => {
            const working = status?.summary || status?.unsaved;
            return (
              <li key={id} {...cell}>
                <a class="home-card" {...link}>
                  <img src={tool.icon} alt="" style={iconStyle} />
                  <span class="home-card-name">{tool.name}</span>
                  {/* 説明は、隠れている間も場所を取っておく。カードの高さが変わらない。 */}
                  <span class="home-card-line">
                    <span
                      class="home-card-description"
                      data-off={working || accepts ? '' : undefined}
                    >
                      {tool.description}
                    </span>
                    {accepts ? (
                      <span class="home-card-drop">ここに置いて開く</span>
                    ) : (
                      working && (
                        <span class="home-card-status">
                          {status?.unsaved && (
                            <span class="tb-dot" title="保存していない作業があります" />
                          )}
                          <span>
                            <StatusText text={status?.summary ?? '作業中'} />
                          </span>
                        </span>
                      )
                    )}
                  </span>
                  <Icon name="ku" class="home-card-ku" />
                </a>
              </li>
            );
          })}
        </ul>
      </main>
      <footer class="home-footer">
        {!sitePromptStore() && (
          <p class="home-privacy" data-flock-avoid="corner">
            すべての処理はこの PC 内で完結します
          </p>
        )}
        <button
          type="button"
          class="home-version"
          data-flock-avoid="corner"
          aria-label="このアプリについて"
          title="このアプリについて"
          onClick={() => (aboutOpen.value = true)}
        >
          {VERSION !== 'dev' && 'v'}
          {versionLabel}
        </button>
      </footer>
    </div>
  );
}
