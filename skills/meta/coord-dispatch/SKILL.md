---
name: coord-dispatch
description: >-
  Assigns a task to an attached worker or launches a new worker from a Coordinate MAIN.
  Use only when the user explicitly invokes `/coord-dispatch` with a task.
compatibility: >-
  Requires coordinate, do in the worker's OMP environment, local Herdr (herdr-app and hc), and jq.
  Repository dispatches require Git and the wt zsh function. Cloning from GitHub requires gh.
---

# Dispatch a coordinated worker

Run `/coord-dispatch <task>` in the MAIN session that should own the work. If the task is
missing, ask for it before changing anything.

Load `coordinate`. Verify that the current OMP session is the recorded MAIN before assigning
work. If it is not, tell the user to run the command in the intended MAIN, or to run
`/coordinate` first to start a new one. Do not select or create a MAIN implicitly.

Give work in an attached worker's existing scope to that worker. For new work, follow
`coordinate`'s collision checks, shared claim guard and pending attachment procedure. Do not
perform the task yourself.

Read `herdr-app --skill` and check `herdr-app ls` before creating anything. New dispatches
require a reachable local Herdr window and the `do` skill in the new worker's OMP environment.
If either is unavailable, stop before creating the worker. `$SKILL_DIR` is notation for this
skill's directory; run `bash "$SKILL_DIR/scripts/dispatch.sh"` with the subcommands below.

## Resolve the repository and reserve the assignment

1. Resolve the intended repository from the task, ticket, PR, explicit checkout or verified
   project context. Check the current checkout and the user's known workspace clones first.
   Verify the candidate's `origin` identifies the requested repository, including its owner;
   matching the directory name alone is not enough. If there is no verified clone, clone the
   resolved repository into the user's normal repository directory (for GitHub,
   `gh repo clone "$owner_repo" "$checkout"`). Never clone over an occupied path. Ask which
   repository only if the task and local/connected evidence cannot disambiguate it.
2. Generate a fresh session UUID (`uuidgen | tr '[:upper:]' '[:lower:]'`), descriptive branch and
   Herdr space name. Use `plan "$checkout" "$branch"` to obtain the worktree path without writing.
   Under the claim guard, reserve the exact repo, branch, worktree, paths or deliverable and
   pending session UUID. Release the guard before fetching, making the worktree or launching.
3. Run `prepare "$checkout" "$branch"`. It explicitly fetches `origin/main`, invokes the user's
   `wt --no-cd` from the correct checkout, and verifies a fresh branch at that exact commit.
   Use the returned absolute path as `work_dir`; it must match the reservation. Do not switch,
   reset or update files in the original checkout. If `origin/main` or `wt` is unavailable,
   report the failure; do not silently use a stale or different base or another worktree command.
   If preparation fails before launch, record any branch or worktree it created and release
   the pending assignment under the claim guard. Preserve partial work for inspection.

Use this worktree for repository work, including read-only investigation. If the task has no
repository, use a meaningful existing folder if there is one. Otherwise, choose a temporary
directory such as `mktemp -d "${TMPDIR:-/tmp}/coord-dispatch.XXXXXX"`; do not ask for a
repository or folder just to launch. Record the chosen directory and pending session before
launching. No clone, branch or worktree is needed. Store the assignment in `briefs/<session_id>.md`.

## Open the worker in its own Herdr space

Run `launch "$work_dir" "$space_name" "$session_id" "$brief"` (optionally followed by the exact
model ID and thinking level, only if the user requested them; use an empty
model argument to set only thinking). This opens a new **local Herdr space** and runs the absolute
OMP executable with the fresh session UUID. The launcher passes `/do` followed by the brief as
one startup prompt, so routing happens inside the standalone OMP session. It keeps the user's
current focus. Do not use a subagent tool, `hc run`, or tmux to launch the worker.

Start the brief with `# <task>`; the launcher adds `/do`:

```markdown
# <task>

You are a standalone OMP worker attached to MAIN. Reach MAIN at `agent://<main-pid>`.

## Task
<what, why, and what done looks like>

## Scope
Working directory <path>. For repository work: repo <repo>, worktree <path>, branch <branch>
from the fetched `origin/main`. Own only <paths, ticket or deliverable>. Ask before expanding.

## Rules
- Work in this session. Do not launch subagents or other workers; route new assignments to MAIN.
- Follow the repository's workflow. If adding, editing or removing files meant to be tracked,
  open a PR, get it reviewed and green, and report "ready to merge #<n>". Merge only on MAIN's
  go; then report "merged #<n>".
- Never release or deploy. Tell MAIN when you start, are blocked, open or merge a PR, or finish.
```

## Verify before reporting the worker started

- Record `.space`, `.tab` and `.terminal` from the launch response. Match the terminal to the
  new space in `herdr-app ls`, its OMP foreground PID in `hc get --json`, and that PID, exact
  session UUID and `work_dir` in `agent://peers?all&json`.
- Read the Core screen to verify a real model (the exact model if requested) and that the brief
  is executing, or verify the model after receiving the worker's start report. A live process
  or `no-model` is not proof of a started assignment.
- Label the verified terminal with `hc label "$term" "orchestrate.main=$main_session"
  orchestrate.role=agent` and record it as an attachment in MAIN's ledger. If still starting,
  retain the pending reservation, report it as pending, and reconcile on a peer message or
  `hc wait "$term"` when blocked, not by polling.
- If launch fails, inspect the response and existing spaces and peers before retrying. Close
  only the terminal this launch created if it has no work to preserve, and clear the pending
  reservation under the guard only after confirming the old worker cannot start or act.
