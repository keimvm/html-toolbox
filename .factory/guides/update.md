# 更新ガイド

適用先が採用しているfactoryの版を新しい版へ更新する手順（[共通方針](../docs/policy.md) 10.2）。**旧採用版、新しいfactory版、適用先の現状**の三つを比較する。エージェントは [factory-configure](../skills/factory-configure/SKILL.md) から使う。

> 状態：html-toolbox の更新PR（B-02）で使用した（2026-12-07）。結果は factory の検証記録（`docs/validation.md`。適用先へは配布しない）。

## factory側の準備

1. 変更資材、理由、互換性、必要な移行を `CHANGELOG.md` に記録する。推奨改善と、早期適用が必要な重要修正を分けて書く。
2. 代表リポジトリで変更を試し、結果を `docs/validation.md` に残す。
3. 配布済みのタグを別のコミットへ付け替えない。

## 適用先での更新

適用先のルートで、更新用のブランチを作って実行する。コマンド例は bash または zsh を前提とする。

```sh
FACTORY=<factoryの作業ツリーのパス>
OLD=<.factory/adoption.yaml の factory.commit>
NEW=$(git -C "$FACTORY" rev-parse <新しく採用するコミットまたはタグ>)
```

以下の `<snapshotのsource>` は、採用記録で `management: snapshot` とした資材の `source` を空白区切りで並べたものに置き換える。変数にまとめる場合、zsh は `$SRC` を単語分割しないため、配列（`SRC=(guides skills/repo-design …)` と `"${SRC[@]}"`）を使う。

### 1. 変更内容を確認する

```sh
git -C "$FACTORY" diff "$OLD" "$NEW" -- CHANGELOG.md
git -C "$FACTORY" diff --stat "$OLD" "$NEW"
```

### 2. スナップショットへの直接編集を検出する

```sh
ORIGINAL=$(mktemp -d)
git -C "$FACTORY" archive "$OLD" <snapshotのsource> | tar -x -C "$ORIGINAL"
diff -r "$ORIGINAL" .factory -x adoption.yaml
```

差分がある場合は上書きせずに止める。その変更をfactoryへ取り込むか、プロジェクト固有の場所へ分けるかを判断してから進む。

### 3. スナップショットを置き換える

採用記録で `snapshot` とした `target` を削除し、新しい版を展開する。新しい版で追加・削除された資材はパスの一覧に反映する。

```sh
rm -rf <snapshotのtarget>
git -C "$FACTORY" archive "$NEW" <snapshotのsource> | tar -x -C .factory
```

### 4. プロジェクト側の資材へ差分を取り込む

```sh
git -C "$FACTORY" diff "$OLD" "$NEW" -- templates/base
```

雛形の変更を読み、適用先の個別変更を保ったまま必要な部分を取り込む。雛形で上書きしない。`local_changes` に記録した置換・不採用を尊重する。

### 5. 確認する

- [導入ガイド](adopt.md)の「5. ローカルの配置を確認する」を新しいSHAで実行する。
- 影響する起動・検証、スキルの読込を確認する。
- CI定義や必須チェック名が変わる場合は、保護設定との対応と、通過・阻止を確認し直す。

### 6. 採用記録を同じPRで更新する

`factory.commit`（必要なら `release`）、`assets`、`local_changes`、`exceptions` を更新する。見直し期限の過ぎた例外を継続扱いにしない。

## 失敗した更新を戻す

- リポジトリ内の差分は、更新PRのrevertで資材と採用記録を対応した旧状態へ戻す。
- GitHub等の外部設定を変更した場合は、変更前後の設定と復元方法を更新PRに残し、その手順で戻す。Gitのrevertだけで外部設定が戻ったとは扱わない。
