import json
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import context_map
from publish_knowledge import (
    LEGACY_SUBDIR,
    MARKER,
    SUBDIR,
    affected_paths,
    publish,
    shared_records,
)


def init_repository(root, branch="main"):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), *args], text=True)

    git("init", "-q", "-b", branch)
    git("config", "init.defaultBranch", branch)
    git("config", "user.email", "test@example.com")
    git("config", "user.name", "Test")
    git("config", "commit.gpgsign", "false")
    return git


class KnowledgePublicationTest(unittest.TestCase):
    def test_publishes_only_on_the_remote_default_branch(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = init_repository(root, "trunk")
            git("commit", "--allow-empty", "-qm", "Initial")
            git("update-ref", "refs/remotes/origin/trunk", "HEAD")
            git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk")
            git("config", "init.defaultBranch", "feature")
            git("checkout", "-qb", "feature")
            head = git("rev-parse", "HEAD")
            notes = {"INDEX.md": MARKER + "# Project knowledge\n"}

            publish(str(root), notes)

            self.assertFalse((root / ".knowledge").exists())
            self.assertEqual(git("rev-parse", "HEAD"), head)

            git("checkout", "-q", "trunk")
            publish(str(root), notes)
            self.assertEqual(git("show", f"HEAD:{SUBDIR}/INDEX.md"), notes["INDEX.md"])
            self.assertNotEqual(git("rev-parse", "HEAD"), head)

    def test_moves_records_out_of_the_old_rcode_folder(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = init_repository(root)
            legacy = root / LEGACY_SUBDIR
            (legacy / "changes").mkdir(parents=True)
            name = "changes/2026-01-01-fix-" + "c" * 16 + ".md"
            record = {"id": "c" * 64, "title": "Fix"}
            header = "\n".join(f"{k}: {json.dumps(v)}" for k, v in record.items())
            (legacy / name).write_text(f"---\n{header}\n---\n{MARKER}# Fix\n")
            (legacy / "INDEX.md").write_text(MARKER + "# Old\n")
            (legacy / "notes.md").write_text("Handwritten note")
            unread = "changes/2026-01-01-new-format-" + "d" * 16 + ".md"
            (legacy / unread).write_text(f"---\nfuture: 1\n---\n{MARKER}# New\n")
            git("add", ".")
            git("commit", "-qm", "Old knowledge")

            self.assertEqual([n for n, _ in shared_records(str(root))], [name])
            text = MARKER + "# Project knowledge\n"
            moved = (legacy / name).read_text()
            publish(str(root), {"INDEX.md": text, name: moved})

            self.assertEqual((root / SUBDIR / "INDEX.md").read_text(), text)
            self.assertEqual((root / SUBDIR / name).read_text(), moved)
            self.assertFalse((legacy / "INDEX.md").exists())
            self.assertFalse((legacy / name).exists())
            # Kept: written by hand, or a record this version can't read.
            self.assertTrue((legacy / "notes.md").exists())
            self.assertTrue((legacy / unread).exists())
            tracked = git("ls-files").split()
            self.assertCountEqual(
                tracked,
                [
                    f"{SUBDIR}/INDEX.md",
                    f"{SUBDIR}/{name}",
                    f"{LEGACY_SUBDIR}/notes.md",
                    f"{LEGACY_SUBDIR}/{unread}",
                ],
            )
            self.assertEqual(git("status", "--porcelain"), "")

    def test_old_pull_request_notes_are_removed_and_hand_written_ones_kept(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = init_repository(root)
            notes = root / SUBDIR / "pull-requests"
            notes.mkdir(parents=True)
            (notes / "1.md").write_text(MARKER + "\n# Old pull request\n")
            (notes / "2.md").write_text("# Written by hand\n")
            git("add", "-A")
            git("commit", "-qm", "Initial")

            publish(str(root), {"INDEX.md": MARKER + "# Project knowledge\n"})

            self.assertFalse((notes / "1.md").exists())
            self.assertTrue((notes / "2.md").exists())
            tracked = git("ls-files", SUBDIR).split()
            self.assertNotIn(f"{SUBDIR}/pull-requests/1.md", tracked)
            self.assertIn(f"{SUBDIR}/pull-requests/2.md", tracked)
            self.assertEqual(git("status", "--porcelain"), "")

    def test_leaves_the_worktree_untouched_during_a_merge(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            git = init_repository(root)
            git("commit", "--allow-empty", "-qm", "Initial")
            head = git("rev-parse", "HEAD")
            git("checkout", "-qb", "feature")
            git("commit", "--allow-empty", "-qm", "Feature")
            git("checkout", "-q", "main")
            git("merge", "--no-ff", "--no-commit", "feature")

            with self.assertRaisesRegex(ValueError, "Git operation"):
                publish(str(root), {"INDEX.md": MARKER})

            self.assertFalse((root / ".knowledge").exists())
            self.assertEqual(git("rev-parse", "HEAD"), head)

    def test_only_the_knowledge_files_are_committed_from_a_project_subfolder(self):
        with TemporaryDirectory() as temporary:
            root = Path(temporary)

            git = init_repository(root)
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

    def test_files_in_a_worktree_belong_to_the_project_folder(self):
        with TemporaryDirectory() as base:
            folder, worktree, other = (
                str(Path(base) / name) for name in ("app", "trees/app/fix", "lib")
            )
            self.assertEqual(
                affected_paths(
                    ["src/a.ts", f"{worktree}/src/b.ts", f"{other}/c.ts"],
                    folder,
                    [folder, other],
                    worktree,
                ),
                {folder: ["src/a.ts", "src/b.ts"], other: ["c.ts"]},
            )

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
                init_repository(folder)("commit", "--allow-empty", "-qm", "Initial")
            (folders[0] / ".rcodeignore").write_text("ignored.py\n")
            paths = [str(folder) for folder in folders]
            tracked = "https://github.com/acme/one/pull/1"
            other = "https://github.com/acme/two/pull/1"
            chat = {
                "id": "chat",
                "folder": paths[0],
                "pull_requests": json.dumps([{"url": tracked}, {"url": other}]),
            }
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
            repositories = {paths[0]: {"acme/one"}, paths[1]: {"acme/two"}, paths[2]: set()}
            project = {"name": "Project", "folders": paths}
            context_map.write_map(
                base, "project", project, [chat], {"chat": turns}, {}, repositories
            )
            knowledge = [
                {record["id"]: record for _, record in shared_records(path)}
                for path in paths
            ]
            general_id = context_map.key("request", "chat", "general")
            specific_id = context_map.key("request", "chat", "specific")
            for records, urls in zip(knowledge, ([tracked], [other], []), strict=True):
                self.assertEqual(records[general_id]["title"], "Choose a release schedule")
                self.assertEqual(records[general_id]["pull_requests"], urls)
            self.assertEqual(knowledge[0][specific_id]["files"], ["local.py"])
            self.assertEqual(knowledge[1][specific_id]["files"], ["other.py"])
            self.assertNotIn(specific_id, knowledge[2])
            index = (folders[0] / SUBDIR / "INDEX.md").read_text()
            self.assertEqual(index.count("## Release"), 1)
            self.assertLess(
                index.index("[Fix report output]"),
                index.index("[Choose a release schedule]"),
            )
            self.assertIn("[\\#1](https://github.com/acme/one/pull/1) · unknown", index)
            self.assertNotIn("acme/two", index)
            self.assertIn("2026-01-02 · fix · [Fix report output](changes/", index)
            self.assertNotIn("local.py", index)

            # Once the chat is gone, the shared records still have each folder's links.
            result = context_map.write_map(
                base, "project", project, [], {}, {}, repositories
            )
            self.assertEqual(result["pullRequests"], 2)
            for path, urls in zip(paths, ([tracked], [other], []), strict=True):
                records = {record["id"]: record for _, record in shared_records(path)}
                self.assertEqual(records[general_id]["pull_requests"], urls)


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
