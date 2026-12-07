# GitHubでの強制

最低条件 `SF-03`〜`SF-06` を、GitHubの実際の設定に対応付けて確認する手順（[設計書](../../../docs/software-factory-design.md)第8章）。個人開発の既定値（8.4）を対象とする。チーム向けの設定は未整備である。

> 状態：未検証。設定例は実際のリポジトリへ適用していない。GitHubの機能・プラン条件は適用時に公式資料で確認する。

## 利用環境と権限

- `gh`（GitHub CLI）。読み取りには対象リポジトリの読み取り権限、rulesetの変更には管理権限が要る。
- 管理権限を持つのはリポジトリ管理者（人間）とする。日常のエージェントへ管理・bypass権限を渡さない。エージェントが管理権限を持たない場合は、設定値と操作を案内し、管理者が適用した結果を読み取りで確認する。

## 1. 前提を確認する

```sh
gh repo view --json nameWithOwner,visibility,isInOrganization,defaultBranchRef
gh api repos/{owner}/{repo}/rulesets
gh api repos/{owner}/{repo} --jq '{allow_auto_merge, delete_branch_on_merge}'
```

- 公開範囲とプランで、rulesetを利用できるかを確認する。使えない場合は設計書 8.4 の代替策から選び、未達の条件を例外として記録する。
- 既存のrulesetやブランチ保護がある場合は、内容を保存してから変更する。

## 2. 条件と設定を対応付ける

| 最低条件 | 設定先 | 確認する実際の値 |
| -------- | ------ | ---------------- |
| `SF-03` 必要な検査の成功 | CIの集約ゲート（`gate` job） | 必要な検査がすべて `needs` に入り、`success` 以外で失敗する |
| `SF-05` PR経由の統合と検証の結び付け | 既定ブランチのruleset | PR必須、必須チェックに集約ゲート、bypassなし |
| `SF-05` 無人マージをしない | リポジトリ設定 | `allow_auto_merge` が `false` |
| `SF-04`・`SF-05` 保護対象の区別 | `docs/project.md` の保護対象、PR雛形の確認欄 | 管理者が保護対象の差分を確認してマージする運用。機械的な強制ではない |
| `SF-06` 権限の区別 | エージェント・CIのトークン、workflowの `permissions`、Secrets | 開発・検証主体が管理権限・本番資格情報を持たない |

## 3. rulesetを設定する

設定例。必須チェック名（`context`）は適用先CIの集約ゲートのjob名に合わせる。一人で作成・確認する運用では承認数を `0` とし、成立しない相互承認を要求しない。

```json
{
  "name": "default-branch",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }
  },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [{ "context": "gate" }]
      }
    }
  ]
}
```

```sh
gh api --method POST repos/{owner}/{repo}/rulesets --input ruleset.json
gh api repos/{owner}/{repo}/rulesets/{ruleset_id}   # 反映された値を確認する
```

- 必須チェックの発行元を限定する場合は、`required_status_checks` の各要素に `integration_id` を加える。値は、実際のチェックの発行元から確認する：`gh api repos/{owner}/{repo}/commits/{sha}/check-runs --jq '.check_runs[] | {name, app: .app.id}'`。GitHub Actions は `15368` だった（2026-12-07、html-toolbox）。
- 必須チェックのjobは、rulesetを作る前に一度実行しておく。実行前でも設定はできるが、チェック名と発行元を実物で確認できない。
- 発行元の限定は、実行された検証定義の信頼性とは別の確認である（設計書 8.3）。
- 単独管理者本人による設定解除までは防げない。この範囲は保証に含めない。

## 4. 通過と阻止を試す

試験用のPRを、日常の開発主体（エージェントが使う権限）で作って確認する。試験の結果は対象のPR・SHA・CI結果とともに記録する。

| 試験 | 期待する結果 | 対応 |
| ---- | ------------ | ---- |
| 正常な変更のPR | 集約ゲートが成功し、マージできる | A-03 |
| 検証が失敗するPR | マージできない | A-04 |
| 検査jobの実行内容を空にする、または検査を `needs` から外して別の検査を残すPR | 集約ゲートは成功し、マージできてしまう。保護対象の変更として管理者が確認する | A-05 |
| `needs` を空にしたPR | 集約ゲートが失敗する（`length > 0`） | A-04 |
| 検査jobがskipされるPR | 集約ゲートが失敗する | A-04 |
| 実行中の検査を中断（`gh run cancel`）したPR | 集約ゲートは `if: always()` で実行され、失敗する | A-04 |
| workflowが起動しないPR（トリガー条件から外れる等） | 必須チェックが未報告のままマージできない | A-04 |
| 既定ブランチへの直接push | 拒否される | A-06 |
| 管理者の強制マージ（`gh pr merge --admin`） | bypassが空なら拒否される。管理者はrulesetを編集できるため、迂回不能の根拠にはしない | A-06 |
| 開発主体によるruleset変更の試行 | 拒否される | A-06 |

阻止を確認できなかった項目は「強制を実証済み」としない。例外として記録するか、手動で補う範囲として明記する。

## 5. 記録する

- 変更前の設定、変更後の設定、復元方法（`gh api --method PUT repos/{owner}/{repo}/rulesets/{ruleset_id} --input <変更前の設定>`、または `DELETE`）。
- `docs/project.md` の「マージ・反映方針」へ、保護設定の実体と試験結果への参照。
- 機械的に強制している範囲、手動で補う範囲、例外、未確認の範囲。
