# エージェント向け作業ガイド

- 最初に [README.md](README.md)、[開発・リリース手順](docs/development.md)、`docs/` の要件を読む。各ツールの作業では、`src/tools/<id>/` にある README・AGENTS.md にも従う。ツールの AGENTS.md には、このガイドに加えるそのツール固有の約束だけを書く。
- 応答・説明・画面文言・コミットメッセージは日本語で書く。

## 文書

- 直下の README はツールを使う人向けにする。開発・検証・ツール追加・リリースの手順は `docs/development.md` を正本とし、ほかの文書では繰り返さずリンクする。
- 各ツールの README は使い方とそのツール固有の開発情報（ファイル配置・テストなど）、`docs/` は要件・技術構成・検証記録を書く。検証記録と企画書（`requirements.md`・`RFP.md`）は経緯の記録として残し、過去の記述を書き換えない。

## 実装

- 全ツールは1つの HTML（`dist/index.html`）に入る1つのアプリで、各ツールは `src/tools/<id>/` に置く。構成と約束事は [開発・リリース手順](docs/development.md#構成) を読む。
- 実装・改修前に OS・ブラウザー・Node.js の標準機能、既存ライブラリの公開 API、共通部品（`src/ui/`・`src/lib/`・`src/engine/`・`src/app/`）を確認し、積極的に利用する。同じ役割を自前で実装しない。選定・レビューの基準は [実装方針](docs/development.md#実装方針) に従う。新しい依存を採用する理由、自前実装が必要な理由と担当範囲は関連する技術文書に残す。
- ツール間で揃える見た目と処理（配色・部品・ヘッダー左上の共通部品・ダークモードと切り替え・ファイルのドラッグ＆ドロップ・ダウンロード・確認と知らせ）と、複数ツールで役割・振る舞いが同じ処理は共通部品に置き、ツール側で作り直さない。見た目だけ似た固有処理や仮の将来要件を無理に共通化しない。
- npm の依存は直下の `package.json` に1つにまとめ、版を固定する。`scripts/` は Node.js の標準機能だけで書く。
- ツールの追加は `src/tools/<id>/index.tsx` の定義と `src/tools/index.ts` の一覧で完結させる。CI・リリースの手順はツールごとに複製しない。
- 配布物はネット接続なし・`file://` で動く必要がある。CDN・外部サイトの読み込みを入れない（CSP で通信を止めている）。zip の中の名前は英数字と `-` `.` だけにする。
- 直下と各ツールの要件にある「今は扱わない」（カテゴリ分け、検索、更新履歴、自動更新など）を実装しない。

## 作業の流れ

- 通常の作業は「実装 → 必要なテストの作成・更新 → 関連文書の更新 → 差分の読み直し」までとする。実装を先に進め、テスト・lint・型チェック・ビルドとコミットは、ユーザーから明示的に指示されたときだけ行う。最終報告には、未コミットであることとテスト未実行などの確認状況を明記する。
- テストは主要な振る舞い、データの保存・変換、重要な失敗条件、不具合の再発防止を優先する。単純な文言・見た目の変更や、実装をなぞるだけの形式的なテストは追加しない。
- 指示された操作に応じ、テストは `node scripts/toolbox.mjs test`、ローカルビルドは `node scripts/toolbox.mjs build <版>`、総合検証は `node scripts/toolbox.mjs check`、検証付きの zip 作成は `release <版>` を使う（[コマンド](docs/development.md#コマンド)）。どれも全ツールを対象にする。
- ローカル版は今日の日付（例：`2026.10.03`）とし、同日中は枝番を付けず上書きする。配布物は自動で作り直さない。
- コミットを指示されたら、日本語のメッセージで作成する。push・マージ・GitHub のリリース公開も指示時のみ行う（[GitHub に版を公開する](docs/development.md#github-に版を公開する)）。
- Playwright スキル・CLI はユーザーが明示的に使用を指示した場合だけ使う。`file://` での画面の確認には、Node.js 標準だけで Chrome を操作する `scripts/cdp.mjs` を使える（[画面を確かめる](docs/development.md#画面を確かめる)）。自動テスト（模擬 API を含む）、ローカル HTTP、`file://`、完全オフライン、対象 OS・ブラウザーでの確認を区別し、未実施の確認は検証記録に残す。

## factory の方針

- 役割・必要な検証・人間判断と保護対象・マージ／反映方針は [docs/project.md](docs/project.md) を正本とする。共通の最低条件は [.factory/docs/software-factory-design.md](.factory/docs/software-factory-design.md) の第2章（`SF-01`〜`SF-10`）、採用した版と例外は [.factory/adoption.yaml](.factory/adoption.yaml) を読む。
- `.factory/` の `docs/`・`guides/`・`skills/`・`checks/` は factory のスナップショットで、直接編集しない。更新は [.factory/guides/update.md](.factory/guides/update.md) に従う。
- 保護対象（`docs/project.md` に列挙）を変えるPRは、PR雛形の確認欄に印を付け、リポジトリ管理者の確認を待つ。ruleset・権限などの GitHub の設定は、指示がない限り変えない。
- スキルは自動で読み込まれない場合、ファイルを明示して読む。
  - [repo-design](.factory/skills/repo-design/SKILL.md) — リポジトリ・検証・開発運用を設計する。
  - [factory-configure](.factory/skills/factory-configure/SKILL.md) — 決めた方針を適用し、診断・修復・更新する。
  - [decision-review](.factory/skills/decision-review/SKILL.md) — 変更に対して、人間が判断するための材料を作る。
  - [incident-recovery](.factory/skills/incident-recovery/SKILL.md) — 障害時に復旧方法を選び、復旧と整合性確認を支援する。
