# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml>=6"]
# ///
"""採用記録（.factory/adoption.yaml）の形式要件を機械的に検査する。

利用環境・入出力・失敗時の扱いは同じディレクトリの README.md を参照。
"""

from __future__ import annotations

import argparse
import re
import sys
from datetime import date, datetime
from pathlib import Path, PurePosixPath

import yaml

SHA = re.compile(r"[0-9a-f]{40}")
CONDITION = re.compile(r"SF-(0[1-9]|10)")
PLACEHOLDER = re.compile(r"<[^>]*>")
MANAGEMENT = ("snapshot", "project")
LOCAL_CHANGE_FIELDS = ("asset", "change", "reason")
EXCEPTION_FIELDS = ("scope", "reason", "mitigation", "decided_by", "evidence")


def _filled(value) -> bool:
    return isinstance(value, str) and value.strip() != ""


def _path_error(value, root: Path) -> str | None:
    if not _filled(value):
        return "空でない文字列が必要"
    if PLACEHOLDER.search(value):
        return f"プレースホルダーが残っている（{value}）"
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts:
        return f"リポジトリ内の相対パスが必要（{value}）"
    if not (root / path).exists():
        return f"パスが存在しない（{value}）"
    return None


def _as_date(value) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value)
        except ValueError:
            return None
    return None


def _check_factory(factory, errors: list[str]) -> None:
    if not isinstance(factory, dict):
        errors.append("factory: マッピングが必要")
        return
    repository = factory.get("repository")
    if not _filled(repository) or PLACEHOLDER.search(repository):
        errors.append("factory.repository: 配布元のURLが必要")
    commit = factory.get("commit")
    if not (isinstance(commit, str) and SHA.fullmatch(commit)):
        errors.append("factory.commit: 完全なコミットSHA（引用符付きの16進40桁）が必要")
    release = factory.get("release")
    if release is not None and not _filled(release):
        errors.append("factory.release: null またはタグ名が必要")


def _check_assets(assets, root: Path, errors: list[str]) -> None:
    if not isinstance(assets, list) or not assets:
        errors.append("assets: 1件以上のリストが必要")
        return
    seen: set[str] = set()
    for index, asset in enumerate(assets):
        where = f"assets[{index}]"
        if not isinstance(asset, dict):
            errors.append(f"{where}: マッピングが必要")
            continue
        if not _filled(asset.get("source")):
            errors.append(f"{where}.source: factory内の相対パスが必要")
        if asset.get("management") not in MANAGEMENT:
            errors.append(f"{where}.management: snapshot または project が必要")
        target = asset.get("target")
        error = _path_error(target, root)
        if error:
            errors.append(f"{where}.target: {error}")
        elif target in seen:
            errors.append(f"{where}.target: 配置先が重複している（{target}）")
        else:
            seen.add(target)


def _check_local_changes(changes, errors: list[str]) -> None:
    if not isinstance(changes, list):
        errors.append("local_changes: リストが必要（なければ []）")
        return
    for index, change in enumerate(changes):
        where = f"local_changes[{index}]"
        if not isinstance(change, dict):
            errors.append(f"{where}: マッピングが必要")
            continue
        for field in LOCAL_CHANGE_FIELDS:
            if not _filled(change.get(field)):
                errors.append(f"{where}.{field}: 記載が必要")


def _check_exceptions(exceptions, today: date, errors: list[str]) -> None:
    if not isinstance(exceptions, list):
        errors.append("exceptions: リストが必要（なければ []）")
        return
    for index, item in enumerate(exceptions):
        where = f"exceptions[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{where}: マッピングが必要")
            continue
        condition = item.get("condition")
        if not (isinstance(condition, str) and CONDITION.fullmatch(condition)):
            errors.append(f"{where}.condition: SF-01〜SF-10 のいずれかが必要")
        for field in EXCEPTION_FIELDS:
            if not _filled(item.get(field)):
                errors.append(f"{where}.{field}: 記載が必要")
        review_by = item.get("review_by")
        if review_by is None:
            if not _filled(item.get("review_when")):
                errors.append(
                    f"{where}: review_by（期限）または review_when（再検討条件）が必要"
                )
            continue
        due = _as_date(review_by)
        if due is None:
            errors.append(f"{where}.review_by: YYYY-MM-DD 形式の日付が必要")
        elif due < today:
            errors.append(f"{where}.review_by: 見直し期限切れ（{due}）")


def validate(record, root: Path, today: date) -> list[str]:
    """違反の一覧を返す。空なら形式要件を満たす。"""
    if not isinstance(record, dict):
        return ["採用記録の最上位はマッピングが必要"]
    errors: list[str] = []
    if record.get("schema_version") != 1:
        errors.append("schema_version: 1 が必要")
    _check_factory(record.get("factory"), errors)
    error = _path_error(record.get("command_source"), root)
    if error:
        errors.append(f"command_source: {error}")
    _check_assets(record.get("assets"), root, errors)
    _check_local_changes(record.get("local_changes"), errors)
    _check_exceptions(record.get("exceptions"), today, errors)
    return errors


def main(argv: list[str] | None = None) -> int:
    # Windows の既定の出力（cp1252 等）では日本語を書けず、合否と無関係に失敗するため UTF-8 にそろえる。
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", default=".", help="適用先リポジトリのルート")
    parser.add_argument(
        "--record",
        default=".factory/adoption.yaml",
        help="採用記録のパス（--repo-root からの相対）",
    )
    args = parser.parse_args(argv)
    root = Path(args.repo_root)
    try:
        record = yaml.safe_load((root / args.record).read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as error:
        print(f"判定不能: 採用記録を読めない: {error}", file=sys.stderr)
        return 2
    errors = validate(record, root, date.today())
    for error in errors:
        print(f"NG: {error}")
    if errors:
        return 1
    print("OK: 採用記録は形式要件を満たす")
    if record["exceptions"]:
        print(f"例外あり: {len(record['exceptions'])}件（完全適合とは表示しない）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
