# toolbox の開発・リリース手順

開発・保守・配布を行う人向けの手順です。利用方法は [README](../README.md)、要求は [requirements.md](requirements.md)、設計方針・CI・復旧方針・未確認事項は [system-design.md](system-design.md) を参照してください。コマンドとパスはリポジトリ直下基準です。

## 構成

| 場所 | 役割 |
| --- | --- |
| `index.html`・`src/main.tsx` | アプリの入口（ツール登録、URL に対応する画面の準備、描画開始） |
| `src/app/` | アプリ枠（ツール一覧、`ToolFrame`、画面遷移、受け渡し、`ToolDefinition` 型） |
| `src/tools/<id>/` | 各ツール本体（`index.tsx`、処理、テスト、文書、`icon.png`） |
| `src/tools/index.ts` | 配布対象のツールとツール一覧の初期表示順 |
| `src/ui/` | 共通 CSS・UI 部品・アイコン・ドロップ監視 |
| `src/lib/` | 共通処理（ファイル・ダウンロード・クリップボード・IndexedDB・`localStorage`・配色・OS 差・表示整形・HTML 末尾の埋め込みデータの展開） |
| `src/engine/pdf/`・`diff/` | 共有エンジン（PDFium Worker、Rust 製差分 WASM） |
| `vite/` | 単一 HTML 化・CSP・ライセンス収集（`toolbox.ts`）、Rust WASM ビルド（`rust.ts`）、追加ライセンス文（[licenses/README.md](../vite/licenses/README.md)） |
| `scripts/toolbox.mjs` | テスト・ビルド・総合検証・zip 作成・本人用サイトへの配置（Node.js 標準のみ） |
| `scripts/cdp.mjs` | `file://` 画面確認用の Chrome 操作スクリプト（自動テスト外） |
| `site/` | 本人用サイトだけの設定（配置の設定の `wrangler.json`、応答ヘッダーの `public/_headers`）。zip には入れない。ホスト名は書かない |
| `tests/dist/` | ビルド済み配布物の検査 |
| `.github/workflows/` | PR 検証・3 OS 検証・リリース添付（詳細は [system-design.md](system-design.md#ci保護設定権限)） |

## 開発する

前提ツール：Node.js（`.node-version`）・pnpm（`package.json` の `packageManager`）・[rustup](https://rustup.rs/)（差分エンジンの Rust WASM 用。版と `wasm32-unknown-unknown` は `rust-toolchain.toml` に従い自動適用され、Vite 起動時に `vite/rust.ts` がビルドします）。

```bash
pnpm install --frozen-lockfile
pnpm dev
```

開発サーバーは `http://127.0.0.1:5173/` で起動します。特定ツールは `#/<ツールの id>`（例：`#/pdf-edit`）で直接開けます。CSP と重いデータの埋め込みは配布物のみに付き、開発時の版表示は「開発版」です。

### コマンド

| 操作 | コマンド | 内容 |
| --- | --- | --- |
| テスト | `node scripts/toolbox.mjs test` | 依存取得・単体テスト（`src/**/*.test.*`・`scripts/*.test.mjs`）。ビルドなし |
| ローカルビルド | `node scripts/toolbox.mjs build <版>` | 依存取得・型チェック・版付きビルド・zip 作成。テスト・lint なし |
| 総合検証 | `node scripts/toolbox.mjs check` | 依存取得・整形・lint・型チェック・単体テスト・ビルド・配布物テスト・`git diff --check` |
| 検証付き zip 作成 | `node scripts/toolbox.mjs release <版>` | 総合検証のあと、版付きビルドと zip 作成（GitHub 公開はしない） |
| サイトへの配置 | `node scripts/toolbox.mjs deploy <版>` | 公開済みリリースの zip を本人用サイトへ配置（[手順](#本人用サイトへ配置する)） |

`package.json` のスクリプトも直接使えます：`pnpm test`、`pnpm test:dist`（ビルド済み配布物のテスト）、`pnpm build`（版は環境変数 `TOOLBOX_VERSION`）、`pnpm check`、`pnpm format`（Prettier、`printWidth: 100`。Markdown・`fixtures/`・`designs/` は対象外）。

### 実装方針

追加・改修・レビューでは次を優先します。

1. **標準機能を使う**：ファイル選択・保存・印刷、`dialog`・`popover`・CSS アンカー配置、File System Access、Canvas・`OffscreenCanvas`、`DecompressionStream`、View Transitions、Node.js 標準 API を優先し、独自実装を避ける。
2. **共通部品と既存ライブラリを使う**：まず `src/ui/`・`src/lib/`・`src/engine/`・`src/app/` と採用済みライブラリ（[system-design.md](system-design.md#技術選定)）の公開 API を調べる。
3. **不足時はライブラリを検討する**：自作前に不足点・保守状況・ライセンス・配布サイズ・単一 HTML 埋め込み・外部通信の有無を確認し、採用理由を [system-design.md](system-design.md#技術選定) に残す。
4. **自前実装は固有要件に絞る**：不足点と担当範囲を関連技術文書に記録し、現在不要な一般化や互換層を増やさない。
5. **同じ処理は共通化する**：複数ツールで役割・振る舞いが同じ処理は共通部品へまとめ、既存箇所も置き換える（データ形式や保存方針が異なる処理は無理に統合しない）。共通 CSS は配色・部品、ツール CSS は画面配置・固有調整を担当する。

標準 API の対応ブラウザーを変える場合は利用条件も更新し、自動テストと実ブラウザー確認を区別して記録します。

## アプリの約束事

### ツールの定義

各ツールは `src/tools/<id>/index.tsx` に `ToolDefinition`（型は `src/app/tool.ts`）を定義し、`src/tools/index.ts` に登録します。

| 項目 | 内容 |
| --- | --- |
| `id` | URL（`#/<id>`）と並び順記録のキー。英数字と `-` のみ |
| `name`・`description`・`icon` | ツール一覧のカードとヘッダーの表示情報（`icon.png` は 128×128） |
| `colors` | アイコンに合わせた枠と矢印の色をライト、ダークの順で指定 |
| `intents` | 受け取れる入力（`Incoming`：ファイル・フォルダ・文章）。`accepts` で確定判定、`mayAccept` でドラッグ中の事前判定を返す |
| `create()` | 初回表示時に一度だけ呼ばれ、`View`・`status`・`receive(intent, input)` を返す |

- **非表示時の制御（`View`）**：一度開いたツールは破棄せず隠して保持します。`active` が `false` の間はキー操作・貼り付け・ドロップに反応せず、モーダルの `dialog` も閉じます。画面は `ToolFrame` で包みます。
- **状態（`status`）**：`title`（タブ題名）、`ongoing`（他画面でもタブ題名の先頭に出す進行表示）、`summary`（ツール一覧のタイルと切替メニュー）、`unsaved`（未保存印）、`guard`（離脱確認）。
- **受け取り（`receive`）**：`openTool(id, { intent, input })`（`src/app/workspace.ts`）から呼ばれます。ツール側で把握できる失敗はツールの言葉で知らせ、未捕捉の例外は `openTool` がツール名付きで通知します。
- **ツールの枠（`ToolFrame`）**：左上には「ツール一覧」に戻れるツール切り替えメニューと配色切り替えを置きます。配布版では右下に版番号を表示します。`center` にファイル名等、`actions` にツール固有操作を置きます。
- **循環禁止**：`src/app/` から `src/tools/` を import せず、`src/app/registry.ts` の `allTools()`・`toolById()` を使います（モジュール読込時には参照しない）。

### 共通部品

| 部品 | 主な API・役割 |
| --- | --- |
| `src/ui/theme.css` | 配色・文字・角丸トークン（`--tb-*`）と詳細度 0（`:where()`）の部品クラス（`.tb-button`・`.tb-input`・`.tb-dialog`・`.tb-popover`・`.tb-chip`・`.tb-badge`・`.tb-empty`・`.tb-progress` 等） |
| `src/ui/components.tsx` | `Button`・`IconButton`・`Dialog`・`Menu`／`MenuItem`・`Field`・`Segmented`・`EmptyState`、`toast()`、`ask()`・`confirmAction()`（選択肢の `start` は押下と同期実行でき、フォルダ許可要求に使える） |
| `src/ui/flock/Flock.tsx` | 背景の矢印と動きの設定。最初の案内では `ToolFrame` の `welcome` を表示中だけ有効にし、`.tb-empty` の子要素や `data-flock-group` の付いた要素に重ならないようにする |
| `src/ui/drop.ts` | `useDropZone()`。画面全体で 1 か所がドラッグを監視し、受付外ドロップでの画面遷移を防ぐ（入れ子は内側優先） |
| `src/ui/input.ts` | `View` 内で `usePageInput(active, 'keydown', onKeyDown)`・`usePageInput(active, 'paste', onPaste)` を呼ぶと、表示中かつダイアログが閉じている間だけ画面全体の操作を受け取る。入力欄に譲る条件（`isEditable`）や IME・修飾キーの判定は各ハンドラーに置く |
| `src/lib/files.ts` | `pickFiles()`、`readDrop()`、`droppedFiles()`、`canUseFolders()`、`isPdf()`・`isImage()`・`isTextFile()`、`errorName()`・`errorText()` |
| `src/lib/platform.ts` | `isMac`・`modKey`・`hasMod()`、`isEditable()`、IME が処理するキーの判定 `isComposingKey()`、`prefersReducedMotion` |
| `src/lib/clipboard.ts` | `copyText()`・`copyHtml()`（HTML＋TSV、非対応時はテキストへフォールバック）・`copyImage()` |
| `src/lib/download.ts` | `downloadBlob(blob, ファイル名, { signal })`（60 秒後または中断で解放）、`safeFileName()` |
| `src/lib/format.ts` | `formatBytes()`・`baseName()`・`number()` |
| `src/lib/graphemes.ts` | `graphemes(text)`。文章比較とタイピングゲームで `Intl.Segmenter` を使って書記素に分割する。空白の扱いと正規化は各ツールで決める |
| `src/lib/idb.ts` | `createRecordStore(window, { database, store, key })`（1 キー 1 レコード。停止・ブロック時は待ち続けず拒否） |
| `src/lib/storage.ts`・`theme.ts` | 書込不可時フォールバック付き `localStorage` 操作と配色切替（単独時は `toolbox-theme`、連携時はサイトの配色） |
| `src/lib/site-shell.ts`・`site-prompts.ts` | 本人用サイトの表示・配色とプロンプト集の保存先を別々に受け取る。[サイトとの役割分担](system-design.md#本人用サイトとの役割分担) |
| `src/lib/payload.ts` | `decodePayload()`（HTML 末尾の gzip＋Base64 データを `DecompressionStream` で展開。PDFium WASM とライセンス文で共用） |
| `src/engine/pdf/` | `pdfEngine().call(操作, 引数)`（開く・閉じる・描画・文字/要素取得・画像抽出・保存・要素削除・画像→PDF）、`limits.ts`（`MAX_PDF_BYTES`・`MAX_RENDER_PIXELS`・`renderPixels()`） |
| `src/engine/diff/` | `loadDiff()`、`diffChars()`・`diffTokens()`・`diffCodes()`（最小編集数、`timeout` 超過で `undefined`） |

- **配色と文字**は白と黒を基調にし、カードの枠は灰色の 1px の線で描きます。カーソルを合わせたときやファイルを置けるときは、枠と矢印を同じツールの色にします（[colors.ts](../src/app/colors.ts)）。カードには薄い影を付け、カーソルやファイルを重ねると少し浮かせ、押すと沈めます。動きと影は入口のホームのカードにそろえます。主ボタンは白黒反転、フォーカス枠は `--tb-focus`、未保存の印は `--tb-gold` を使います。
- **書体**は画面の操作に `--tb-font`、利用者の入力やファイルの中身に `--tb-font-content` を使います。画面用の書体は[使う文字だけを同梱](../src/ui/fonts/README.md)しています。時刻には共通部品 `TimeDigits` を使うと、数字が変わっても表示が左右に揺れません。
- **テーマ切替と印刷**：色は `--tb-*` または `light-dark()` で指定します（`prefers-color-scheme` を使うと手動切替が効かない）。印刷と書き出し文書は常にライトとし、`prefers-reduced-motion: reduce` では動きを止めます。
- **CSS スコープ**：単一 HTML で競合しないよう、クラス名に接頭辞（`pl-`・`ic-`・`pe-` 等）を付けるか枠クラス（例：`.nh`）内へ閉じ、`body` や `:root` に直接書きません。

## 画面を確かめる

`scripts/cdp.mjs` は、Node.js 標準だけでヘッドレス Chrome を操作し、配布物を `file://`・オフラインで開いて描画・操作・コンソールエラー・外部通信を確認する道具です（macOS の Chrome パス前提、自動テスト外）。

```js
import { launch } from './scripts/cdp.mjs';
const b = await launch({ offline: true, width: 1280, height: 800 });
await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await b.goto('file:///<リポジトリ>/dist/index.html#/typing-game');
await b.waitFor(`!!document.querySelector('.tg-start')`);
await b.screenshot('shot.png');
console.log(b.logs); // コンソール・例外・外部への通信
await b.close();
```

- `Input.insertText`・`Input.dispatchKeyEvent`・`Input.imeSetComposition` が使えますが、実機の日本語 IME とは挙動が異なる場合があります。
- `waitFor` には DOM 要素自体ではなく `!!` で真偽値を返す式を渡します。
- フォルダ選択は自動化できないため、`Page.addScriptToEvaluateOnNewDocument` で `showDirectoryPicker` にメモリ上の模擬フォルダを差し込んで確認します（`file://` では OPFS 不可）。

## GitHub に版を公開する

公開の指示を受けてから実行します。CI・保護設定・切り戻し方針は [system-design.md](system-design.md#ci保護設定権限) を参照してください。

1. push・マージの指示に従い、対象変更を `main` へ反映する（公開操作に組み込まない）。
2. push 済みコミットの完全な SHA・日付形式の版・日本語のリリース説明を指定してリリースを作成する。

   ```sh
   gh release create <版> --target <公開対象SHA> --title <版> --notes-file <説明ファイル>
   ```

3. Actions の Release ワークフロー成功と、`toolbox-<版>.zip` の添付を確認して配布する。

- 版は `YYYY.MM.DD`（同日の追加公開は `YYYY.MM.DD.2` のように枝番を付与）。既存タグは `--target` で付け替えられないため流用しません。
- リリース作成と zip 添付は別処理です。検証・ビルド失敗時は zip が添付されないため、コマンド成功だけで完了扱いにせず Actions と添付結果まで確認し、修正後は新しい版で公開します。

## 本人用サイトへ配置する

公開済みのリリースの zip を、本人だけが使うサイトへ置きます。配置の指示を受けてから、macOS または Linux（`unzip`・`gh` が必要）で実行します。サイトのホスト名は公開リポジトリに載せず、手元の Git の設定（`toolbox.siteHost`）に置きます。文書・コミット・PR にも実際のホスト名を書かないでください。構成の理由は [system-design.md](system-design.md#本人用サイトを置く判断2026-12-28) を参照してください。

```sh
node scripts/toolbox.mjs deploy <版>
```

- 手元ではビルドせず、リリースに添付された zip の HTML をそのまま置きます。zip がない版は失敗します。前の版へ戻すときは、その版を指定します。
- 最後に、ログインしていないアクセスがログイン画面へ転送されることを確かめます。ここで失敗しても配置は済んでいます。「ログインなしで開けます」と出たら、すぐに Access の設定を直してください。
- 配置後に自分でログインし、設定の「このアプリについて」で版番号を確認します。プロンプト集をサーバーに保存する場合は、先にサイトの手前の Worker で保存 API を有効にします。プロンプト集の右上にあるメニューで保存先を確認できます。

### 初回の準備

**配置より先に Access を設定します。** 逆にすると、設定が終わるまで誰でも開けます。library と同じ Cloudflare アカウントで操作してください。

1. Cloudflare の Zero Trust で Access のアプリ（self-hosted）を作る。
   - 対象：サイトのホスト名（パスは空欄）
   - ポリシー：Allow を 1 つだけ。**Include は本人のメール 1 件だけにし、GitHub（Login Methods）は Require に入れる。** Include に並べると「どちらかを満たせばよい」という意味になり、GitHub アカウントを持つ人なら誰でも入れてしまう。配置後の自動確認ではこの間違いに気づけない
   - ログイン方法：GitHub だけを選び、選択画面を飛ばす設定（Apply instant authentication）を有効にする
   - セッション：336 時間（2 週間）
2. Access の全体設定（Access controls → Access settings）で、グローバルセッションの長さを 336 時間にする。入口のホームページ・library・toolbox のどれかにログインすれば、その間はほかも続けて開ける。
3. 配置する PC で、サイトのホスト名を設定する。リポジトリの `.git/config` に入り、コミットされず、同じリポジトリの worktree で共有される。

   ```sh
   git config toolbox.siteHost toolbox.example.com
   ```

4. 配置する PC で `pnpm dlx --allow-build=esbuild --allow-build=workerd wrangler@<scripts/toolbox.mjs と同じ版> login` を実行する。

サイトの DNS と証明書は、初めての配置で自動的に作られます。用意ができるまで、最後の確認が数分続くことがあります。

## ツールを追加する

1. `src/tools/<id>/` を作る（`id` は英数字と `-` のみ）。
2. `index.tsx` に [ツールの定義](#ツールの定義) を書き、`icon.png` を置く（`ToolFrame`・`--tb-*`・[共通部品](#共通部品) を使う）。
   - **アイコン仕様**：128×128 の PNG（8 bit、背景透過）。ツールの用途が分かる形に、ツールごとの色と濃淡を付けます。ツール一覧、ヘッダー、切り替えメニュー、ブラウザーのタブで同じ画像を使うので、小さくしても輪郭が判別できる図柄にします。SVG を 512×512 で描画して `magick`（Lanczos）や macOS 標準 `sips -Z 128` 等で縮小し、新しい npm 依存は増やさない。
3. ツール一覧からのドロップ・貼り付けを受け取るなら `intents`（`accepts`・`mayAccept`）を書く。
4. `src/tools/index.ts` に追加する。新規依存を加える場合は直下 `package.json` で版を固定し、採用理由を [system-design.md](system-design.md#技術選定) に残す。
5. テスト（`*.test.ts` / `.tsx` / `.js`）とツールの README・AGENTS.md・`docs/` を置き、直下 [README.md](../README.md) に紹介を足す。CI・リリース設定へのツール名追記は不要です。

### ツールの画面テストを書く

[共通テスト](../src/tools/index.test.ts) がツールのフォルダと登録 ID を照合し、各ツールを開いて非表示から戻せることを確かめます。データを受け取るツールでは、ツール内の intent ID の重複や `receive` の定義漏れも検出します。ツール側では固有の操作やデータをテストします。

[mountTool](../src/app/tool.test-support.ts) をツール本体より先に読み込むと、jsdom で本番の共通ヘッダーを含む画面を開けます。テスト終了時に自動で片付けます。たとえば表作成で、入力した内容がほかの画面から戻っても残ることをこう確かめられます。

```ts
// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { expect, test } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import { tableMaker } from './index';

test('画面を移っても入力した表を保持する', async () => {
  const { host, instance, show } = mountTool(tableMaker);
  await act(async () => {
    await instance.receive!('open-table', { kind: 'text', text: '名前\t個数\nりんご\t2' });
  });
  show(false);
  show(true);
  expect(host.textContent).toContain('りんご');
  expect(instance.status.value.guard).toBe(true);
});
```

入力欄に値を入れて `input` を 1 回送るときは、`mountTool` と同じファイルの `enter(input, value)` を使えます。IME 変換中の入力や、複数の操作を同じ描画単位で扱う場合は、必要なイベントをテスト側で送ります。

jsdom でダイアログを開くテストでは、開く操作の前に `stubDialog(host)` を呼びます。画面内の最初の `dialog` に `showModal()` と `close()` を補い、その要素を返します。

差分エンジンを使う画面は、ツール本体の前に `import '../../engine/diff/jsdom.test-support';` も加えます。実際の WASM を Node.js で読み込んでテストします。

## 手元で zip を作る

macOS または Linux（`zip` コマンドが必要）で実行します。

```bash
node scripts/toolbox.mjs build 2026.10.18
```

- 版は今日の日付（`YYYY.MM.DD`）とし、同日中は枝番なしで上書きします。
- `out/toolbox-<版>.zip` と `out/toolbox-<版>/index.html` を生成します（`dist/`・`out/` は Git 管理外）。同版の古い出力は先に消すため、失敗時に古い zip は残りません。
- `build` はテスト・lint を実行しないため、検証成功とは区別します。全検証付きで zip を作る場合は `node scripts/toolbox.mjs release <版>` を使います。
