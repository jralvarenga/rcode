#!/usr/bin/env bash
# A pull request into main adds a changeset, and one into prod has none left,
# since a release turns them into the changelog. Releases check that again.
set -euo pipefail

target=$1

if [ "$target" = prod ]; then
  left=$(git ls-files '.changeset/*.md' ':!.changeset/README.md')
  if [ -n "$left" ]; then
    echo "::error::Run 'bun run version' on main first. Not in the changelog yet: ${left//$'\n'/, }"
    exit 1
  fi
  exit 0
fi

base=$2

# `bun run version` already used them up, here or in a hotfix that comes back
# from prod.
if [ -n "$(git diff --name-only "$base...HEAD" -- '*CHANGELOG.md')" ]; then
  exit 0
fi

if [ -z "$(git diff --name-only --diff-filter=A "$base...HEAD" -- '.changeset/*.md' ':!.changeset/README.md')" ]; then
  echo "::error::Add a changeset with 'bunx changeset', or 'bunx changeset --empty' when nobody using rcode would notice the change."
  exit 1
fi
