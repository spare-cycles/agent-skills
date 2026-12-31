---
name: coordinate
description: >-
  Makes the session MAIN, the coordinator for the agents explicitly attached to it. Attaches
  running agents without moving their sessions, dispatches workers, tracks ownership, sequences
  merges and releases, and closes finished agents. Use for `/coordinate`, "attach this agent
  to MAIN", or "coordinate these agents". MAIN coordinates; the agents do the work.
compatibility: >-
  Herdr Core (`hc` for persistent terminals; optional `herdr-app` for read-only topology), OMP peer messaging,
  Git, GitHub CLI, jq, uuidgen and lsof (when the peer listing omits MAIN itself).
  Dispatch requires the do meta-skill in the new worker's environment. Use the same Herdr Core
  as the caller. The separate Herdr TUI CLI is not the desktop app's backend.
---

# Coordinate

`/coordinate` makes the current OMP session **MAIN**. No arguments are required; an empty roster
is valid. Membership is explicit: attach a running agent the user selects, attach a worker that
asks to join this MAIN, restore an existing attachment from this MAIN's ledger, or dispatch a new
worker in response to assigned work. A worker need not share anything with the others: its task,
repository, working directory, and Herdr placement do not determine membership. Never attach
or message an unrelated peer merely because it looks like a match.

Other agents do the work. You prevent collisions and decide the merge and release order when
there are changes to ship. Never write product code yourself.

## State and identity

Use MAIN's verified OMP session ID (`main_session`) as its durable identity. On every start or
context recovery, read `~/.local/state/orchestrate/mains/<main_session>/ledger.md` before taking
the seat. Store agent briefs in the adjacent `briefs/` directory. Update the ledger after every
change:

- **MAIN**: OMP PID and session ID, Herdr terminal address, space, tab and pane IDs when known.
- **Agents**: attachment source (user, worker request or dispatch), name, task, OMP PID and
  session ID, Herdr terminal/tab/pane when known, working directory, read-only worktree inputs,
  owned resources (paths, ticket or deliverable), and state. Record repo, worktree, branch and
  PR when applicable, and the exact model ID only if the user chose it and the screen verified
  it. Record whether MAIN created each terminal and worktree.
- **Merge queue** per repo, in dependency order; **Releases** pending. The repository gate below
  is authoritative for in-flight merges and freezes across MAINs.
- **Done**: closed or detached agents with their session ID and any delivered result or merged PR.
- **For the user**: decisions waiting on them.

Coordination is independent of window layout. Leave MAIN and attached workers exactly where
they are: never create or regroup spaces, park or move terminals, rename tabs, or change focus.
Never set or clear Herdr placement labels. Do not complete or undo layout changes recorded by
older versions of this skill. Launch new workers in Core without attaching them to a window.
Use `hc` for terminal lifecycle and `agent://<pid>` for OMP messages. If useful, use
`herdr-app ls` to record existing placement by terminal address; it is read-only and optional.
Read `hc --skill` and, if inspecting topology, `herdr-app --skill`. Use explicit addresses or IDs
from JSON, never UI focus, ordinal position, inherited environment of another agent, or a stale
ledger entry. A Core terminal address (`t…`) is not a pane, tab or space ID. A remote Core
address cannot be matched to a local PID. Closing the window does not stop Core terminals;
closing a pane, tab or space can stop its terminals.

### Shared claim guard

Use one short-held guard across MAINs on this machine: `mkdir "$state/.claim"` where `state` is
`~/.local/state/orchestrate`. Keep this path and the `orchestrate.*` Core labels stable so active
MAINs still recognize the same locks and attachments. Create the parent first. Only the
successful `mkdir` acquires it.
Record the holder's OMP PID and session ID inside, do the check and ledger reservation, then
remove your owner record and `rmdir` the guard. On contention, do not proceed; ask the holder to
message you when it is free and recheck on wake. Never hold it while waiting for replies,
starting a worker, working on a merge, or deploying. Never clear a guard just because it is old;
verify its holder is no longer live and reconcile incomplete ledger writes first. If ownership
cannot be established, leave it in place and surface the blocker. Include unsuperseded older
ledgers in claim and resource checks while their owners still use them.

## 1. Take the seat

