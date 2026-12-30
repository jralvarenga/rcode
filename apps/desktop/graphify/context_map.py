"""Build rcode's local context maps from saved work."""

import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from collections import Counter
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from graphify.detect import ignored_predicate
from publish_knowledge import (
    KINDS,
    STATES,
    affected_paths,
    change_body,
    change_note,
    change_path,
    index_note,
    literal,
    publish,
    pull_request_link,
    safe_files,
    shared_records,
)

PR_STATES = {"draft", "open", "closed", "merged"}
PR_URL = re.compile(r"https://github\.com/([\w.-]+/[\w.-]+)/pull/(\d+)", re.ASCII)
SECRET = re.compile(
    r"(?i)-----BEGIN |\bbearer\s+|\b(?:password|passwd|secret|token|credential|api[ _-]?key|"
    r"authorization|private[ _-]?key)\s*[:=]|(?<![\w.])\.env\b|\beyJ[\w-]+\.|"
    r"\b(?:gh[pousr]_|github_pat_|sk-|AKIA|ASIA|xox[baprs]-)\w+|"
    r"[a-z0-9+/=_-]{28,}|://[^\s/]+@"
)
CODE_BLOCK = re.compile(
    r"(?ms)^\s*(?:```|~~~).*?^\s*(?:```|~~~)[^\n]*|^\s*(?:```|~~~).*\Z"
)


def key(*parts):
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def read_json(text, fallback):
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return fallback
    return value if isinstance(value, type(fallback)) else fallback


def summary(text, limit=360):
    """Take a short prose excerpt without fenced code or credential-like text."""
    if not isinstance(text, str) or SECRET.search(text):
        return ""
    prose = " ".join(CODE_BLOCK.sub("", text).split())
    if len(prose) <= limit:
        return prose
    return prose[:limit].rsplit(" ", 1)[0] + "…"


def atomic_text(path, text):
    if path.is_file() and path.read_text(encoding="utf-8") == text:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp.write(text.encode())
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def snapshot(db_path):
    with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        projects = db.execute("SELECT id, data FROM projects ORDER BY id").fetchall()
        chats = db.execute(
            "SELECT * FROM chats ORDER BY updated_at DESC, id"
        ).fetchall()
        turns = db.execute(
            "SELECT t.chat_id, t.data FROM turns t JOIN chats c ON c.id = t.chat_id "
            "ORDER BY t.chat_id, t.position DESC"
        ).fetchall()
        prs = db.execute(
            "SELECT url, data FROM context_pull_requests ORDER BY url"
        ).fetchall()
    return projects, chats, turns, prs


def chat_places(chat, turns):
    """
    Each place a chat worked in, with its turns there. A chat moved to another
    project keeps the turns from before each move with the folder it left.
    """
    current = dict(chat)
    moves = sorted(
        (
            move
            for move in read_json(current.get("data"), {}).get("projectMoves", [])
            if isinstance(move, dict)
            and isinstance(move.get("at"), (int, float))
            and not isinstance(move.get("at"), bool)
        ),
        key=lambda move: move["at"],
    )
    if not moves:
        return [(current, turns)]
    here = (current["folder"], current.get("worktree"))
    places = {here: []}
    for turn in turns:
        started = turn.get("startedAt", 0)
        if not isinstance(started, (int, float)):
            started = 0
        left = next((move for move in moves if started < move["at"]), None)
        place = here
        if left is not None:
            folder, worktree = left.get("from"), left.get("fromWorktree")
            place = (
                folder if isinstance(folder, str) else None,
                worktree if isinstance(worktree, str) else None,
            )
        places.setdefault(place, []).append(turn)
    return [
        ({**current, "folder": folder, "worktree": worktree}, place_turns)
        for (folder, worktree), place_turns in places.items()
    ]


