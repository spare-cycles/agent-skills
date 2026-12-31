#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd -P)
dispatch=$root/skills/meta/coord-dispatch/scripts/dispatch.sh
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME=$tmp/home PATH="$tmp/bin:$PATH" DISPATCH_TEST_LOG=$tmp/launch.json WT_TEST_LOG=$tmp/wt
mkdir -p "$HOME" "$tmp/bin"
git init --quiet -b main "$tmp/upstream"
git -C "$tmp/upstream" config user.name Fixture
git -C "$tmp/upstream" config user.email fixture@example.invalid
git -C "$tmp/upstream" commit --quiet --allow-empty -m initial
git clone --quiet "$tmp/upstream" "$tmp/checkout"
old=$(git -C "$tmp/checkout" rev-parse HEAD)
git -C "$tmp/upstream" commit --quiet --allow-empty -m latest
latest=$(git -C "$tmp/upstream" rev-parse HEAD)

cat > "$tmp/bin/zsh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == -lic && $3 == coord-dispatch ]]
wt() {
  [[ $1 == --no-cd ]]
  printf '%s\n' "$PWD" "$@" > "$WT_TEST_LOG"
  mkdir -p "$HOME/workspace/.worktrees"
  git worktree add -b "$2" "$HOME/workspace/.worktrees/${PWD##*/}-${2//\//-}" "$3"
}
export -f wt
exec bash -c "$2" "$3" "${@:4}"
EOF
cat > "$tmp/bin/herdr-app" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == do && $2 == space.new && $3 == --name && $5 == --folder && $7 == --machine && -z $8 && $9 == --focus && ${10} == false && ${11} == --argv ]]
jq -nc --arg name "$4" --arg folder "$6" --argjson argv "${12}" '{name:$name,folder:$folder,argv:$argv}' > "$DISPATCH_TEST_LOG"
printf '{"space":"space-fixture","tab":"tab-fixture","terminal":"term-fixture"}\n'
EOF
cat > "$tmp/bin/omp" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
chmod +x "$tmp/bin/"*

branch=fix/dispatch
git -C "$tmp/checkout" tag "$branch" "$old"
worktree=$(bash "$dispatch" plan "$tmp/checkout" "$branch")
[[ ! -e $worktree ]]
[[ $(bash "$dispatch" prepare "$tmp/checkout" "$branch") == "$worktree" ]]
[[ $(git -C "$worktree" rev-parse HEAD) == "$latest" ]]
[[ $(git -C "$tmp/checkout" rev-parse HEAD) == "$old" ]]
[[ $(tail -n 1 "$WT_TEST_LOG") == "$latest" ]]
if bash "$dispatch" prepare "$tmp/checkout" "$branch"; then exit 1; fi

git -C "$tmp/upstream" update-ref -d refs/heads/main
if bash "$dispatch" prepare "$tmp/checkout" no-upstream-main; then exit 1; fi
[[ ! -e $(bash "$dispatch" plan "$tmp/checkout" no-upstream-main) ]]

sid=12345678-9abc-4def-8123-456789abcdef
brief=$tmp/brief.md
printf '# Fix the fixture\n\nWork in the assigned repository.\n' > "$brief"
launch=$(bash "$dispatch" launch "$worktree" 'Fixture worker' "$sid" "$brief")
jq -e '.space=="space-fixture" and .terminal=="term-fixture"' <<< "$launch" > /dev/null
jq -e --arg dir "$worktree" --arg sid "$sid" --arg omp "$tmp/bin/omp" --arg brief "$(< "$brief")" \
  '.folder==$dir and .name=="Fixture worker" and .argv[:3]==[$omp,"--session-id",$sid]
   and (.argv | length==4) and (.argv[-1] | startswith("/do ") and endswith("\n\n"+$brief))' "$DISPATCH_TEST_LOG" > /dev/null

bash "$dispatch" launch "$tmp" 'No repository' "$sid" "$brief" > /dev/null
jq -e --arg dir "$tmp" \
  '.folder==$dir and (.argv | index("--allow-home"))==null and (.argv[-1] | startswith("/do "))' "$DISPATCH_TEST_LOG" > /dev/null
bash "$dispatch" launch "$HOME" 'Home folder' "$sid" "$brief" '' high > /dev/null
jq -e --arg dir "$HOME" \
  '.folder==$dir and .argv[3:6]==["--allow-home","--thinking","high"] and (.argv[-1] | startswith("/do "))' "$DISPATCH_TEST_LOG" > /dev/null
printf '/do unexpected route\n' > "$brief"
if bash "$dispatch" launch "$tmp" 'Invalid' "$sid" "$brief"; then exit 1; fi

printf 'PASS: fresh origin/main worktree, standalone Herdr launch with /do, non-repository folders.\n'
