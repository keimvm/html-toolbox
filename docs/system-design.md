# toolbox 設計方針

toolbox 全体の技術選定、ソフトウェア・配布構成、データ管理、開発・検証・CI・権限、リリース・復旧の正本。要求は [requirements.md](requirements.md)、日常の開発・ビルド・ツール追加・公開の手順は [development.md](development.md) を参照する。各ツール固有の設計・検証記録は `src/tools/<id>/docs/`（`software-stack.md`・`SPEC.md`・`verification.md` 等）に置く。

## 目的と設計条件

- **目的と利用者**：PC の中で完結する便利ツール群（全 9 ツール）を 1 つの HTML にまとめ、日付形式の版番号付き zip として同僚数人へ手渡し配布する。作る人（keimvm）が開発・リリース公開・手渡しを担う（詳細は [requirements.md](requirements.md)）。
- **配布と実行の制約**：
  - インストール不要・オフライン・`file://` で動く単一配布物（`toolbox-<版>/index.html`、`toolbox-<版>.zip`）。zip 内の名前は英数字と `-` `.` だけとする。
  - 対象は Windows・Mac の Chrome および Edge 129 以降（Safari は対象外）。
  - 外部通信と外部リソースの読み込みを CSP で全面遮断する。リポジトリと配布物に秘密情報・業務データを含めない。
  - リポジトリは public（MIT ライセンス）。社内サーバー・常設ステージング環境は持たない。
- **ブラウザー・`file://` 環境の技術制約（確認済み）**：
  - `file://` から別ファイルへの `fetch` は Chrome・Edge で制限されるため、必要な資産をすべて 1 つの HTML へ埋め込む。
  - `file://` では `history.pushState` が使えない場合があるため、画面遷移は URL ハッシュ（`#/<ツール id>`）で行う。
  - Chrome・Edge の `file://` は `localStorage` と IndexedDB をページ間で共有する。配置 URL をキーに含めないことで版（解凍先フォルダ）をまたいで記録を引き継げる。`file://` では OPFS は使えない。
  - File System Access のフォルダ許可はユーザー操作の直後にしか要求できない。
  - Chrome・Edge 129 は `light-dark()`、Popover API、CSS アンカー配置（`position-area`）、`DecompressionStream`、View Transitions に対応する。