def scopes(projects, chats):
    owners, maps = {}, {}
    for project in projects:
        data = read_json(project["data"], {})
        folders = tuple(
            dict.fromkeys(p for p in data.get("folders", []) if valid_folder(p))
        )
        if not folders:
            continue
        scope = key("project", project["id"])
        maps[scope] = {
            "name": summary(data.get("name")) or "Project",
            "folders": folders,
        }
        owners.update({folder: scope for folder in folders})
    for chat in chats:
        folder = chat["folder"]
        if folder is None and folder not in owners:
            scope = key("unassigned")
            maps[scope] = {"name": "Chats without a folder", "folders": ()}
            owners[folder] = scope
        if valid_folder(folder) and folder not in owners:
            scope = key("folder", folder)
            maps[scope] = {
                "name": summary(Path(folder).name) or "Folder",
                "folders": (folder,),
            }
            owners[folder] = scope
    return maps, owners


def valid_folder(value):
    return isinstance(value, str) and Path(value).is_absolute()


def link_key(url):
    match = PR_URL.fullmatch(url) if isinstance(url, str) else None
    return match[0].lower() if match else None


def github_repositories(folder):
    """Use local Git configuration only, including any remotes besides origin."""
    try:
        result = subprocess.run(
            ["git", "config", "--local", "--get-regexp", r"^remote\..*\.url$"],
            cwd=folder,
            capture_output=True,
            text=True,
            timeout=4,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return set()
    repositories = set()
    for line in result.stdout.splitlines():
        remote = line.partition(" ")[2]
        match = re.fullmatch(
            r"(?:(?:https?|ssh)://(?:[^/\s]+@)?github\.com(?::\d+)?/|"
            r"(?:[^@\s]+@)?github\.com:)([\w.-]+/[\w.-]+?)(?:\.git)?/?",
            remote,
            re.IGNORECASE | re.ASCII,
        )
        if match:
            repositories.add(match[1].lower())
    return repositories


PR_QUERY = """
query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 50, after: $cursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { url title body state isDraft updatedAt }
      pageInfo { endCursor hasNextPage }
    }
  }
}
"""


def sync_repository(repository, cache, deadline):
    """Resume an initial repository backfill and then check for recent changes."""
    path = cache / (key(repository) + ".json")
    saved = read_json(path.read_text(encoding="utf-8"), {}) if path.is_file() else {}
    records = saved.get("records", {})
    if saved.get("checked", 0) > time.time() - 300:
        return records, False
    cursor = saved.get("cursor")
    watermark = saved.get("watermark")
    newest = saved.get("newest")
    owner, name = repository.split("/")
    while time.monotonic() < deadline:
        args = [
            "gh",
            "api",
            "--hostname",
            "github.com",
            "graphql",
            "-f",
            "query=" + PR_QUERY,
            "-f",
            "owner=" + owner,
            "-f",
            "name=" + name,
        ]
        if cursor:
            args.extend(["-f", "cursor=" + cursor])
        try:
            reply = subprocess.run(
                args, capture_output=True, text=True, check=True, timeout=12
            )
            page = json.loads(reply.stdout)["data"]["repository"]["pullRequests"]
        except (OSError, subprocess.SubprocessError, KeyError, TypeError, ValueError):
            # Keep previously indexed PRs when offline, unauthorized, or rate-limited.
            return records, False
        already_current = False
        for pr in page["nodes"]:
            if not pr or not (url := link_key(pr.get("url"))):
                continue
            updated = pr["updatedAt"]
            newest = max(newest or updated, updated)
            if watermark and updated < watermark:
                already_current = True
                break
            records[url] = {
                "title": summary(pr["title"], 220),
                "body": summary(pr["body"], 640),
                "state": "draft" if pr["isDraft"] else pr["state"].lower(),
                "updatedAt": updated,
            }
        next_cursor = page["pageInfo"]["endCursor"]
        if (
            already_current
            or not page["pageInfo"]["hasNextPage"]
            or next_cursor == cursor
        ):
            next_cursor = None
        cursor = next_cursor
        if cursor:
            saved = {
                "records": records,
                "cursor": cursor,
                "watermark": watermark,
                "newest": newest,
            }
        else:
            saved = {"records": records, "watermark": newest, "checked": time.time()}
        atomic_text(path, json.dumps(saved))
        if not cursor:
            return records, False
    return records, True


def rcode_ignores(root):
    ignore = root / ".rcodeignore"
    if ignore.is_file() and not ignore.is_symlink() and ignore.stat().st_size < 65536:
        return ignore.read_text(encoding="utf-8", errors="replace").splitlines()
    return []


# Keep in sync with filename in src/models/change-record.ts.
FILE_LABEL = re.compile(
    r"\b[\w-]+\.(?:[cm]?[jt]sx?|rs|py|json|md|css|s[ac]ss|html|toml|ya?ml|lock|"
    r"sh|go|swift|kt|java|rb|php|sql|db)\b|[\w.-]+/[\w.-]+/[\w.-]+",
    re.IGNORECASE | re.ASCII,
)
PR_FILE = re.compile(
    r"\b[\w-]+(?:\.[\w-]+)*\.[a-z0-9]{1,8}\b|(?:[^\s/]+/)+[^\s/]+", re.IGNORECASE
)


def valid_description(record):
    return (
        isinstance(record, dict)
        and isinstance(record.get("kind"), str)
        and record["kind"] in KINDS
        and all(
            isinstance(value := record.get(field), str)
            and 0 < len(value.strip()) <= limit
            and not re.search(r"[\r\n<>`]", value)
            and not SECRET.search(value)
            and (field == "summary" or not FILE_LABEL.search(value))
            for field, limit in (("title", 80), ("area", 60), ("summary", 800))
        )
    )


def request_record(turn):
    prompt = turn.get("prompt")
    if not isinstance(prompt, dict) or prompt.get("watch"):
        return None
    status = turn.get("status")
    if status not in {"completed", "interrupted", "running"}:
        return None
    changes = turn.get("changes")
    if changes is None:
        changes = [
            diff
            for part in turn.get("parts", [])
            if part.get("type") == "tool"
            and part.get("tool", {}).get("status") == "done"
            for diff in part["tool"].get("diffs", [])
        ]
    paths = sorted(
        {
            change["path"]
            for change in changes
            if isinstance(change.get("path"), str) and "\x00" not in change["path"]
        }
    )
    started = turn.get("startedAt", 0)
    if not isinstance(started, (int, float)) or not 0 <= started < 253402300800000:
        started = 0
    record = turn.get("record")
    if isinstance(record, dict) and record.get("skip") is True:
        return None
    description = (
        {field: record[field].strip() for field in ("kind", "title", "area", "summary")}
        if valid_description(record)
        else {
            "kind": "change",
            "title": "Project change",
            "area": "General",
            "summary": "",
        }
    )
    return {
        **description,
        "date": datetime.fromtimestamp(started / 1000, UTC).date().isoformat(),
        "started": started,
        "status": "undone"
        if turn.get("isUndone")
        else ("interrupted" if status == "running" else status),
        "paths": paths,
    }


def imported_record(record):
    # Treat pulled Markdown as untrusted and reconstruct its safe fields.
    description = record if valid_description(record) else None
    if not description and record.get("title") == "Project change":
        description = {
            "kind": "change",
            "area": "General",
            "title": "Project change",
            "summary": "",
        }
    date = record.get("date")
    if (
        not description
        or not isinstance(date, str)
        or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date)
        or not isinstance(record.get("status"), str)
        or record["status"] not in STATES
    ):
        return None
    urls = record.get("pull_requests", [])
    files = record.get("files", [])
    return {
        **{field: description[field] for field in ("kind", "area", "title", "summary")},
        "status": record["status"],
        "id": record["id"],
        "date": date,
        "feature": feature
        if isinstance(feature := record.get("feature"), str)
        and re.fullmatch(r"[a-f0-9]{16}", feature)
        else None,
        "pull_requests": sorted({url for item in urls if (url := link_key(item))})
        if isinstance(urls, list)
        else [],
        "files": safe_files(files, SECRET) if isinstance(files, list) else [],
    }


