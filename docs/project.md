# toolbox の開発運用

factory（[採用記録](../.factory/adoption.yaml)）の最低条件に対する、役割・検証・マージ・反映・権限の方針の正本。要件・設計・コマンドは既存の文書を正本とし、ここには参照だけを置く。秘密情報の値は書かない。

## 目的と要件・設計

| 内容 | 正本 |
| --- | --- |
| 目的・要件・扱わないこと | [requirements.md](requirements.md)（企画書）、[software-requirements.md](software-requirements.md) |
| 技術・構成・採用理由 | [software-stack.md](software-stack.md)、[development.md の構成](development.md#構成) |
| 検証の記録 | [verification.md](verification.md) |

## 役割と判断者

個人開発のため、人間の役割はすべて keimvm が兼ねる。エージェント（Claude Code など）は実装担当として作業し、人間に留保した判断の主体にしない。

| 役割 | 担当 | 判断する内容 |
| ---- | ---- | ------------ |
| プロジェクト責任者 | keimvm | 目的、許容リスク、技術・環境・費用、公開範囲 |
| 変更の受入担当 | keimvm | 受入条件、利用者への影響、画面の確認方法と結果 |
| 実装担当 | keimvm、エージェント | 実装・検証の実施、影響と未確認事項の提示 |
| リポジトリ管理者 | keimvm | 保護設定、権限、ゲート変更、例外の運用 |
| リリース・運用責任者 | keimvm | GitHub での版の公開、配布、利用者への切り戻しの案内 |

## 実行入口

コマンドの正本は `scripts/toolbox.mjs`。使い方は [development.md のコマンド](development.md#コマンド) にあり、ここに複製しない。

## 必要な検証

- 軽い検証（開発中）：`node scripts/toolbox.mjs test`（単体テスト）。
- 必要な検証（PR）：`node scripts/toolbox.mjs check`。整形・lint・型チェック・単体テスト・ビルド・配布物のテスト・`git diff --check`。CI の `ci.yml` が PR と main への push で Linux だけ実行し、集約ゲート `gate` が必須チェック。
- factory の構成検査：採用記録の検査（`.factory/checks/adoption-record/check.py`）は、アプリの検証に含めず `ci.yml` の `adoption-record` job（Linux）で実行し、`gate` の `needs` に入れる。手元で確かめるときは [uv](https://docs.astral.sh/uv/) で `uv run .factory/checks/adoption-record/check.py`。
- 影響に応じた追加検証：OS・ブラウザーに依存する変更とリリース前は、Check（3 OS、手動実行）を GitHub で実行する。画面の変更は `scripts/cdp.mjs` で `file://` の表示を確かめる。会社の PC での確認は [development.md の未確認のこと](development.md#未確認のこと)。
- 無人の修正処理の上限：使わない。

## 人間判断と保護対象

- 判断者の判断が必要な変更：公開範囲、依存の追加、利用者のデータ（フォルダ・IndexedDB・`localStorage`）の形式や保存先の変更、外部との通信を許す変更（CSP）。
- 保護対象（ゲートを変更する差分）：`.github/workflows/`、`scripts/toolbox.mjs`、`package.json` の `scripts`、`vitest.config.ts`、`tests/dist/`、`eslint.config.mjs`・`.prettierignore`、`.factory/`、GitHub の ruleset。保護対象を変えるPRは、PR雛形の確認欄に印を付け、リポジトリ管理者が差分を確認してからマージする。機械的な強制ではない。
- 既に認めた範囲：なし。

## マージ・反映方針

- 統合経路：PR経由。必須チェック：`gate`（`ci.yml` の集約ゲート）。
- 必要な承認：エージェントが作るPRは keimvm の承認1件を必須にし、承認後に push があれば承認を無効にする。keimvm が作るPRは自分で承認できないため、`gate` の成功後に管理者として承認の条件だけを迂回してマージする。
- 自動マージ：無効（変更対象から独立した判定・権限を実証するまで有効にしない。自動マージ機能の無効化だけでは通常のマージは止まらないため、承認を必須にする）。
- GitHub の保護設定：既定ブランチの ruleset `default-branch`（削除・強制 push の禁止、PR必須、`gate` 必須、bypass なし）と `default-branch-approval`（承認1件、push で承認を無効化、管理者のロールだけPRでの迂回可）。通過・阻止の確認結果は factory の検証記録に残す。
- 開発・検証主体の権限：CI の `GITHUB_TOKEN` は読み取りだけ（`release.yml` の添付 job だけ `contents: write`）。エージェント専用のユーザー `factory-agent` で動くエージェントは GitHub App の認証で、作業ブランチへの push と PR の作成はできるが、ruleset の変更、CI 定義の push、承認のないマージはできない。keimvm のユーザーで動くエージェントは keimvm の `gh` 認証（管理権限あり）を使えるため、管理権限を分離できていない。この範囲は[採用記録](../.factory/adoption.yaml)の例外を参照。

## 環境

| 環境 | 用途 | 公開範囲 | 利用データ | 外部送信・課金 | 終了・片付け |
| ---- | ---- | -------- | ---------- | -------------- | ------------ |
| ローカル（開発サーバー・`file://`） | 開発・画面の確認 | 本人のPC | 手元の試験用ファイル（`local-samples/` は Git 管理外） | なし（配布物は CSP で通信を止める） | 開発サーバーを止める |
| GitHub Actions | PR の検証、リリースの zip 作成 | リポジトリは public | リポジトリの内容だけ | public リポジトリのため課金なし | 不要 |

- ステージング：持たない。配布前の確認はローカルの `file://` と Check（3 OS）で行う。
- プレビュー：ローカルの `file://` を `scripts/cdp.mjs` で確かめる。

## リリース・復旧

- 配布対象と検証対象の対応：GitHub でリリースを公開すると、`release.yml` がタグのコミットで Check（3 OS）と総合検証を行い、同じコミットからビルドした `toolbox-<版>.zip` を添付する。手順は [development.md の GitHub に版を公開する](development.md#github-に版を公開する)。
- 反映の判断者と権限：keimvm。版の公開に要るのは GitHub のリリース作成権限だけで、外部の資格情報はない。
- 反映後の確認：Release ワークフローの成功と zip の添付を確認し、zip を解凍して `index.html` を開く。
- 停止・復旧：利用者は版ごとにフォルダを分けて使うため、不具合のある版は前の版の zip を使ってもらう（[README の版の確認と更新](../README.md#版の確認と更新)）。修正は新しい版で公開し、既存タグを付け替えない。利用者のデータは各PCにあり、版をまたいで同じ記録を読む（[記録の置き場所](development.md#記録の置き場所)）。記録の形式を変える場合は、前の版でも読めるかを確認する。2026.11.29.2 から 2026.10.18 への切り戻しは訓練で確かめた（[verification.md](verification.md#復旧訓練前の版への切り戻し2026年12月7日)）。前の版でホームの並びを変えると、前の版にないツールの並び・非表示の記録は消える。

## エージェントの読込経路

| クライアント・版 | 方針・スキルを読む方法 | 確認日 |
| ---------------- | ---------------------- | ------ |
| Claude Code 2.1.332 | `CLAUDE.md` の `@AGENTS.md` で `AGENTS.md` を自動読込し、そこから `.factory/` のスキルをリンクをたどって読む。一時ディレクトリ（`/private/tmp` 配下）に置いた作業ツリーでは `CLAUDE.md` が自動読込されなかったため、`AGENTS.md` を明示して読ませる | 2026-12-07 |

## 最低条件の適用状況

「適用」「該当なし」「例外あり」「未確認」を区別する。例外の詳細は `.factory/adoption.yaml` の `exceptions` に置く。試験の証跡は factory の検証記録（`docs/validation.md`）にある。

| ID | 状況 | 証跡・理由 |
| -- | ---- | ---------- |
| SF-01 | 適用 | PR雛形・Issue雛形。継続する仕様は `docs/` の正本を同じPRで更新する |
| SF-02 | 適用 | `AGENTS.md` → 本書・`.factory/`、`scripts/toolbox.mjs` |
| SF-03 | 適用 | `ci.yml` の `gate`、ruleset の必須チェック |
| SF-04 | 適用 | 本書「人間判断と保護対象」。手動で補う |
| SF-05 | 例外あり | PR必須・必須チェックは ruleset で強制。保護対象の区別は手動 |
| SF-06 | 例外あり | エージェントが管理権限を持つ |
| SF-07 | 適用 | 本書「環境」 |
| SF-08 | 適用 | `release.yml`、本書「リリース・復旧」 |
| SF-09 | 適用 | 本書「リリース・復旧」。永続データはサーバーになく、各PCの記録の互換性を保つ |
| SF-10 | 適用 | `.factory/adoption.yaml` |
