# 導入ガイド

factoryの資材を新規・既存のリポジトリへ適用する手順（[共通方針](../docs/policy.md) 10.1）。人間でもエージェントでも実行できる。エージェントは [factory-configure](../skills/factory-configure/SKILL.md) から使う。

> 状態：html-toolbox（既存リポジトリ）への導入で使用した（2026-12-07）。新規リポジトリへの導入は未検証。結果は factory の検証記録（`docs/validation.md`。適用先へは配布しない）。

## 前提

- 適用先の設計（技術、コマンドの正本、必要な検証、役割、マージ方針）が決まっている。未確定なら先に [repo-design](../skills/repo-design/SKILL.md) で整理する。十分な設計が既にあれば再設計しない。
- factoryの作業ツリーへアクセスできる。必要なのは導入時だけで、導入後の開発はfactoryなしで行える状態にする。
- `git`、`tar`、`diff`、採用記録の検査に `uv`。`uv` は導入・更新の作業と、CIの採用記録の検査のjobで使う。アプリの検証・リリースの環境には要らない（共通方針 4.2）。
- 適用先が公開リポジトリの場合は、コピーする資材が公開可能かを先に確認する（共通方針 5.4）。

## 1. 現状を確認する

目的、現行構成、権限、CI、困っている点を確認する。既存リポジトリでは、同じ役割を持つ既存ファイル（README、開発ガイド、CI、Issue・PR雛形）を先に探し、置き換えずに再利用する。導入のためだけに大きなコード移動や技術変更をしない。

## 2. 適用範囲と資材を選ぶ

- `SF-01`〜`SF-10` のそれぞれを「適用」「該当なし（理由）」に分ける。満たせない条件は例外の候補とする。
- 採用する資材を選ぶ。使わないスキル・検査・雛形はコピーしない。
- コマンドの正本を一つ選ぶ（`package.json`、`Makefile`、`justfile`、既存の入口スクリプトなど）。

## 3. 資材を適用する

適用先のルートで実行する。コマンド例は bash または zsh を前提とする。採用する版は完全なコミットSHAで固定する。

```sh
FACTORY=<factoryの作業ツリーのパス>
SHA=$(git -C "$FACTORY" rev-parse <採用するコミットまたはタグ>)
```

**スナップショット**（原本のまま保持）は `.factory/<factory内の相対パス>` へ展開する。配布する資材の一覧の正本は、factory の雛形の採用記録（`templates/base/.factory/adoption.yaml`）で `management: snapshot` とした `source` である。採用しない資材は一覧から外す。ただし `factory-configure` は `guides`・`skills/repo-design`・`checks/adoption-record` を参照するため、同スキルを採用する場合はこれらも含める。`decision-review` と `incident-recovery` が参照するのは共通方針だけである。`incident-recovery` は配布・運用を行う適用先で採用する。`git archive` はコミット済みの内容だけを取り出すため、作業ツリーの未コミット変更は混ざらない。

```sh
# すべて採用する場合の例。パスは配列にする（zsh は変数を単語分割しない）
SRC=(docs/policy.md guides skills/repo-design skills/factory-configure skills/decision-review skills/incident-recovery checks/adoption-record)
mkdir -p .factory
git -C "$FACTORY" archive "$SHA" "${SRC[@]}" | tar -x -C .factory
```

**プロジェクト側で編集する資材**は `templates/base/` から取り出して具体化する。

```sh
# 新規リポジトリ：ルートへ直接展開する
git -C "$FACTORY" archive "${SHA}:templates/base" | tar -x -C .

# 既存リポジトリ：同名ファイルを上書きしないよう、一時ディレクトリへ展開して必要な部分だけ取り込む
TEMPLATES=$(mktemp -d)
git -C "$FACTORY" archive "${SHA}:templates/base" | tar -x -C "$TEMPLATES"
```

具体化する内容：

| 配置 | 作業 |
| ---- | ---- |
| `README.md` | 概要と、`AGENTS.md`・`docs/project.md` への入口を置く |
| `AGENTS.md` | 読む順序、作業境界、コマンドの正本、採用したスキルへの相対リンク。採用しなかったスキルの行は削除する |
| `docs/project.md` | プレースホルダーを現行の内容に置き換える。該当しない節は理由を書く |
| コマンドの正本 | 準備・起動・軽い検証・必要な検証の入口を定義する。採用記録の検査は必要な検証に含めない（CIの別のjobで実行する。共通方針 4.2） |
| `.github/workflows/ci.yml` | `<必要な検証の入口コマンド>` を正本の入口に置き換え、必要なランタイムの準備を追加する。`adoption-record` job は残し、`gate` の `needs` から外さない。検証の実装をCI内だけに書かない。既存のworkflow（リリース等）が同じ入口を呼ぶ場合は、導入PRのうちに一度実行して確認する |
| `.github/ISSUE_TEMPLATE/`、`.github/pull_request_template.md` | 既存の雛形があれば、目的・受入条件・影響・検証・判断点を記録できるかを確認して再利用する |

## 4. 採用記録を作る

`.factory/adoption.yaml` を埋める。

- `factory.repository`、`factory.commit`（`$SHA`）、タグがあれば `factory.release`。
- `command_source` に選んだ正本のパス。
- `assets` を実際に配置した資材と一致させる。既存ファイルを再利用した場合は `target` をその場所にする。
- 不採用・置換・特殊な配置は `local_changes` に理由とともに残す。
- 該当する最低条件を満たせない場合は `exceptions` に記録する（共通方針 10.3）。「該当しない」は例外にしない。

## 5. ローカルの配置を確認する

```sh
# スナップショットが採用SHAの原本と一致する（SRC は手順3と同じ）
ORIGINAL=$(mktemp -d)
git -C "$FACTORY" archive "$SHA" "${SRC[@]}" | tar -x -C "$ORIGINAL"
diff -r "$ORIGINAL" .factory -x adoption.yaml

# 採用記録が形式要件を満たす
uv run .factory/checks/adoption-record/check.py
```

加えて次を確認する。

- `AGENTS.md` と `.factory/` 内の相対リンクが、factoryの作業ツリーなしでたどれる（A-02）。
- 新しい作業環境で、リポジトリ内の案内だけから準備・起動・検証を実行できる（A-01）。
- 使うエージェントが方針とスキルを実際に読める。自動認識を仮定せず、読めた方法（自動読込、またはファイルの明示指定）とクライアント・版を `docs/project.md` の「エージェントの読込経路」に記録する。

## 6. GitHub・環境の実設定を適用する

[GitHubでの強制](../skills/factory-configure/references/github-enforcement.md)に従い、保護設定・必要な承認・権限を設定または案内する。設定ファイルを置いただけでは強制済みとしない。変更前の設定と復元方法を残す。

## 7. 通過と阻止を試す

- 正常な変更が、検証と判断条件を満たしてPRから統合される（A-03）。
- 必須検査の失敗・欠落・中断・不適切なskipが通過しない（A-04）。
- 保護対象を変更したPRが、通常変更と区別した判断経路へ進む（A-05）。
- 開発・検証主体が、持たせないと定めた管理・本番権限を使えない（A-06）。必須チェックの成功後も、人間の承認がないPRをエージェントの資格情報でマージできない。

## 8. 報告する

`SF-01`〜`SF-10` を「適用」「例外あり」「該当なし」「未確認」に分けて `docs/project.md` の適用状況へ記録し、証跡（PR、CI結果、設定の確認結果）へリンクする。実際の反映を確認していない設定は「未確認」とする。導入に要した手間と、人間へ返した判断も記録する。