def write_map(base, scope, source, chats, turns, pull_requests, repositories_by_folder):
    output = base / scope
    output.mkdir(exist_ok=True)
    (output / "notes").mkdir(exist_ok=True)
    folders = source["folders"]
    repositories = set().union(*(repositories_by_folder[folder] for folder in folders))

    records, pending, live, active = {}, [], {}, set()
    chat_titles = {
        chat["id"]: title
        for chat in chats
        if "title" in chat.keys()
        and (title := PR_FILE.sub("", summary(chat["title"], 80)).strip())
    }
    local = {folder: {} for folder in folders}
    obsolete = {folder: set() for folder in folders}
    for chat in chats:
        urls = sorted(
            {
                url
                for item in read_json(chat["pull_requests"], [])
                if isinstance(item, dict)
                and not item.get("isHidden")
                and (url := link_key(item.get("url")))
            }
        )
        for turn in turns.get(chat["id"], []):
            turn_id = turn.get("id")
            if not isinstance(turn_id, str):
                continue
            ident = key("request", chat["id"], turn_id)
            active.add(ident)
            record = request_record(turn)
            if not record:
                continue
            if turn.get("record") is None:
                pending.append(
                    (record["started"], {"chatId": chat["id"], "turnId": turn_id})
                )
            if turn.get("status") == "running":
                continue
            record.update(
                id=ident, pull_requests=urls, feature=key("feature", chat["id"])[:16]
            )
            records[ident] = record
            live[ident] = (
                chat["id"],
                affected_paths(
                    record["paths"],
                    chat["folder"],
                    folders,
                    dict(chat).get("worktree"),
                ),
            )
            if not record["paths"]:
                live[ident] = (chat["id"], {folder: [] for folder in folders})

    knowledge_errors = []
    for folder in folders:
        try:
            for filename, raw in shared_records(folder):
                ident = raw["id"]
                if ident in active:
                    if (
                        ident not in records
                        or filename != change_path(records[ident])
                        or folder not in live[ident][1]
                    ):
                        obsolete[folder].add(filename)
                    continue
                if record := imported_record(raw):
                    local[folder][filename] = record
                    shared = records.setdefault(ident, {**record, "paths": []})
                    shared["pull_requests"] = sorted(
                        set(shared["pull_requests"]) | set(record["pull_requests"])
                    )
                    shared["paths"].extend(
                        str(Path(folder) / file) for file in record["files"]
                    )
        except (OSError, ValueError):
            knowledge_errors.append(
                f"{Path(folder).name}: Could not read shared change records."
            )

        root = Path(folder).resolve()
        ignored = ignored_predicate(
            root, extra_excludes=rcode_ignores(root) + [".knowledge"]
        )
        for ident, (_, affected) in live.items():
            if folder not in affected:
                continue
            record = records[ident]
            files = safe_files(
                [path for path in affected[folder] if not ignored(root / path)], SECRET
            )
            local[folder][change_path(record)] = {**record, "files": files}

    # Each record's own paths: absolute ones to relate features, and the
    # relative ones a note shows.
    record_paths, record_files = {}, {}
    for record in records.values():
        ident = record["id"]
        if ident in live:
            _, affected = live[ident]
            paths = {
                str(Path(folder) / path)
                for folder, files in affected.items()
                for path in files
            }
            if not folders:
                paths = set(record["paths"])
            if len(folders) == 1:
                files = local[folders[0]].get(change_path(record), {}).get("files", [])
            else:
                files = safe_files(
                    [path for listed in affected.values() for path in listed], SECRET
                )
        else:
            paths, files = set(record["paths"]), record["files"]
        record_paths[ident], record_files[ident] = paths, files

    # A feature is the work of one chat together with its pull requests. Two
    # chats on the same pull request are one feature.
    linked = {url for record in records.values() for url in record["pull_requests"]}
    pr_info = {}
    for url in sorted(linked | set(pull_requests)):
        repository, number = PR_URL.fullmatch(url).groups()
        if repository not in repositories and url not in linked:
            continue
        pr = pull_requests.get(url, {})
        title = PR_FILE.sub("", summary(pr.get("title"), 80)).strip()
        state = pr.get("state")
        updated = pr.get("updatedAt")
        pr_info[url] = {
            "repository": repository,
            "number": int(number),
            "title": title,
            "state": state if state in PR_STATES else "unknown",
            "date": updated[:10]
            if isinstance(updated, str) and re.match(r"\d{4}-\d{2}-\d{2}", updated)
            else "",
            "body": summary(pr.get("body")),
        }

    parent = {}

    def find(item):
        parent.setdefault(item, item)
        while parent[item] != item:
            parent[item] = parent[parent[item]]
            item = parent[item]
        return item

    def join(first, second):
        parent[find(first)] = find(second)

    for record in records.values():
        find(record["id"])
        if record.get("feature"):
            join(record["id"], ("feature", record["feature"]))
        for url in record["pull_requests"]:
            join(record["id"], ("pr", url))
    for url in pr_info:
        find(("pr", url))
    groups = {}
    for item in list(parent):
        group = groups.setdefault(find(item), {"records": [], "prs": [], "seeds": []})
        if isinstance(item, str):
            group["records"].append(records[item])
        elif item[0] == "pr" and item[1] in pr_info:
            group["prs"].append(item[1])
        elif item[0] == "feature":
            group["seeds"].append(item[1])

    def order(record):
        return (record["date"], record.get("started", 0), record["id"])

    features, feature_of = [], {}
    for group in groups.values():
        members = sorted(group["records"], key=order)
        if not members and not group["prs"]:
            continue
        prs = sorted(
            group["prs"],
            key=lambda url: (
                -sum(url in record["pull_requests"] for record in members),
                pr_info[url]["number"],
                url,
            ),
        )
        described = [record for record in members if record["summary"]]
        named = [url for url in prs if pr_info[url]["title"]]
        if named:
            title = pr_info[named[0]]["title"]
        elif described:
            title = described[0]["title"]
        elif prs:
            title = f"Pull request #{pr_info[prs[0]]['number']}"
        else:
            title = "Project change"
        # Chat titles are private, so only the local map may use them.
        label = title
        if title == "Project change":
            for record in members:
                if chat_title := chat_titles.get(live.get(record["id"], ("",))[0]):
                    label = chat_title
                    break
        kinds = Counter(record["kind"] for record in described)
        if kinds:
            kind = kinds.most_common(1)[0][0]
        elif title.lower().startswith("fix"):
            kind = "fix"
        else:
            kind = "feature" if prs else "change"
        areas_used = Counter(record["area"] for record in described)
        description = (
            described[0]["summary"]
            if described
            else next((pr_info[url]["body"] for url in prs if pr_info[url]["body"]), "")
        )
        seed = min(group["seeds"]) if group["seeds"] else None
        ident = key("feature", prs[0] if prs else seed or members[0]["id"])
        dates = [record["date"] for record in members] + [
            pr_info[url]["date"] for url in prs if pr_info[url]["date"]
        ]
        feature = {
            "id": ident,
            "title": title,
            "label": label,
            "kind": kind,
            "area": areas_used.most_common(1)[0][0] if areas_used else "General",
            "summary": description,
            "status": pr_info[prs[0]]["state"]
            if prs
            else (members[-1]["status"] if members else "unknown"),
            "date": max(dates) if dates else "",
            "first": min(dates) if dates else "",
            "records": members,
            "prs": prs,
        }
        features.append(feature)
        for record in members:
            feature_of[record["id"]] = feature

    notes, nodes, edges = {}, [], []
    areas = {}

    def feature_note(feature, files):
        lines = [f"# {literal(feature['label'])}"]
        if feature["summary"]:
            lines.extend(["", literal(feature["summary"])])
        lines.extend(["", f"**Status** {feature['status']}"])
        if feature["prs"]:
            lines.extend(["", "## Pull requests", ""])
            lines.extend(
                f"- {pull_request_link(url, pr_info[url], feature['label'])}"
                for url in feature["prs"]
            )
        described = [record for record in feature["records"] if record["summary"]]
        waiting = len(feature["records"]) - len(described)
        if feature["records"]:
            lines.extend(["", "## Changes", ""])
            for record in reversed(described):
                lines.append(
                    f"- {record['date']} · {record['kind']} · "
                    f"**{literal(record['title'])}** {literal(record['summary'])}"
                )
            if waiting:
                lines.append(
                    f"- {waiting} more request{'s' if waiting > 1 else ''} "
                    "waiting for a summary"
                )
        if files:
            lines.extend(["", "## Files", "", *(f"- `{path}`" for path in files[:60])])
            if len(files) > 60:
                lines.append(f"- and {len(files) - 60} more")
        return "\n".join(lines) + "\n"

    # Features touching the same files are related; link each to the latest
    # three earlier ones.
    recent_files = {}
    features.sort(key=lambda feature: (feature["first"], feature["date"], feature["id"]))
    for position, feature in enumerate(features):
        paths = set().union(
            set(), *(record_paths[record["id"]] for record in feature["records"])
        )
        files = sorted(
            set().union(
                set(), *(record_files[record["id"]] for record in feature["records"])
            )
        )
        earlier = {recent_files[path] for path in paths if path in recent_files}
        for _, other in sorted(earlier, reverse=True)[:3]:
            edges.append(
                {"source": feature["id"], "target": other, "relation": "shared_files"}
            )
        for path in paths:
            recent_files[path] = (position, feature["id"])
        community = areas.setdefault(
            feature["area"], int(key("area", feature["area"])[:12], 16)
        )
        nodes.append(
            {
                "id": feature["id"],
                "label": feature["label"],
                "kind": feature["kind"],
                "community": community,
                "community_name": feature["area"],
                "summary": feature["summary"],
            }
        )
        notes[f"notes/{feature['id']}.md"] = feature_note(feature, files)

    live_ids = {ident[:16] for ident in active}
    for folder in folders:
        folder_records = local[folder]
        tracked = {
            url
            for url, pr in pr_info.items()
            if pr["repository"] in repositories_by_folder[folder]
        }
        publication, entries = {}, {}
        for filename, record in folder_records.items():
            urls = [url for url in record["pull_requests"] if url in tracked]
            publication[filename] = change_note(
                {**record, "pull_requests": urls},
                record["files"],
                [(url, pr_info[url]) for url in urls],
            )
            feature = feature_of.get(record["id"])
            if feature is None:
                continue
            entry = entries.setdefault(feature["id"], {**feature, "records": []})
            entry["records"].append((filename, record))
        for feature in features:
            urls = [url for url in feature["prs"] if url in tracked]
            if urls and feature["id"] not in entries:
                entries[feature["id"]] = {**feature, "records": []}
            if feature["id"] in entries:
                entries[feature["id"]]["prs"] = [(url, pr_info[url]) for url in urls]
        publication["INDEX.md"] = index_note(list(entries.values()))
        try:
            publish(folder, publication, obsolete[folder], live_ids)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            message = (
                str(error)
                if isinstance(error, ValueError)
                else "Could not publish knowledge files."
            )
            knowledge_errors.append(f"{Path(folder).name}: {message}")

    revision = 0
    for path, text in notes.items():
        note_path = output / path
        atomic_text(note_path, text)
        revision = max(revision, note_path.stat().st_mtime_ns)
    graph_path = output / "graph.json"
    atomic_text(graph_path, json.dumps({"nodes": nodes, "links": edges}))
    revision = max(revision, graph_path.stat().st_mtime_ns)
    header = [
        f"# {literal(source['name'])}",
        "",
        "Read `.knowledge/INDEX.md` in your project folder before exploring history.",
        "Open only the change records relevant to your task.",
        "",
        "The [full feature history](HISTORY.md) covers all folders in this map.",
    ]
    history = [*header[:1], ""]
    rows = [
        f"- [{literal(feature['label'])}](notes/{feature['id']}.md)"
        for feature in sorted(
            features, key=lambda item: (item["date"], item["id"]), reverse=True
        )
    ]
    atomic_text(output / "HISTORY.md", "\n".join(history + rows) + "\n")
    atomic_text(output / "CONTEXT.md", "\n".join(header + ["", *rows[:12]]) + "\n")
    for old in (output / "notes").glob("*.md"):
        if (
            re.fullmatch(r"[a-f0-9]{64}\.md", old.name)
            and f"notes/{old.name}" not in notes
        ):
            old.unlink()
    return {
        "id": scope,
        **source,
        "features": len(features),
        "changes": len(records),
        "pullRequests": len(pr_info),
        "areas": sorted(
            {record["area"] for record in records.values() if record["summary"]}
        ),
        "pendingSummaries": [
            ref for _, ref in sorted(pending, key=lambda item: item[0])
        ],
        "graphRevision": revision // 1_000_000,
        "knowledgeErrors": knowledge_errors,
    }


