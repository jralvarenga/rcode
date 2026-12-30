import json
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import context_map
from test_publish_knowledge import init_repository


class ContextMapTest(unittest.TestCase):
    def test_a_change_and_its_pull_request_are_one_feature_without_code_nodes(self):
        with TemporaryDirectory() as temporary:
            base = Path(temporary)
            data = base / "data"
            data.mkdir()
            first, second = base / "first", base / "second"
            for folder in (first, second):
                folder.mkdir()
                (folder / "module.py").write_text("def feature():\n    return 1\n")
            init_repository(second)("commit", "--allow-empty", "-qm", "Initial")
            (first / "skip.py").write_text("def excluded():\n    return 0\n")
            (first / ".rcodeignore").write_text("skip.py\n")
            with closing(sqlite3.connect(data / "rcode.db")) as db, db:
                db.executescript("""
                    CREATE TABLE projects (id TEXT, data TEXT);
                    CREATE TABLE chats (id TEXT, folder TEXT, pull_requests TEXT, updated_at INTEGER DEFAULT 0);
                    CREATE TABLE turns (chat_id TEXT, position INTEGER, data TEXT);
                    CREATE TABLE context_pull_requests (url TEXT, data TEXT);
                """)
                db.execute(
                    "INSERT INTO projects VALUES ('project', ?)",
                    (
                        json.dumps(
                            {"name": "Project", "folders": [str(first), str(second)]}
                        ),
                    ),
                )
                url = "https://github.com/acme/example/pull/8"
                db.execute(
                    "INSERT INTO chats (id, folder, pull_requests) VALUES (?, ?, ?)",
                    (
                        "chat",
                        str(second),
                        json.dumps([{"url": url}]),
                    ),
                )
                db.execute("INSERT INTO chats (id) VALUES ('other')")
                turn = {
                    "id": "turn",
                    "prompt": {"text": "Add export"},
                    "status": "completed",
                    "parts": [{"type": "text", "text": "Added a command."}],
                    "changes": [{"path": "module.py"}],
                    "record": {
                        "kind": "feature",
                        "area": "Exports",
                        "title": "Add export",
                        "summary": "Added a command for read/write exports, e.g. text and/or JSON.",
                    },
                }
                db.execute(
                    "INSERT INTO turns VALUES ('chat', 0, ?)", (json.dumps(turn),)
                )
                turn["prompt"]["text"] = "token = short-private-value"
                turn.pop("record")
                db.execute(
                    "INSERT INTO turns VALUES ('other', 0, ?)", (json.dumps(turn),)
                )
                db.execute(
                    "INSERT INTO context_pull_requests VALUES (?, ?)",
                    (
                        url,
                        json.dumps({"title": "Add export", "state": "merged"}),
                    ),
                )
            self.assertEqual(context_map.run(data), 0)
            output = data / "context"
            project, other = json.loads((output / "index.json").read_text())
            self.assertEqual(
                (project["features"], project["changes"], project["pullRequests"]),
                (1, 1, 1),
            )
            self.assertEqual((other["changes"], other["pullRequests"]), (1, 0))
            self.assertEqual(
                other["pendingSummaries"], [{"chatId": "other", "turnId": "turn"}]
            )
            self.assertEqual(project["pendingSummaries"], [])
            graph = json.loads((output / project["id"] / "graph.json").read_text())
            self.assertEqual(
                [(node["kind"], node["label"]) for node in graph["nodes"]],
                [("feature", "Add export")],
            )
            self.assertEqual(
                {node["community_name"] for node in graph["nodes"]}, {"Exports"}
            )
            self.assertNotIn("module.py", json.dumps(graph))
            self.assertEqual(graph["links"], [])
            note = (output / project["id"] / "notes").glob("*.md").__next__().read_text()
            self.assertIn("[\\#8](" + url + ") · merged", note)
            self.assertIn("Added a command", note)
            self.assertNotIn(
                "short-private-value",
                "".join(
                    file.read_text()
                    for file in (output / other["id"] / "notes").glob("*.md")
                ),
            )
            with closing(sqlite3.connect(data / "rcode.db")) as db, db:
                db.execute("DELETE FROM turns WHERE chat_id = 'chat'")
            self.assertEqual(context_map.run(data), 0)
            # Deleting a chat removes its private extracts. A published work
            # record is part of the folder's shared history and still imports.
            remaining = list((output / project["id"] / "notes").glob("*.md"))
            self.assertEqual(len(remaining), 1)
            self.assertTrue(
                any("Added a command" in note.read_text() for note in remaining)
            )

    def test_a_chats_turns_and_repository_pull_requests_are_features(self):
        with TemporaryDirectory() as temporary:
            base = Path(temporary)
            folder = base / "repo"
            folder.mkdir()
            init_repository(folder)("commit", "--allow-empty", "-qm", "Initial")
            started = {"status": "completed", "prompt": {"text": "Private"}}
            described = {
                "kind": "fix",
                "area": "Chat",
                "title": "Fix the composer",
                "summary": "The composer keeps its text after a restart.",
            }
            turns = {
                "first": [
                    {**started, "id": "a", "startedAt": 1, "changes": [{"path": "a.py"}]},
                    {**started, "id": "b", "startedAt": 2, "changes": [{"path": "a.py"}]},
                    {**started, "id": "c", "startedAt": 3, "record": described},
                ],
                "second": [
                    {**started, "id": "d", "startedAt": 4, "changes": [{"path": "a.py"}]}
                ],
            }
            chats = [
                {"id": "first", "folder": str(folder), "pull_requests": "[]"},
                {
                    "id": "second",
                    "folder": str(folder),
                    "pull_requests": "[]",
                    "title": "Tidy the sidebar",
                },
            ]
            shipped = "https://github.com/acme/repo/pull/3"
            result = context_map.write_map(
                base,
                "project",
                {"name": "Project", "folders": (str(folder),)},
                chats,
                turns,
                {shipped: {"title": "Add tabs", "state": "merged"}},
                {str(folder): {"acme/repo"}},
            )

            self.assertEqual((result["features"], result["changes"]), (3, 4))
            graph = json.loads((base / "project" / "graph.json").read_text())
            labels = {node["label"]: node for node in graph["nodes"]}
            self.assertEqual(
                set(labels), {"Fix the composer", "Tidy the sidebar", "Add tabs"}
            )
            self.assertEqual(labels["Fix the composer"]["community_name"], "Chat")
            self.assertEqual(
                [(link["source"], link["target"]) for link in graph["links"]],
                [(labels["Tidy the sidebar"]["id"], labels["Fix the composer"]["id"])],
            )
            note = (
                base / "project" / "notes" / f"{labels['Fix the composer']['id']}.md"
            ).read_text()
            self.assertEqual(note.count("`a.py`"), 1)
            self.assertIn("2 more requests waiting for a summary", note)

            knowledge = folder / ".knowledge"
            self.assertFalse((knowledge / "pull-requests").exists())
            index = (knowledge / "INDEX.md").read_text()
            # Chat titles stay private.
            self.assertNotIn("Tidy the sidebar", index)
            self.assertIn("feature · **Add tabs** · [\\#3](" + shipped, index)
            self.assertIn("fix · **Fix the composer**", index)
            self.assertEqual(index.count("](changes/"), 4)

    def test_a_moved_chat_keeps_its_earlier_turns_where_they_worked(self):
        moves = [
            {"at": 20, "from": "/work/old", "fromWorktree": "/trees/old/a", "to": "/work/new"},
            {"at": 40, "from": "/work/new", "to": None},
        ]
        chat = {"id": "chat", "folder": None, "worktree": None,
                "data": json.dumps({"projectMoves": moves})}
        turns = [{"id": "c", "startedAt": 50}, {"id": "b", "startedAt": 30},
                 {"id": "a", "startedAt": 10}]

        places = {
            (place["folder"], place["worktree"]): [turn["id"] for turn in kept]
            for place, kept in context_map.chat_places(chat, turns)
        }

        self.assertEqual(
            places,
            {(None, None): ["c"], ("/work/new", None): ["b"],
             ("/work/old", "/trees/old/a"): ["a"]},
        )
        # Without moves, or with broken ones, the chat is one place.
        plain = {"id": "chat", "folder": "/work/app", "data": "{"}
        self.assertEqual(context_map.chat_places(plain, turns), [(plain, turns)])

    def test_a_moved_chats_earlier_changes_stay_in_the_project_it_left(self):
        with TemporaryDirectory() as temporary:
            base = Path(temporary)
            data = base / "data"
            data.mkdir()
            old, new = base / "old", base / "new"
            for folder in (old, new):
                folder.mkdir()
            with closing(sqlite3.connect(data / "rcode.db")) as db, db:
                db.executescript("""
                    CREATE TABLE projects (id TEXT, data TEXT);
                    CREATE TABLE chats (id TEXT, folder TEXT, pull_requests TEXT,
                        data TEXT, updated_at INTEGER DEFAULT 0);
                    CREATE TABLE turns (chat_id TEXT, position INTEGER, data TEXT);
                    CREATE TABLE context_pull_requests (url TEXT, data TEXT);
                """)
                for name, folder in (("old", old), ("new", new)):
                    db.execute(
                        "INSERT INTO projects VALUES (?, ?)",
                        (name, json.dumps({"name": name, "folders": [str(folder)]})),
                    )
                moves = [{"at": 20, "from": str(old), "to": str(new)}]
                db.execute(
                    "INSERT INTO chats (id, folder, pull_requests, data) VALUES (?, ?, '[]', ?)",
                    ("chat", str(new), json.dumps({"projectMoves": moves})),
                )
                for position, started in enumerate((10, 30)):
                    turn = {
                        "id": f"turn-{started}",
                        "startedAt": started,
                        "prompt": {"text": "Change"},
                        "status": "completed",
                        "changes": [{"path": f"file-{started}.py"}],
                    }
                    db.execute(
                        "INSERT INTO turns VALUES ('chat', ?, ?)",
                        (position, json.dumps(turn)),
                    )

            self.assertEqual(context_map.run(data), 0)

            maps = json.loads((data / "context" / "index.json").read_text())
            by_name = {entry["name"]: entry for entry in maps}
            self.assertEqual(by_name["old"]["changes"], 1)
            self.assertEqual(by_name["new"]["changes"], 1)
            self.assertEqual(
                [ref["turnId"] for ref in by_name["old"]["pendingSummaries"]],
                ["turn-10"],
            )

    def test_description_keeps_prose_and_checks_filenames_only_in_labels(self):
        record = {
            "kind": "change",
            "title": "Bump Vite to 8.0",
            "area": "Build and/or release",
            "summary": "Bump Vite to 8.0, e.g. for read/write tools and/or previews.",
        }
        self.assertTrue(context_map.valid_description(record))
        self.assertTrue(context_map.valid_description({**record, "summary": "Edit build.ts."}))
        self.assertFalse(context_map.valid_description({**record, "title": "Edit build.ts"}))
        self.assertFalse(context_map.valid_description({**record, "area": "src/lib/build"}))

    def test_only_turns_without_a_record_are_pending(self):
        with TemporaryDirectory() as temporary:
            base = Path(temporary)
            chat = {"id": "chat", "folder": None, "pull_requests": "[]"}
            turn = {"id": "missing", "status": "completed", "prompt": {"text": "Change"}}
            turns = [turn, {**turn, "id": "invalid", "record": {"title": "Invalid"}}]

            result = context_map.write_map(
                base,
                "local",
                {"name": "Local", "folders": []},
                [chat],
                {"chat": turns},
                {},
                {},
            )

            self.assertEqual(
                result["pendingSummaries"], [{"chatId": "chat", "turnId": "missing"}]
            )

    def test_repository_backfill_resumes_and_keeps_cached_results_offline(self):
        def response(number, cursor):
            return type(
                "Reply",
                (),
                {
                    "stdout": json.dumps(
                        {
                            "data": {
                                "repository": {
                                    "pullRequests": {
                                        "nodes": [
                                            {
                                                "url": f"https://github.com/acme/repo/pull/{number}",
                                                "title": "Add export",
                                                "body": "Bearer top-secret",
                                                "updatedAt": f"2026-12-{number:02}T00:00:00Z",
                                                "state": "OPEN",
                                                "isDraft": False,
                                            }
                                        ],
                                        "pageInfo": {
                                            "hasNextPage": cursor is not None,
                                            "endCursor": cursor,
                                        },
                                    }
                                }
                            }
                        }
                    )
                },
            )()

        with TemporaryDirectory() as temporary:
            cache = Path(temporary)
            with (
                patch.object(
                    context_map.subprocess, "run", return_value=response(2, "next")
                ),
                patch.object(context_map.time, "monotonic", side_effect=[0, 2]),
            ):
                records, pending = context_map.sync_repository("acme/repo", cache, 1)
            self.assertTrue(pending)
            self.assertEqual(len(records), 1)
            with (
                patch.object(
                    context_map.subprocess, "run", return_value=response(1, None)
                ) as gh,
                patch.object(context_map.time, "monotonic", return_value=0),
            ):
                records, pending = context_map.sync_repository("acme/repo", cache, 1)
            self.assertFalse(pending)
            self.assertIn("cursor=next", gh.call_args.args[0])
            self.assertEqual(len(records), 2)
            self.assertTrue(all(pr["body"] == "" for pr in records.values()))
            with (
                patch.object(context_map.time, "time", return_value=10**12),
                patch.object(context_map.time, "monotonic", return_value=0),
                patch.object(context_map.subprocess, "run", side_effect=OSError),
            ):
                cached, pending = context_map.sync_repository("acme/repo", cache, 1)
            self.assertEqual(cached, records)
            self.assertFalse(pending)
