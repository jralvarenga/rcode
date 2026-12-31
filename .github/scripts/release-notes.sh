#!/usr/bin/env bash
# Prints what the changelog says since the last release, or nothing. It compares
# with the changelog of that release instead of looking for a version, since a
# release can get another number than the changelog's (see next-version.sh).
set -euo pipefail

changelog=apps/desktop/CHANGELOG.md
[ -f "$changelog" ] || exit 0

last=$(git tag --list 'v*' | { grep -E '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || true; } | sort -V | tail -n 1)
released=$(mktemp)
trap 'rm -f "$released"' EXIT
if [ -n "$last" ]; then
  git show "$last:$changelog" > "$released" 2> /dev/null || true
fi

awk -v released="$released" '
  BEGIN { while ((getline line < released) > 0) if (line ~ /^## /) known[line] = 1 }
  /^## / { isNew = !($0 in known) }
  isNew
' "$changelog"
