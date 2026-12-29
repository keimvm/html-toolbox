# 画像変換ツール 技術構成

画像変換の現行技術構成の正本。満たす要件は [software-requirements.md](software-requirements.md)、toolbox 全体の設計方針・PDF エンジンの共通構成は [docs/system-design.md](../../../../docs/system-design.md)、検証結果は [verification.md](verification.md) を参照。

## 選定に関わる制約

- toolbox 全体の制約（[docs/system-design.md](../../../../docs/system-design.md#目的と設計条件)）と [実装方針](../../../../docs/development.md#実装方針) に従う。
- 元のファイルは書き換えず、保存はすべてダウンロードで行う。作業状態・設定をブラウザー内に保存しない。

## 採用する技術と共通部品

画面・状態管理は TypeScript・Preact・`@preact/signals` と toolbox 共通部品（`src/ui/`・`src/lib/`・`src/app/`）で構成し、PDF 処理のみ共有 PDF エンジン（`src/engine/pdf/`、EmbedPDF / PDFium）を使う。そのほかはブラウザー標準機能でまかない、画像編集や Exif・HEIC・zip 用の外部ライブラリは追加しない。

| 役割 | 標準機能・共通部品 | 補足 |
| --- | --- | --- |
| 画像の読み込み・向き補正 | `createImageBitmap`（`imageOrientation: 'from-image'`） | Exif の回転指定どおりに展開。HEIC など非対応形式は失敗を捕捉して案内 |
| 変換・切り抜き・回転・黒塗り | `OffscreenCanvas`・Canvas 2D | 描き直した画素だけを書き出すため Exif が残らない |
| 書き込み描画 | Canvas 2D（`roundRect`・`ellipse`・`fillText`・`strokeText`・`multiply`・影） | 保存（`convert.ts`）と編集画面（`editor.tsx`）で同一関数 `paint.ts` を使用 |
| 文字入力 | `<textarea>`（CSS `field-sizing: content`） | OS の日本語 IME をそのまま利用し、確定後に Canvas へ描画 |
| 編集画面の蛍光ペン | CSS `mix-blend-mode: multiply` | 重ねた蛍光ペン用キャンバスを下の画像と乗算合成し、保存時と見え方を一致させる |
| ポインター操作 | Pointer Events（`setPointerCapture`） | 選択・移動・リサイズ・切り抜き・パンをマウス・ペン・タッチ共通で処理 |
| 画像書き出し | `OffscreenCanvas.convertToBlob` | JPEG（画質 0〜1）・PNG を書き出し |
| クリップボードコピー | `copyImage()`（`src/lib/clipboard.ts`） | Async Clipboard API で PNG を書き込み |
| 保存・ドロップ・画面入力・離脱確認 | `downloadBlob()`、`useDropZone()`、`usePageInput()`、`status.guard` | `src/lib/`・`src/ui/`・`src/app/` の共通部品を使用 |
| 一覧の並べ替えドラッグ | HTML Drag and Drop | ファイルドロップと区別するため独自 MIME `application/x-toolbox-image` を使用 |
| 自動テスト | Vitest・jsdom | 形式自動選択・設定・座標・表示倍率・書き込み当たり判定・ポインター操作（要素の配置と捕捉は模擬）・履歴・並べ替え・PDF 制限を検証 |

### 外部ライブラリを使わない主な理由

- **Exif・HEIC・WebP/AVIF・zip**：要件で扱わないため導入しない。
- **Cropper.js・Fabric.js・Konva などのキャンバス編集ライブラリ**：(1) 保存時は縮小後の実画素に書き込みを描き直す必要があり、ライブラリ描画と書き出し描画の一致維持がかえって複雑になる、(2) 黒塗りは元解像度で塗ってから縮小する専用順序が要る、(3) 図形は 5 種類（矢印・四角・丸・文字・番号/塗り）に限られ、当たり判定とハンドル計算を `marks.ts` に閉じ込めて自動テストできる、(4) 単一 HTML の配布サイズ増加を避けられる。

## ファイル構成

`README.md` の [開発する](../README.md#開発する) を参照。ツールの公開契約（`index.tsx`）は `intents` として `add`（画像・PDF の追加）と `combine`（複数画像を 1 つの PDF にまとめる）を受け取り、まとめた PDF は `openTool('pdf-edit', ...)` で PDF編集へ渡せる。

## PDF の処理

共有 PDF エンジン（`src/engine/pdf/`、Web Worker ＋ PDFium WASM の埋め込み・展開・CSP・代替日本語フォント非内蔵の判断）の共通構成は [docs/system-design.md](../../../../docs/system-design.md#単一-html-へのまとめ方) を参照。画像変換固有の処理と上限は次のとおり。

- **PDF → 画像**：
  - 読み込み前に共有上限 `MAX_PDF_BYTES`（`src/engine/pdf/limits.ts`、150 MiB）で遮断する。
  - 開いた直後に、ページ数上限 `MAX_PDF_PAGES`（100 ページ）と 200 dpi 描画時の合計画素数上限 `MAX_PDF_PIXELS`（4 億画素、1 ページあたり `MAX_RENDER_PIXELS` の 1,600 万画素で頭打ち計算）を検査し、超過時は画像化せずに文書を閉じる。
  - 各ページは `openDocumentBuffer`・`renderPageRaw` 相当の `pdfEngine().call('render', ...)` で 200 dpi（`scale = 200 / 72`）描画し、PNG として一覧へ追加する。
- **画像 → PDF**：
  - EmbedPDF の高水準 API では画像追加が注釈向け非公開関数となるため、PDFium の公開 API（`FPDF_CreateNewDocument`・`FPDFPage_New`・`FPDFPageObj_NewImageObj`・`FPDFImageObj_SetMatrix`・`FPDFPage_InsertObject`・`FPDFPage_GenerateContent`・`PDFiumExt_SaveAsCopy`）と EmbedPDF 拡張の `EPDFImageObj_SetJpeg`（JPEG を DCTDecode で直接埋め込み）・`EPDFImageObj_SetPng`（PNG を Flate＋透過 SMask で埋め込み）を直接呼ぶ。
  - 当初検討した `FPDFImageObj_LoadJpegFileInline` は WASM 側コールバック（`FPDF_FILEACCESS`）の構築が必要なため、バイト列を直接渡せる `EPDFImageObj_SetJpeg` を採用した。
  - ページ寸法は画像に合わせ、1 px = 0.75 pt（96 dpi、一辺 14,400 pt 上限）とする。
- なお、以前提供していた「PDF をそのまま小さくする」機能は 2026-10-18 に PDF編集へ移管したのち、2026-11-25 に toolbox から廃止し共有エンジンからも削除した（[PDF編集の技術構成](../../pdf-edit/docs/software-stack.md#主な設計判断と経緯)）。

## 画像の変換

- メインスレッドの `OffscreenCanvas` で一覧の画像を 1 枚ずつ順に変換し、現在開いている画像を優先する。`createImageBitmap` と `convertToBlob` はブラウザーが非同期に進めるため専用 Worker は設けない。大量画像でメモリーを圧迫しないよう、デコード済み `ImageBitmap` は変換完了ごとに解放する。
- 設定や編集が変わるたびに画像ごとの版番号を進め、古い変換はエンコード前後（`checkStale()`）で中断する。変換結果を書き換えるたびに `store.revision` を増やして Preact 側へ再描画を通知する。
- **設定の持ち方**：各画像が形式・サイズ・画質のすべてを持ち（`Item.settings`）、変えるときは `items.ts` の `changeSettings()`・`applyToAll()` で新しいオブジェクトに置き換える。`applyToAll()` は一覧の全画像と、以後追加する画像の初期設定を同時に変える。初期設定だけを変える操作はないため、画像ごとの差分と初期設定を都度合成する仕組みは持たない。
- **描画順序**：黒塗り（元解像度、`settleRedaction()` で外側画素境界へ丸め）→ 切り抜き → 回転 → 縮小（`imageSmoothingQuality = 'high'`）→ 黒塗り以外の書き込み（蛍光ペン・その他を描いた順）。
- **形式の自動選択**：同一の描画キャンバスから JPEG（透過部分は白地キャンバスへ合成）と PNG を書き出し、`fit.ts` の `preferPng()`（PNG ≤ 画質 100% JPEG × 1.5 倍）で形式を決定する。設定が「自動」でも画質 100% 未満なら JPEG 固定とする。

## 書き込み・編集・比較・見本

- **座標系**：切り抜きと書き込みは、向き補正後の元画像画素座標で保持する。保存時は `editedPoint()` で切り抜き・回転後の座標へ移して縮小倍率を掛け、編集画面では `viewTransform()` で表示座標へ移す。切り抜き道具中は回転のみ適用した全体を表示し、他道具では切り抜き後を表示する。
- **ドラッグ**：新しく描く・囲むときは始点、つまみで直すときは反対の端・角を動かさない点（`Drag` の `fixed`）とし、以降の座標計算と Shift でのそろえ方を共通にする。書き込みは画面の座標、切り抜きは回転だけを当てた画像の画素で計算するため、互いには統合しない。`pointercancel` では下書きを捨て、編集と履歴を変えない。
- **太さ・大きさ**：描いた時点の切り抜き・回転後の長辺（`unit`）に小・中・大の比率を掛けるため、後から切り抜きや出力サイズを変えても見た目の比率が保たれる。
- **編集画面のレイヤー構成**：元画像キャンバス（`base`）の上に、蛍光ペン用（`tint`、`mix-blend-mode: multiply`）とその他（`ink`、黒塗り含む）の 2 枚を重ねる。黒の上への乗算は黒のままのため、保存時の描画順と見た目が一致する。
- **文字入力**：編集中は同じフォント・サイズで `<textarea>` を重ね、確定時に左上を保ったまま中心座標を算出し直す（`measureText` 使用）。中心保持により回転しても同じ位置に正立描画できる。未確定の入力文字も `pendingText` として未保存・離脱確認に反映する。
- **履歴**：画像ごとに編集状態（`Edits`）の `structuredClone` を最大 100 回保持する。ドラッグ中は下書き（`draft` / `cropDraft`）を描画し、確定時に変化があれば 1 手として積んで再変換する。
- **拡大・縮小**：編集画面の倍率（CSS px / 元画像 px）を `scale` で管理し、`.ic-frame` の寸法を変えて `.ic-canvas` をスクロールさせる。`base` は元画素を上限に √2 倍刻みの解像度で描画し、書き込み用 2 キャンバスは可視領域のみを描画（各 800 万画素上限）して拡大時も鮮明さを保つ。段階（`ZOOM_STEPS`）と上限・下限は `geometry.ts` の `stepZoom`・`clampZoom` で計算する。
- **表示の移動**：編集・比較の各欄がドラッグの開始を判定してポインターを捕捉し、移動・終了・中断は 3 つの欄を囲む `.ic-stage` で受ける（捕捉中のイベントは始めた欄から伝わる）。
- **比較表示**：左右 2 欄（幅 640px 以下は上下）に元画像（`canvas`）と仕上がり（`img`）を並べる。全体・100%・200% を持ち、サイズ設定の変更は仕上がり側のみ縮む。拡大時のスクロール同期は、動かした欄の中央点を `editedPoint` / `sourcePoint` で相互変換してもう一方へ合わせる。
- **レスポンシブ配置と見本**：道具パレットの左／上切替は編集領域の CSS コンテナークエリーで行い、`ResizeObserver` でキャンバス実寸を合わせる。見本は [lake.svg](../lake.svg) を Vite `?inline` で埋め込み、「見本で試す」押下時に `OffscreenCanvas` で原寸 PNG の `File` を生成して通常の追加経路へ渡す。

## 未確認事項

toolbox 全体で未確認の項目（Windows・Edge・最小対応版 129、会社 PC でのローカル実行制限など）は [docs/system-design.md の未確認事項](../../../../docs/system-design.md#配布運用前に確認すべき事項未確認) を参照。macOS のヘッドレス Chrome 159（`file://`・オフライン）での基本変換・見本・比較・PDF 往復は確認済み（[verification.md](verification.md)）。本ツール固有の未確認事項は次のとおり。

- 実機ブラウザーでの編集画面の拡大・縮小（ボタン・キー・⌘/Ctrl＋ホイール・トラックパッドピンチ）、編集・比較のパン操作（中ボタン、欄の外まで出るドラッグ、操作の中断を含む）、拡大中の書き込み・切り抜き・文字入力。
- 実機での Exif（位置情報・回転指定）付き写真の付加情報削除と向き補正、および実際のスクリーンショット／写真に対する形式自動選択の結果。
- `file://` 実機での「すべて保存」における複数ダウンロード許可ダイアログと全件保存、および `file://` でのクリップボード PNG コピーから Outlook・Teams・Excel 等への貼り付け。
- 十数枚の高解像度写真（例：1,200 万画素 × 15 枚）を連続処理したときのメモリー使用量と処理時間、および一覧全消去後のメモリー解放。
- Windows（Yu Gothic UI・Meiryo）・Mac（ヒラギノ角ゴシック）での書き込み文字の見え方・`<textarea>` 確定前後の位置ずれ・実日本語 IME 入力・タッチ／ペン操作、および HEIC ファイル選択時の実機挙動。
