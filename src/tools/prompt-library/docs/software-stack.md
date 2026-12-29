# プロンプト集 技術構成

プロンプト集の現行技術構成の正本。満たす要件は [software-requirements.md](software-requirements.md)、toolbox 全体の設計方針は [docs/system-design.md](../../../../docs/system-design.md)、検証結果は [verification.md](verification.md) を参照。

## 選定に関わる制約

- toolbox 全体の制約（[docs/system-design.md](../../../../docs/system-design.md#目的と設計条件)）と [実装方針](../../../../docs/development.md#実装方針) に従う。
- 配布版のプロンプトの正本は利用者が選んだフォルダの `prompt-library.json` とし、ブラウザー内に本文を持たない。

## 本人用サイト

HTTPS でサイト側から `SitePromptStore` を受け取った場合、フォルダの記録は読まず、起動時に `read()` で一覧を取得する。`changeLibrary()` は直前に読み直し、その更新番号を `write()` に渡す。通信処理と更新番号の照合はサイトが担う。読み込めない場合は再試行を案内する。サイト側の設定がない場合は従来のフォルダ保存を使う。

保存形式は [format.mjs](../format.mjs) に集める。Web 保存先でもこのファイルをそのまま使い、初期状態を `emptyLibrary()` で作り、書き込む JSON を解析した値を `validLibrary(value)` で検査する。版2の必須項目と型、空でない一意の `id` を確認する。版1を変換するのはアプリの読み込み時に限る。保存先や通信処理はこのファイルに持たせない。

## 採用する技術と共通部品

実行時の追加ライブラリは使わず、TypeScript・Preact・`@preact/signals` とブラウザー標準機能・toolbox 共通部品で構成する。

| 役割 | 標準機能・共通部品 | 補足 |
| --- | --- | --- |
| フォルダの選択・読み書き | File System Access API（`showDirectoryPicker()`、`getFileHandle({ create: true })`、`createWritable()`） | `mode: 'readwrite'` で許可を扱う。許可要求は利用者操作の直後に行う |
| タブ間の同時書き込み排他 | Web Locks API（`navigator.locks.request('toolbox-prompt-library', ...)`） | `storage.ts` の `changeLibrary()` で読み直しから書き込み完了までを直列化。jsdom に `navigator.locks` がない場合のみ排他なしで実行 |
| 保存先の記憶 | IndexedDB（`src/lib/idb.ts` の `createRecordStore()`）、`queryPermission()`・`requestPermission()` | DB `toolbox-prompt-library`／ストア `folders`／固定キー `library-folder` に `{ version: 1, folder }` を保存（版またぎ共有） |
| 保存ファイルの形 | JSON（`JSON.parse`・`JSON.stringify`） | 全プロンプトを 1 ファイルにまとめる |
| コピー | `copyText()`（`src/lib/clipboard.ts`） | ボタン・数字キー（`1`〜`9`）から呼ぶ。失敗時は本文を表示して手動コピーを案内 |
| 画面部品・確認・通知 | `ToolFrame`、`Dialog`、`Menu`、`ask()`、`confirmAction()`、`toast()`（`src/ui/components.tsx`） | 削除・インポートの書き込み許可は `ask()` の `start` で押下と同期開始 |
| ドロップ・画面入力 | `useDropZone()`（`src/ui/drop.ts`）、`usePageInput()`（`src/ui/input.ts`） | 開始画面でのフォルダドロップと、表示中のみの数字キー入力を制御 |
| エクスポート・インポート | `downloadBlob()`（`src/lib/download.ts`）、`pickFiles()`（`src/lib/files.ts`） | ダウンロード名 `prompt-library-YYYY-MM-DD.json` |
| 並び替えのドラッグ | HTML Drag and Drop（`draggable`・`dataTransfer`） | ファイルドロップと区別するため独自 MIME `application/x-toolbox-prompt` を使用 |
| 自動テスト | Vitest・jsdom | ファイル API とクリップボードは模擬。Web Locks は Node.js の実装で同時書き込みを検証 |

## ファイル構成

| ファイル | 役割 |
| --- | --- |
| `format.mjs`・`format.d.mts` | 保存形式の検査、空の一覧、型定義 |
| `library.ts` | 検査結果に応じたエラー表示、書き出し・版1読み込み、タグ分割、AND 絞り込み、追加・編集・削除、並び替え・表示切替、インポートのマージ／置換、出力ファイル名生成 |
| `storage.ts` | `openLibraryFile()`・`readLibrary()`・`writeLibrary()`・`changeLibrary()`（`LIBRARY_LOCK` による排他＋直前読み直し） |
| `folder-memory.ts` | `createFolderMemory()`・`readFolderRecord()`（IndexedDB でのフォルダハンドル記憶と妥当性検査） |
| `index.tsx`・`style.css` | `ToolDefinition`（`intents`: `new-from-text`・`use-folder`）と画面・状態管理 |

## 主な設計・実装内容

### 保存ファイル形式（現行 version: 2）

- 選んだフォルダ直下の `prompt-library.json` に、2 字下げ JSON で保存する。

```json
{
  "format": "toolbox-prompt-library",
  "version": 2,
  "prompts": [
    {
      "id": "uuid",
      "title": "タイトル",
      "summary": "概要（空文字可）",
      "body": "本文",
      "tags": ["タグ1"],
      "hidden": false
    }
  ]
}
```

- `id` は追加時に `crypto.randomUUID()` で採番し、編集・削除・移動の対象特定に使う。
- `prompts` 配列の順番をそのまま一覧および数字キー（`1`〜`9`）の並び順とする。新規追加は末尾に入れる。
- **互換性と破損保護**：
  - `version: 1`（概要・`hidden`・任意並び順を持たない旧形式）は `summary: ''`・`hidden: false` を補い、`Intl.Collator('ja', { numeric: true })` のタイトル順で読み込む。読み込みだけでは書き換えず、次回書き込み時に `version: 2` で保存する。
  - `version > 2` は「新しい版の toolbox で開いてください」と表示して読まない。JSON 構文エラーや型不正・`id` 重複も `LibraryFormatError` として上書きせず理由を表示する。作成直後の空ファイルのみ新規ライブラリとして初期化する。

### 書き込み・同時編集・競合制御

- `createWritable()` は一時ファイル経由で `close()` 時に置き換えるため、自前の一時ファイルは作らない。
- すべての書き込みは `changeLibrary()` を通し、Web Locks（`LIBRARY_LOCK = 'toolbox-prompt-library'`）を取得してからファイルを読み直し、変更を当てて書き込む。これにより複数タブからの同時書き込みによる変更消失を防ぐ（macOS ヘッドレス Chrome 159 の `file://` で `navigator.locks.request` の動作を確認済み）。
- 編集の保存では、読み直した最新の対象プロンプトと編集開始時の内容（`title`・`summary`・`body`・`tags`）を比較し、差異があれば `PromptChangedError` として書き込まずに知らせ、比較基準を最新へ更新する。利用者が再度「保存」を押すと上書きする。他タブで削除されていた場合は `PromptMissingError` として保存せず案内する。
- 並び替え・表示切替は操作直後に画面へ反映し、`arrangeQueue` で操作順に直列書き込みする。移動先は添字ではなく相手の `id`（`before` / `after`）で指定し、別タブで並びが変わっていても意図どおりに移動する。書き込み失敗時はファイルを読み直して画面を戻す。
- 画面が再表示されたとき（`active` 復帰・`visibilitychange`）にファイルを読み直して一覧を最新化する。

### 許可とフォルダ記憶

- 起動時に IndexedDB（`toolbox-prompt-library`／`folders`／`library-folder`）から前回の `FileSystemDirectoryHandle` を読み込み、`queryPermission({ mode: 'readwrite' })` が `granted` なら自動で開く。未許可なら開始画面に「前回のフォルダ「フォルダ名」を開く」を出し、押下時に `requestPermission()` を呼ぶ。
- ツール一覧または開始画面にドロップされたフォルダ（`use-folder`）は、書き込み許可がない場合「「フォルダ名」を保存先にする」ボタンから許可を求める。
- ローカルノートと同じ `src/lib/idb.ts`（`createRecordStore()`）を共有しつつ、DB 名・レコード検証・許可再要求は各ツールの仕様に合わせて分離している。

### 画面構成と操作

- **一覧・本文プレビュー**：一覧・本文・数字キーは同一の絞り込み結果（`shown`）を参照する。画面状態には選択中の `previewId` のみを保持し、再読み込み時に古い本文が残らないようにする。幅 800px 超では 2 ペイン（未選択時は先頭を表示）、幅 800px 以下では選択項目の直下に本文を開閉し、切り替え時に見出しが画面上へ隠れないようスクロールする。
- **サンプル**：フォルダ選択前と空一覧に表示するサンプルは保存データと数字キーの対象に含めない。「この例から作る」は通常の新規編集と同じく確定時のみ書き込む。
- **タグ**：入力は空白・カンマ・読点で分割（NFC 正規化・重複除去）し、使用中タグは `Intl.Collator('ja', { numeric: true })` で名前順に並べる。編集画面では非表示項目を含む全使用タグを候補に表示する。
- **ヘッダーメニューとダイアログ**：右上のフォルダ名メニューに「ファイルを読み直す」「別のフォルダを選ぶ」「エクスポート（JSON をダウンロード）」「インポート（JSON から読み込む）」を収める。編集ダイアログは他ツールへ移動している間は閉じ、戻ったときに開き直す。
- **エクスポート・インポート**：エクスポートは画面上の最新内容を同期的にダウンロードする。インポートは `parseLibrary()` で検証し、0 件や不正形式を拒否する。追加時は内容一致（タイトル・概要・本文・タグ）を除外し、重複 `id` のみ再採番して末尾へ追加する。

## 未確認事項

toolbox 全体で未確認の項目（Windows・Edge・最小対応版 129、会社 PC でのローカル実行・File System Access 制限など）は [docs/system-design.md の未確認事項](../../../../docs/system-design.md#配布運用前に確認すべき事項未確認) を参照。本ツール固有の未確認事項は次のとおり。

- `file://` 実機環境での Clipboard API（`navigator.clipboard.writeText()`）の動作。
- `file://` 実機環境での実フォルダ選択・書き込み許可（再要求を含む）・`prompt-library.json` の作成と上書き、および版をまたいだ実フォルダハンドルの再オープン（IndexedDB 自体の版またぎ共有は全体設計の復旧訓練で確認済み）。
- 複数タブで同一の実フォルダを同時に編集・書き込みした際の実機挙動（自動テストでは模擬ファイル＋Node.js の Web Locks、`file://` の Web Locks API 自体はヘッドレス Chrome 159 で確認済み）。
