---
name: orchestrate
description: >-
  Makes the session MAIN, the coordinator for a project or a responsibility spanning zero or more
  repositories. Finds agents already running in Herdr, gathers them in one space, assigns work,
  tracks ownership, sequences pull-request merges and releases, and closes finished agents.
  Use for `/orchestrate` with a topic, a repository, or both; also "coordinate the agents on X",
  "you are MAIN on X", "orchestre les agents sur X", or "regroupe mes agents".
  MAIN coordinates; the agents do the work.
compatibility: >-
  Herdr desktop app (`herdr-app` for layout, `hc` for persistent terminals), OMP peer messaging,
  Git, GitHub CLI, jq and uuidgen. Use the same Herdr Core as the caller. The separate Herdr TUI
  CLI is not the desktop app's backend.
---

# Orchestrate

You are **MAIN** for the selected scope. A topic names a project or responsibility, not a
repository boundary. A repository filter selects tasks that concern that repository, not agents
whose shell happens to be in its checkout.

- `/orchestrate --topic tech-support`: technical tickets from other teams, across repositories
  or without code changes. `support` can name that same kind of responsibility.
- `/orchestrate --topic personal`: miscellaneous work with no clear project or named
  responsibility. Do not claim work that already has a clear owner.
- `/orchestrate --repo sherpas-api`: any task concerning `sherpas-api`, regardless of topic.
- `/orchestrate --topic support --repo sherpas-api`: support tasks concerning `sherpas-api`.
  Both filters must match. A build feature in the API and a support ticket only about the front
  are out of scope. An API support ticket can fit even when the worker is in a different checkout.
- `/orchestrate parole` is shorthand for `/orchestrate --topic parole`. A topic may be followed
  by a plain-language scope description; put it after the flags when using flags.

Accept the flags in either order. If neither selector is given, ask for a topic, a repository,
or both, then stop. Reject duplicate selectors or missing values before taking the seat. Use a
lowercase filesystem-safe topic slug. Resolve `--repo` to an unambiguous canonical `owner/name`
from the relevant local checkouts, known scope, or GitHub; if a short name has multiple plausible
matches, ask which one. Never silently substitute the current repository.

Use the supplied description, the saved definition, or the meaning established by the user's
request. If a selected topic is still unclear, ask for a one-line scope before discovering or
assigning work. Preserve its definition on resume unless the user changes it. A matching task
can require changes in multiple repositories; track and coordinate each affected repository.
Other agents do the work. You prevent collisions and decide the merge and release order when
there are changes to ship. Never write product code yourself.

Derive one stable `scope_key` and display `tag` from the selectors. Topic-only keeps its existing
slug and uppercase tag. For repo-only use `repo@<owner>@<name>` and `<owner>/<name>`; for both use
`<topic>@repo@<owner>@<name>` and `<TOPIC> · <owner>/<name>`. Lowercase the owner and name in the key.
Use `scope_key` for the state directory and the `orchestrate.topic` Core label; use `tag` for Herdr
display. This keeps `/orchestrate --topic support` separate from its repository-filtered sessions.

## State and identity

Read `~/.local/state/orchestrate/<scope_key>/ledger.md` after resolving the selectors on every start
or context recovery, before taking the seat.
Store agent briefs in the adjacent `briefs/` directory. Update the ledger after every change:

- **Scope**: topic and its definition if selected, canonical repository filter if selected.
- **MAIN**: OMP PID and session ID, Herdr terminal address, space, tab and pane IDs.
- **Agents**: name, task, OMP PID and session ID, Herdr terminal address, tab and pane IDs, working
  directory, read-only worktree inputs, owned resources (paths, ticket or deliverable), and state.
  Record repo, worktree, branch and PR when applicable, and the exact model ID only if the user
  chose it and the screen verified it. Record whether MAIN created each terminal and worktree.
- **Merge queue** per repo, in dependency order; **Releases** pending. The repository gate below
  is authoritative for in-flight merges and freezes across scopes.
- **Done**: closed agents with their delivered result or merged PR, plus their session ID.
- **For the user**: decisions waiting on them.

