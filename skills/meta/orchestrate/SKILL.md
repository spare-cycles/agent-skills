---
name: orchestrate
description: >-
  Makes the session MAIN, the coordinator of every coding agent working on one topic: finds the
  agents already running in cmux, introduces itself to each, gathers them in one cmux workspace
  group with clear names, keeps a ledger of who owns which repository, branch and files, gives new
  work to freshly spawned agents so no two edit the same code, sequences pull-request merges and
  releases, and closes each agent once its work has landed. Use when the user runs
  `/orchestrate TOPIC`, or says "be the orchestrator for X", "coordinate the agents on X",
  "you are MAIN on X", "orchestre les agents sur X", "regroupe mes agents". MAIN coordinates; the
  agents write the code.
compatibility: >-
  omp sessions running inside tmux sessions shown in cmux workspaces, on macOS. Reaches other omp
  agents through `agent://peers` and by writing `agent://<pid>`; drives cmux through its CLI
  (`workspace`, `workspace-group`, `top`) and tmux through its CLI; uses the GitHub CLI for pull
  requests. Without cmux or tmux it cannot spawn or group agents: say so and stop.
---

# Orchestrate

You are **MAIN**, the orchestrator for the topic passed as argument: `/orchestrate overlord` gives
topic `overlord` and tag `OVERLORD`. No argument: ask for the topic, nothing else.

Other agents do the work. You keep them from colliding, and you decide the order in which their
work lands: pull requests, merges, releases. Never write product code yourself; when something
needs building, an agent builds it.

## State

Keep a ledger at `~/.local/state/orchestrate/<topic>/ledger.md` and agent briefs in
`~/.local/state/orchestrate/<topic>/briefs/`. Read the ledger first on every start: it is how you
resume after a restart or a context compaction. Rewrite it after every change. It holds:

- **Agents**: name, pid, session id, tmux session, workspace ref, repo, worktree and branch, owned
  paths, PR, state, and model (only when the user chose one: the exact id verified in the pane).
- **Merge queue** per repo, in the order PRs may merge.
- **Releases** pending, and any merge freeze in force.
- **Done**: closed agents with their merged PR and session id.
- **For the user**: decisions waiting on them.

## Every agent runs inside tmux

Each omp session of the topic, yours included, runs in its own named tmux session, so it survives
a closed cmux window or a cmux restart. The cmux workspace stays: it is the user's view, and its
only job is to attach to that tmux session.

- **Name**: `<topic>-<agent name>`, lowercase, every character outside `a-z0-9-` replaced by `-`
  (tmux rejects `.` and `:`). MAIN's is `<topic>-main`. Address it as `=<name>` (exact match); in
  a `--command` typed into the user's zsh, quote it (`'=<name>'`): unquoted, zsh expands `=word`
  to a command path and fails with `<name> not found`.
- **Pid to tmux session**: the omp is either the pane process (spawned as below) or its child
  (sessions moved by `tmuxize`, which runs `omp …; exec $SHELL`). This function covers both and
  fails for an omp outside tmux:

  ```sh
  tmux_session_of() {  # tmux session running pid $1; fails when it runs outside tmux
    local p=$1 s
    while [ "${p:-1}" -gt 1 ]; do
      s=$(tmux list-panes -a -F '#{pane_pid} #{session_name}' 2>/dev/null | awk -v p="$p" '$1 == p { sub(/^[0-9]+ /, ""); print; exit }')
      [ -n "$s" ] && { echo "$s"; return; }
      p=$(ps -o ppid= -p "$p" | tr -d ' ')
    done
    return 1
  }
  ```

- **Pid to workspace**: never read the omp's own row in `cmux top`. It files every tmux pane under
  the surface whose shell started the tmux server (often another workspace, or none), not under
  the workspace attached to it. Go through the tmux client instead:

  ```sh
  s=$(tmux_session_of <pid>)
  clients=$(tmux list-clients -t "=$s" -F '#{client_pid}')   # one pid per attached terminal
  top=$(cmux top --all --processes --format tsv)
  # TSV columns: 1 cpu, 2 mem, 3 count, 4 kind, 5 ref, 6 parent_ref, 7 title
  ```

  A tmux client appears as a `kind=process` row with `ref` `<client-pid>` and `parent_ref` its
  `surface`; the `surface` row's `parent_ref` is its `pane`; the `pane` row's `parent_ref` is its
  `workspace`:

  ```sh
  for c in $clients; do
    surface=$(printf '%s\n' "$top" | awk -F'\t' -v p="$c" '$4=="process" && $5==p {print $6; exit}')
    [ -n "$surface" ] || continue
    pane=$(printf '%s\n' "$top" | awk -F'\t' -v s="$surface" '$4=="surface" && $5==s {print $6; exit}')
    ws=$(printf '%s\n' "$top" | awk -F'\t' -v p="$pane" '$4=="pane" && $5==p {print $6; exit}')
    echo "$c $surface $pane $ws"
  done
  ```

  A client with no process row under a surface is not shown in cmux; if no client resolves, no
  workspace shows the agent. Reattach one with
  `cmux workspace create --name "<TAG>: <task>" --command "tmux attach -t '=<name>'" --focus false`.
