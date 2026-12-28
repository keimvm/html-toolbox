// ローカルノートの画面の骨組み。旧 index.html の本文を、toolbox 共通のヘッダー（ToolFrame）の中に置く形に分けた。
// 中身の書き換えは app.js などが id で行うため、Preact には一度だけ描かせ、以後は描き直させない（index.tsx の Static）。
// テストも同じ骨組みで jsdom の文書を作る（helpers.test-support.js）。

import { iconPaths } from '../../ui/icons';

const symbols = [
  'folder',
  'folder-open',
  'file-text',
  'refresh',
  'chevron-right',
  'sidebar',
  'plus',
  'pencil',
  'code',
  'type',
  'more',
  'sliders',
  'download',
  'save',
  'trash',
  'x',
].map((name) => `<symbol id="nh-${name}" viewBox="0 0 24 24">${iconPaths[name]}</symbol>`);
export const ICONS = `<svg class="icon-library" aria-hidden="true"><defs>${symbols.join('')}</defs></svg>`;

function icon(name) {
  return `<svg class="tb-icon" aria-hidden="true"><use href="#nh-${name}"/></svg>`;
}

/** ヘッダーの左上の一角の右隣：フォルダの操作と、開いているノートの場所。 */
export const HEADER_CENTER = `<div class="folder-actions">
  <button class="tb-button tb-icon-button" id="open-folder" aria-label="フォルダを開く" title="フォルダを開く">${icon('folder-open')}</button>
  <button class="tb-button tb-icon-button" id="reload" disabled aria-label="再読み込み" title="ツリーと本文を再読み込み">${icon('refresh')}</button>
</div>
<div class="note-heading">
  <button class="tb-button tb-icon-button" id="sidebar-toggle" aria-label="ファイルナビゲーションを閉じる" aria-expanded="true" aria-controls="sidebar" title="ファイルナビゲーションを閉じる">${icon('sidebar')}</button>
  <div class="note-location"><span id="parent-path"></span><h2 id="file-name" hidden></h2></div>
</div>`;

/** ヘッダーの右側：書式・その他の操作・保存。 */
export const HEADER_END = `<div class="note-actions">
  <button id="format-toggle" class="tb-button toolbar-button" popovertarget="format-panel" style="anchor-name: --nh-format" disabled>${icon('type')}書式${icon('chevron-right')}</button>
  <div id="format-panel" class="tb-popover toolbar-panel" role="group" aria-label="書式と挿入" popover="auto" style="position-anchor: --nh-format">
    <div id="format-toolbar" class="format-toolbar" role="group" aria-label="本文の書式" hidden></div>
  </div>
  <button id="source-shortcut" class="tb-button tb-icon-button" aria-label="Markdownソース" title="Markdownソース（⌘/ または Ctrl+/）" disabled>${icon('code')}</button>
  <button id="return-to-note" class="tb-button toolbar-button" aria-label="本文に戻る" title="本文に戻る" hidden>${icon('pencil')}<span>本文<span class="return-label">に戻る</span></span></button>
  <button id="options-toggle" class="tb-button tb-icon-button" aria-label="その他の操作" title="その他の操作" popovertarget="options-panel" style="anchor-name: --nh-options">${icon('more')}</button>
  <div id="options-panel" class="tb-popover toolbar-panel options-panel" role="group" aria-label="その他の操作" popover="auto" style="position-anchor: --nh-options">
    <button id="settings-open" class="tb-button tb-menu-item">${icon('sliders')}設定</button>
    <button id="source-mode" class="tb-button tb-menu-item" aria-pressed="false" disabled>${icon('code')}<span id="source-label">Markdownソース</span></button>
    <button id="export" class="tb-button tb-menu-item" disabled>${icon('download')}エクスポート</button>
    <button id="close-folder" class="tb-button tb-menu-item" hidden>${icon('x')}フォルダを閉じる</button>
    <p id="file-path" class="menu-path"></p>
  </div>
  <span class="save-state"><span class="tb-dot" aria-hidden="true"></span><span id="save-status" role="status" aria-live="polite"></span></span>
  <button id="save" class="tb-button tb-primary" disabled title="保存（⌘S / Ctrl+S）">${icon('save')}保存</button>
</div>`;

