"""Build rcode's local context maps from saved work and Graphify AST data."""

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

import networkx as nx
from graphify.build import build
from graphify.cluster import cluster
from graphify.detect import detect, ignored_predicate
from graphify.export import to_json
from graphify.extract import extract

from publish_knowledge import (
    STATES,
    affected_paths,
    publish,
    pull_request_note,
    request_note,
    shared_notes,
)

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


def literal(text):
    """Render source text as Markdown prose with no active markup."""
    return re.sub(r"([\\`*_{}\[\]<>()#!|~])", r"\\\1", text)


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
            "SELECT id, folder, pull_requests FROM chats ORDER BY updated_at DESC, id"
        ).fetchall()
        turns = db.execute(
            "SELECT t.chat_id, t.data FROM turns t JOIN chats c ON c.id = t.chat_id "
            "ORDER BY t.chat_id, t.position DESC"
        ).fetchall()
        prs = db.execute(
            "SELECT url, data FROM context_pull_requests ORDER BY url"
        ).fetchall()
    return projects, chats, turns, prs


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


def code_graph(folder, cache, private_folder):
    root = Path(folder).resolve()
    if not root.is_dir() or root == Path(root.anchor) or root == Path.home():
        return nx.DiGraph()
    if root.is_relative_to(private_folder.parent):
        return nx.DiGraph()
    excludes = rcode_ignores(root)
    if private_folder.parent.is_relative_to(root):
        excludes.append("/" + private_folder.parent.relative_to(root).as_posix() + "/")
    excludes.extend([".git", ".knowledge", ".env*", "*.pem", "*.key", "*.p12", "*.pfx"])
    found = detect(
        root,
        follow_symlinks=False,
        google_workspace=False,
        extra_excludes=excludes,
        cache_root=cache,
    )
    paths = [
        p
        for item in found["files"]["code"]
        if (p := Path(item)).is_file()
        and not p.is_symlink()
        and p.is_relative_to(root)
        and p.stat().st_size <= 2_000_000
    ]
    graph = build(
        [extract(paths, root=root, cache_root=cache, parallel=False)],
        directed=True,
        root=root,
    )
    # Graphify's symbol IDs are relative to one root. Namespace them before composing.
    # Graphify's exporter restores any pre-relabel endpoints left in these
    # attributes. The directed graph already stores the intended direction.
    for _, _, edge in graph.edges(data=True):
        edge.pop("_src", None)
        edge.pop("_tgt", None)
    return nx.relabel_nodes(graph, {node: f"{cache.name}:{node}" for node in graph})


def request_record(turn):
    prompt = turn.get("prompt")
    if not isinstance(prompt, dict) or prompt.get("watch"):
        return None
    changes = turn.get("changes") or [
        diff
        for part in turn.get("parts", [])
        if part.get("type") == "tool"
        for diff in part.get("tool", {}).get("diffs", [])
    ]
    paths = sorted(
        {
            change["path"]
            for change in changes
            if isinstance(change.get("path"), str) and "\x00" not in change["path"]
        }
    )
    files = (
        []
        if turn.get("isUndone")
        else [file for path in paths if (file := summary(path, 240))]
    )
    parts = [
        part.get("text", "")
        for part in turn.get("parts", [])
        if part.get("type") == "text"
    ]
    return {
        "title": summary(prompt.get("text"), 96) or "User request",
        "request": summary(prompt.get("text")),
        "outcome": summary(parts[-1], 640) if parts else "",
        "status": "undone" if turn.get("isUndone") else turn.get("status", "unknown"),
        "files": files,
        "paths": paths,
    }


def put_note(graph, notes, note_id, title, kind, fields):
    path = f"notes/{note_id}.md"
    fields = [f"**{label}** {literal(str(value))}" for label, value in fields if value]
    notes[path] = f"# {literal(title)}\n\n" + "\n\n".join(fields) + "\n"
    graph.add_node(
        note_id, label=title, file_type="document", source_file=path, kind=kind
    )
    return path


def connect(graph, source, target, relation, note):
    graph.add_edge(
        source,
        target,
        relation=relation,
        confidence="EXTRACTED",
        source_file=note,
        weight=1,
    )


