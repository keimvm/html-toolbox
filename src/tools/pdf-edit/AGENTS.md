# PDF編集の作業ガイド

直下の [AGENTS.md](../../../AGENTS.md) に加える、このツール固有の約束です。作業前に [README.md](README.md)、[技術構成](docs/software-stack.md)（現行の要件・構成・未確認事項）、[RFP](docs/RFP.md)（当初の要望の記録）、[検証記録](docs/verification.md) を読む。

- 元の PDF には手を加えず、ページの並び・回転だけを持つ（`editor.ts`）。要素の削除も、要素を除いた 1 ページの PDF を新しい元文書として開き、ページを差し替える形を守る（元の PDF を書き換えない）。
- PDF の処理は共有 PDF エンジン（`src/engine/pdf/`）を使う。画像変換も同じエンジンを使うため、変更時は両ツールのテストを確認する。
- `Editor` はページを直接書き換えるため、画面部品は `revision` を読んで描き直す（`@preact/signals` は props の変わらない部品の再描画を省く）。
- **復元用データの不変条件**（`session-store.ts`・`index.tsx`）：
  - IndexedDB（`toolbox-pdf-edit`）の固定キー（`current`）で持ち、版（解凍先フォルダ）をまたいで読めるようにする（配置 URL をキーにしない）。
  - PDF を新しく開いて初回保存するときに世代（`generation`）を採番し、以後の保存・削除は単一トランザクション内で記録の世代と一致する場合のみ行う。別のタブが閉じた・開き直した記録を古いタブから書き戻したり消したりしない（`detached` として扱う）。世代のない旧記録も読み込める互換性を保つ。
  - 閉じる処理（`closeDocument`）は復元用データの削除完了まで含めて成否を返し、削除に失敗した場合は PDF を閉じず、ホーム等から受け取った新しい PDF を前の文書へ結合させない。
- ダウンロードの完了・キャンセルはアプリから確かめられないため、保存後も変更状態（`editor.changed`）と閉じる前の確認を維持する。
- Markdown 変換と OCR、パスワード付き PDF の解除は扱わない。
- 業務データや個人情報を含む PDF はコミットしない（手元確認用は Git 管理外の `local-samples/` に置く）。共有テストには `src/engine/pdf/samples.test-support.ts` の合成 PDF を使う。
- 自動テストだけでは実ブラウザーでの Worker・WASM・`file://` 起動・復元・通信を検証できないため、確認結果を [検証記録](docs/verification.md) に区別して残す。作業記録の画像は Git 管理外の `output/` へ保存する。