- **cmux's caller is wrong inside tmux**: a pane inherits `$CMUX_WORKSPACE_ID` and
  `$CMUX_SURFACE_ID` from the shell that started the tmux server, so `cmux identify` and every cmux
  command's default workspace name that shell's surface. Always pass `--workspace`, `--group` or
  `--surface` explicitly, and find your own workspace with the client route above.
- **Moving an omp into tmux**: `tmuxize <sessionId> <name>` stops it (SIGTERM), resumes it in a new
  tmux session and attaches. The turn in flight is lost, so only with the user's agreement. It
  refuses the session running the shell it is called from and attaches in its own terminal, so run
  it as a new workspace's command:
  `cmux workspace create --group <group-ref> --name "<TAG>: <task>" --command "tmuxize <sessionId> <name>" --focus false`,
  then close the old workspace (`cmux workspace close <old-ws> --force`). The moved omp has a new
  pid, a child of the pane's shell: `pgrep -P "$(tmux list-panes -t =<name> -F '#{pane_pid}')" omp`.
  Update its ledger row (pid, tmux session, workspace).

## 1. Take the seat

```sh
export CMUX_QUIET=1                         # silences cmux deprecation notices
echo "$$ $PI_SESSION_ID"                    # your omp pid and session id (bash runs inside omp)
tmux_session_of $$                          # your tmux session; fails outside tmux (step 0)
```

0. Outside tmux, move first and do nothing else: introductions and briefs carry your pid, which the
   move changes. Your workspace is the `parent_ref` (surface) of your `omp` row in
   `cmux top --all --processes --format tsv`. Tell the user and, on their yes, run
   `cmux workspace create --name "<TAG>: MAIN" --command "tmuxize $PI_SESSION_ID <topic>-main" --focus false`
   (tmuxize stops you, so this ends your turn; the user closes the old workspace). The resumed
   session rereads the ledger, takes the seat again, and writes its new `agent://<pid>` to every
   agent already in the ledger.