1. Set `main_pid=$$` in OMP's bash tool. Use `sessionId` from a matching
   `agent://peers?all&json` entry if present. If the list omits you, get the ID from the OMP
   session file your own process has open, without reading its contents:

   ```sh
   lsof -a -p "$main_pid" -Fn |
     sed -nE 's|^n.*/[0-9]{4}-[^/]+_([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$|\1|p' |
     sort -u
   ```

   Require one verified ID; never take the newest file in a directory or reuse a cached PID.
   Resolve your Herdr terminal with `hc get --json "$HC_TERMINAL_ID"` when available; verify
   `.foreground.pid`. Otherwise check the terminals from `hc ls --json` for that foreground PID.
   A shell tab's `.pid` can be the shell. No verified terminal does not prevent coordination.
2. Under the shared claim guard, check the ledgers for another live process using the same OMP
   session or a worker claim on your session. Stop before taking the seat if either exists; to
   become MAIN, an attached worker must first be released by its current MAIN. If this session
   has an older ledger directly under `$state/<old-key>/` and no session-keyed ledger yet,
   transfer its recorded attachments, ownership and queues once. Match the
   ledger's MAIN session ID, never its title, and do not infer missing attachments. Mark the old
   ledger as superseded and leave its referenced files in place. If multiple ledgers claim the
   same identity or a transfer was interrupted, reconcile their reservations before proceeding.
   Record the seat and, if its terminal is verified, label it
   `hc label "$main_term" "orchestrate.main=$main_session" orchestrate.role=main`. Release the
   guard. On resume, resolve PID and terminal afresh. If the MAIN PID changed, send the new
   address to every live attached agent. Keep attachments and queues.

## 2. Attach and introduce

Use `agent://peers?all&json` at startup and on wake to resolve explicit selections and reconcile
the roster, not to recruit peers. Resolve the user's PID, session ID, terminal, or named agent
to one live peer. For a worker's request, verify the sender is the worker requesting attachment.
If a selection is ambiguous, ask which peer; if it is unreachable, report that rather than attaching
a lookalike. The OMP session ID is the attachment key; refresh its PID from the peer list before
sending messages. Discover other MAINs from their ledger identities and
`hc ls --json --label orchestrate.role=main`. They are contacts, not workers to attach.

Under the shared claim guard, recheck the selected peer's live PID/session and that it is not
a MAIN. If its session is already attached here, update the row; never introduce it twice. If
another MAIN holds the attachment, release the guard and agree a handoff before acting. The
old MAIN stops issuing new instructions and reconciles any outstanding merge go or release
delegation before transfer. If it is no longer live, recover its records, reconcile outstanding
operations and get the user's go first. Reacquire the guard, recheck the claims, and update both
ledgers, preserving task and resource ownership and who created the terminal and worktree.
Notify the worker of the new MAIN. For a free session, record the attachment and any known
writable resources before releasing the guard. If resources overlap, keep the agent attached,
flag the conflict and sequence writes before authorizing overlapping work. Only the recorded
MAIN may introduce the worker or set its coordination labels.

After recording the attachment, write once to the verified worker's `agent://<pid>`:

> You are attached to this MAIN; reach me by writing `agent://<main-pid>`. Reply with your task
> in one line; working directory; resources you own or plan to change; repo, branch, worktree
> and PR if applicable; and what you wait on. Ask me before expanding your assignment. Wait for
> my go before merging. Never release or deploy yourself.

Record replies and reserve newly reported writable resources under the shared guard after
checking ledgers and any open PRs as described below. For repository work, check
`git -C <worktree> status -sb` and
`gh pr list --repo <owner/repo> --head <branch> --json number,state,url` using the worker's actual
repository, not MAIN's.

Match attached peers to local Herdr terminals by PID (`hc get --json <address>` → `.foreground.pid`);
for a directly launched agent `.pid` can be the same, but never treat the owning shell's PID as
the OMP PID. Label verified terminals
`hc label "$term" "orchestrate.main=$main_session" orchestrate.role=agent` without changing
placement. If no terminal is verified, keep the agent attached by peer identity.
Replies wake the session; end the turn when only a reply is pending. Do not poll.

## 3. Assign work and prevent collisions

Use `/coord-dispatch <task>` to assign work from the current MAIN.

For work the user assigns to this MAIN, keep existing ownership unless both MAINs agree to a
handoff. Further work in an attached worker's area goes to that worker. Check proposed writable
resources against all active MAIN ledgers and, for repository work, paths in open PRs in each
affected repository. Under the shared claim guard, recheck against current ledger reservations
and reserve the task and resources. For a dispatch, record the generated worker session ID as a
pending attachment before releasing the guard and starting it. If checks reveal an overlap,
release the guard before coordinating with other MAINs.

