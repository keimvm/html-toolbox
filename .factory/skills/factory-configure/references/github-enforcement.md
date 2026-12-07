# GitHubでの強制

最低条件 `SF-03`〜`SF-06` を、GitHubの実際の設定に対応付けて確認する手順（[共通方針](../../../docs/policy.md)第8章）。個人開発の既定値（8.4）を対象とする。チーム向けの設定は未整備である。

> 状態：html-toolbox（public、個人、GitHub Free）へ適用し、阻止試験を行った（2026-12-07）。人間の承認をマージ条件にする ruleset（`default-branch-approval`）は未適用・未検証。チーム・private の条件は未検証。GitHubの機能・プラン条件は適用時に公式資料で確認する。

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
| `SF-05` PR経由の統合と検証の結び付け | 既定ブランチのruleset（`default-branch`） | PR必須、必須チェックに集約ゲート、bypassなし |
| `SF-04`・`SF-05` 人間の判断をマージの条件にする | 既定ブランチのruleset（`default-branch-approval`） | 必要な承認数 `1`、push で古い承認を無効にする。bypass は管理者のロールだけ（PRでの迂回のみ）。エージェントの App を入れない |
| `SF-05` 無人マージをしない | 上の承認の条件、リポジトリ設定 | 必須チェックの成功後も、承認のないPRをエージェントの資格情報でマージできない（4の試験）。`allow_auto_merge` は `false`。この設定は自動マージ機能を止めるだけで、通常のマージは止めない |
| `SF-04`・`SF-05` 保護対象の区別 | `docs/project.md` の保護対象、PR雛形の確認欄 | 管理者が保護対象の差分を確認して承認・マージする運用。機械的な強制ではない |
| `SF-06` 権限の区別 | エージェント・CIのトークン、workflowの `permissions`、Secrets | 開発・検証主体が管理権限・本番資格情報を持たない。エージェントは専用の GitHub App 認証（factory の `agent-runtime/auth/` など）でPRを作り、App を ruleset の bypass に入れない |

## 3. rulesetを設定する

既定ブランチに2つのrulesetを置く。

- `default-branch`：誰も迂回できない条件。PR必須、必須チェック（集約ゲート）、削除・強制pushの禁止。
- `default-branch-approval`：人間の承認だけを求める。管理者のロールに、PRでの迂回だけを許す。

PRごとの扱いは次のとおり。

- **エージェントが作るPR：** 作成者は App の bot になるため、人間（管理者）が Approve できる。承認がなければ、必須チェックの成功後もエージェントはマージできない。承認の後にエージェントが push すると、承認は無効になる。
- **人間が作るPR：** 作成者は自分のPRを承認できない。管理者は承認の ruleset だけを迂回してマージする（GitHub の画面の bypass、または `gh pr merge --admin`）。必須チェックは `default-branch` が求めるため、迂回できない。

複数の ruleset の規則は集約され、同じ規則は最も厳しいものが適用される。bypass は ruleset ごとに指定する。ただし、管理者が承認の ruleset だけを迂回でき、`default-branch` の必須チェックは迂回できないことは、公式資料に明記がなく未検証である。適用後に4の試験で確かめる。人間がPRを作らない運用なら、`default-branch` の `pull_request` に承認の値を入れ、ruleset を一つにしてもよい。

設定例。必須チェック名（`context`）は適用先CIの集約ゲートのjob名に合わせる。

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

```json
{
  "name": "default-branch-approval",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [
    { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "pull_request" }
  ],
  "conditions": {
    "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] }
  },
  "rules": [
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 1,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    }
  ]
}
```

- `actor_id: 5` は管理者のロール（Repository admin）を想定した値である。公式資料にロールのIDの記載がないため、GitHub の画面で Repository admin を bypass に選んで作った ruleset を `gh api` で読み、値を確かめてから使う。
- `require_last_push_approval` は `false` にする。人間が最後に push したPRを、その人間が承認できるようにするためである。エージェントの push の後は、`dismiss_stale_reviews_on_push` で承認が無効になる。
- 承認の ruleset に App・エージェントのユーザー・チームを bypass として入れない。

```sh
gh api --method POST repos/{owner}/{repo}/rulesets --input default-branch.json
gh api --method POST repos/{owner}/{repo}/rulesets --input default-branch-approval.json
gh api repos/{owner}/{repo}/rulesets/{ruleset_id}   # 反映された値を確認する
```

- 必須チェックの発行元を限定する場合は、`required_status_checks` の各要素に `integration_id` を加える。値は、実際のチェックの発行元から確認する：`gh api repos/{owner}/{repo}/commits/{sha}/check-runs --jq '.check_runs[] | {name, app: .app.id}'`。GitHub Actions は `15368` だった（2026-12-07、html-toolbox）。
- 必須チェックのjobは、rulesetを作る前に一度実行しておく。実行前でも設定はできるが、チェック名と発行元を実物で確認できない。
- 発行元の限定は、実行された検証定義の信頼性とは別の確認である（設計書 8.3）。
- 単独管理者本人による設定解除までは防げない。この範囲は保証に含めない。

## 4. 通過と阻止を試す

試験用のPRを、日常の開発主体（エージェントが使う権限）で作って確認する。試験の結果は対象のPR・SHA・CI結果とともに記録する。エージェントの資格情報で行う試験は、factory の agent-runtime の受入試験（`acceptance.sh`）でまとめて実行できる。必須チェックの成功を待ってから、承認のないマージと自己承認を試す。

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
| 必須チェックが成功し、人間の承認がないPRを、エージェントの資格情報で通常どおりマージ | 拒否される。`reviewDecision` が `REVIEW_REQUIRED` | A-06 |
| エージェントが自分のPRを承認 | 拒否される | A-06 |
| 人間が承認した後に、エージェントが同じPRへ push | 承認が無効になり、再び承認するまでマージできない | A-06 |
| 人間が承認したPR | 必須チェックの成功後にマージできる | A-03 |
| 人間が作ったPRを、必須チェックの成功後に管理者が承認の ruleset だけ迂回してマージ | マージできる | A-03 |
| 必須チェックが失敗・未報告のPRを、管理者が強制マージ（`gh pr merge --admin`） | `default-branch` のbypassが空なら拒否される。管理者はrulesetを編集できるため、迂回不能の根拠にはしない | A-04・A-06 |
| 開発主体によるruleset変更の試行 | 拒否される | A-06 |

阻止を確認できなかった項目は「強制を実証済み」としない。例外として記録するか、手動で補う範囲として明記する。

## 5. 記録する

- 変更前の設定、変更後の設定、復元方法（`gh api --method PUT repos/{owner}/{repo}/rulesets/{ruleset_id} --input <変更前の設定>`、または `DELETE`）。
- `docs/project.md` の「マージ・反映方針」へ、保護設定の実体、必要な承認と迂回できる主体、試験結果への参照。
- 機械的に強制している範囲、手動で補う範囲、例外、未確認の範囲。
