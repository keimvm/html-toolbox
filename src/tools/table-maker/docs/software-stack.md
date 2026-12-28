# 表作成 技術構成

元の企画書：[requirements.md](requirements.md)。満たす要件は [software-requirements.md](software-requirements.md) を参照。

## 選定に関わる制約

- toolbox 共通の制約（[toolbox の要求](../../../../docs/requirements.md#制約)）と [実装方針](../../../../docs/development.md#実装方針) に従う。
- 入力した表データは保存しない。

## 採用する技術

| 担当 | 技術 | 役割・採用理由 |
| --- | --- | --- |
| 画面・状態 | Preact ＋ `@preact/signals` ＋ toolbox 共通部品（`src/app/frame.tsx`・`src/ui/`・`src/lib/`） | 他ツールと同じ部品（`ToolFrame`・`Button`・`IconButton`・`Dialog`・`Field`・`Menu`・`Icon`・`useDropZone`・`usePageInput`・`pickFiles`・`confirmAction`・`toast`）で作る |
| クリップボード書き込み | 共通部品 `src/lib/clipboard.ts`（`copyText`・`copyHtml`） | 標準の `ClipboardItem` で `text/html` と `text/plain` を同時書き込みし、Excel・スプレッドシート・Teams 等への貼り付けに対応する。非対応環境では `copyText` へフォールバックする |
| Markdown 表の解析 | 既存依存の `markdown-it` | GFM テーブルの区切り行検証・列揃え抽出・パイプのエスケープ処理を自前実装せず、`note-html` と同じ既存依存を利用する |
| HTML テーブルの解析 | ブラウザー標準の `DOMParser` | Excel や Web ページからコピーされた HTML テーブルの構造・`<br>`・`colspan`/`rowspan`・`text-align` を安全に解析する |
| 行・列の並べ替え | ブラウザー標準の HTML5 Drag & Drop | `Settings.tsx` のタイル並べ替えと同じ標準 API で実装し、ドラッグ用ライブラリを入れない。ツールバーの「行」「列」メニューと `Alt+矢印` でも同じ操作ができる |
| セル高さの自動追従 | CSS Grid 重ね置き（`.tm-cell-editor`） | アクティブセルの `<textarea>` と非表示の複製テキスト（`::after`）を重ねることで、セル内改行や折り返し時も含めて表示セルと1pxのズレなく高さを追従させる |
| 自動テスト | Vitest（node・jsdom） | モデル（`model.test.ts`）、形式変換（`format.test.ts`）、解析（`parse.test.ts`）、画面操作（`index.test.tsx`）、共通クリップボード（`src/lib/clipboard.test.ts`） |

### 編集画面

- 表の幅は列数と画面幅から決める。各行に同じ CSS Grid の列幅を指定し、入力や折り返しで高さが変わってもほかの行の列幅を計算し直さない。行番号・列記号は `position: sticky`、行・列の追加ボタンは外周に固定する。
- 通常幅（921px 以上）で各セルの文字列長が 7 以下（`value.length <= 7`、内幅 115px に全角 7 文字が収まる基準）かつ改行・タブがない行は `content-visibility: auto` で画面外の描画を遅らせる。折り返す可能性がある行と最終行は最初から高さを測り、最下行へ一度でスクロールできるようにする。
- 表の行と揃えは読み取り専用とし、変更のない行は編集前後と履歴で共有する。`GridRow` はセル・揃え・選択範囲・ドラッグ表示などが変わった行だけを `useMemo` で作り直す。Shift 選択の起点は操作時に取得する。
- セル移動後のフォーカスは、入力欄の参照が更新された直後に `useLayoutEffect` で移す。選択範囲が変わらず再描画されない場合は、その場で移す。
- 共通の `Dialog` に `SizeForm` を表示する。`model.ts` の `resizeTable` が変更後の表と消える入力済みセル数を同時に求め、確定時にだけ既存の編集履歴へ積む。

### 既存の `prosemirror-tables` や外部表計算ライブラリを使わない理由（2026-11-26）

- `prosemirror-tables` はリッチテキスト文書内の表を編集するためのライブラリであり、`contenteditable` による段落ラップ・セル結合前提のモデルを持つ。本ツールの主用途である「矩形範囲の高速なセル移動・範囲選択・貼り付け時の行列自動拡張・列単位の揃え切替・見出し行のオン／オフ・行/列の並べ替えと転置」とは前提が異なり、かえって制御と IME 対策が複雑になる。
- 外部のスプレッドシートライブラリは配布物サイズが増大し、本ツールで扱わない数式・書式・複数シートの機能を抱えることになる。
- 以上から、表モデルは不変な2次元配列＋列揃え配列（`model.ts`）として小さく保ち、アクティブセルのみ `<textarea>` を常時マウントする軽量グリッドを Preact で組むことで、日本語 IME の1打目欠落を防ぎつつ配布物サイズへの影響を最小限に抑える。

### 自前実装の範囲

- `model.ts`（2次元配列の表操作と上限保護）、`history.ts`（スナップショット履歴）、`format.ts`（GFM Markdown・RFC 4180 TSV・Excel 向け HTML テーブルの生成）、`parse.ts` の TSV / CSV パーサー（RFC 4180 ステートマシン）を固有要件として自前実装する。

### Excel コピーで数式を文字列にする（2026-12-12）

セキュリティレビューで、取り込んだ CSV などのセルをそのまま Excel 向けの HTML・TSV にしていたため、貼り付け先で `=HYPERLINK(…)` などが数式として動くと指摘された（OWASP の CSV Injection）。Excel 向けの形式に限り、`=`・`+`・`-`・`@`（全角を含む）・タブ・改行で始まるセルの先頭に `'` を付ける。`-5`・`+3.5`・`-10%` のような符号付きの数値は付けない。`'` は貼り付け先で文字列の印として扱われ、表示されない想定だが、実機では確かめていない（[未検証事項](#未検証事項)）。表作成へ貼り戻すと `'` は残る。

## 実装時に委ねること

- セル入力の履歴確定待ち時間（800ms）、初期サイズ（3行 × 3列）、サイズ上限（500行 × 50列）。
- ツールバーのボタン配置と、狭い画面幅での折り返し。

## 未検証事項

- 実際の Windows 版 Excel・Mac 版 Excel・Google スプレッドシート・Teams への貼り付けと、そこからの逆貼り付け（特にセル内改行・全角文字・先頭ゼロ数値の挙動）。
- `'` を付けたセル（例：`=1+1`・`@SUM(1,2)`・`＝1+1`）を Excel（HTML と TSV のそれぞれ）・Google スプレッドシートへ貼り付けたとき、計算されず、`'` が表示されない文字列になるか。
- Windows の Edge での表示、実際のクリップボード書き込み・日本語 IME 変換。開発画面と配布物の確認範囲は [検証記録](verification.md) を参照。
