import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import context_map
from publish_knowledge import (
    MARKER,
    SUBDIR,
    affected_paths,
    publish,
    shared_records,
)


class KnowledgePublicationTest(unittest.TestCase):
    def test_only_the_knowledge_files_are_committed_from_a_project_subfolder(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)

            def git(*args):
                return subprocess.check_output(
                    ["git", "-C", str(root), *args], text=True
                )

            git("init", "-q")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "Test")
            git("config", "commit.gpgsign", "false")
            (root / "source.txt").write_text("old")
            git("add", "source.txt")
            git("commit", "-qm", "Initial")
            (root / "source.txt").write_text("new staged content")
            git("add", "source.txt")
            area = root / "project"
            area.mkdir()
            ident = "a" * 64
            filename = f"request-{ident}.md"
            knowledge = area / SUBDIR
            knowledge.mkdir(parents=True)
            (knowledge / filename).write_text(MARKER + "Old generated note")
            manual = "request-" + "b" * 64 + ".md"
            (knowledge / manual).write_text("Handwritten note")
            git("commit", "-qm", "Old knowledge", "--", "source.txt")
            git("add", f"project/{SUBDIR}/{filename}")
            git("commit", "-qm", "Old record", "--", f"project/{SUBDIR}/{filename}")
            (root / "source.txt").write_text("new staged content again")
            git("add", "source.txt")
            text = MARKER + "# Project knowledge\n"
            publish(str(area), {"INDEX.md": text})

            paths = git(
                "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"
            ).splitlines()
            self.assertCountEqual(
                paths, [f"project/{SUBDIR}/INDEX.md", f"project/{SUBDIR}/{filename}"]
            )
            self.assertEqual(
                git("diff", "--cached", "--name-only").strip(), "source.txt"
            )
            self.assertEqual(git("show", "HEAD:source.txt"), "new staged content")
            self.assertFalse((knowledge / filename).exists())
            self.assertTrue((knowledge / manual).exists())
            head = git("rev-parse", "HEAD")
            publish(str(area), {"INDEX.md": text})
            self.assertEqual(git("rev-parse", "HEAD"), head)

    def test_multi_folder_paths_choose_the_most_specific_affected_folder(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            first, second, third = (str(root / part) for part in ("a", "b", "a/nested"))
            affected = affected_paths(
                ["first.py", "../b/second.py", "nested/third.py", "../../elsewhere.py"],
                first,
                [first, second, third],
            )
            self.assertEqual(
                affected,
                {
                    first: ["first.py"],
                    second: ["second.py"],
                    third: ["third.py"],
                },
            )

    def test_generated_project_map_shares_general_requests_and_routes_specific_work(
        self,
    ):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            base = root / "private" / "context"
            base.mkdir(parents=True)
            folders = [root / name for name in ("one", "two", "three")]
            for folder in folders:
                folder.mkdir()
            (folders[0] / ".rcodeignore").write_text("ignored.py\n")
            paths = [str(folder) for folder in folders]
            chat = {"id": "chat", "folder": paths[0], "pull_requests": "[]"}
            turns = [
                {
                    "id": "general",
                    "startedAt": 1767225600000,
                    "record": {
                        "kind": "decision",
                        "title": "Choose a release schedule",
                        "area": "Release",
                        "summary": "Weekly releases give the team time to verify changes. The first release is next week.",
                    },
                    "status": "completed",
                    "prompt": {"text": "Private general question"},
                },
                {
                    "id": "specific",
                    "startedAt": 1767312000000,
                    "record": {
                        "kind": "fix",
                        "title": "Fix report output",
                        "area": "Release",
                        "summary": "Reports now contain all rows. The previous filter hid recent entries.",
                    },
                    "status": "completed",
                    "prompt": {"text": "Private implementation request"},
                    "changes": [
                        {"path": "local.py"},
                        {"path": "ignored.py"},
                        {"path": "../two/other.py"},
                    ],
                },
            ]
            context_map.write_map(
                base,
                "project",
                {"name": "Project", "folders": paths},
                [chat],
                {"chat": turns},
                {},
                {path: set() for path in paths},
            )
            knowledge = [
                {record["id"]: record for _, record in shared_records(path)}
                for path in paths
            ]
            general_id = context_map.key("request", "chat", "general")
            specific_id = context_map.key("request", "chat", "specific")
            self.assertEqual(knowledge[0][general_id], knowledge[1][general_id])
            self.assertEqual(knowledge[1][general_id], knowledge[2][general_id])
            self.assertEqual(knowledge[0][specific_id]["files"], ["local.py"])
            self.assertEqual(knowledge[1][specific_id]["files"], ["other.py"])
            self.assertNotIn(specific_id, knowledge[2])
            index = (folders[0] / SUBDIR / "INDEX.md").read_text()
            self.assertEqual(index.count("## Release"), 1)
            self.assertLess(
                index.index("Fix report output"),
                index.index("Choose a release schedule"),
            )
            self.assertIn("2026-01-02 · fix · [Fix report output](changes/", index)
            self.assertNotIn("local.py", index)


class SafeFilesTest(unittest.TestCase):
    def test_deep_paths_survive_and_sensitive_ones_do_not(self):
        files = [
            "apps/desktop/src/components/context/knowledge-graph.tsx",
            ".env",
            "config/secret.key",
            "dist/" + "a1b2c3d4" * 5 + ".js",
        ]
        self.assertEqual(
            context_map.safe_files(files, context_map.SECRET),
            ["apps/desktop/src/components/context/knowledge-graph.tsx"],
        )