Open PR check:

```sh
gh pr list --repo <owner/repo> --state open --json number,headRefName,files \
  --jq '.[] | {number, headRefName, files: [.files[].path]}'
```

One agent owns each ticket, deliverable or writable resource; for code, one agent also owns each
path (within its repo), branch and worktree. If slices share a writable resource, sequence the
changes or fold them together. For a shared code change, the second agent waits and rebases.
Tell both agents and record late overlaps.

Parallelize only independent slices. Any slice that adds, edits or removes files meant to be
tracked in a repository, including documentation and configuration, needs a PR and its own
branch and worktree. Start from an updated remote base in the user's worktree directory (or next
to the repo when none is set):

```sh
git -C "$repo" fetch origin
git -C "$repo" worktree add "$worktree" -b "$branch" "origin/$base"
```

For a slice with no repository edits, use a dedicated `work/<session_id>/` beside `briefs/`,
or an explicitly assigned working directory not owned by another worker. Pass any checkout to
inspect as a read-only input path, not a shared working directory. Do not create a Git branch,
worktree or PR for this slice. If tracked files need changing, have the worker ask MAIN to assign
repository work before editing.

For a new worker's reservation, generate a fresh `session_id` with
`uuidgen | tr '[:upper:]' '[:lower:]'`. Resolve `omp_bin` to the absolute path of the local OMP
executable (`command -v omp`). Use the session ID for the absolute brief path
`briefs/<session_id>.md` and any dedicated work directory so a reused
terminal name cannot overwrite prior work. Set `work_dir` to the chosen directory or worktree.
Use a free Core name of 1–32 characters (`a-z`, `0-9`, `-`, `_`), starting with a letter or digit
and not shaped like a Core address such as `t7`. Never kill an occupant to claim its name.

Confirm that the `do` meta-skill is installed in the worker's environment. If it is unavailable,
stop before launch and report the missing prerequisite. The first token of the worker's initial
prompt must be `/do`. Pass it and the full brief as one argument; `@file` wraps the brief in a
file block, so the slash command would not be first. The opening instruction also covers
startup modes that pass slash commands to the worker without expanding them.

```bash
prompt=$'/do Load the `do` meta-skill (`skill://do`) if it was not expanded, and follow it for this brief.\n\n'"$(< "$brief")" &&
  hc run --bg --json --keep --outlive-parent --no-notify \
    --name "$name" --cwd "$work_dir" \
    --label "orchestrate.main=$main_session" --label orchestrate.role=agent \
    -- "$omp_bin" --session-id "$session_id" "$prompt"
```

Take the terminal `.address` from the launch response. The absolute executable bypasses Core
templates; the fresh `--session-id` bypasses OMP auto-resume. `--outlive-parent` keeps workers alive
if MAIN exits. Use OMP peer messages for coordination. Launch verification does not require an
open window or an app placement.

Pass `--model <exact-id>` and `--thinking <level>` to `omp` only when the user chose them. Otherwise
preserve OMP defaults. Use the user's exact model ID or the current ledger's verified ID, not an old
session log or a brief. `no-model` can occur without a process error.

### Verify each launch before admitting it

- `hc get --json "$term"` reports `state: live` and OMP in the terminal. Match its PID and the exact
  generated `session_id` to the peer's `pid` and `sessionId` in `agent://peers?all&json`. Verify
  the peer's `cwd` is the assigned directory.
- `hc read --lines 0 "$term"` shows a real model (not `no-model`) and the brief is executing, or
  MAIN has received the agent's start report and the screen confirms the model. A live process or
  startup idle alone proves neither. Match the user-selected model if one was requested.
- Record the PID, session and Core terminal only after verification. If still starting, keep the
  ownership reservation and record the address and expected session ID. Reconcile on a peer
  message or `hc wait "$term"` when otherwise blocked, not by polling.
- On confirmed failure, inspect before retrying. Close only the failed terminal you just created
  (`hc kill "$term"` if live, `hc rm "$term"` after it is finished) and only if it has no work to
  preserve. Clear or replace the failed reservation under the shared claim guard only after
  confirming the old worker cannot start or act. Never retry an uncertain launch blindly.

Brief:

```markdown
# <task>

You are attached to MAIN. Write `agent://<main-pid>` to reach it.

## Task
<what, why, and what done looks like>

