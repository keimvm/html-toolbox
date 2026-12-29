# toolbox 設計方針

toolbox 全体の技術選定、ソフトウェア・配布構成、データ管理、開発・検証・CI・権限、リリース・復旧の正本。要求は [requirements.md](requirements.md)、日常の開発・ビルド・ツール追加・公開の手順は [development.md](development.md) を参照する。各ツール固有の設計・検証記録は `src/tools/<id>/docs/`（`software-stack.md`・`SPEC.md`・`verification.md` 等）に置く。

## 目的と設計条件

- **目的と利用者**：PC の中で完結する便利ツール群（全 9 ツール）を 1 つの HTML にまとめ、日付形式の版番号付き zip として同僚数人へ手渡し配布する。作る人（keimvm）が開発・リリース公開・手渡しを担う（詳細は [requirements.md](requirements.md)）。
- **配布と実行の制約**：
  - インストール不要・オフライン・`file://` で動く単一配布物（`toolbox-<版>/index.html`、`toolbox-<版>.zip`）。zip 内の名前は英数字と `-` `.` だけとする。
  - 対象は Windows・Mac の Chrome および Edge 129 以降（Safari は対象外）。
  - 配布版は外部通信と外部リソースの読み込みを CSP で全面遮断する。リポジトリと配布物に秘密情報・業務データを含めない。
  - リポジトリは public（MIT ライセンス）。社内サーバー・常設ステージング環境は持たない。
  - 配布の本体は zip とする。同じ HTML を、本人だけがログインできるサイト（以下「本人用サイト」）にも置くが、サイトがなくても zip の利用と配布は成り立つ。
- **ブラウザー・`file://` 環境の技術制約（確認済み）**：
  - `file://` から別ファイルへの `fetch` は Chrome・Edge で制限されるため、必要な資産をすべて 1 つの HTML へ埋め込む。
  - `file://` では `history.pushState` が使えない場合があるため、画面遷移は URL ハッシュ（`#/<ツール id>`）で行う。
  - Chrome・Edge の `file://` は `localStorage` と IndexedDB をページ間で共有する。配置 URL をキーに含めないことで版（解凍先フォルダ）をまたいで記録を引き継げる。`file://` では OPFS は使えない。
  - File System Access のフォルダ許可はユーザー操作の直後にしか要求できない。
  - Chrome・Edge 129 は `light-dark()`、Popover API、CSS アンカー配置（`position-area`）、`DecompressionStream`、View Transitions に対応する。
