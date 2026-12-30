#!/usr/bin/env bash
# Prints the version to release, as `version=1.2.3`.
set -euo pipefail

config=${1:-apps/desktop/src-tauri/tauri.conf.json}
stable='^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'

wanted=$(jq -r .version "$config")
if [[ ! "$wanted" =~ $stable ]]; then
  echo "::error::The version in $config must be MAJOR.MINOR.PATCH" >&2
  exit 1
fi

if git tag --points-at HEAD | sed 's/^v//' | grep -qE "$stable"; then
  echo "::error::This commit is already released" >&2
  exit 1
fi

last=$(git tag --list 'v*' | sed 's/^v//' | { grep -E "$stable" || true; } | sort -V | tail -n 1)
if [ -z "$last" ]; then
  version=$wanted
elif [ "$wanted" != "$last" ] && [ "$(printf '%s\n' "$wanted" "$last" | sort -V | tail -n 1)" = "$wanted" ]; then
  version=$wanted
else
  version="${last%.*}.$((${last##*.} + 1))"
fi
echo "version=$version"
