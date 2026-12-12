# 表作成の作業ガイド

直下の [AGENTS.md](../../../AGENTS.md) に加える、このツール固有の約束です。最初に [README](README.md)、[企画書](docs/requirements.md)、[要件](docs/software-requirements.md)、[技術構成](docs/software-stack.md)、[検証記録](docs/verification.md) を読む。

- Markdown 表の解析には既存依存の `markdown-it` を、HTML テーブルの解析にはブラウザー標準の `DOMParser` を使い、独自の Markdown / HTML パーサーを書き直さない。
- クリップボードへの書き込みは共通部品 `src/lib/clipboard.ts`（`copyText`・`copyHtml`）を使う。Excel 向けのセル内改行は HTML で `<br style="mso-data-placement:same-cell;">`、TSV で RFC 4180 準拠のダブルクォート囲みとする。
- Excel 向け出力（HTML・TSV）では、`format.ts` の `asText` により `=`・`+`・`-`・`@`（全角を含む）・タブ・改行で始まるセル（符号付き数値を除く）の先頭へ `'` を付けて数式実行を防ぐ。Markdown コピーには付けず、表作成へ貼り戻したときは `'` が残る仕様とする。
- 入力した表データはブラウザーへ保存しない（`localStorage`・IndexedDB に入れない）。1セルでも入力がある間は `status` に `unsaved: true` と `guard: true` を返し、ページを閉じる前に確認を出す。
- 形式変換や解析の仕様を変えたら、`format.test.ts`・`parse.test.ts` にラウンドトリップを含む例を足す。
- [要件の「今は扱わない」](docs/software-requirements.md#扱う範囲--今は扱わないこと) は実装しない。
