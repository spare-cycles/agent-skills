#!/usr/bin/env bash
# Proves the portability claim rather than asserting it: the whole catalog must install for every one of these
# agents, none of which it is written against.
set -euo pipefail
expected=$(find skills -name SKILL.md | wc -l)
root=$(pwd)
work=$(mktemp -d)
git -C "$work" init -q .
out=$(cd "$work" && npx -y skills add "$root" \
        -a codex -a cursor -a opencode -a gemini-cli -s '*' -y 2>&1 \
      | sed 's/\x1b\[[0-9;]*[a-zA-Z]//g')
echo "$out"
if ! grep -q "Installed $expected skills" <<<"$out"; then
  echo "FATAL: not every skill installed for one of the portability targets"
  exit 1
fi