def write_map(base, scope, source, chats, turns, pull_requests, repositories_by_folder):
    output = base / scope
    output.mkdir(exist_ok=True)
    (output / "notes").mkdir(exist_ok=True)
    graph = nx.DiGraph()
    files, repositories = {}, set()
    for folder in source["folders"]:
        repositories.update(repositories_by_folder[folder])
        cache = output / "cache" / key(folder)
        code = code_graph(folder, cache, base)
        graph.update(code)
        root_id = "folder:" + key(folder)
        graph.add_node(
            root_id, label=Path(folder).name, file_type="document", kind="folder"
        )
        for node, data in code.nodes(data=True):
            source_file = data.get("source_file")
            if source_file:
                relative = Path(source_file)
                data_in_graph = graph.nodes[node]
                data_in_graph["source_file"] = str(Path(folder) / relative)
                if (
                    data.get("label") in {relative.name, str(relative)}
                    or data.get("kind") == "file"
                ):
                    files.setdefault((folder, relative.as_posix()), node)
                    connect(
                        graph, root_id, node, "contains", data_in_graph["source_file"]
                    )

    notes, links, request_nodes = {}, {}, {}
    publications = {folder: {} for folder in source["folders"]}
    publication_ignores = {}
    sections = {
        "Requests": [],
        "Work summaries": [],
        "Pull requests": [],
        "Shared knowledge": [],
    }
    for chat in chats:
        links[chat["id"]] = {
            url
            for item in read_json(chat["pull_requests"], [])
            if isinstance(item, dict)
            and not item.get("isHidden")
            and (url := link_key(item.get("url")))
        }
        for turn in turns.get(chat["id"], []):
            record = request_record(turn)
            if not record:
                continue
            ident = key("request", chat["id"], turn.get("id"))
            title = record["title"]
            affected = affected_paths(
                record["paths"], chat["folder"], source["folders"]
            )
            if record["status"] in STATES:
                for folder in affected or publications:
                    publication_id = (
                        key(ident, "undo") if record["status"] == "undone" else ident
                    )
                    files_to_publish = affected.get(folder, [])
                    if files_to_publish:
                        root = Path(folder).resolve()
                        if folder not in publication_ignores:
                            publication_ignores[folder] = ignored_predicate(
                                root,
                                extra_excludes=rcode_ignores(root) + [".knowledge"],
                            )
                        ignored = publication_ignores[folder]
                        files_to_publish = [
                            path
                            for path in files_to_publish
                            if not ignored(root / path)
                        ]
                    publications[folder][f"request-{publication_id}.md"] = request_note(
                        record["status"], files_to_publish, SECRET
                    )
            note = put_note(
                graph,
                notes,
                ident,
                title,
                "request",
                [
                    ("Request", record["request"]),
                    ("Status", record["status"]),
                    ("Chat", chat["id"]),
                    ("Turn", turn.get("id")),
                ],
            )
            sections["Requests"].append((title, note))
            if chat["folder"]:
                connect(
                    graph, "folder:" + key(chat["folder"]), ident, "has_request", note
                )
            request_nodes.setdefault(chat["id"], []).append((ident, note))
            if record["files"] or record["outcome"]:
                work_id = key("work", ident)
                work = put_note(
                    graph,
                    notes,
                    work_id,
                    title,
                    "work",
                    [
                        ("Outcome", record["outcome"]),
                        ("Status", record["status"]),
                        ("Files", ", ".join(record["files"])),
                        ("Request note", note),
                    ],
                )
                sections["Work summaries"].append((title, work))
                connect(graph, ident, work_id, "resulted_in", work)
                for folder, paths in affected.items():
                    for path in paths:
                        node = files.get((folder, path))
                        if node:
                            connect(graph, work_id, node, "changed", work)

    for repository in repositories:
        repo_id = "repository:" + key(repository)
        graph.add_node(
            repo_id, label=repository, file_type="document", kind="repository"
        )
        for folder in source["folders"]:
            if repository in repositories_by_folder[folder]:
                connect(
                    graph,
                    "folder:" + key(folder),
                    repo_id,
                    "tracks_repository",
                    "CONTEXT.md",
                )

    known_links = set().union(*links.values())
    pr_urls = sorted(
        known_links | set(pull_requests),
        key=lambda url: (pull_requests.get(url, {}).get("updatedAt", ""), url),
        reverse=True,
    )
    for url in pr_urls:
        repository, number = PR_URL.fullmatch(url).groups()
        if repository not in repositories and url not in known_links:
            continue
        pr = pull_requests.get(url, {})
        title = summary(pr.get("title")) or f"Pull request #{number}"
        ident = key("pr", url)
        state = pr.get("state")
        if state in {"draft", "open", "closed", "merged"}:
            status_id = key(ident, state)
            for folder in publications:
                if repository in repositories_by_folder[folder]:
                    publications[folder][f"pr-{status_id}.md"] = pull_request_note(
                        repository, number, state
                    )
        note = put_note(
            graph,
            notes,
            ident,
            title,
            "pull_request",
            [
                ("Repository", repository),
                ("Number", number),
                ("Status", pr.get("state")),
                ("Summary", summary(pr.get("body"), 640)),
                ("Source", url),
            ],
        )
        sections["Pull requests"].append((title, note))
        if repository in repositories:
            connect(
                graph, "repository:" + key(repository), ident, "has_pull_request", note
            )
        for chat_id, urls in links.items():
            if url in urls:
                for request_id, request_path in request_nodes.get(chat_id, []):
                    connect(graph, request_id, ident, "linked_in_chat", request_path)

    knowledge_errors = []
    for folder, records in publications.items():
        try:
            publish(folder, records)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            message = (
                str(error)
                if isinstance(error, ValueError)
                else "Could not publish knowledge files."
            )
            knowledge_errors.append(f"{Path(folder).name}: {message}")
        try:
            for ident, text in shared_notes(folder):
                if ident not in graph:
                    heading = text.splitlines()[0].removeprefix("# ") if text else ""
                    title = summary(heading, 96) or "Shared knowledge"
                    notes[f"notes/{ident}.md"] = text
                    sections["Shared knowledge"].append((title, f"notes/{ident}.md"))
                    graph.add_node(
                        ident,
                        label=title,
                        file_type="document",
                        source_file=f"notes/{ident}.md",
                        kind="document",
                    )
                connect(
                    graph,
                    "folder:" + key(folder),
                    ident,
                    "shared_knowledge",
                    f"notes/{ident}.md",
                )
        except (OSError, ValueError):
            knowledge_errors.append(
                f"{Path(folder).name}: Could not read shared knowledge files."
            )

    for path, text in notes.items():
        atomic_text(output / path, text)
    communities = cluster(graph, cache_dir=output)
    to_json(graph, communities, str(output / "graph.json"), force=True)
    header = [
        f"# {literal(source['name'])}",
        "",
        f"{len(graph)} nodes and {graph.number_of_edges()} connections.",
        "",
        "The [Graphify graph](graph.json) links source code and saved context.",
    ]
    latest = [*header, "", "[Full context history](HISTORY.md)"]
    history = header.copy()
    for heading, entries in sections.items():
        if not entries:
            continue
        rows = [f"- [{literal(title)}]({path})" for title, path in entries]
        latest.extend(["", f"## {heading}", "", *rows[:12]])
        history.extend(["", f"## {heading}", "", *rows])
    atomic_text(output / "HISTORY.md", "\n".join(history) + "\n")
    atomic_text(output / "CONTEXT.md", "\n".join(latest) + "\n")
    for old in (output / "notes").glob("*.md"):
        if (
            re.fullmatch(r"[a-f0-9]{64}\.md", old.name)
            and f"notes/{old.name}" not in notes
        ):
            old.unlink()
    return {
        "id": scope,
        **source,
        "requests": len(sections["Requests"]),
        "work": len(sections["Work summaries"]),
        "pullRequests": len(sections["Pull requests"]),
        "nodes": len(graph),
        "graphRevision": (output / "graph.json").stat().st_mtime_ns // 1_000_000,
        "knowledgeErrors": knowledge_errors,
    }


def run(app_data):
    os.umask(0o077)
    base = app_data / "context"
    base.mkdir(mode=0o700, exist_ok=True)
    projects, chats, turns, prs = snapshot(app_data / "rcode.db")
    maps, owners = scopes(projects, chats)
    scoped_chats = {scope: [] for scope in maps}
    for chat in chats:
        if scope := owners.get(chat["folder"]):
            scoped_chats[scope].append(chat)
    chat_turns = {}
    for row in turns:
        chat_turns.setdefault(row["chat_id"], []).append(read_json(row["data"], {}))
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
                    chat_turns,
                    pull_requests,
                    repositories_by_folder,
                )
            )
        except Exception:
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