/** 左のフォルダの一覧と、右の本文。 */
export const BODY = `<div class="workspace">
  <aside class="sidebar" id="sidebar" aria-label="ノートフォルダ">
    <div class="create-actions">
      <button class="tb-button tb-secondary" id="new-note" title="開いたフォルダの直下にノートを追加" disabled>${icon('plus')}新しいノート</button>
      <button class="tb-button tb-secondary tb-icon-button" id="new-folder" title="開いたフォルダの直下にフォルダを追加" aria-label="新しいフォルダ" disabled>${icon('folder')}${icon('plus')}</button>
    </div>
    <nav id="tree" class="tb-scroll" aria-label="フォルダと Markdown ファイル"></nav>
  </aside>
  <div id="sidebar-resizer" role="separator" aria-label="ファイルナビゲーションの幅" aria-orientation="vertical" aria-controls="sidebar" tabindex="0"></div>
  <main class="paper" id="main">
    <div id="notice" class="notice" role="alert" hidden><p id="notice-text"></p><button class="tb-button tb-secondary" id="notice-action" hidden></button><button id="notice-close" class="tb-button text-button" aria-label="通知を閉じる">閉じる</button></div>
    <p id="format-warning" class="format-warning" hidden></p>
    <div id="welcome" class="welcome">
      <div class="tb-empty">
        <div class="tb-empty-mark">${icon('folder-open')}</div>
        <h2 id="welcome-title" class="tb-empty-title">いつものフォルダが、ノートになる。</h2>
        <p id="welcome-text" class="tb-empty-text">PC の Markdown ファイルを編集できます。<br>「保存」で元のファイルに書き込みます。</p>
        <div class="tb-empty-actions">
          <button id="welcome-open" class="tb-button tb-primary tb-large">${icon('folder-open')}<span>フォルダを開く</span></button>
          <button id="welcome-create" class="tb-button tb-primary" disabled hidden>${icon('plus')}新しいノート</button>
          <button id="browse-notes" class="tb-button tb-secondary" aria-controls="sidebar">${icon('sidebar')}一覧を開く</button>
        </div>
        <p class="tb-empty-note welcome-drop">この画面にフォルダをドロップしても開けます。</p>
      </div>
    </div>
    <div id="rich-editor" hidden></div>
    <article id="preview" class="markdown" aria-label="Markdown プレビュー" tabindex="0" hidden></article>
    <textarea id="editor" aria-label="Markdownソース" spellcheck="false" autocomplete="off" autocapitalize="off" hidden></textarea>
  </main>
</div>`;

/** 確認・設定・ツリーの操作のダイアログ。 */
export const DIALOGS = `<dialog id="confirm-dialog" class="tb-dialog" aria-labelledby="confirm-title" aria-describedby="confirm-text">
  <h2 id="confirm-title" class="tb-dialog-title"></h2><p id="confirm-text"></p>
  <label id="entry-name-label" hidden>名前<input id="entry-name" class="tb-input" type="text" autocomplete="off" spellcheck="false" aria-describedby="entry-error"></label>
  <p id="entry-error" role="alert" hidden></p><div id="confirm-actions" class="tb-dialog-actions tb-stack"></div>
</dialog>
<dialog id="settings-dialog" class="tb-dialog" aria-labelledby="settings-title">
  <h2 id="settings-title" class="tb-dialog-title">設定</h2>
  <label for="ui-font">UIフォント</label>
  <input id="ui-font" class="tb-input" list="ui-fonts" placeholder="標準" maxlength="100" aria-describedby="ui-font-hint" autocomplete="off">
  <datalist id="ui-fonts"><option value="Hiragino Sans"><option value="Yu Gothic"><option value="Meiryo"><option value="Noto Sans JP"><option value="Helvetica Neue"></datalist>
  <p id="ui-font-hint">端末にあるフォント名を指定します。空欄で標準に戻ります。</p>
  <label class="font-size-label">UIフォントサイズ<select id="ui-font-size" class="tb-input"><option value="90">90%</option><option value="100" selected>100%</option><option value="110">110%</option><option value="120">120%</option><option value="130">130%</option></select></label>
  <label class="font-size-label">本文フォントサイズ<select id="font-size" class="tb-input"><option value="14">14 px</option><option value="16" selected>16 px</option><option value="18">18 px</option><option value="20">20 px</option><option value="24">24 px</option></select></label>
  <div class="tb-dialog-actions tb-stack"><button id="settings-close" class="tb-button tb-primary">閉じる</button></div>
</dialog>
<dialog id="entry-menu" class="tb-dialog" aria-labelledby="entry-menu-title">
  <h2 id="entry-menu-title" class="tb-dialog-title"></h2>
  <div class="entry-menu-actions">
    <button class="tb-button tb-menu-item" data-entry-action="create-file">${icon('pencil')}新しいノート</button><button class="tb-button tb-menu-item" data-entry-action="create-directory">${icon('folder')}新しいフォルダ</button>
    <button class="tb-button tb-menu-item" data-entry-action="rename">${icon('type')}名前を変更</button><button class="tb-button tb-menu-item tb-danger" data-entry-action="delete">${icon('trash')}削除</button>
  </div>
  <div class="tb-dialog-actions tb-stack"><button class="tb-button tb-secondary" id="entry-menu-close">閉じる</button></div>
</dialog>`;
