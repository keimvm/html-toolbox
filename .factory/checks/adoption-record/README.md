# adoption-record

採用記録 `.factory/adoption.yaml` の形式要件を検査する（`SF-10`、[共通方針](../../docs/policy.md) 5.3・10.3）。

> 状態：factory内の単体テストに加え、html-toolbox の総合検証（Linux・macOS・Windows）で実行している。アプリの検証から分けた別のjobでの実行（雛形の CI）は未検証。

## 実行

適用先リポジトリのルートで実行する。PRのCIでは雛形の `adoption-record` job が実行し、`gate` に含める。アプリの必要な検証の入口からは呼ばない（共通方針 4.2）。導入・更新・診断では、同じコマンドを直接実行する。

```sh
uv run .factory/checks/adoption-record/check.py
```

| 項目 | 内容 |
| ---- | ---- |
| 利用環境 | [uv](https://docs.astral.sh/uv/)。依存（PyYAML）はスクリプト内の宣言から uv が解決する |
| 入力 | `--repo-root`（既定 `.`）、`--record`（既定 `.factory/adoption.yaml`） |
| 権限 | リポジトリ内の読み取りのみ。ネットワークは依存の初回取得だけに使う |
| 出力 | 違反を `NG:` 行で標準出力へ。記録を読めない場合は標準エラーへ |
| 終了コード | `0` 合格、`1` 違反あり、`2` 判定不能（記録がない・解析できない）。`0` 以外を合格にしない |

## 検査する内容

- `schema_version` が `1`。
- `factory.repository` が記載済み、`factory.commit` が完全なコミットSHA。
- `command_source` と各 `assets[].target` がリポジトリ内に実在する。
- `assets[].management` が `snapshot` または `project`。
- `local_changes[]` に `asset`・`change`・`reason` がある。
- `exceptions[]` に `condition`（`SF-01`〜`SF-10`）、`scope`、`reason`、`mitigation`、`decided_by`、`evidence` と、`review_by`（期限）または `review_when`（再検討条件）がある。
- `review_by` が過ぎた例外は違反とする。期限切れを継続許可と解釈しない。

## 検査しない内容

- スナップショットが採用SHAの原本と一致すること。[導入ガイド](../../guides/adopt.md)の `diff` で確認する。
- 例外の内容が妥当であること、判断者が実際に判断したこと。
- GitHub等の外部設定。

例外が記録されている場合は合格しても「例外あり」と出力する。例外の承認は最低条件への適合を意味しない。