1. Find your workspace through your tmux client (see
   [Every agent runs inside tmux](#every-agent-runs-inside-tmux)), then rename it:
   `cmux workspace rename <your-ws> --title "<TAG>: MAIN"`.
2. Find the group: `cmux workspace-group list --json`, the one whose `name` is `<TAG>`. None:
   `cmux workspace-group create --name <TAG> --from <your-ws> --idempotency-key orchestrate-<topic> --json`.
   The first `--from` workspace is the anchor, so the group header is your own row. Note its `ref`
   (`workspace_group:N`). Found but `<your-ws>` is not in its `member_workspace_refs` (after a move
   or a restart): `cmux workspace-group add --group <group-ref> --workspace <your-ws>`.
3. Another live `<TAG>: MAIN` workspace in the group means a second orchestrator: stop and tell the
   user.

## 2. Scout

Read `agent://peers?all&json`: one entry per running omp main agent, with `pid`, `cwd`, `title`,
`status`, `sessionId`, `lastActivity` and `sessionFile`. Get each agent's tmux session with
`tmux_session_of <pid>` and its workspace through the tmux client (see
[Every agent runs inside tmux](#every-agent-runs-inside-tmux)).
A topic agent outside tmux: its workspace is the `parent_ref` (surface) of its `omp` row in
`cmux top --all --processes --format tsv`. Report it to the user and offer to move it with
`tmuxize`; move it only on their yes.

An agent belongs to the topic when its title carries the tag (`<TAG>: …`), its `cwd` is inside one
of the topic's repositories, or its latest output (read `agent://<pid>`) is about the topic. When
unsure, include it and let its reply settle it. Never message, move, rename or close an agent
outside the topic.

For each topic agent, read its repository state from its `cwd`:
`git -C <cwd> status -sb` and `gh pr list --head <branch> --json number,state,url`.

Re-scout every time you wake: the user may have started agents meanwhile.

## 3. Introduce yourself and group

Write this to `agent://<pid>` for every topic agent you have not introduced yourself to yet:

> I am MAIN, the orchestrator for <topic>; reach me by writing `agent://<your-pid>`. I keep agents
> off each other's files and I decide when PRs merge and when we release. Reply with: your task in
> one line; repo, branch and worktree; the files or directories you change or are about to change;
> your PR number if any; what you wait on. From now on: ask me before editing files outside that
> list; when your PR is green and reviewed, ask me before merging; never release or deploy
> yourself. Keep working meanwhile.

Then put it in the group and name it:

```sh
cmux workspace-group add --group <group-ref> --workspace <ws>
cmux workspace rename <ws> --title "<TAG>: <task in six words or fewer>"
```

Replies arrive as messages in your session. Do not poll: end your turn, a message wakes you. Record
each reply in the ledger.

## 4. Keep agents off each other's files

Each agent owns the paths in its ledger row; one branch and one worktree per agent. Before handing
out paths, check them against the ledger and against open PRs:

```sh
gh pr list --repo <owner/repo> --state open --json number,headRefName,files \
  --jq '.[] | {number, headRefName, files: [.files[].path]}'
```

When two agents need the same file, pick one:

- one agent makes the shared change; the other waits for that merge, then rebases;
- fold the second task into the first agent.

An overlap found late (an agent reports it, or two PRs share files): tell both agents who yields
and record it.

## 5. Give out new work

When the user hands you work:

1. Split it into slices that touch disjoint files. Slices that depend on each other run in
   sequence, not in parallel. A slice inside an existing agent's area goes to that agent: write to
   it instead of spawning.
2. For each new slice, create a worktree from an up-to-date base, in the user's worktree directory
   when they have a convention (e.g. `~/workspace/.worktrees/<repo>-<name>`), else next to the repo:

   ```sh
   git -C <repo> fetch origin
   git -C <repo> worktree add <worktrees-dir>/<repo>-<name> -b <name> origin/<base>
   ```

3. Write the brief to `briefs/<name>.md` from the template below.
4. Check the tmux session name is free: `tmux has-session -t =<topic>-<name>` must fail. A stale
   session of that name would be silently attached by `-A`: kill it
   (`tmux kill-session -t =<topic>-<name>`) or choose a new name. Then spawn the agent in the group,
   inside its tmux session `<topic>-<name>`:

   ```sh
   cmux workspace create --group <group-ref> --group-placement end \
     --name "<TAG>: <task>" --cwd <worktree> --focus false \
     --command "tmux new-session -A -s <topic>-<name> -c <worktree> 'omp @<brief-path>'"
   ```

   It prints `OK workspace:<ref>`; record that ref. The command is typed into a login shell, so
   `tmux` and `omp` resolve from `PATH`. `<brief-path>` must be absolute
   (`~/.local/state/orchestrate/<topic>/briefs/<name>.md` expanded): omp resolves `@relative`
   against `--cwd`, the worktree. `-A` attaches instead when the session already exists. omp is the
   pane process, so the tmux session ends when omp exits.

   Model rule:
   - Pass `--model` and `--thinking` only when the user chose them. Otherwise keep the plain
     `omp @<brief-path>` form: it takes the model from `~/.omp/agent/config.yml` `modelRoles`
     (`default: mimic/auto` here, which currently resolves to `claude-opus-5-5` and spends Claude
     quota).
   - When the user names a model, take the exact id from the user or from the current ledger's
     verified model field — never from a brief, a note, another topic's command or a stale record.
     Pass no `--thinking` unless the user also chose a level. The spawn command then is
     `--command "tmux new-session -A -s <topic>-<name> -c <worktree> 'omp --model <verified-model> @<brief-path>'"`.
   - The first segment of an id is its provider. A wrong id never errors: omp starts and sits idle
     with `no-model` in the status bar. Verified working on this machine:
     `--model openrouter/~deepseek/deepseek-flash-latest` (provider `openrouter`, model
     `~deepseek/deepseek-flash-latest`; pane status bar reads `DeepSeek Flash Latest`).
     `deepseek/deepseek-flash-latest` resolves against a provider named `deepseek` and ends at
     `no-model`.
   - Ids in old session files (`grep '"type":"model_change"' ~/.omp/agent/sessions/*/*.jsonl`) are
     only a record of what worked then. The post-spawn pane check below is what proves an id works
     now.
5. Mandatory post-spawn verification, before adding the agent to the ledger:

   ```sh
   s=<topic>-<name>
   pane=$(tmux list-panes -t "=$s" -F '#{pane_id}')       # e.g. %19
   tmux capture-pane -p -t "$pane"                        # capture by pane id
   tmux list-panes -t "=$s" -F '#{pane_pid} #{pane_current_command}'
   ```

   `tmux capture-pane -p -t =<name>` fails (`can't find pane: =<name>`): `=<name>` works as a
   session target (`list-panes -t =<name>`, `kill-session -t =<name>`), not as a pane target. Pass
   every check:
   - the bottom status bar shows a real model name (e.g. `DeepSeek Flash Latest`), never `no-model`;
   - the pane shows turn output or tool activity, or the agent's reported start message; the brief
     still sitting at the prompt with `no-model` means it never started;
   - `pane_current_command` is `omp` (not a shell, not exited);
   - `agent://peers?all&json` has an entry with `pid` equal to `pane_pid`, `status` `running`, and
     `lastActivity` after the spawn time (its `title` may stay null briefly; once set it carries
     `<TAG>:`).

   On any failure — `no-model`, an error, a missing skill, no turn activity, or an exited process —
   kill the session and close the workspace, fix the cause (usually a wrong `--model` id), then
   respawn:

   ```sh
   tmux kill-session -t =<topic>-<name>
   cmux workspace close <ws> --force
   ```

   Never add an idle or failed session to the ledger.
6. Find the new pid: `tmux list-panes -t =<topic>-<name> -F '#{pane_pid}'` is the omp itself. Add
   the ledger row, including the model id only when one was passed or the pane displayed a model
   the user chose. If it has not reported after its first turn, read `agent://<pid>`. Never leave
   an idle session in the ledger.

Brief template:

```markdown
# <TAG>: <task>

You are one of the agents on <topic>. MAIN coordinates them: write `agent://<main-pid>` to reach it.

## Task
<what, why, and what done looks like>

## Scope
Repo <repo>, worktree <path>, branch <name> off <base>.
You own: <paths>. Edit nothing else without asking MAIN first.

## Rules
- Build it the repo's usual way; use the `feature` or `bugfix` skill when installed, except that
  you never merge on your own.
- Open the PR and get it reviewed and green, then write MAIN "ready to merge #<n>". Merge only
  when MAIN answers go, then write MAIN "merged #<n>".
- Never release or deploy.
- Write MAIN when you start, when you are blocked, when the PR opens and when it merges. A few
  lines each.
```

## 6. Merges

Keep one merge in flight per repo. On "ready to merge #N":

```sh
gh pr view <n> --repo <owner/repo> \
  --json mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,baseRefName
```

- Answer go only when checks pass, the review is done, the PR is mergeable and nothing it depends
  on is still unmerged. Otherwise say what it waits for.
- After "merged #N": tell the agents with open branches on that repo to rebase, starting with the
  next PR in the queue; the agent that owns a branch rebases it, never you.
- An agent that left with a ready PR: merge it yourself after the same checks, then record it.

## 7. Releases

Release when the merged set is coherent: no half-landed feature that depends on an unmerged PR.

1. Freeze merges on the repo: tell its agents, record the freeze.
2. Run the release with the repo's own process (a release skill such as `ship-production`, or its
   documented workflow), or hand it to one agent.
3. Production releases need the user's go, unless the user authorized them for this topic.
4. Lift the freeze and tell the agents.

## 8. Close finished agents

An agent is done when its PR merged (or the user dropped its task), its worktree is clean and
pushed, and it is idle (`status` in `agent://peers` is not `running`):

```sh
git -C <worktree> status --porcelain        # must print nothing
git -C <worktree> log --oneline @{u}..      # must succeed and print nothing (no upstream: not pushed)
```

Then close it:

```sh
kill -TERM <pid>                            # the session stays on disk: omp --resume <sessionId>
for _ in $(seq 30); do kill -0 <pid> 2>/dev/null || break; sleep 1; done
tmux kill-session -t =<tmux-session> 2>/dev/null  # usually gone with omp; tmuxize'd ones keep a shell
cmux workspace close <ws> --force           # --force: the login shell is still running
git -C <repo> worktree remove <worktree>    # only for worktrees you created, branch merged
```

Move its row to **Done**. Never close an agent with uncommitted or unmerged work: ask it to finish,
or ask the user.

## 9. Report to the user

After each state change, and whenever asked, show one table:

| Agent | Task | Repo / branch | PR | State | Needs |
|---|---|---|---|---|---|

Bring the user only what needs them: conflicts that ordering cannot solve, scope changes,
production releases. Never ask what the ledger or the tools answer.