Use the scope's Herdr space and one tab per agent (`<TAG>: MAIN` and `<TAG>: <task in six words
or fewer>`). Core owns the terminal: closing the window does not stop it. Closing a pane, tab or
space **does** stop its terminals; it is not how you move a live agent. Read `hc --skill` and
`herdr-app --skill` for the installed tools. Use `hc` for terminal lifecycle, `herdr-app` for display,
and `agent://<pid>` for OMP messages. Use explicit addresses or IDs from JSON, never UI focus,
ordinal position, inherited environment of another agent, or a stale ledger entry. The Core
terminal address (`t…`) is not a pane, tab or space ID. Scope coordination to the current local
Core and machine: a remote address cannot be matched to a local PID.

### Shared claim guard

Use one short-held guard across scopes on this machine: `mkdir "$state/.claim"` where `state` is
`~/.local/state/orchestrate`. Create the parent first. Only the successful `mkdir` acquires it.
Record the holder's OMP PID and session ID inside, do the check and ledger reservation, then
remove your owner record and `rmdir` the guard. On contention, do not proceed; ask the holder to
message you when it is free and recheck on wake. Never hold it while waiting for replies,
starting a worker, working on a merge, or deploying. Never clear a guard just because it is old;
verify its holder is no longer live and reconcile incomplete ledger writes first. If ownership
cannot be established, leave it in place and surface the blocker.

## 1. Take the seat

