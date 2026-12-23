from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from publish_knowledge import (
    SUBDIR,
    affected_paths,
    publish,
    request_note,
    shared_notes,
)

import context_map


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
            text = request_note(
                "completed",
                ["app.py", ".env", "absolute/secret.key"],
                context_map.SECRET,
            )
            publish(str(area), {filename: text})

            paths = git(
                "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"
            ).splitlines()
            self.assertCountEqual(
                paths, [f"project/{SUBDIR}/README.md", f"project/{SUBDIR}/{filename}"]
            )
            self.assertEqual(
                git("diff", "--cached", "--name-only").strip(), "source.txt"
            )
            self.assertEqual(git("show", "HEAD:source.txt"), "old")
            (shared,) = list(shared_notes(str(area)))
            self.assertEqual(shared[0], ident)
            self.assertNotIn("secret.key", shared[1])
            self.assertNotIn(".env", shared[1])
            head = git("rev-parse", "HEAD")
            publish(str(area), {filename: text})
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
                    "status": "completed",
                    "prompt": {"text": "Private general question"},
                },
                {
                    "id": "specific",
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
            knowledge = [dict(shared_notes(path)) for path in paths]
            general_id = context_map.key("request", "chat", "general")
            specific_id = context_map.key("request", "chat", "specific")
            self.assertEqual(len({notes[general_id] for notes in knowledge}), 1)
            self.assertIn("local.py", knowledge[0][specific_id])
            self.assertNotIn("other.py", knowledge[0][specific_id])
            self.assertNotIn("ignored.py", knowledge[0][specific_id])
            self.assertIn("other.py", knowledge[1][specific_id])
            self.assertNotIn(specific_id, knowledge[2])
            self.assertFalse(
                any(
                    "Private" in text
                    for records in knowledge
                    for text in records.values()
                )
            )