- **実装の優先順位**：OS・ブラウザー・Node.js の標準機能、既存ライブラリの公開 API、共通部品を優先し、自前実装は固有要件に絞る（基準の詳細は [development.md の実装方針](development.md#実装方針)）。

## 採用する構成

### 全体構成と責務境界

全ツールを 1 つのクライアントサイド SPA としてビルドし、`dist/index.html` の単一ファイルへまとめる。サーバー・外部 API は存在しない。ディレクトリごとの詳細一覧は [development.md の構成](development.md#構成) を参照する。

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
    App["アプリ枠（src/app/：ホーム・遷移・受け渡し・ToolFrame）"]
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

  Dist -. "解凍して index.html を開く" .-> App
```

- **依存の向き（循環禁止）**：`src/main.tsx` が `src/tools/index.ts` の一覧を `registerTools()` で登録し、`src/app/` は `src/app/registry.ts` 経由で参照する。`src/app/` から `src/tools/` を直接 import しない。
- **ツールの契約と分離**：各ツールは `src/app/tool.ts` の `ToolDefinition`（`id`・表示情報・`intents`・`create()`）だけを外部に公開する。ホームはツール内部を知らずに選択・ドロップ・貼り付けの振り分けと作業中表示を行える。各ツール画面は `src/app/App.tsx` のエラー境界（`useErrorBoundary`）で包み、1 ツールの描画エラーでホームや他ツールを止めない。
- **状態保持と表示切替**：一度開いたツールは別画面へ移ってもインスタンスを破棄せず `hidden` で隠す（`active` を渡して非表示中のキー操作・ドロップ・モーダルを抑止）。画面遷移は `src/app/workspace.ts` が URL ハッシュと View Transitions で制御する。
- **共有エンジン**：
  - PDF 処理（`src/engine/pdf/`）：PDF編集・画像変換が単一の Web Worker（PDFium）を共有し、初回利用時に起動する。文書 ID は `crypto.randomUUID()` で衝突を防ぐ。
  - 差分計算（`src/engine/diff/`）：タイピングゲーム・文章比較が単一の Rust 製 WebAssembly を共有し、初回利用時に初期化する。

### 単一 HTML へのまとめ方

ビルド設定は [vite.config.ts](../vite.config.ts)・[vite/toolbox.ts](../vite/toolbox.ts)・[vite/rust.ts](../vite/rust.ts) で実現し、[tests/dist/distribution.test.ts](../tests/dist/distribution.test.ts) と [scripts/toolbox.mjs](../scripts/toolbox.mjs)（`assertDistribution`）で配布物の構造を検証する。

- **本体スクリプトと重いデータの分離**：`vite-plugin-singlefile` で JS・CSS・画像を `dist/index.html` へ統合する。本体は通常の `<script>`（IIFE）として `</body>` 直前に配置し、PDFium WASM は gzip（level 9）＋ Base64 にして、本体より後の `<script type="application/octet-stream" id="tb-payload-…">` へ置く。初回 PDF 利用時に `DOMContentLoaded` 完了を待ってから Worker へ渡し、Worker 内で標準の `DecompressionStream` で展開する。
  - **実測値（確認済み）**：macOS・ヘッドレス Chrome 155・`file://`・ネット遮断で、画面準備 約 10ms、読み込み完了 約 40ms、PDFium 起動 約 45ms。配布 HTML 約 9.2 MB、zip 約 6.5 MB（2026-10-18 時点、6 ツール構成での計測。現在の 9 ツールでの再計測は未実施）。
  - **代わりの日本語フォントを内蔵しない（2026-12-12）**：以前は、フォントを埋め込んでいない PDF の日本語を描くため、Noto Sans JP Regular（`@embedpdf/fonts-jp`）を埋め込んでいた。配布 HTML の半分以上（gzip＋Base64 で 5.18 MB）を占めるため、利用者の判断で外した。配布 HTML は 9.62 MB から 4.48 MB になった。フォントを埋め込んでいない PDF の日本語は、PDF編集の表示と画像変換の PDF → 画像で描かれない。文字の取り出し・保存・結合には影響しない。
- **二重埋め込みの防止**：`@embedpdf/pdfium` 内のフォールバック `new URL('pdfium.wasm', import.meta.url).href` を `dropPdfiumUrl()` で置換し、JS 側への二重インライン化を防ぐ。
- **小さな WebAssembly**：差分エンジン（Rust、wasm 約 20 KB）は `vite/rust.ts` が Vite 起動時に `cargo build --release --locked --target wasm32-unknown-unknown` で生成し、`?init` で Base64 として本体 JS へ埋め込む。
- **外部通信の遮断（CSP）**：配布 HTML の `<head>` に `CONTENT_SECURITY_POLICY`（`default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`）を埋め込む（開発サーバーでは付けない）。
- **ライセンス文の収集と検証**：ビルド時に本体・Worker・埋め込みバイナリの全パッケージからライセンス文を自動収集し、PDFium と同じく gzip（level 9）＋ Base64 にして `<script type="application/octet-stream" id="tb-licenses">` として埋め込む。「このアプリについて」でライセンスの欄を初めて開いたときに、PDFium と共通の `src/lib/payload.ts`（`decodePayload`）で展開して表示する（2026-12-12 に JSON の文字列から変更。手元の配布物での試算で約 159 KB → 約 36 KB）。npm パッケージに含まれない PDFium WASM 内の依存ライブラリと Rust 標準ライブラリのライセンスは [vite/licenses/](../vite/licenses/README.md) から補う。`@embedpdf/pdfium` または Rust の版が変わると `vite/toolbox.ts` の `PACKAGE_NOTICES` / `RUST_NOTICE` 検査がビルドを止め、確認漏れを防ぐ。
- **配色のビルド設定**：色は CSS の `light-dark()` で定義し、`:root[data-tb-theme]` の `color-scheme` 上書きで切り替える。Lightning CSS が `light-dark()` を OS 設定固定の形へ変換しないよう、`build.cssTarget` を `['chrome129', 'edge129']` に固定する。

### データの所在と版またぎ互換性

業務データや入力内容はサーバーへ送らず、利用者の PC のみに置く。元ファイルを直接書き換えるのは、利用者が選んだフォルダを正本とする 2 ツール（プロンプト集・ローカルノート）の保存確定時のみで、他ツールはダウンロードによる別ファイル出力を原則とする。

| 記録 | 正本・保存先 | 性質 | 版またぎ・切り戻しの扱い |
| --- | --- | --- | --- |
| プロンプト本体・Markdown ノートと添付 | 利用者が選んだローカルフォルダ（`prompt-library.json`・`.md` 等） | 失えない業務データ（利用者のフォルダが正本） | toolbox の版とは独立。旧版へ戻してもそのまま残る（ファイル形式変更時は後方互換を確認する） |
| 配色・ホームの並びと表示 | `localStorage`（`toolbox-theme`・`toolbox-cards`） | UI 設定 | 固定キーで版をまたいで共有。`localStorage` 書込不可時はメモリ内で維持 |
| タイピングゲームの開始・終了キー | `localStorage`（`toolbox-typing-game-start-shortcut`・`toolbox-typing-game-finish-shortcut`） | 操作設定 | 固定キーで版をまたいで共有 |
| プロンプト集の保存先フォルダ | IndexedDB `toolbox-prompt-library`（ストア `folders`、キー `library-folder`） | フォルダハンドル記憶 | 固定キーで版をまたいで共有。失われてもフォルダ再選択で復旧可 |
| PDF編集の作業復元用データ | IndexedDB `toolbox-pdf-edit` | 作業途中の復元補助 | 固定キーで版をまたいで共有。明示的な「閉じる」で削除。PDF を開くたびに世代（`generation`）を記録し、別のタブが閉じた・開き直した記録を古いタブから書き戻したり消したりしない（2026-12-12 に項目を追加。世代のない記録も読める）。旧構成（2026-10-18 より前）の `pdf-edit-session` は引き継がない |
| ローカルノートの前回フォルダ・レイアウト・表示設定 | IndexedDB `local-notes-session`（キー `toolbox#session`・`toolbox#layout`・`toolbox#display`） | フォルダハンドル・UI 設定 | 固定キーで版をまたいで共有。旧構成からの初回移行時のみフォルダ再選択が必要 |

- **IndexedDB の堅牢性**：`src/lib/idb.ts`（`createRecordStore`）は 1 キー 1 レコードに絞り、`blocked`・中断・停止時に待ち続けず拒否する。
- **切り戻し時の既知挙動（確認済み）**：前の版でホームの並び順を編集すると、その版に存在しない新しいツールの並び・非表示設定は `src/app/cards.ts`（`savedCards`）で除外される。再び新版を開くと該当ツールは末尾に表示される（2026-12-07 復旧訓練で確認）。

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

### 1 つのアプリに作り直した判断（2026-10-18）

旧構成はツールごとに 6 つの単体 HTML と個別の `package.json` を持ち、入口ページで束ねていた。次の理由から 1 つのアプリ・単一 `package.json`・単一 HTML へ統合した。

- **配布サイズの削減**：PDF編集と画像変換が重複保持していた PDFium（さらに WASM 二重埋め込み）を 1 つに統合し、配布物を約 38 MB から約 9 MB へ削減した。
- **ツール間連携と作業保持**：`file://` では別 HTML 間のファイル受け渡しや状態維持が困難だったが、同一ページ化によりホームからのドロップ／貼り付け振り分け、ツール間受け渡し、画面切替時の作業保持を実現した。
- **共通部品の一元化**：配色切替・ドロップ・確認ダイアログ・トーストを同一実装に揃え、ツールごとの重複ビルドをなくした。
- **引き受けたトレードオフ**：旧構成の「ツールごとに依存を閉じて影響範囲を限定する」利点は手放した。代わりに、毎回全ツールを対象に総合検証（`node scripts/toolbox.mjs check`）を実行して回帰を検出する。ツール数や依存衝突が管理不能になった場合は設計を見直す。

### 実装・UI 基盤の主な判断

- **標準 UI の優先**：確認・通知・メニューは標準の `<dialog>`・Popover API・CSS アンカー配置を用い、開閉や Escape 処理を自作しない。File System Access 許可が必要な確認は、ボタン押下と同期して処理を開始する（`ask()` の `start`）。
- **ドロップの一元監視**：画面全体を `src/ui/drop.ts` の 1 か所で監視し、受付領域外へファイルを落としてもブラウザーがファイル遷移して作業を失わないようにする。
- **画面全体のキー操作と貼り付け**は [usePageInput](../src/ui/input.ts) で扱う。非表示のツールも作業状態を保つため、`useLayoutEffect` で画面の切り替えと同時にイベントの監視を付け替える。ダイアログ表示中は操作を譲り、入力欄や IME に応じた判断はツールに任せる。
- **非表示中の更新**：ホームと各ツールの切り替えメニューは表示中だけ作業状況を購読する。タブの題名は非表示のタイマーも含めて監視し、題名・アイコンはそれぞれ変更時だけ書き換える。
- **描画の範囲**：全ツールの CSS が同居する。`:has()` を使うドラッグ表示は対象をカード内の具体的な要素に絞る。動きを減らす設定では `transition: none` で遷移を止める。全要素に短い時間だけを指定すると、通常は遷移しない幅や高さにも遷移が発生する。
- **PDF 要素削除の方式**：要素を除いた 1 ページの PDF を PDFium で生成し、新しい元文書として開いてページを差し替える。元 PDF を変更せず、既存の取り消し・復元・保存の仕組みだけで完結させる。
- **ローカルノートの既存資産の維持**：約 140 KB の JavaScript とテスト群は仕様の蓄積が大きいため書き直さず移植した。Preact 側は `ToolFrame` とコンテナを一度だけ描画し、内部は既存コードへ委譲する。CSS は `.nh` に閉じ、本文 CSS（`document.css`）を画面と HTML 書き出しで共用する。
- **ホームの表示**：上部のドロップ案内はインライン SVG で描く。ホームを表示したときと、案内の外からマウスポインターが入ったときに、波に沿って 3 本の光を一度だけ走らせる。動きを減らす設定では波だけを表示する。
- **ホームの選択操作**：ファイル選択には共通の `pickFiles()`、フォルダ選択には対応環境でのみ `showDirectoryPicker()` を使う。どちらも選択後はドロップと同じ `deliver()` に渡す。
- **旧共通部品の置換**：旧 `ui/` の各スクリプトは `src/app/`・`src/ui/`・`src/lib/` へ置き換え、配置 URL 依存の `session-key.js` は版またぎ共有のため廃止した。

## 開発・検証・統合・運用

### 環境と継続費用

| 環境 | 用途 | 公開範囲 | 利用データ | 外部送信・課金 |
| --- | --- | --- | --- | --- |
| ローカル（開発サーバー `127.0.0.1:5173`・`file://`） | 開発・単体テスト・`scripts/cdp.mjs` による `file://` 画面確認 | 本人 PC | 試験用ファイル（`local-samples/` は Git 管理外） | なし（配布物は CSP で通信遮断） |
| GitHub Actions | PR 検証、手動 3 OS 検証、リリース時の検証・ビルド・zip 添付 | public リポジトリ | リポジトリ内容のみ | public リポジトリの標準ランナー無料枠（課金なし） |

ステージング環境・常設プレビュー環境は設けない。配布前の確認はローカル `file://` 確認と GitHub Actions の 3 OS Check で代替する。

### 役割と判断者

個人開発のため、人間の役割はすべて keimvm が兼ねる。エージェント（Claude Code 等）は実装担当として作業し、人間に留保した判断の主体にはしない。

| 役割 | 担当 | 判断・責任範囲 |
| --- | --- | --- |
| プロジェクト責任者 | keimvm | 目的、許容リスク、技術・環境・費用、公開範囲 |
| 変更の受入担当 | keimvm | 受入条件、利用者への影響、画面確認方法と結果 |
| 実装担当 | keimvm、エージェント | 実装・検証の実施、影響と未確認事項の提示 |
| リポジトリ管理者 | keimvm | 保護設定、権限、ゲート変更、例外運用 |
| リリース・運用責任者 | keimvm | GitHub での版の公開、zip 配布、切り戻し案内 |

### 検証の設計と区分

実行コマンドの正本は [scripts/toolbox.mjs](../scripts/toolbox.mjs)（使い方は [development.md のコマンド](development.md#コマンド)）。自動テスト・ローカル HTTP・`file://`・完全オフライン・対象 OS／ブラウザー実機の確認は区別して扱う。

- **開発中の軽い検証**：`node scripts/toolbox.mjs test`（単体テスト `src/**/*.test.*`・`scripts/*.test.mjs`、ビルドなし）。
- **PR の必須検証**：`node scripts/toolbox.mjs check`（依存取得・Prettier 整形・ESLint `--max-warnings 0`・型チェック・単体テスト・ビルド・配布物テスト `tests/dist/`・`git diff --check`）。
- **影響に応じた追加検証**：
  - OS・パス・ビルド依存の変更とリリース前：GitHub Actions の `Check`（3 OS：`ubuntu-latest`・`macos-latest`・`windows-latest`）を手動実行。
  - 画面・レイアウト・`file://` 挙動の変更：`scripts/cdp.mjs` で `file://`・オフライン表示を確認（自動テスト外）。
- **無人修正の上限**：無人自動修正は使わない。

#### 操作時間の計測（2026-12-12）

変更前（`6279f59`）と変更後のソースを、同じ macOS・ヘッドレス Chrome 159・1280×800 の開発画面（ローカル HTTP、既存の差分 WASM、通常のモーション設定）で比較した。`scripts/cdp.mjs` でフレームごとに模擬入力し、イベント発行から画面更新後のレイアウト取得までを `performance.now()` で測った。値は最初の 4 回を除く 21 回の中央値（ホームは 3 回を除く 15 回）。描画の完了、スクロールアニメーション、OS のクリップボード処理、起動時間は含まない。

| 操作 | 変更前 | 変更後 | 変更前の時間 ÷ 変更後の時間 |
| --- | ---: | ---: | ---: |
| ホームに日本語 17 万字を貼り付けて候補を表示 | 16.4 ms | 1.3 ms | 12.6 倍 |
| ホームに 500 行 × 50 列の TSV を貼り付けて候補を表示 | 17.4 ms | 1.9 ms | 9.2 倍 |
| 表作成、200 行 × 20 列で入力 | 4.9 ms | 1.0 ms | 4.9 倍 |
| 表作成、500 行 × 50 列で入力 | 25.0 ms | 1.8 ms | 13.9 倍 |
| 同じ表で Tab と Shift+Tab を交互に操作 | 65.0 ms | 5.4 ms | 12.0 倍 |
| 同じ表で入力直後に Enter で次の行へ移動 | 66.2 ms | 5.0 ms | 13.2 倍 |
| 同じ表で取り消しとやり直しを交互に操作 | 26.7 ms | 1.6 ms | 16.7 倍 |
| 文章比較、一覧を開いて次の違いへ移動 | 15.4 ms | 1.2 ms | 12.8 倍 |
| 同じ一覧で確認済みにして次へ移動 | 18.2 ms | 4.2 ms | 4.3 倍 |

- ホームの長文は「次回の定例の議題と決定事項です。」に改行を加えて 1 万回反復した。短文・長文・TSV・CSV・Markdown 表など 7 例で候補と順序が一致した。表は全 9 ツールを開いた後に、各セルに「値」と 0 始まりの行・列番号（例 `値499_49`）を入れた。文章比較は 2,000 行のうち 1 行おきに「甲」を「乙」に変えた 1,000 か所の違いを使った。
- 文字コード変換は「𠮷」400 字までが候補に出て、401 字では出ないことを確認した。タイピングゲームでは空白だけの見本では開始できず、空白だけで終了すると準備画面へ戻った。「𠮷野」の 2 文字で正解・再挑戦・開始取り消しも確認した。
- 動きを減らす設定でも 500 行 × 50 列の Tab 移動は 81.8 ms から 5.4 ms に短縮した。15 列の表を貼った直後に古い幅で計算していた現象も解消し、最初から幅 2,274px になった。全ツールの表示、別ツールからの切り替えメニューとホームへの未保存状態の反映、ダイアログ表示中のキー操作抑止を確認した。
- 個別の確認は [表作成](../src/tools/table-maker/docs/verification.md)・[文章比較](../src/tools/text-compare/docs/verification.md)・[PDF編集](../src/tools/pdf-edit/docs/verification.md) に記録した。

#### 代わりの日本語フォントの削除（2026-12-12）

- 削除の前に、手元の `dist/index.html`（9.62 MB）の内訳を測った。日本語フォント 5.18 MB、PDFium の wasm 2.84 MB、本体の JavaScript 1.29 MB（うち Worker 0.33 MB）、CSS とライセンス文 0.31 MB。
- 削除の前に作業用のスクリプトで、PDF の見本（`samples.test-support.ts`、フォントの埋め込みなしの HeiseiKakuGo-W5 の日本語を含む）の 1 ページ目を描いた。代わりのフォントなしでも描画は失敗せず、日本語の部分がほぼ空白になった。
- `node scripts/toolbox.mjs check` で、整形・lint・型チェック・単体テスト 446 件・ビルド・配布物テスト 5 件・差分の空白検査が成功した。EmbedPDF 由来の `crypto` 外部化警告が出た。削除後の `dist/index.html` は 4.48 MB。
- ブラウザーでの画面確認（`file://`・オフライン）と、フォントを埋め込んでいない実際の PDF での表示は未実施。

#### 高速化後の総合検証（2026-12-12）

- 初回はプロンプト集の保存競合テストで、jsdom にない `dialog.close()` の呼び出しが未処理の例外になった。テスト側で閉じる操作も模擬し、競合時は編集画面が開いたまま、再度保存すると閉じることを検証した。プロンプト集の保存処理は変更していない。
- `node scripts/toolbox.mjs release 2026.12.12` の再実行で、整形・lint・アプリと開発用の型チェック・単体テスト 446 件・ビルド・配布物テスト 5 件・差分の空白検査が成功した。EmbedPDF 由来の `crypto` 外部化警告が出た。`unzip -t` が成功し、展開した HTML と `dist/index.html`・`out/toolbox-2026.12.12/index.html` の内容が一致した。
- macOS のヘッドレス Chrome 159 で通信を遮断し、動きを減らす設定で ZIP 展開後の HTML を `file://` から開いた。全 9 ツールの表示、未保存状態とメニューの更新、長文・表の貼り付け候補、文字コード変換の 400 文字の境界、タイピングの開始・判定・再挑戦を確認した。表作成・文章比較・PDF編集の確認でもコンソールエラーと外部通信は検出されなかった。
- 入力・貼り付け・ドラッグは模擬操作。Windows／Edge、実際の日本語 IME・クリップボード、実ファイルの選択と保存は未確認。

#### 画面切り替えと入力の検証（2026-12-12）

- `test` と `check` が成功（単体 400 件・配布物 5 件）。[登録一覧のテスト](../src/tools/index.test.ts) で全ツールを開いて再表示し、[入力のテスト](../src/ui/input.test.tsx) で切り替え直後・ダイアログ表示中・画面破棄後の動作を確認した。
- macOS のヘッドレス Chrome 159 で通信を遮断し、動きを減らす設定で変更前後の HTML を `file://` から開いた。全 9 ツールを順に開いてホームへ戻ると、`document` と `window` のリスナーは `keydown` が 10 個から 3 個、`paste` が 5 個から 1 個に減った。タイピングゲームからホームが表示された瞬間の貼り付けを変更前は取りこぼした。変更後は受け取り先の選択画面が開き、元の見本も残った。
- 文章比較・表作成・画像変換への貼り付け、タイマーの非表示中の計測、プロンプト集の数字キー、タイピングゲームの変換中のキー操作も確認した。コンソールエラー・外部通信は検出されなかった。入力イベントとフォルダ選択には模擬操作を使用。OS のクリップボード・実際の IME・ファイル操作、ローカル HTTP、Windows／Edge は未確認。

#### ホームと共通部品のデザイン変更（2026-12-12）

- macOS のヘッドレス Chrome 159 で、変更前は既存の配布物（`file://`）、変更後は開発画面（ローカル HTTP、既存の差分 WASM を使用）を確認した。変更前は 1360×900 で 3 段目のツール名が画面外にあった。変更後は 1024×768 でも初期状態の 9 ツールの名前と説明が画面内に収まった。
- ライト／ダーク、幅 375px、全ツールの初期画面、ツール切り替えメニュー、並べ替え・非表示、表の未保存表示、ストップウォッチの経過表示、文章比較のサンプルを確認した。PDF ドラッグ時の強調と文章貼り付け時の選択画面には模擬イベントを使った。
- `release 2026.12.12` で整形・lint・型チェック・単体テスト 400 件・ビルド・配布物テスト 5 件が成功した。ZIP の整合性を確認し、展開後の HTML と `dist/index.html`、配布用 HTML の SHA-256 が一致した。
- 同じ Chrome で通信を遮断し、ZIP から展開した HTML を `file://` で開いた。ライト／ダーク、幅 375px、1024×768 での一覧、全 9 ツールとホームの往復、版番号とファビコンを確認した。CDP で一時保存した 4 ページの PDF をドラッグすると、画像変換と PDF編集が強調され、PDF編集に落とすと本文とサムネイルが表示された。コンソールエラー・外部通信は検出されなかった。OS のファイル選択・保存ダイアログ、Windows／Edge は未確認。

#### ホームのファイル選択（2026-12-12）

- macOS のヘッドレス Chrome 159 で開発画面（ローカル HTTP）を確認した。変更前は上部の案内を押すとフォルダ選択だけが呼ばれた。変更後は「ファイルを選ぶ」で開く複数選択用の入力に CDP で実ファイルを指定し、画像 1 枚は画像変換、Markdown 2 件は文章比較で開き、画像 2 枚や PDF では処理を選べることを確認した。
- 幅 375px・1024px の表示、キーボード操作、未対応ファイルの通知も確認した。フォルダ選択・非対応環境・キャンセル・ドロップ・貼り付けは模擬した。自動テスト、OS の選択ダイアログ、変更後の配布物での `file://`・完全オフライン、Windows／Edge は未確認。

#### ホームの波の演出（2026-12-12）

- macOS のヘッドレス Chrome 159 で開発画面（ローカル HTTP、既存の差分 WASM を使用）を確認した。初回表示時とタイマーから戻ったときに光が走り、約 1.7 秒で止まる。動きを減らす設定では光が表示されず、再生中に設定を切り替えても止まった。
- ライト／ダーク、幅 1280px・1024px・375px で表示を確認した。
- `build 2026.12.12` で型チェック・ビルド・ZIP 作成が成功した。ZIP の整合性と、展開後の HTML と `dist/index.html` の SHA-256 の一致を確認した。同じ Chrome で通信を遮断し、展開後の HTML を `file://` で開いて、初回表示とタイマーからの復帰時の演出、動きを減らす設定での停止を確認した。コンソールエラー・外部通信は検出されなかった。Windows／Edge は未確認。
- マウス操作の追加後、単体テスト 433 件と配布物テスト 5 件が成功した。`build 2026.12.12` で再作成した ZIP の整合性と、展開後の HTML と `dist/index.html` の一致を確認した。
- 同じ Chrome の開発画面と、通信を遮断して `file://` で開いた展開後の HTML で、ポインターが案内に入るたびに光が走り、文字とボタンの間を移動しても再生がやり直されないことを確認した。動きを減らす設定では再生されなかった。コンソールエラー・外部通信は検出されなかった。Windows／Edge は未確認。

#### ホームのタイルの高さ（2026-12-12）

- macOS のヘッドレス Chrome 159 で通信を遮断し、既存の配布 HTML を `file://` で開いてタイルの CSS を一時的に差し替えた。1280×960 で画像 1 枚を貼り付けてホームに戻ると、変更前は上段だけ高さが 143px から 177px に増えた。変更後は作業状況がツール名の下に収まり、全 9 枚が 143px のままだった。
- 幅 375・640・681・990・1024px でも作業状況の有無で高さが変わらず、説明が折り返す幅でも全段が揃った。ライト／ダーク、ストップウォッチとの同時表示、並べ替え画面、長いファイル名の省略、ドラッグ中の案内も確認した。貼り付け・ドラッグと長いファイル名は模擬。
- `build 2026.12.12` で型チェック・ビルド・ZIP 作成が成功した。ZIP の整合性と、展開後の HTML と `dist/index.html` の SHA-256 の一致を確認した。展開後の HTML を同じ Chrome で通信を遮断して `file://` で開き、上記 6 種類の幅で通常時と作業中の全タイルの高さが一致した。コンソールエラー・外部通信は検出されなかった。自動テスト、ローカル HTTP、Windows／Edge は未確認。

#### セキュリティレビューの指摘への対応（2026-12-12）

- PDF編集の閉じる処理と復元用データの世代、画像変換の PDF の上限、表作成の Excel コピーでの数式の扱い、プロンプト集の同時の書き込みと編集の競合を直し、単体テストを足した。`markdown-it` を 14.3.3 に上げ、`pnpm audit --prod` で配布物の依存に既知の脆弱性がないことを確かめた。開発用の依存（ESLint 経由の `cross-spawn` など）の監査結果は残っている。リリースのワークフローは、ビルドと添付を別の job に分け、Actions を SHA で固定した。
- macOS のヘッドレス Chrome で、`file://` のページから Web Locks（`navigator.locks.request`）が使えることを確かめた。
- 単体テスト・lint・型チェック・ビルド・配布物テスト、画面での確認、リリースのワークフローの実行、Excel・Google スプレッドシートへの貼り付け、PDF編集の旧版での新しい復元用データの読み込みは未実施。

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
- **失敗時の停止**：版番号形式違反・3 OS Check 失敗・ビルド失敗のいずれかが起きると zip は添付されない。リリース作成と添付は別処理のため、反映後は Actions の成功・zip 添付・解凍後の `file://` 起動を確認する。既存タグは付け替えず、修正は新しい版（同日は `.2` 等の枝番）で公開する。
- **停止・切り戻しとデータ互換性**：
  - アプリの切り戻し：利用者は版ごとのフォルダに分けて使うため、不具合時は前の版の zip を使ってもらう。
  - データ復元と互換性：業務データ（フォルダ）はアプリから独立しており、ブラウザー内記録（設定・フォルダ記憶・PDF 復元データ）も固定キーで版をまたいで共有される。記録形式を変える変更では、旧版で読めるか・壊れないかを事前に確認する。
  - 外部作用：外部送信がないため該当なし。
  - 訓練実績（2026-12-07）：2026.11.29.2（タグ `ea4f788`）→ 2026.10.18（タグ `1c05b57`）→ 2026.11.29.2 の切り戻しと再適用を、macOS ヘッドレス Chrome（`scripts/cdp.mjs`）・同一プロファイル・`file://`・オフラインで訓練。配色（ダーク）・背景の流れ停止・ホームの並びと非表示（旧版にない新ツールは旧版では非表示・利用不可）・タイピングゲームの開始キー・PDF 編集の作業状態（3 ページ、1 ページ目回転、取り消し可）の全記録一致と、コンソールエラー・外部通信 0 件を確認済み。

### エージェントの読込経路

| クライアント・版 | 作業ガイドを読む方法 | 確認日 |
| --- | --- | --- |
| Claude Code 2.1.332 | `CLAUDE.md` の `@AGENTS.md` で `AGENTS.md` を自動読込する。一時ディレクトリ（`/private/tmp` 配下）に置いた作業ツリーでは `CLAUDE.md` が自動読込されなかったため、`AGENTS.md` を明示して読ませる | 2026-12-07 |

## 未決事項・未確認事項・現状の制約

### 配布・運用前に確認すべき事項（未確認）

- **会社 PC のローカル実行制限**：会社の Windows PC（Edge）・Mac（Chrome）のセキュリティポリシーで、`file://` の HTML・WebAssembly・Blob Worker・File System Access が制限されないか未確認。制限がある場合は該当機能の代替や配布方式を見直す必要がある。確認方法：会社 PC 実機でオフライン状態のまま zip 解凍からホーム・全ツールの主要操作を試す。
- **Windows・Edge および最小対応版（Chrome・Edge 129）の実機動作**：これまでの画面確認・復旧訓練は macOS の Chrome（155）のみ。Windows・Edge（フォント描画・IME・フォルダ許可・ドラッグ＆ドロップ・ダウンロード）と 129 付近での動作は未確認。確認方法：対象実機で `file://`・オフラインでの表示と操作を確認し、不具合があれば対応版または実装を見直す。
- **実フォルダ・実操作での引き継ぎと切り戻し**：プロンプト集・ローカルノートの実フォルダ選択・権限再要求、実ドラッグ＆ドロップ、ダウンロード保存、印刷（ローカルノートの PDF 保存）、実日本語 IME、旧版（2026-10-18 より前）からの実記録引き継ぎは自動テスト・模擬 API のみで実機未確認。

### 現状の制約・後で判断できる事項

- **ローカル実行エージェントの管理権限未分離（現状の制約）**：keimvm ユーザーで動くエージェントは手元の `gh` 管理権限を利用できる状態にある。専用ユーザー（`factory-agent`）経由へ完全移行するか、現行の人間確認運用を続けるかは運用負荷を見て判断する。
- **9 ツール構成での配布サイズ・起動時間および Rust 差分 WASM の実行時間（未計測）**：起動時間・配布サイズの実測は 2026-10-18（6 ツール時点）のものであり、現在の 9 ツールでの再計測と Rust 差分 WASM の計算時間計測は未実施。体感劣化や問題が出た時点で `scripts/cdp.mjs` 等で計測する。