- **実装の優先順位**：OS・ブラウザー・Node.js の標準機能、既存ライブラリの公開 API、共通部品を優先し、自前実装は固有要件に絞る（基準の詳細は [development.md の実装方針](development.md#実装方針)）。

## 採用する構成

### 全体構成と責務境界

全ツールを 1 つのクライアントサイド SPA としてビルドし、`dist/index.html` の単一ファイルへまとめる。配布版はサーバーなしで動く。本人用サイトの Web 用 Worker は、共通ナビゲーションと配色のスクリプトを別の Worker から取得する。プロンプト集の保存先はナビゲーションの有無にかかわらず提供できる。ディレクトリごとの詳細一覧は [development.md の構成](development.md#構成) を参照する。

```mermaid
flowchart TD
  subgraph Build["ビルド・配布（GitHub Actions / ローカル）"]
    Src["src/（app・ui・lib・engine・tools）"]
    Rust["src/engine/diff/wasm/（Rust）"]
    Vite["Vite 8 + vite/rust.ts + vite/toolbox.ts"]
    Dist["dist/index.html → out/toolbox-版.zip"]
    Src --> Vite
    Rust --> Vite
    Vite --> Dist
  end

  subgraph Browser["利用者 PC（Chrome / Edge 129+・file://・オフライン）"]
    App["アプリ枠（src/app/：ツール一覧・遷移・受け渡し・ToolFrame）"]
    Tools["各ツール（src/tools/：ToolDefinition 契約で登録）"]
    UI["共通 UI・処理（src/ui/・src/lib/）"]
    PdfEngine["共有 PDF エンジン（src/engine/pdf/：Worker + PDFium WASM）"]
    DiffEngine["共有差分エンジン（src/engine/diff/：インライン Rust WASM）"]
    LocalData["ローカル保存先（localStorage / IndexedDB / 選択フォルダ）"]

    App --> Tools
    App --> UI
    Tools --> UI
    Tools --> PdfEngine
    Tools --> DiffEngine
    App --> LocalData
    Tools --> LocalData
  end

  subgraph Site["本人用サイト"]
    Access["Cloudflare Access（本人だけがログイン可）"]
    Assets["Workers の静的配信（index.html・_headers）"]
    Web["Web 用 Worker"]
    Nav["共通ナビゲーションと配色の Worker"]
    Prompts["本人のプロンプト集"]
    Access --> Web --> Assets
    Web --> Nav
    Web --> Prompts
  end

  Dist -. "解凍して index.html を開く" .-> App
  Dist -. "リリースの zip を deploy で配置" .-> Assets
  Web -. "ログインして開く" .-> App
```

- **依存の向き（循環禁止）**：`src/main.tsx` が `src/tools/index.ts` の一覧を `registerTools()` で登録し、`src/app/` は `src/app/registry.ts` 経由で参照する。`src/app/` から `src/tools/` を直接 import しない。
- **ツールの契約と分離**：各ツールは `src/app/tool.ts` の `ToolDefinition`（`id`・表示情報・`intents`・`create()`）だけを外部に公開する。ツール一覧はツール内部を知らずに選択・ドロップ・貼り付けの振り分けと作業中表示を行える。各ツール画面は `src/app/App.tsx` のエラー境界（`useErrorBoundary`）で包み、1 ツールの描画エラーでツール一覧や他ツールを止めない。
- **状態保持と表示切替**：一度開いたツールは別画面へ移ってもインスタンスを破棄せず `hidden` で隠す（`active` を渡して非表示中のキー操作・ドロップ・モーダルを抑止）。画面遷移は `src/app/workspace.ts` が URL ハッシュと View Transitions で制御する。
- **共有エンジン**：
  - PDF 処理（`src/engine/pdf/`）：PDF編集・画像変換が単一の Web Worker（PDFium）を共有し、初回利用時に起動する。文書 ID は `crypto.randomUUID()` で衝突を防ぐ。
  - 差分計算（`src/engine/diff/`）：タイピングゲーム・文章比較が単一の Rust 製 WebAssembly を共有し、初回利用時に初期化する。

### 単一 HTML へのまとめ方

ビルド設定は [vite.config.ts](../vite.config.ts)・[vite/toolbox.ts](../vite/toolbox.ts)・[vite/rust.ts](../vite/rust.ts) で実現し、[tests/dist/distribution.test.ts](../tests/dist/distribution.test.ts) と [scripts/toolbox.mjs](../scripts/toolbox.mjs)（`assertDistribution`）で配布物の構造を検証する。

- **本体スクリプトと重いデータの分離**：`vite-plugin-singlefile` で JS・CSS・画像を `dist/index.html` へ統合する。本体は通常の `<script>`（IIFE）として `</body>` 直前に配置し、PDFium WASM は gzip（level 9）＋ Base64 にして、本体より後の `<script type="application/octet-stream" id="tb-payload-pdfium">` へ置く。初回 PDF 利用時に `DOMContentLoaded` 完了を待ってから Worker へ渡し、Worker 内で標準の `DecompressionStream` で展開する。
  - **配布サイズと起動時間の実測**：
    - 9 ツール・PDF 用の日本語フォント削除後、画面用の書体を入れる前の配布 HTML は約 4.48 MB（2026-12-12 確認。内訳は PDFium WASM 約 2.84 MB、本体 JS 約 1.29 MB［うち Worker 約 0.33 MB］、CSS・圧縮済みライセンス文ほか）。ライセンス文も同日に gzip＋Base64 化し、約 159 KB から約 36 KB へ削減した。
    - 起動時間の実測は 2026-10-18（6 ツール・配布 HTML 約 9.2 MB 時点、macOS・ヘッドレス Chrome 155・`file://`・ネット遮断）で、画面準備 約 10ms、読み込み完了 約 40ms、PDFium 起動 約 45ms。現行構成での再計測は未実施。
  - **代わりの日本語フォントを内蔵しない（2026-12-12）**：以前は、フォントを埋め込んでいない PDF の日本語を描くため Noto Sans JP Regular（`@embedpdf/fonts-jp`）を埋め込んでいたが、配布 HTML の半分以上（gzip＋Base64 で 5.18 MB）を占めるため利用者の判断で外した（配布 HTML は 9.62 MB → 4.48 MB）。フォント非埋め込み PDF の日本語は PDF編集の表示と画像変換の PDF → 画像で描かれないが、文字の取り出し・保存・結合には影響しない。
- **二重埋め込みの防止**：`@embedpdf/pdfium` 内のフォールバック `new URL('pdfium.wasm', import.meta.url).href` を `dropPdfiumUrl()` で置換し、JS 側への二重インライン化を防ぐ。
- **小さな WebAssembly**：差分エンジン（Rust、wasm 約 20 KB）は `vite/rust.ts` が Vite 起動時に `cargo build --release --locked --target wasm32-unknown-unknown` で生成し、`?init` で Base64 として本体 JS へ埋め込む。
- **外部通信の遮断（CSP）**：配布 HTML の `<head>` に `CONTENT_SECURITY_POLICY`（`default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`）を埋め込む（開発サーバーでは付けない）。
- **ライセンス文の収集と検証**：ビルド時に本体・Worker・埋め込みバイナリの全パッケージからライセンス文を自動収集し、PDFium と同じく gzip（level 9）＋ Base64 にして `<script type="application/octet-stream" id="tb-licenses">` として埋め込む。「このアプリについて」でライセンスの欄を初めて開いたときに、PDFium と共通の `src/lib/payload.ts`（`decodePayload`）で展開して表示する（2026-12-12 に JSON の文字列から変更。手元の配布物での試算で約 159 KB → 約 36 KB）。npm パッケージに含まれない PDFium WASM 内の依存ライブラリと Rust 標準ライブラリのライセンスは [vite/licenses/](../vite/licenses/README.md) から補う。`@embedpdf/pdfium` または Rust の版が変わると `vite/toolbox.ts` の `PACKAGE_NOTICES` / `RUST_NOTICE` 検査がビルドを止め、確認漏れを防ぐ。
- **画面の書体**は英数字に Quicksand をもとにした Console Latin、日本語に Zen Maru Gothic を使う。画面で使う文字を抜き出した WOFF2 を Vite の `?inline` で埋め込み、[fonts.ts](../src/ui/fonts.ts) でバイト列を `FontFace` に渡す。CSP はそのままにし、外部の書体を読まない。両書体の著作権表示と SIL Open Font License 1.1 を [src/ui/fonts/](../src/ui/fonts/) からライセンス一覧へ加える。入力した本文や PDF の描画とは分ける。
- **配色のビルド設定**：色は CSS の `light-dark()` で定義し、`:root[data-tb-theme]` の `color-scheme` 上書きで切り替える。Lightning CSS が `light-dark()` を OS 設定固定の形へ変換しないよう、`build.cssTarget` を `['chrome129', 'edge129']` に固定する。

### データの所在と版またぎ互換性

配布版では業務データや入力内容を利用者の PC のみに置く。元ファイルを直接書き換えるのは、利用者が選んだフォルダを正本とする 2 ツール（プロンプト集・ローカルノート）の保存確定時のみで、他ツールはダウンロードによる別ファイル出力を原則とする。

| 記録 | 正本・保存先 | 性質 | 版またぎ・切り戻しの扱い |
| --- | --- | --- | --- |
| 本人用サイトのプロンプト集（サーバー保存時） | ログインした本人のサーバー領域 | 同じアカウントの端末間で共有。旧版やフォルダ保存への切り戻し後も残る。JSON で取り出せる |
| 配布版のプロンプト本体・Markdown ノートと添付 | 利用者が選んだローカルフォルダ（`prompt-library.json`・`.md` 等） | 失えない業務データ（利用者のフォルダが正本） | toolbox の版とは独立。旧版へ戻してもそのまま残る（ファイル形式変更時は後方互換を確認する） |
| 単独時の配色・ツール一覧の並びと表示・背景の動き | `localStorage`（`toolbox-theme`・`toolbox-cards`・`toolbox-flow`） | UI 設定 | 固定キーで版をまたいで共有。`localStorage` 書込不可時はメモリ内で維持 |
| タイピングゲームの開始・終了キー | `localStorage`（`toolbox-typing-game-start-shortcut`・`toolbox-typing-game-finish-shortcut`） | 操作設定 | 固定キーで版をまたいで共有 |
| プロンプト集の保存先フォルダ | IndexedDB `toolbox-prompt-library`（ストア `folders`、キー `library-folder`） | フォルダハンドル記憶 | 固定キーで版をまたいで共有。失われてもフォルダ再選択で復旧可。同一フォルダへの同時書き込みは Web Locks（`navigator.locks.request`、`file://` 動作を確認済み）で排他し、編集競合を検出する |
| PDF編集の作業復元用データ | IndexedDB `toolbox-pdf-edit` | 作業途中の復元補助 | 固定キーで版をまたいで共有。明示的な「閉じる」で削除。PDF を開くたびに世代（`generation`）を記録し、別のタブが閉じた・開き直した記録を古いタブから書き戻したり消したりしない（2026-12-12 に項目を追加。世代のない記録も読める）。旧構成（2026-10-18 より前）の `pdf-edit-session` は引き継がない |
| ローカルノートの前回フォルダ・レイアウト・表示設定 | IndexedDB `local-notes-session`（キー `toolbox#session`・`toolbox#layout`・`toolbox#display`） | フォルダハンドル・UI 設定 | 固定キーで版をまたいで共有。旧構成からの初回移行時のみフォルダ再選択が必要 |

- **IndexedDB の堅牢性**：`src/lib/idb.ts`（`createRecordStore`）は 1 キー 1 レコードに絞り、`blocked`・中断・停止時に待ち続けず拒否する。
- **切り戻し時の既知挙動（確認済み）**：前の版でツール一覧の並び順を編集すると、その版に存在しない新しいツールの並び・非表示設定は `src/app/cards.ts`（`savedCards`）で除外される。再び新版を開くと該当ツールは末尾に表示される（2026-12-07 復旧訓練で確認）。

## 主要な設計判断

### 技術選定

依存の版はすべて [package.json](../package.json)（npm）、[.node-version](../.node-version)（Node.js）、[rust-toolchain.toml](../src/engine/diff/wasm/rust-toolchain.toml)（Rust）で固定する。新しい依存を追加する際は、既存機能での不足点・保守状況・ライセンス・配布サイズ・単一 HTML 埋め込み・外部通信の有無を確認し、本書へ理由を残す。

| 担当 | 採用技術（現状） | 採用理由・前提 | 実現箇所・確認方法 |
| --- | --- | --- | --- |
| ソース管理・配布・CI | GitHub（public リポジトリ 1 つ）・Releases・Actions | 既存の運用基盤。リリース公開をそのまま検証・zip 添付の契機にでき、手元の配布作業を最小化できる | `.github/workflows/`、リリース実行ログ |
| 実行・スクリプト基盤 | Node.js 24（`.node-version`: `24.21.0`、`engines`: `^24.21.0 \|\| ^26.9.0`）・pnpm `12.4.2` | 旧構成から継続。ビルド・検証入口（`scripts/`）は追加依存を避け Node.js 標準機能だけで記述 | `package.json`、`scripts/toolbox.mjs`、`scripts/toolbox.test.mjs` |
| 型・言語 | TypeScript 6 | `ToolDefinition`・PDF エンジン RPC・共通部品の契約を型で守る | `tsconfig.json`、`tsconfig.node.json`、`pnpm typecheck` |
| ビルド・単一化 | Vite 8（Rolldown）・`vite-plugin-singlefile` | 旧構成から継続。JS・CSS・画像・インライン Worker（`?worker&inline`）を 1 HTML へ統合できる | `vite.config.ts`、`vite/toolbox.ts`、`pnpm test:dist` |
| 画面・状態 | Preact 10・`@preact/signals` 2 | 全ツールで共通部品と細粒度の状態更新を共有しつつ、配布サイズ増加を数十 KB に抑える | `src/app/`、`src/ui/`、単体テスト |
| PDF エンジン | EmbedPDF（`@embedpdf/engines`・`@embedpdf/pdfium`・`@embedpdf/models`） | 旧構成から継続。描画・文字抽出・結合に加え、PDFium 公開 API で回転保存・要素削除・画像からの PDF 生成を 1 エンジンで賄う | `src/engine/pdf/`、`src/engine/pdf/runtime.test.ts` |
| Markdown・文書編集 | `markdown-it`・ProseMirror（`prosemirror-*`・`prosemirror-markdown`） | 旧ローカルノートから継続。直接編集・履歴・表を担い、`markdown-it` は表作成でも再利用 | `src/tools/note-html/`、`src/tools/table-maker/`、各単体テスト |
| 差分エンジン | Rust `1.96.0`（WebAssembly、`wasm32-unknown-unknown`、依存なし自前 Myers 法） | 利用者の指示により旧 `jsdiff` から切出し（2026-10-18）。`wasm32` で `std::time::Instant` が使えず外部クレートで期限打ち切りを扱いにくいため、JS の `Date.now()` を import する約 150 行の自前実装を共通化。詳細は [タイピングゲームの技術構成](../src/tools/typing-game/docs/software-stack.md#差分を-rust-の-webassembly-にする理由2026-10-18) | `src/engine/diff/`、`vite/rust.ts`、単体テスト・`cargo test` |
| テスト・品質検査 | Vitest 5・jsdom・fake-indexeddb・ESLint 10・Prettier 3 | Vite と同一設定で TS/JS テストと配布物検査を統一実行。Node の `node --test` から移行済み | `vitest.config.ts`、`eslint.config.mjs`、`pnpm check` |
| `file://` 画面確認 | `scripts/cdp.mjs`（Node.js 標準のみで Chrome DevTools Protocol 接続） | 配布物を実ブラウザーの `file://`・ネット遮断で再現確認するため。Playwright 依存を増やさず手動検証道具に留める（macOS の Chrome パス前提） | `scripts/cdp.mjs`（自動テストには含めない） |

### 本人用サイトとの役割分担

配布 HTML の `<html data-site-shell="1">` は連携に対応する版を示す。配布版は単独で動く。対応する Web 応答にだけ、サイト側が起動前に次の情報を渡す。

| サイト側から受け取るもの | toolbox が行うこと |
| --- | --- |
| `html[data-site-web]` | 開いた場所のホスト名から先頭のラベルを除き、見出しに添える。設定ボタンをスライダーに変え、版番号と PC 内処理の常時表示を隠す。版番号とライセンスは設定から確認できる |
| `html[data-site-navigation]` と `--site-rail-width` | 指定された幅だけ左端を空け、ツール一覧の右にも同じ余白を取る。背景の矢印はサイトが `data-site-avoid` で示した表示中の領域を避ける |
| `html[data-site-compact]` と `html[data-site-menu-open]` | 小画面ではツール一覧に `button[data-site-switch]` を表示し、メニューを開いている間はスクロールを固定する。行き先・表示の切り替え条件・メニューの開閉はサイトが管理する |
| `window.siteShell`（版 1）と `site-theme-change` | [配色](../src/lib/theme.ts)は選択値 `theme` と表示色 `resolvedTheme` を起動時と変更通知時に読み、ツールの切り替え・設定・リセットを `setTheme()` で伝える。連携時に配色のローカル保存は行わない |
| キャンセルできる `site-before-navigate` | 同じタブで別サイトへ移る直前に、iOS・iPadOS では開いている全ツールの `guard` を参照して必要なら確認する。拒否されたら `preventDefault()` で中止する。PC は通常の `beforeunload` を使う |

ビルド時に起動スクリプトの直後、大きなデータの手前に `<span hidden id="site-app-ready"></span>` を置く。サイト側はこの目印まで初回描画を待てる。プロンプトの保存先は独立した `data-prompt-storage="1"` と `SitePromptStore` で受け取る。保存内容の検証には、サイト側も [プロンプト集の保存形式](../src/tools/prompt-library/format.mjs) を使う。

### 本人用サイトを置く判断（2026-12-28）

本人がどの PC からでも最新版を使えるように、zip と同じ HTML を Cloudflare にも置く。

- **Workers の静的配信＋Cloudflare Access**：本人用の資料書庫（library。別リポジトリの my-library）と同じ基盤・同じログイン方法に揃える。GitHub Pages は同じログインを掛けられず、my-library への資料登録は隔離した枠で動くため設定の保存やフォルダの読み書きが使えない。
- **リリースの zip を配置する**：手元でビルドし直さない。3 OS の検証を通った zip だけがサイトに出て、同僚に渡した zip と中身が一致する。
- **手元のコマンドで配置する**：Cloudflare の API トークンを GitHub に置かないため、Actions からは配置しない。代わりに、配置を忘れるとサイトが古い版のままになる（設定の「このアプリについて」で確認できる）。
- **サイトだけの設定を配布物に入れない**：配置の設定（ホスト名を除く）と、埋め込み拒否・検索よけなどの応答ヘッダーは `site/` に置き、HTML は変えない。`workers.dev` とプレビュー URL は無効にし、Access を通らない入口を作らない。
- **本人用サイトのプロンプト集**：サイトの手前の Worker（別リポジトリ）が認証を確認して利用者ごとに保存する。対応版を示す `data-prompt-storage="1"` がある場合だけ、Web 応答の CSP で同一サイトの保存 API への接続を許し、起動前に `window.toolboxPromptStore` を渡す。通信処理は配布物に含めない。`src/lib/site-prompts.ts` は HTTPS 以外ではこの保存先を使わない。サーバーでの読み書きに失敗した場合はエラーを表示し、フォルダへ切り替えない。
- **ログインは 1 回にまとめる**：入口のホームページ（別リポジトリ）・library・toolbox は別々の Access アプリにする。どれかで一度ログインすれば、Access のグローバルセッションが有効な間はほかも続けて開ける。
- **ホスト名をリポジトリに書かない**：リポジトリは公開で、本人用サイトのアドレスを知らせる相手がいないため、my-library と同じように伏せる。値は手元の `git config toolbox.siteHost` に置き、配置のときに wrangler へ渡す。ファイルと違ってコミットされる心配がなく、worktree ごとに置き直さなくてよい。アドレスを隠すことは保護とはみなさない（証明書の公開記録などから分かるため）。守るのは Access の役割とする。
- **wrangler は `package.json` に入れない**：配置にしか使わず、入れると CI の 3 OS で毎回取得する（取得量は Linux で約 60 MB）。`scripts/toolbox.mjs` に版を書いて `pnpm dlx` で動かす。依存の版は `package.json` に固定するという約束の例外で、間接の依存までは固定されない。

### 1 つのアプリに作り直した判断（2026-10-18）

旧構成はツールごとに 6 つの単体 HTML と個別の `package.json` を持ち、入口ページで束ねていた。次の理由から 1 つのアプリ・単一 `package.json`・単一 HTML へ統合した。

- **配布サイズの削減**：PDF編集と画像変換が重複保持していた PDFium（さらに WASM 二重埋め込み）を 1 つに統合し、配布物を約 38 MB から約 9 MB へ削減した。
- **ツール間連携と作業保持**：`file://` では別 HTML 間のファイル受け渡しや状態維持が困難だったが、同一ページ化によりツール一覧でのドロップ／貼り付けの振り分け、ツール間受け渡し、画面切替時の作業保持を実現した。
- **共通部品の一元化**：配色切替・ドロップ・確認ダイアログ・トーストを同一実装に揃え、ツールごとの重複ビルドをなくした。
- **引き受けたトレードオフ**：旧構成の「ツールごとに依存を閉じて影響範囲を限定する」利点は手放した。代わりに、毎回全ツールを対象に総合検証（`node scripts/toolbox.mjs check`）を実行して回帰を検出する。ツール数や依存衝突が管理不能になった場合は設計を見直す。

### 実装・UI 基盤の主な判断

- **標準 UI の優先**：確認・通知・メニューは標準の `<dialog>`・Popover API・CSS アンカー配置を用い、開閉や Escape 処理を自作しない。File System Access 許可が必要な確認は、ボタン押下と同期して処理を開始する（`ask()` の `start`）。
- **ドロップの一元監視**：画面全体を `src/ui/drop.ts` の 1 か所で監視し、受付領域外へファイルを落としてもブラウザーがファイル遷移して作業を失わないようにする。
- **画面全体のキー操作と貼り付け**は [usePageInput](../src/ui/input.ts) で扱う。非表示のツールも作業状態を保つため、`useLayoutEffect` で画面の切り替えと同時にイベントの監視を付け替える。ダイアログ表示中は操作を譲り、入力欄や IME に応じた判断はツールに任せる。
- **非表示中の更新**：ツール一覧と各ツールの切り替えメニューは表示中だけ作業状況を購読する。タブの題名は非表示のタイマーも含めて監視し、題名・アイコンはそれぞれ変更時だけ書き換える。
- **描画の範囲**：全ツールの CSS が同居する。`:has()` を使うドラッグ表示は対象をカード内の具体的な要素に絞る。動きを減らす設定では `transition: none` で遷移を止める。全要素に短い時間だけを指定すると、通常は遷移しない幅や高さにも遷移が発生する。
- **PDF 処理の上限と要素削除**：開ける PDF のサイズ上限（150 MiB）と描画画素数上限（1,600 万画素）は `src/engine/pdf/limits.ts` で PDF編集・画像変換が共有する。PDF 要素削除は、要素を除いた 1 ページの PDF を PDFium で生成し、新しい元文書として開いてページを差し替える方式とし、元 PDF を変更せず既存の取り消し・復元・保存で完結させる。
- **ローカルノートの既存資産の維持**：約 140 KB の JavaScript とテスト群は仕様の蓄積が大きいため書き直さず移植した。Preact 側は `ToolFrame` とコンテナを一度だけ描画し、内部は既存コードへ委譲する。CSS は `.nh` に閉じ、本文 CSS（`document.css`）を画面と HTML 書き出しで共用する。
- **ツール一覧の表示**は [Home.tsx](../src/app/Home.tsx) と [Settings.tsx](../src/app/Settings.tsx) に分ける。カードの説明・作業状況・ドロップの案内は同じ場所に重ねて高さを保つ。設定とツールの切り替えメニューは同じ並びを使う。設定を開いている間は貼り付けやファイルのドロップを受け付けず、ツールに移ると設定を閉じる。カードを隠した後も、そのツールでの作業内容は残す。
- **背景の矢印**は [src/ui/flock/](../src/ui/flock/) で描く。矢印同士が向きをそろえ、文字やボタンを避ける計算だけを JavaScript で行い、描画には Canvas を使う。ツール一覧と画像変換・PDF編集・プロンプト集・ローカルノートの案内にだけ表示する。操作がないときや表示していない間は描画を休み、OS の設定と旧版から引き継いだ背景の停止設定（`toolbox-flow` が `off`）を優先する。
- **ツール一覧の選択操作**：ファイル選択には共通の `pickFiles()`、フォルダ選択には対応環境でのみ `showDirectoryPicker()` を使う。どちらも選択後はドロップと同じ `deliver()` に渡す。
- **旧共通部品の置換**：旧 `ui/` の各スクリプトは `src/app/`・`src/ui/`・`src/lib/` へ置き換え、配置 URL 依存の `session-key.js` は版またぎ共有のため廃止した。

## 開発・検証・統合・運用

### 環境と継続費用

| 環境 | 用途 | 公開範囲 | 利用データ | 外部送信・課金 |
| --- | --- | --- | --- | --- |
| ローカル（開発サーバー `127.0.0.1:5173`・`file://`） | 開発・単体テスト・`scripts/cdp.mjs` による `file://` 画面確認 | 本人 PC | 試験用ファイル（`local-samples/` は Git 管理外） | なし（配布物は CSP で通信遮断） |
| GitHub Actions | PR 検証、手動 3 OS 検証、リリース時の検証・ビルド・zip 添付 | public リポジトリ | リポジトリ内容のみ | public リポジトリの標準ランナー無料枠（課金なし） |
| 本人用サイト | 作る人の普段使い | 本人のみ（Cloudflare Access） | 本人のプロンプト集だけをサーバーに保存 | プロンプト集の確定時に一覧を送信。配信・保存はサイト側で管理 |

ステージング環境・常設プレビュー環境は設けない。配布前の確認はローカル `file://` 確認と GitHub Actions の 3 OS Check で代替する。

### 役割と判断者

個人開発のため、人間の役割はすべて keimvm が兼ねる。エージェント（Claude Code 等）は実装担当として作業し、人間に留保した判断の主体にはしない。

| 役割 | 担当 | 判断・責任範囲 |
| --- | --- | --- |
| プロジェクト責任者 | keimvm | 目的、許容リスク、技術・環境・費用、公開範囲 |
| 変更の受入担当 | keimvm | 受入条件、利用者への影響、画面確認方法と結果 |
| 実装担当 | keimvm、エージェント | 実装・検証の実施、影響と未確認事項の提示 |
| リポジトリ管理者 | keimvm | 保護設定、権限、ゲート変更、例外運用 |
| リリース・運用責任者 | keimvm | GitHub での版の公開、zip 配布、本人用サイトへの配置と Cloudflare の設定、切り戻し案内 |

### 検証の設計と区分

実行コマンドの正本は [scripts/toolbox.mjs](../scripts/toolbox.mjs)（使い方は [development.md のコマンド](development.md#コマンド)）。自動テスト・ローカル HTTP・`file://`・完全オフライン・対象 OS／ブラウザー実機の確認は区別して扱う。

- **開発中の軽い検証**：`node scripts/toolbox.mjs test`（単体テスト `src/**/*.test.*`・`scripts/*.test.mjs`、ビルドなし）。
- **PR の必須検証**：`node scripts/toolbox.mjs check`（依存取得・Prettier 整形・ESLint `--max-warnings 0`・型チェック・単体テスト・ビルド・配布物テスト `tests/dist/`・`git diff --check`）。
- **影響に応じた追加検証**：
  - OS・パス・ビルド依存の変更とリリース前：GitHub Actions の `Check`（3 OS：`ubuntu-latest`・`macos-latest`・`windows-latest`）を手動実行。
  - 画面・レイアウト・`file://` 挙動の変更：`scripts/cdp.mjs` で `file://`・オフライン表示を確認（自動テスト外）。
- **無人修正の上限**：無人自動修正は使わない。

### CI・保護設定・権限

ワークフローは `.github/workflows/` に 3 つ置く。

| ワークフロー | 契機 | 実行内容とゲート | `GITHUB_TOKEN` 権限 |
| --- | --- | --- | --- |
| [ci.yml](../.github/workflows/ci.yml) | PR、`main` への push | Linux で `node scripts/toolbox.mjs check`。集約 job `gate` が失敗・skip・中断をすべて不合格とする | `contents: read` |
| [check.yml](../.github/workflows/check.yml) | 手動実行、`release.yml` からの呼出 | Linux・macOS・Windows で `node scripts/toolbox.mjs check`。集約 job `Check result` で成否判定 | `contents: read` |
| [release.yml](../.github/workflows/release.yml) | GitHub Release 公開 | `check.yml`（3 OS）成功後、job `build` が Linux で版番号形式検査 → `node scripts/toolbox.mjs release "$VERSION"` → zip を Actions の artifact に置き、job `attach` が `gh release upload` で `toolbox-<版>.zip` を添付 | 既定 `contents: read`。`contents: write` は、リポジトリのコードも依存も動かさない `attach` だけ |

- **Actions の固定と認証情報**：外部の Actions はすべてコミット SHA で固定し（コメントに版）、checkout は認証情報を残さない（`persist-credentials: false`）。リリースのビルドは依存のキャッシュを使わない。版を上げるときは、タグが指すコミットを確かめて SHA を書き換える。
- **CI ランナーのツール版**：pnpm は `pnpm/action-setup` が `packageManager` を、Node.js は `.node-version` を、Rust はランナーの `rustup` が `rust-toolchain.toml` を参照して版を揃える。2026.11.29.2 のリリース（[Release 実行](https://github.com/keimvm/html-toolbox/actions/runs/46267477501)）で 3 OS Check と Linux ビルド・添付の成功を確認済み。
- **マージ方針と GitHub ruleset（現状）**：
  - `main` への統合は PR 経由のみ。自動マージは無効（変更対象から独立した判定・権限を実証するまで有効にしない）。
  - `default-branch` は既定ブランチの削除・強制 push を禁止し、PR 経由の統合と必須チェック `gate` の成功を全員に求める。3 OS の `Check` は手動実行とリリース時に使う。
  - エージェント作成分を含め、すべての PR でレビュー承認は任意とする。承認専用の `default-branch-approval` は無効。マージ権限があれば、`gate` の成功後に自分の PR も通常の操作でマージできる。
- **実行主体の権限境界**：
  - 専用ユーザー `factory-agent` で動くエージェント：GitHub App 認証で作業ブランチへの push と PR 作成を行う。ruleset の変更や CI 定義の push はできない。
  - keimvm ユーザーで動くエージェント：手元の `gh` 認証（管理権限）を使えるため、現状は管理権限を分離できていない（ルールと人間確認で補う）。
- **人間判断が必要な変更と保護対象**：
  - **判断者の判断が必要**：公開範囲、依存の追加、利用者データ（フォルダ・IndexedDB・`localStorage`）の形式・保存先変更、CSP 緩和。
  - **保護対象**：`.github/workflows/`、`scripts/toolbox.mjs`、`package.json` の `scripts`、`vitest.config.ts`、`tests/dist/`、`eslint.config.mjs`・`.prettierignore`、GitHub ruleset。保護対象を変える PR は [PR 雛形](../.github/pull_request_template.md) の確認欄に印を付け、リポジトリ管理者が差分を確認してからマージする（機械的強制ではない。既に認めた例外範囲：なし）。

### リリース・切り戻し・復旧

公開手順のコマンドは [development.md の GitHub に版を公開する](development.md#github-に版を公開する) を参照する。

- **検証対象と配布物の一致**：リリース公開を契機に、`release.yml` がタグのコミットそのもので 3 OS Check と総合検証を実行し、同一コミットから版番号を埋め込んでビルドした `toolbox-<版>.zip` を添付する。外部の公開資格情報は不要（GitHub のリリース作成権限のみ）。
- **本人用サイトへの配置**：`node scripts/toolbox.mjs deploy <版>` が、リリースに添付された zip を取得し、版・CSP・PDF のデータを確かめてから配置する。配置後に、ログインしていないアクセスが Access のログインへ転送されることを確かめる。資格情報は手元の `wrangler login` だけを使い、リポジトリと GitHub には置かない
- **失敗時の停止**：版番号形式違反・3 OS Check 失敗・ビルド失敗のいずれかが起きると zip は添付されない。リリース作成と添付は別処理のため、反映後は Actions の成功・zip 添付・解凍後の `file://` 起動を確認する。既存タグは付け替えず、修正は新しい版（同日は `.2` 等の枝番）で公開する。
- **停止・切り戻しとデータ互換性**：
  - アプリの切り戻し：利用者は版ごとのフォルダに分けて使うため、不具合時は前の版の zip を使ってもらう。本人用サイトは、前の版を指定して配置し直す。
  - データ復元と互換性：業務データ（フォルダ）はアプリから独立しており、ブラウザー内記録（設定・フォルダ記憶・PDF 復元データ）も固定キーで版をまたいで共有される。記録形式を変える変更では、旧版で読めるか・壊れないかを事前に確認する。
  - 外部作用：本人用サイトでサーバー保存を使う場合、アプリを戻してもプロンプト集の内容は戻らない。移行前はエクスポートで控えを取る。
  - 訓練実績（2026-12-07）：2026.11.29.2（タグ `ea4f788`）→ 2026.10.18（タグ `1c05b57`）→ 2026.11.29.2 の切り戻しと再適用を、macOS ヘッドレス Chrome（`scripts/cdp.mjs`）・同一プロファイル・`file://`・オフラインで訓練。配色（ダーク）・背景の流れ停止・ツール一覧の並びと非表示（旧版にない新ツールは旧版では非表示・利用不可）・タイピングゲームの開始キー・PDF 編集の作業状態（3 ページ、1 ページ目回転、取り消し可）の全記録一致と、コンソールエラー・外部通信 0 件を確認済み。

### エージェントの読込経路

| クライアント・版 | 作業ガイドを読む方法 | 確認日 |
| --- | --- | --- |
| Claude Code 2.1.332 | `CLAUDE.md` の `@AGENTS.md` で `AGENTS.md` を自動読込する。一時ディレクトリ（`/private/tmp` 配下）に置いた作業ツリーでは `CLAUDE.md` が自動読込されなかったため、`AGENTS.md` を明示して読ませる | 2026-12-07 |

## 未決事項・未確認事項・現状の制約

### 配布・運用前に確認すべき事項（未確認）

- **会社 PC のローカル実行制限**：会社の Windows PC（Edge）・Mac（Chrome）のセキュリティポリシーで、`file://` の HTML・WebAssembly・Blob Worker・File System Access が制限されないか未確認。制限がある場合は該当機能の代替や配布方式を見直す必要がある。確認方法：会社 PC 実機でオフライン状態のまま zip 解凍からツール一覧・全ツールの主要操作を試す。
- **Windows・Edge および最小対応版（Chrome・Edge 129）の実機動作**：これまでの画面確認・復旧訓練は macOS の Chrome（155・159）のみ。Windows・Edge（フォント描画・IME・フォルダ許可・ドラッグ＆ドロップ・ダウンロード）と 129 付近での動作は未確認。確認方法：対象実機で `file://`・オフラインでの表示と操作を確認し、不具合があれば対応版または実装を見直す。
- **実フォルダ・実操作での引き継ぎと切り戻し**：プロンプト集・ローカルノートの実フォルダ選択・権限再要求、実ドラッグ＆ドロップ、ダウンロード保存、印刷（ローカルノートの PDF 保存）、実日本語 IME、Excel・Google スプレッドシートへの貼り付け、PDF編集の旧版での `generation` 付き復元用データの読み込み、旧構成（2026-10-18 より前）からの実記録引き継ぎは実機未確認。
- **直近変更の実機・CI 確認**：日本語フォント削除・ライセンス文圧縮後の `file://`・オフライン画面確認（フォント非埋め込みの実 PDF 表示と「このアプリについて」のライセンス展開を含む）、および job 分離・SHA 固定後の Release ワークフローの実行は未確認。
- **本人用サイトの配置と動作**：Access の設定、初回の配置、ログイン後の全ツールの動作、入口のホームページ・library との間で再ログインなしに移れることは未確認。2026.12.12 の zip から作ったサイト用のフォルダで、wrangler の試し実行（送信なし）と、ローカル HTTP（Linux の Chrome）で応答ヘッダーが付き全 9 ツールの画面が開くことだけを確かめた（2026-12-28）。確認方法：[初回の準備](development.md#初回の準備) のあとに配置し、実際に開いて確かめる。

### 現状の制約・後で判断できる事項

- **ローカル実行エージェントの管理権限未分離（現状の制約）**：keimvm ユーザーで動くエージェントは手元の `gh` 管理権限を利用できる状態にある。専用ユーザー（`factory-agent`）経由へ完全移行するか、現行の人間確認運用を続けるかは運用負荷を見て判断する。
- **開発用依存の監査結果**：配布物の依存（`pnpm audit --prod`）は 2026-12-12 時点で既知の脆弱性なしを確認済み。開発用依存（ESLint 経由の `cross-spawn` 等）の監査結果は残っており、上流の更新状況を見て対応する。
- **現行 9 ツール構成での起動時間と Rust 差分 WASM の実行時間（未計測）**：画面用の書体を加える前の配布 HTML サイズ（約 4.48 MB）は確認済みだが、起動時間の実測は 2026-10-18（6 ツール時点）のままで、現行構成での起動時間再計測と Rust 差分 WASM の計算時間計測は未実施。体感劣化や問題が出た時点で `scripts/cdp.mjs` 等で計測する。