def run(app_data):
    os.umask(0o077)
    base = app_data / "context"
    base.mkdir(mode=0o700, exist_ok=True)
    projects, chats, turns, prs = snapshot(app_data / "rcode.db")
    chat_turns = {}
    for row in turns:
        chat_turns.setdefault(row["chat_id"], []).append(read_json(row["data"], {}))
    placed = [
        place
        for chat in chats
        for place in chat_places(chat, chat_turns.get(chat["id"], []))
    ]
    maps, owners = scopes(projects, [chat for chat, _ in placed])
    scoped_chats = {scope: [] for scope in maps}
    scoped_turns = {scope: {} for scope in maps}
    for chat, place_turns in placed:
        if not (scope := owners.get(chat["folder"])):
            continue
        # A chat that came back to a project it left is one chat there.
        if chat["id"] in scoped_turns[scope]:
            scoped_turns[scope][chat["id"]].extend(place_turns)
            continue
        scoped_chats[scope].append(chat)
        scoped_turns[scope][chat["id"]] = place_turns
    pull_requests = {
        url: read_json(row["data"], {}) for row in prs if (url := link_key(row["url"]))
    }
    repositories_by_folder = {
        folder: github_repositories(folder) for folder in owners if folder
    }
    repositories = sorted(set().union(*repositories_by_folder.values()))
    cache = base / "pull-requests"
    cache.mkdir(exist_ok=True)
    pending = False
    for repository in repositories:
        records, more = sync_repository(repository, cache, time.monotonic() + 5)
        pending |= more
        for url, pr in records.items():
            observed = pull_requests.get(url)
            if not observed or pr["updatedAt"] >= observed.get("updatedAt", ""):
                pull_requests[url] = pr
    current_repositories = {key(repo) for repo in repositories}
    for path in cache.glob("*.json"):
        if (
            re.fullmatch(r"[a-f0-9]{64}\.json", path.name)
            and path.stem not in current_repositories
        ):
            path.unlink()
    manifest, errors = [], 0
    for scope, source in maps.items():
        try:
            manifest.append(
                write_map(
                    base,
                    scope,
                    source,
                    scoped_chats[scope],
                    scoped_turns[scope],
                    pull_requests,
                    repositories_by_folder,
                )
            )
        except Exception:  # noqa: BLE001 - one project must not stop the others
            errors += 1
            manifest.append(
                {"id": scope, **source, "error": "Could not build this context map."}
            )
    atomic_text(base / "index.json", json.dumps(manifest))
    for old in base.iterdir():
        if (
            old.is_dir()
            and re.fullmatch(r"[a-f0-9]{64}", old.name)
            and old.name not in maps
        ):
            shutil.rmtree(old)
    return 2 if pending else int(errors > 0)


if __name__ == "__main__":
    sys.exit(run(Path(sys.argv[1]).resolve()))