## Scope
Working directory <path>. For repository edits: repo <repo>, worktree <path>, branch <branch> off <base>.
You own: <paths, ticket or deliverable>. Ask MAIN before changing anything outside that scope.

## Rules
- Follow the route selected by `/do`. For repository edits, use the assigned worktree and the
  repo's workflow. Never merge on your own. Get the PR reviewed and green, report
  "ready to merge #<n>", merge only when MAIN answers go, then report "merged #<n>".
- For work with no repository edits, return the agreed deliverable. Ask MAIN for a worktree
  assignment before editing any files meant to be tracked.
- Never release or deploy. Write MAIN when you start, when blocked, when a PR opens or merges,
  and when the task is done. A few lines each.
```

## 4. Merges and releases

All MAINs use the same gate for a repository. Use its canonical lowercase `owner/name`; create
`"$state/repos/$owner/$repo_name"` and acquire the gate with
`mkdir "$state/repos/$owner/$repo_name/in-flight"`. Only a successful `mkdir` grants authority.
Record the holder's MAIN PID/session, `merge` with PR number or `release`, and any delegate or
run reference inside the gate. The holder is the only MAIN that can give a merge go, merge
directly or start a release for that repository. Do not authorize anything if acquisition fails;
check the holder's operation and ask for a message when it finishes. If a holder disappears,
reconcile the PR or release run and any outstanding authorization before clearing the gate.
Time elapsed, process exit or a missing owner record is not proof the operation ended.

- **Merge:** After "ready to merge #N", acquire the gate, then check that this is the next eligible
  PR across the affected queues and inspect the PR:

  ```sh
  gh pr view <n> --repo <owner/repo> \
    --json mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,baseRefName
  ```

  Give go only when checks pass, review is done, the PR is mergeable and dependencies are merged.
  If the branch owner has left, MAIN can merge under the same gate. Hold it until GitHub confirms
  the merge or the grant is withdrawn and the worker confirms it will not merge. If you cannot
  give go, release the gate and say what the PR waits for. After merging, notify other affected
  MAINs and ask branch owners targeting the same repository and base to rebase in queue order.
- **Release:** Acquire the same gate before announcing a freeze or choosing the release revision.
  It cannot be acquired while a merge go is outstanding. Notify affected MAINs and workers, verify
  the revision is a coherent merged set, then run the documented workflow or delegate it to one
  release worker. Hold the gate through completion or confirmed cancellation. Production releases
  need the user's go unless they already authorized this release or a set of releases that covers it.

To release the gate, remove only its holder-owned records, `rmdir` it and notify waiters. Never
clear a gate you did not acquire or explicitly recover after verifying the operation has ended.

## 5. Detach or close agents

Detach on the user's instruction without stopping, moving or deleting the worker or its work.
Reconcile outstanding merge or release permissions first. Under the shared guard, remove its
attachment, but keep any active task/resource reservation until the worker finishes or hands
off the work. Notify the worker and clear coordination labels only on a verified terminal
still labeled for this MAIN. Record the detachment without claiming the process exited.

To close an agent, require an idle OMP peer, no in-flight jobs, and either a delivered result
or a task the user dropped. For agents with repository changes, also require a merged PR unless
the user dropped the task, and a clean, pushed worktree. Check both commands succeed and print
nothing:

```sh
git -C "$worktree" status --porcelain
git -C "$worktree" log --oneline '@{u}..'
```

Resolve the terminal again and confirm it is the ledger's OMP session. If no terminal is verified,
report the delivered result and leave the agent running. Use `hc kill "$term"` only for terminals
this MAIN created; ask the user before closing any other terminal. Once `hc get` shows
`state: finished`, `hc rm "$term"` removes the record. The app drops the finished terminal's pane;
never close a whole tab or space that may contain someone else's terminal. The OMP session remains
resumable via `omp --resume <session-id>`. Under the shared claim guard, remove only a worktree
this MAIN created whose branch merged (`git -C "$repo" worktree remove "$worktree"`). First check
that no live worker, pending assignment or job uses it as a working directory or read-only input.
Keep non-repository deliverables available. Move the row to **Done**. Never close an agent with
work that has not been handed off, committed or merged: ask it to finish or ask the user.

## 6. Report to the user

After each state change and on request, show one table:

| Agent | Task | Repo / branch or working directory | PR (if any) | State | Needs |
|---|---|---|---|---|---|

Bring the user only decisions that need them: ambiguous attachments, conflicts ordering cannot
solve, changes to assignments, and production releases. Never ask what the ledger or tools answer.
