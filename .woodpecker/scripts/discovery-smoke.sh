#!/usr/bin/env bash
# Guards against a layout change the validator cannot see: the skills CLI must still discover every skill from the
# repo root, and skip none of them.
set -euo pipefail
expected=$(find skills -name SKILL.md | wc -l)
out=$(npx -y skills add . -l 2>&1 | sed 's/\x1b\[[0-9;]*[a-zA-Z]//g')
echo "$out"
if grep -q 'Skipped' <<<"$out"; then
  echo "FATAL: the skills CLI skipped at least one skill"
  exit 1
fi
if ! grep -q "Found $expected skills" <<<"$out"; then
  echo "FATAL: expected $expected skills, the CLI reported otherwise"
  exit 1
fi
