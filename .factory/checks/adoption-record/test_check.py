# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml>=6"]
# ///
"""check.py の単体テスト。実行: uv run test_check.py"""

import copy
import io
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import check  # noqa: E402

TODAY = date(2026, 12, 7)

RECORD = {
    "schema_version": 1,
    "factory": {
        "repository": "https://example.invalid/factory",
        "commit": "0123456789abcdef0123456789abcdef01234567",
        "release": None,
    },
    "command_source": "Makefile",
    "assets": [
        {
            "source": "docs/software-factory-design.md",
            "target": ".factory/docs/software-factory-design.md",
            "management": "snapshot",
        },
        {
            "source": "templates/base/docs/project.md",
            "target": "docs/project.md",
            "management": "project",
        },
    ],
    "local_changes": [],
    "exceptions": [],
}

EXCEPTION = {
    "condition": "SF-05",
    "scope": "privateリポジトリでrulesetを使えない",
    "reason": "利用プランの制約",
    "mitigation": "自動マージを無効にし、管理者が結果を確認してマージする",
    "decided_by": "プロジェクト責任者",
    "evidence": "docs/project.md",
    "review_by": "2027-03-31",
}


class ValidateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for path in ("Makefile", ".factory/docs/software-factory-design.md", "docs/project.md"):
            (self.root / path).parent.mkdir(parents=True, exist_ok=True)
            (self.root / path).touch()
        self.record = copy.deepcopy(RECORD)

    def errors(self):
        return check.validate(self.record, self.root, TODAY)

    def assert_error(self, fragment):
        errors = self.errors()
        self.assertTrue(any(fragment in e for e in errors), errors)

    def test_valid_record_passes(self):
        self.assertEqual(self.errors(), [])

    def test_top_level_must_be_mapping(self):
        self.record = []
        self.assertEqual(len(self.errors()), 1)

    def test_placeholder_commit_fails(self):
        self.record["factory"]["commit"] = "<採用する完全なコミットSHA>"
        self.assert_error("factory.commit")

    def test_short_sha_fails(self):
        self.record["factory"]["commit"] = "0123456"
        self.assert_error("factory.commit")

    def test_placeholder_command_source_fails(self):
        self.record["command_source"] = "<選択したタスク定義のパス>"
        self.assert_error("command_source")

    def test_missing_command_source_file_fails(self):
        self.record["command_source"] = "justfile"
        self.assert_error("command_source")

    def test_missing_target_fails(self):
        self.record["assets"][0]["target"] = ".factory/docs/missing.md"
        self.assert_error("assets[0].target")

    def test_target_outside_repository_fails(self):
        self.record["assets"][0]["target"] = "../outside.md"
        self.assert_error("assets[0].target")

    def test_duplicate_target_fails(self):
        self.record["assets"][1]["target"] = self.record["assets"][0]["target"]
        self.assert_error("重複")

    def test_unknown_management_fails(self):
        self.record["assets"][0]["management"] = "copy"
        self.assert_error("assets[0].management")

    def test_empty_assets_fails(self):
        self.record["assets"] = []
        self.assert_error("assets")

    def test_local_change_requires_reason(self):
        self.record["local_changes"] = [{"asset": "AGENTS.md", "change": "不採用"}]
        self.assert_error("local_changes[0].reason")

    def test_exception_with_future_review_passes(self):
        self.record["exceptions"] = [dict(EXCEPTION)]
        self.assertEqual(self.errors(), [])

    def test_exception_with_review_condition_passes(self):
        exception = dict(EXCEPTION, review_when="利用プランを変更した時")
        del exception["review_by"]
        self.record["exceptions"] = [exception]
        self.assertEqual(self.errors(), [])

    def test_exception_without_review_fails(self):
        exception = dict(EXCEPTION)
        del exception["review_by"]
        self.record["exceptions"] = [exception]
        self.assert_error("review_by")

    def test_expired_exception_fails(self):
        self.record["exceptions"] = [dict(EXCEPTION, review_by=date(2026, 12, 6))]
        self.assert_error("見直し期限切れ")

    def test_exception_requires_known_condition(self):
        self.record["exceptions"] = [dict(EXCEPTION, condition="SF-11")]
        self.assert_error("exceptions[0].condition")

    def test_exception_requires_mitigation(self):
        self.record["exceptions"] = [dict(EXCEPTION, mitigation="")]
        self.assert_error("exceptions[0].mitigation")


class MainTest(unittest.TestCase):
    def test_missing_record_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(check.main(["--repo-root", tmp]), 2)

    def test_unparsable_record_is_not_a_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            record = Path(tmp) / ".factory" / "adoption.yaml"
            record.parent.mkdir()
            record.write_text("assets: [", encoding="utf-8")
            self.assertEqual(check.main(["--repo-root", tmp]), 2)

    def test_output_does_not_depend_on_console_encoding(self):
        # Windows の既定の出力（cp1252）でも、判定結果を書けずに失敗しない。
        buffer = io.BytesIO()
        original = sys.stdout
        sys.stdout = io.TextIOWrapper(buffer, encoding="cp1252")
        try:
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / "Makefile").touch()
                (root / ".factory" / "docs").mkdir(parents=True)
                (root / ".factory" / "docs" / "software-factory-design.md").touch()
                (root / "docs").mkdir()
                (root / "docs" / "project.md").touch()
                (root / ".factory" / "adoption.yaml").write_text(
                    check.yaml.safe_dump(RECORD), encoding="utf-8"
                )
                self.assertEqual(check.main(["--repo-root", tmp]), 0)
            sys.stdout.flush()
            output = buffer.getvalue().decode("utf-8")
        finally:
            sys.stdout = original
        self.assertIn("OK:", output)


if __name__ == "__main__":
    unittest.main()
