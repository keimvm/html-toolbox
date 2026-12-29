# 文字コード変換 技術構成

元の企画書：[requirements.md](requirements.md)。満たす要件は [software-requirements.md](software-requirements.md)、ファイル配置は [README.md](../README.md#開発する)、確認状況は [verification.md](verification.md) を参照。

## 選定に関わる制約

- 共通の技術基盤と制約は [toolbox の設計方針](../../../../docs/system-design.md) と [要件の制約](software-requirements.md#制約) に従う。
- 値の正しさ（Windows と同じ値）を最優先する。

## 採用する技術

実行時の外部ライブラリは追加せず、toolbox の共通基盤（TypeScript・Preact・`@preact/signals`・`src/ui/`・Vitest。[技術選定](../../../../docs/system-design.md#技術選定)）とブラウザーの標準機能でまかなう。

| 役割 | 標準機能 | 補足 |
| --- | --- | --- |
| UTF-8 / UTF-16 / U+番号 | `TextEncoder`・`TextDecoder`・文字列のコードポイント操作 | `codec.ts` で空白・カンマ・改行区切り、各種接頭辞（`U+`・`0x`・`\x`・`%`・`\u`）を解釈 |
| Shift_JIS（CP932） | `TextDecoder('shift_jis')` | ツール初回表示時に全コードを一度読んで逆引き表を作る（`sjis.ts`）。両方向が同じ表に基づくため食い違わない |
| フォントの一覧 | Local Font Access API（`window.queryLocalFonts()`） | 初回に利用者の許可が要る。使えない・拒否されたときはフォント名の手入力で CSS `font-family` を切り替える |

## 画面・入力処理の設計

- **複数行貼り付けと整形**：文字欄と各コード欄は `<textarea>` とし、改行を含むコード列の貼り付けも受け付ける。編集中の生入力は `editing` シグナルで保持し、エラーがない状態でフォーカスを外したとき（`onBlur`）に正規化した表示形式へそろえる。
- **エラー時の状態管理**：構文エラーや読めないバイト列がある間は最後に変換できた文字を保持して他欄・字形プレビューを薄く表示し（`data-stale`）、全欄のコピーボタンと「画像をコピー」を無効にする。
- **ツール一覧からの受け取り**：`inspect` intent で 400 コードポイント以下の貼り付け文章を受け取り、そのまま表示する。
- **字形プレビューの画像コピー**：`preview-image.ts` で表示時の寸法と計算済み CSS を SVG の `foreignObject` に渡し、改行・折り返しやフォント選択をブラウザーの文字組みに任せて `OffscreenCanvas` で PNG 化する。共通の `src/lib/clipboard.ts`（`copyImage()`）へ生成中の Promise を渡してクリック時に書き込みを開始する。動きを減らす設定下での切り替え直後でも意図どおりのスタイルで描画できるよう、字形プレビュー本体には CSS トランジションを持たない。

## フォント一覧の権限・対応環境

- `queryLocalFonts()` は「一覧を取得」を押したときだけ呼ぶ。返されたメタデータのうち `family` だけを候補にし、`FontData.blob()` によるフォント実データの取得はしない。候補はメモリー上のみに保持し、保存・外部送信しない。
- 配布 HTML の外部通信は toolbox 共通の CSP で遮断する（[設計方針](../../../../docs/system-design.md#単一-html-へのまとめ方)）。フォントの表示は標準の CSS `font-family` に任せる。
- API の許可範囲には一覧とフォント実データへのアクセスが含まれ、名前だけに限定した権限ではない。一般には端末識別等に悪用され得る情報であり、初回にブラウザーが許可を求める（許可はブラウザー設定から取り消し可。[Chrome の公式説明](https://developer.chrome.com/docs/capabilities/web-apis/local-fonts)）。
- Windows・macOS のデスクトップ版 Chrome・Edge が対応する（Edge は管理ポリシー [DefaultLocalFontsSetting](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/DefaultLocalFontsSetting) で禁止可能）。API が存在しない環境では一覧ボタンを隠し、拒否・制限・取得失敗時も手入力と文字コード変換はそのまま使える。

## Shift_JIS の表の作り方

- ツール初回表示時に `create()` で `ShiftJisTable` を1度生成して保持する（`sjis.ts`）。
- 2バイトの全ての並び（リードバイト `81`〜`9F`・`E0`〜`FC` × トレイルバイト `40`〜`7E`・`80`〜`FC`）を改行で区切って `TextDecoder('shift_jis')` で一度に読む。1文字になったものから順引き・逆引きの表を作る。
- 1バイトの文字は WHATWG の定義どおり、`00`〜`80` をそのまま、`A1`〜`DF` を半角カタカナ（`U+FF61`〜）として計算で求める。Node.js の `TextDecoder`（ICU）は `1A`・`1C`・`7F` を入れ替え、`80` を読まないため、自動テストの結果がブラウザーと食い違わないようにする。
- コード → 文字は、同じ文字を表すコードもすべて登録する。文字 → コードは小さい順に登録し、NEC 選定 IBM 拡張文字（`ED40`〜`EEFC`）を除いた最初の1件を代表にする。これで WHATWG の Shift_JIS の符号化と同じく、JIS X 0208 → NEC 特殊文字 → IBM 拡張文字の順に優先する。

## テスト用の外部データ

- Microsoft の CP932 対応表 `CP932.TXT` と Windows の変換表 `bestfit932.txt` を `fixtures/` に置き、テストの正解として使う（配布物には入れない）。入手元・取得日・SHA-256・利用条件は [fixtures/README.md](../fixtures/README.md) を参照。
- `sjis.test.ts` で、コード → 文字は `CP932.TXT` の全 7,915 コード、文字 → コードは `bestfit932.txt` の WCTABLE のうち往復できる全対応（代表の選び方を含む）と一致することを確かめる。

## 対応表との差（2026年9月26日に確認）

| コード | `CP932.TXT` | Windows（`bestfit932.txt`） | ブラウザー標準（WHATWG） | このツール |
| --- | --- | --- | --- | --- |
| `80` | 未定義 | U+0080 | U+0080 | U+0080（制御文字）として読む |
| `F040`〜`F9FC`（外字） | 未定義 | U+E000〜U+E757 | U+E000〜U+E757 | 私用領域として読む |
| `A0`・`FD`〜`FF` | 未定義 | U+F8F0〜U+F8F3（代替） | 読めない | 読めない |
| 未定義のリードバイト（`85`・`86`・`EB`・`EC`・`EF`）など | 未定義 | U+30FB（既定の代替文字） | 読めない | 読めない |

- 3者で定義のあるコードに食い違いはない。このツールで読めるのは `CP932.TXT` の全コードと `80`・外字の計 9,796 コードで、Windows の MBTABLE から代替の文字だけを除いたものと一致する。
- 文字 → コードの代表は Windows の WCTABLE の往復できる対応と全て一致する。WCTABLE の best fit（例：`¥` U+00A5 → `5C`、`〜` U+301C → 近い文字）は往復しないため採用せず、「表せません」とする。
- 自動テストは Node.js の `TextDecoder` で表を作る。実ブラウザーでの一致は macOS の Chromium 152 で確認済み（手順と結果は [検証記録](verification.md) を参照）。

## 未検証事項

- `file://` で開いた配布 HTML で Local Font Access API が使えるか、会社の PC の管理ポリシーで止められていないか。
- Windows の Edge、macOS の Chrome の各版で `TextDecoder` の表が一致すること（確認済みは macOS の Chromium 152 のみ。詳細は [検証記録](verification.md)）。
- 配布 HTML を `file://` で開いた状態での PNG 画像コピーの実機確認と、Windows・Edge および実際の日本語 IME での操作確認（全体に関わる未確認事項は [設計方針](../../../../docs/system-design.md#未決事項未確認事項現状の制約) を参照）。
