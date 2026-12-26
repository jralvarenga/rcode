"""Freeze Graphify and its Python runtime into a Tauri resource."""

import hashlib
import os
from pathlib import Path
import platform
import subprocess
import sys

target = os.environ.get("TAURI_ENV_TARGET_TRIPLE", "")
machine = {"arm64": "aarch64", "amd64": "x86_64"}.get(
    platform.machine().lower(), platform.machine().lower()
)
if target and target.split("-", 1)[0] != machine:
    sys.exit(f"Build the Graphify worker on the target architecture ({target}).")

here = Path(__file__).resolve().parent
out = here.parent / "src-tauri" / "graphify"
name = "rcode-graphify"
executable = out / (name + (".exe" if os.name == "nt" else ""))
stamp = here / "build" / "stamp"
signing_identity = os.environ.get("RCODE_GRAPHIFY_SIGNING_IDENTITY", "")
inputs = [
    "uv.lock",
    "build.py",
    "context_map.py",
    "publish_knowledge.py",
    "pyproject.toml",
]
version = hashlib.sha256(
    f"{sys.platform}:{machine}:{platform.python_version()}:{signing_identity}".encode()
    + b"".join((here / path).read_bytes() for path in inputs)
).hexdigest()
if not executable.is_file() or not stamp.is_file() or stamp.read_text() != version:
    subprocess.run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--onefile",
            *(["--codesign-identity", signing_identity] if signing_identity else []),
            "--name",
            name,
            "--collect-all",
            "graphify",
            "--copy-metadata",
            "graphifyy",
            "--distpath",
            str(out),
            "--workpath",
            str(stamp.parent),
            "--specpath",
            str(stamp.parent),
            str(here / "context_map.py"),
        ],
        cwd=here,
        check=True,
    )
    stamp.write_text(version)
