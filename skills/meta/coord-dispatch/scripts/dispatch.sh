#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'coord-dispatch: %s\n' "$*" >&2; exit 1; }

planned_worktree() {
  local checkout=$1 branch=$2 common root
  [[ -n $branch && $branch != -* ]] && git check-ref-format "refs/heads/$branch" || fail "invalid branch: $branch"
  common=$(git -C "$checkout" rev-parse --path-format=absolute --git-common-dir)
  root=${common%/*}
  printf '%s/workspace/.worktrees/%s-%s\n' "$HOME" "${root##*/}" "${branch//\//-}"
}

prepare() {
  local checkout=$1 branch=$2 dir base
  dir=$(planned_worktree "$checkout" "$branch")
  [[ ! -e $dir && ! -L $dir ]] || fail "worktree path already exists: $dir"
  if git -C "$checkout" show-ref --verify --quiet "refs/heads/$branch"; then
    fail "branch already exists: $branch"
  fi
  git -C "$checkout" fetch origin +refs/heads/main:refs/remotes/origin/main >&2
  base=$(git -C "$checkout" rev-parse --verify refs/remotes/origin/main)
  zsh -lic 'cd -- "$1" && wt --no-cd "$2" "$3"' coord-dispatch "$checkout" "$branch" "$base" >&2
  [[ -d $dir && $(git -C "$dir" rev-parse --show-toplevel) == "$(cd -- "$dir" && pwd -P)" &&
    $(git -C "$dir" symbolic-ref --quiet HEAD) == "refs/heads/$branch" &&
    $(git -C "$dir" rev-parse HEAD) == "$base" ]] || fail "wt did not create $dir on $branch at $base"
  printf '%s\n' "$dir"
}

launch() {
  local dir=$1 name=$2 sid=$3 brief=$4 model=${5-} thinking=${6-} omp prompt argv
  [[ $dir == /* && -d $dir ]] || fail "expected an existing absolute working directory: $dir"
  [[ -n $name && $sid =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || fail 'expected a space name and fresh session UUID'
  [[ -s $brief ]] || fail "assignment brief missing or empty: $brief"
  prompt=$(< "$brief")
  [[ $prompt == '# '* ]] || fail 'assignment brief must begin with a Markdown heading, not a slash command'
  omp=$(command -v omp) && [[ $omp == /* && -x $omp ]] || fail 'absolute OMP executable not found'
  local -a args=("$omp" --session-id "$sid")
  if [[ $(cd -- "$dir" && pwd -P) == "$(cd -- "$HOME" && pwd -P)" ]]; then args+=(--allow-home); fi
  if [[ -n $model ]]; then args+=(--model "$model"); fi
  if [[ -n $thinking ]]; then args+=(--thinking "$thinking"); fi
  prompt=$'/do Load the `do` meta-skill (`skill://do`) if it was not expanded, and follow it for this brief.\n\n'"$prompt"
  argv=$(jq -nc --args '$ARGS.positional' -- "${args[@]}" "$prompt")
  herdr-app do space.new --name "$name" --folder "$dir" --machine '' --focus false --argv "$argv"
}

case ${1-} in
  plan) [[ $# == 3 ]] && planned_worktree "$2" "$3" ;;
  prepare) [[ $# == 3 ]] && prepare "$2" "$3" ;;
  launch) [[ $# -ge 5 && $# -le 7 ]] && launch "${@:2}" ;;
  *) fail 'usage: dispatch.sh {plan|prepare} CHECKOUT BRANCH | launch DIR NAME SESSION_ID BRIEF [MODEL [THINKING]]' ;;
esac
