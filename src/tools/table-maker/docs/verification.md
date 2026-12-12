# 表作成 検証記録

要件は [software-requirements.md](software-requirements.md)、技術構成は [software-stack.md](software-stack.md) を参照してください。

## 新規追加（2026-11-26）

表作成（`table-maker`）を新規追加し、共通部品 `src/lib/clipboard.ts` に `copyHtml()`、`src/lib/files.ts` の `isTextFile` に `.tsv`、`src/ui/icons.tsx` に揃え・転置アイコンを追加した。単体テスト（`src/lib/clipboard.test.ts`、`model.test.ts`、`format.test.ts`、`parse.test.ts`、`index.test.tsx`）を作成した。

`AGENTS.md` の作業ルールに従い、実装・テスト作成・関連文書更新・差分確認までを行っており、以下は未実行・未確認である。

| 確認 | 結果 |
| --- | --- |
| 単体テスト（`node scripts/toolbox.mjs test`） | 未実行 |
| lint・整形チェック・型チェック・総合検証（`node scripts/toolbox.mjs check`） | 未実行 |
| ビルド・配布物のテスト | 未実行 |
| 画面確認（開発サーバー・配布物・`file://`・完全オフライン・ライト／ダーク・幅 375px・Windows の Edge・Mac の Chrome） | 未確認 |
| 実アプリ連携確認（Windows / Mac の Excel・Google スプレッドシート・Markdown エディタとの相互コピー＆貼り付け） | 未確認 |

次に確認するときは、以下を確かめる。

1. 初期状態（3行 × 3列・見出しあり）でセルに文字・セル内改行（`Shift+Enter` / `Alt+Enter`）・`|` を入力し、列揃え（左・中央・右）と見出しオン／オフを切り替えて「Markdown コピー」「Excel コピー」を行う。Markdown 貼り付け先と Excel・Google スプレッドシートで改行・揃え・見出しが崩れないこと。
2. Excel から複数セル（セル内改行含む）をコピーして貼り付けたとき、行列が自動拡張され、そのまま Markdown 形式へ変換コピーできること。Markdown 表や `.csv` / `.tsv` ファイルをホームまたはツール画面へ貼り付け・ドロップして取り込めること。
3. 通常の文章をホームで貼り付けたときに「表として開く」が不要に出ないこと。
4. セル移動直後に日本語 IME で入力し、1打目が欠けず変換確定できること。変換中の Enter や矢印でセル移動が誤発火しないこと。
5. 行・列の追加／削除／ドラッグ並べ替え／`Alt+矢印` 移動、転置、範囲選択クリア、およびそれらの Undo（`⌘/Ctrl+Z`）・Redo が破綻しないこと。
6. 入力がある間はホームのタイルに作業中の印が付き、タブを閉じる前に確認が出ること。「すべてクリア」で解除され、トーストの「元に戻す」から復元できること。
7. ライト／ダーク両テーマ、幅 375px、および `dist/index.html` の `file://`・オフライン起動でコンソールエラーや外部通信がないこと。

## テストとローカルビルド（2026-11-26）

ユーザーの指示で実行した。初回テストで jsdom 固有の差分（`Blob.prototype.text`・`HTMLElement.prototype.hidePopover` 未実装、および `onPointerDown` のイベント名解決）を検出し、テストの `FileReader` 読取・`hidePopover` スタブと、セル選択イベントの `onMouseDown` / `onMouseEnter` / `mouseup` 統一で修正したのちに再実行した。

| 確認 | 結果 |
| --- | --- |
| `node scripts/toolbox.mjs test` | 全42ファイル・372件が成功。新規の21件（`src/lib/clipboard.test.ts` 3件、`model.test.ts` 5件、`format.test.ts` 4件、`parse.test.ts` 6件、`index.test.tsx` 3件）もすべて成功 |
| `node scripts/toolbox.mjs build 2026.11.26` | アプリ・開発用の型チェック（`tsc`）、単一 HTML ビルド、zip 作成がすべて成功 |

`dist/index.html`（9,498,805 バイト）と `out/toolbox-2026.11.26.zip`（6,539,983 バイト）を作成した。EmbedPDF 内の `crypto` 外部化警告は既存どおり出るが、ビルドは成功した。

lint・整形チェック・総合検証（`node scripts/toolbox.mjs check`）・配布物のテスト、画面での実機確認（上記の手動確認手順、`file://`・完全オフライン・ライト／ダーク・幅 375px・Excel / スプレッドシート / Markdown 実アプリ連携・Windows／Edge・Mac／Chrome を含む）は未実施。未コミット。

## 表の編集画面の刷新（2026-12-12）

macOS のヘッドレス Chrome 159 と `scripts/cdp.mjs` で画面を確認した。変更前は既存の配布物（`file://`、通信遮断）、変更後は開発画面（ローカル HTTP、既存の差分 WASM を使用）を開いた。

- 変更前は幅 375px で初期表の C 列が途中までしか見えなかった。変更後は初期の3列と行・列の追加ボタンが同時に収まった。ライト・ダーク、幅 375px・1024px・1280px、縦横にスクロールする表の表示と行・列の追加を確認した。
- 入力直後のキー操作で、移動前の入力欄にフォーカスを戻した直後にその欄が外れ、移動先で入力できなくなる現象を変更前に確認した。変更後は Tab・Enter で移動した先や末尾の Tab で追加した行、Alt＋矢印で移動した行・列にフォーカスが残った。文字入力は CDP の模擬操作を使用した。
- サンプルの4行 × 4列を3行 × 2列に縮めると、消える入力は10セルと表示され、確定後に1回の取り消しで復元できた。501行を指定すると確定できず、キャンセル後は元の表が残った。空の6行 × 4列から「すべてクリア」で初期サイズに戻し、取り消せることも確認した。
- 模擬貼り付けによる Markdown 表の取り込み、ホームとの往復、転置、範囲選択・クリア・取り消しを確認した。模擬クリップボードで、範囲コピーは選択部分の TSV、上部のコピーは表全体の TSV・Markdown になることを確認した。画面確認中にコンソールエラーは検出されなかった。

サイズ変更・連続入力・範囲操作の回帰テストを追加した。自動テスト・lint・型チェック・ビルドは未実行。変更後の配布物の `file://`・完全オフライン動作、Windows／Edge、実際の日本語 IME・クリップボード・ファイル選択・Excel 等との連携は未確認。