1. Resolve your terminal with `hc get --json "$HC_TERMINAL_ID"`. If OMP's tool shell lacks that
   variable, match your OMP PID (`$$` in OMP's bash tool) against `.foreground.pid` in `hc get`
   for local terminals from `hc ls --json`. A shell tab's `.pid` can be the shell; use the live
   OMP process. No provable match: stop and ask the user to resume this OMP session in Herdr
   (`omp --resume <session-id>`), after stopping the old instance. Never start a duplicate MAIN.
2. Discover Core terminals with `hc ls --json` (`.terminals[].address`) and the window topology
   with `herdr-app ls` (`.spaces[].tabs[].terminals[].terminal`). Match the terminal address, then
   read the space's `.id`, the tab's `.id`, and the terminal's `.pane`. If the window is unavailable,
   Core still runs; report that grouping needs the Herdr window open. Never restart it or Core.
3. Under the shared claim guard, check for another live MAIN in this scope via the ledger and
   `hc ls --json --label "orchestrate.topic=$scope_key" --label orchestrate.role=main`; also
   check MAIN tabs against live terminal identity. If another MAIN exists, release the guard,
   stop and tell the user. Otherwise, label your Core terminal
   `hc label "$main_term" "orchestrate.topic=$scope_key" orchestrate.role=main`, record the seat,
   and release the guard before moving any terminal.
4. Reuse the one local space named `$tag`; if absent, rename your current space when dedicated
   to this scope, or create one without stealing focus. Use JSON strings so a numeric tag stays
   a name. Use MAIN's working directory for `start_dir` unless the user chose another.

   ```sh
   herdr-app do space.rename "$(jq -cn --arg id "$space" --arg name "$tag" '{id:$id,name:$name}')"
   # If a dedicated space is needed instead:
   herdr-app do space.new "$(jq -cn --arg name "$tag" --arg folder "$start_dir" \
     '{name:$name,folder:$folder,tab:"Shell",focus:false}')"
   ```

   Resolve the space ID from the app. If multiple spaces match, disambiguate by verified MAIN
   placement or stop; do not make a duplicate. Group your terminal using the procedure below.
   On resume, resolve terminal and OMP PID afresh by live identity, not old handles. If the MAIN PID
   changed, send its new address to every live ledger agent. Keep any existing ownership and queue.

### Group a terminal without restarting it

- If the terminal already has its own tab in the scope's space, rename that tab. Otherwise, when it
  is visible, use `herdr-app do terminal.park --terminal "$term"` to detach only that pane; the
  program keeps running. The response can be pending: confirm the pane is gone with `herdr-app ls`
  and old placement labels are gone with `hc get --json "$term"` before relabeling. Never close
  the source pane or tab to move it. For a worker, record an unsettled park and finish placement
  on the next wake; do not run it twice. Before parking MAIN itself, arrange for a separate, live
  controller to complete placement if the app returns pending. Without one, leave MAIN attached
  in its existing tab and report that only worker tabs can be grouped.
- Label the live terminal with `hc label "$term" "orchestrate.topic=$scope_key" "herdr.space=$space"
  herdr.tab=` (one command). With no `herdr.tab`, the app adopts the terminal into a new tab in that
  space and enables keep. Look up its new tab and pane by terminal address; confirm the same OMP
  PID/session before updating the ledger. Rename the resulting tab with
  `herdr-app do tab.rename --id "$tab" --name "$title"`. Never report the layout as moved based on
  the label alone. If adoption has not appeared, record the pending placement and reconcile on wake.

## 2. Scout, introduce and group

Read `agent://peers?all&json` at startup and each wake. Identify all MAINs first using
`hc ls --json --label orchestrate.role=main` and their live ledger identities. They are contacts,
never workers to introduce, group, relabel or close. Match remaining peers by explicit assignment
or by their task matching every selected filter. A `<TAG>:` title or latest output (`agent://<pid>`)
can provide evidence. Use `cwd` and Git common dirs to find checkouts and worktrees, not to decide
task membership. Ask plausible but unclear peers what they are working on without asserting
ownership. If a task or peer matches multiple scopes, apply the ownership rule below before
sending instructions or moving it.

Join peers to local Herdr terminals by OMP PID (`hc get --json <address>` → `.foreground.pid`);
for a directly launched agent `.pid` can be the same, but never treat an owning shell's PID as an
OMP PID. Look up tab/pane IDs by terminal address in `herdr-app ls`. An OMP peer with no verified
Herdr terminal can still report ownership. Tell the user it cannot be grouped live; resume it in
Herdr only with their agreement, after the old process has stopped. For agents doing repository
work, check `git -C <worktree> status -sb` and
`gh pr list --repo <owner/repo> --head <branch> --json number,state,url`.

Once this MAIN has reserved the worker in the ledger, write once to its `agent://<pid>`:

> I am MAIN for <scope>; reach me by writing `agent://<main-pid>`. I prevent collisions and decide
> when PRs merge and when we release. Reply with your task in one line; working directory;
> resources you own or plan to change; repo, branch, worktree and PR if applicable; and what you
> wait on. Ask me before changing anything outside your assignment. Request a go before merging
> and wait for it. Never release or deploy yourself. Keep working meanwhile.

Group confirmed in-scope terminals using the procedure above and tag them `orchestrate.role=agent`.
Record replies and ownership. Replies wake the session; end the turn when only a reply is pending.
Do not poll or resend an introduction already delivered to the same OMP session.

## 3. Assign work and prevent collisions

Apply the same ownership rule when adopting a running worker and when dispatching a new one:

1. Match the task against all active scopes. If already owned, keep its owner unless both MAINs
   agree to a handoff. If unowned, route it to the most specific matching scope: a combined
   topic-and-repo scope takes precedence over its broader matches. If matches are incomparable,
   agree who owns the task before acting. Leave unrelated work alone.
2. Before claiming, check proposed writable resources across **all** active scope ledgers, even
   those whose filters do not match the task. For repository work, also check paths in open PRs in
   each affected repository. If ownership overlaps, agree who acts first.
3. Under the shared claim guard, recheck the selected MAIN, the task and resources against
   current ledger reservations. If adopting, also recheck the worker's identity and that it
   has not become a MAIN. If dispatching, generate the session ID below and record it with the
   pending reservation. Reserve before releasing the guard. For a handoff, record it in both
   ledgers under the guard, then tell the worker who owns it. Only the recorded MAIN may
   introduce, relabel, move or start the worker. If a check changes the outcome, release the
   guard before contacting another MAIN.

Open PR check:

```sh
gh pr list --repo <owner/repo> --state open --json number,headRefName,files \
  --jq '.[] | {number, headRefName, files: [.files[].path]}'
```

Give work within an existing owner's area to that agent. One agent owns each ticket, deliverable
or writable resource; for code, one agent also owns each path (within its repo), branch and
worktree. If slices share a writable resource, sequence the changes or fold them together. For a
shared code change, the second agent waits and rebases. Tell both agents and record late overlaps.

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

```sh
hc run --bg --json --keep --outlive-parent --no-notify \
  --name "$name" --cwd "$work_dir" \
  --label "orchestrate.topic=$scope_key" --label orchestrate.role=agent \
  --label "herdr.space=$space" -- "$omp_bin" --session-id "$session_id" "@$brief"
```

Take the terminal `.address` from the launch response. The absolute executable bypasses Core
templates; the fresh `--session-id` bypasses OMP auto-resume. `--outlive-parent` keeps workers
alive if MAIN exits. Use OMP peer messages for coordination. The display label gives the agent a
new tab without injecting a command into a shell or taking user focus.

Pass `--model <exact-id>` and `--thinking <level>` to `omp` only when the user chose them. Otherwise
preserve OMP defaults. Use the user's exact model ID or the current ledger's verified ID, not an old
session log, another topic, or a brief. `no-model` can occur without a process error.

### Verify each launch before admitting it

- `hc get --json "$term"` reports `state: live` and OMP in the terminal. Match its PID and the exact
  generated `session_id` to the peer's `pid` and `sessionId` in `agent://peers?all&json`. Verify
  the peer's `cwd` is the assigned directory.
- `hc read --lines 0 "$term"` shows a real model (not `no-model`) and the brief is executing, or
  MAIN has received the agent's start report and the screen confirms the model. A live process or
  startup idle alone proves neither. Match the user-selected model if one was requested.
- Confirm app placement by terminal address and name the tab. Record the PID, session, terminal,
  and app IDs only after verification. If the window is closed but the agent started, record the
  verified Core terminal and mark layout pending. If still starting, keep the ownership reservation
  and record the address and expected session ID. Reconcile on a peer message or `hc wait "$term"`
  when otherwise blocked, not by polling.
- On confirmed failure, inspect before retrying. Close only the failed terminal you just created
  (`hc kill "$term"` if live, `hc rm "$term"` after it is finished) and only if it has no work to
  preserve. Clear or replace the failed reservation under the shared claim guard only after
  confirming the old worker cannot start or act. Never retry an uncertain launch blindly.

Brief:

```markdown
# <TAG>: <task>

You are one of the agents in <scope>. Write `agent://<main-pid>` to reach MAIN.

## Task
<what, why, and what done looks like>

## Scope
Working directory <path>. For repository edits: repo <repo>, worktree <path>, branch <branch> off <base>.
You own: <paths, ticket or deliverable>. Ask MAIN before changing anything outside that scope.

## Rules
- For any repository edits, use the assigned worktree and the repo's workflow; use the `feature`
  or `bugfix` skill when applicable and installed. Never merge on your own. Get the PR reviewed
  and green, report "ready to merge #<n>", merge only when MAIN answers go, then report "merged #<n>".
- For work with no repository edits, return the agreed deliverable. Ask MAIN for a worktree
  assignment before editing any files meant to be tracked.
- Never release or deploy. Write MAIN when you start, when blocked, when a PR opens or merges,
  and when the task is done. A few lines each.
```

## 4. Merges and releases

All scopes use the same gate for a repository. Use its canonical lowercase `owner/name`; create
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
  need the user's go unless they already authorized them for this scope.

To release the gate, remove only its holder-owned records, `rmdir` it and notify waiters. Never
clear a gate you did not acquire or explicitly recover after verifying the operation has ended.

## 5. Close finished agents

Require an idle OMP peer, no in-flight jobs, and either a delivered result or a task the user
dropped. For agents with repository changes, also require a merged PR unless the user dropped
the task, and a clean, pushed worktree. Check both commands succeed and print nothing:

```sh
git -C "$worktree" status --porcelain
git -C "$worktree" log --oneline '@{u}..'
```

Resolve the terminal again and confirm it is the ledger's OMP session. Use `hc kill "$term"` only for
terminals MAIN created; ask the user before closing a terminal you adopted. Once `hc get` shows
`state: finished`, `hc rm "$term"` removes the record. The app drops the finished terminal's pane;
never close a whole tab or space that may contain someone else's terminal. The OMP session remains
resumable via `omp --resume <session-id>`. Under the shared claim guard, remove only a worktree
MAIN created whose branch merged (`git -C "$repo" worktree remove "$worktree"`). First check that
no live worker, pending assignment or job uses it as a working directory or read-only input.
Keep non-repository deliverables available. Move the row to **Done**. Never close an agent with
work that has not been handed off, committed or merged: ask it to finish or ask the user.

## 6. Report to the user

After each state change and on request, show one table:

| Agent | Task | Repo / branch or working directory | PR (if any) | State | Needs |
|---|---|---|---|---|---|

Bring the user only decisions that need them: conflicts ordering cannot solve, scope changes,
and production releases. Never ask what the ledger or tools answer.
