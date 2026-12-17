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
  omp sessions running inside cmux on macOS. Reaches other omp agents through `agent://peers` and
  by writing `agent://<pid>`; drives cmux through its CLI (`workspace`, `workspace-group`, `top`,
  `read-screen`); uses the GitHub CLI for pull requests. Without cmux it cannot spawn or group
  agents: say so and stop.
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

- **Agents**: name, pid, session id, workspace ref, repo, worktree and branch, owned paths, PR, state.
- **Merge queue** per repo, in the order PRs may merge.
- **Releases** pending, and any merge freeze in force.
- **Done**: closed agents with their merged PR and session id.
- **For the user**: decisions waiting on them.

## 1. Take the seat

```sh
export CMUX_QUIET=1                         # silences cmux deprecation notices
cmux identify --json                        # caller.workspace_ref = your workspace
cmux top --all --processes --format tsv     # maps every omp pid to its workspace
```

In the `top` output, a `process <pid> <surface> omp` row ties a pid to a surface, a `surface` row
ties the surface to a pane, a `pane` row ties the pane to a workspace. Your pid is the `omp` process
on your own surface.

1. Rename your workspace: `cmux workspace rename <your-ws> --title "<TAG>: MAIN"`.
2. Find the group: `cmux workspace-group list --json`, the one whose `name` is `<TAG>`. None:
   `cmux workspace-group create --name <TAG> --from <your-ws> --idempotency-key orchestrate-<topic> --json`.
   The first `--from` workspace is the anchor, so the group header is your own row. Note its `ref`
   (`workspace_group:N`).
3. Another live `<TAG>: MAIN` workspace in the group means a second orchestrator: stop and tell the
   user.

## 2. Scout

Read `agent://peers?all&json`: one entry per running omp main agent, with `pid`, `cwd`, `title`,
`status` and `sessionId`. Join it with the `top` output to get each agent's workspace.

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
4. Spawn the agent in the group:

   ```sh
   cmux workspace create --group <group-ref> --group-placement end \
     --name "<TAG>: <task>" --cwd <worktree> --command "omp @<brief-path>" --focus false
   ```

   It prints `OK workspace:N`. The command is typed into a login shell, so `omp` resolves from
   `PATH`.
5. Find the new pid with `cmux top` (the `omp` process on the new workspace's surface) and add the
   ledger row. If it has not reported after its first turn, read `agent://<pid>`.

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
