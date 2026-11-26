# 表作成の作業ガイド

直下の [AGENTS.md](../../../AGENTS.md) に加える、このツール固有の約束です。最初に [README](README.md)、[企画書](docs/requirements.md)、[要件](docs/software-requirements.md)、[技術構成](docs/software-stack.md)、[検証記録](docs/verification.md) を読む。

- Markdown 表の解析には既存依存の `markdown-it` を、HTML テーブルの解析にはブラウザー標準の `DOMParser` を使い、独自の Markdown / HTML パーサーを書き直さない。
- クリップボードへの書き込みは共通部品 `src/lib/clipboard.ts`（`copyText`・`copyHtml`）を使う。Excel 向けのセル内改行は HTML で `<br style="mso-data-placement:same-cell;">`、TSV で RFC 4180 準拠のダブルクォート囲みとする。
- 入力した表データはブラウザーへ保存しない（`localStorage`・IndexedDB に入れない）。1セルでも入力がある間は `status` に `unsaved: true` と `guard: true` を返し、タブを閉じる前に確認を出す。
- 形式変換や解析の仕様を変えたら、`format.test.ts`・`parse.test.ts` にラウンドトリップを含む例を足す。
- 要件の「今は扱わない」（CSV・Markdown・`.xlsx` のファイルダウンロード、コピー前の常設プレビュー表示、数式計算、セルの結合、複雑なセル書式、複数シート、データの自動保存）を実装しない。
