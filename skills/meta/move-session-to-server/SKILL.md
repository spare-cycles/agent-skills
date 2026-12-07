---
name: move-session-to-server
description: >-
  Moves the running omp session from the laptop to the coding server and resumes it there in a
  detached tmux session: installs the missing toolchain, carries the branches by git bundle, the
  uncommitted and untracked files, skills, extra files and the transcript with its subagent
  transcripts. Use when the user says "move this session to coding-server", "continue on the
  server", "déplace la session sur le serveur", "hand this off to my coding server", or wants a
  long run to keep going with the laptop closed.
compatibility: >-
  omp sessions (transcripts under ~/.omp/agent/sessions, resumed with `omp --resume`). macOS laptop
  and server, ssh alias to the server with key auth (default `coding-server`), Homebrew and omp
  installed on the server, uv locally. Never pushes to a git remote.
---

# Move session to server

One script does the work: `scripts/move_session.py` (run with `uv run`, no dependencies). It reads
the session from `$PI_SESSION_FILE` and the repository from the session's own `cwd`, so it works
from any directory.

```sh
S=~/.agents/skills/move-session-to-server/scripts/move_session.py
uv run $S probe  [--host coding-server] [--tmux NAME] [--branch B ...] [--brew F ...]
uv run $S move   [same] [--extra PATH ...] [--note-file F] [--env K=V ...] [--dry-run]
uv run $S status [--host coding-server] [--tmux NAME]
```

The server layout mirrors the laptop's under its own home: `~/workspace/...` here is
`~/workspace/...` there, a linked worktree stays a linked worktree of the same main clone (cloned
from `origin` when absent). The tmux session defaults to `omp-<worktree dir>`.

## Steps

1. **Quiesce.** The move copies files, not processes. Before it:
   - Stop every running subagent and background job (`proc://<id>/kill`). Note what each was doing
     and what it still owed (an unfinished check, an uncommitted edit).
   - Eval kernels, their variables and in-memory bookkeeping (todo state lives in the transcript;
     anything else does not) do not survive. Save what the resumed session needs to a file, and
     pass it with `--extra`.
   - Running services (dev servers, watchers) are not carried; note them.
2. **Probe.** `uv run $S probe`. It changes nothing and prints the plan: clone, worktree, tools,
   skills, session state, tmux name. Any `BLOCKED` line stops the move; resolve it:
   - session already live on the server: it was moved before; never `--force` unless the user
     says the server copy is dead.
   - tmux name in use: pass `--tmux <other>`.
   - server worktree on another branch, or a diverged branch: ask the user.
   - `probe` also needs `$PI_SESSION_FILE` (or `--session-file`) and a repository `cwd`, so run it
     from inside omp, not a bare shell; `uv` must be on the laptop.
3. **Write the hand-off note** to a temp file: what was in progress, what the stopped agents owed,
   where saved state lives on the server, what to do next. Use server paths (`/Users/<server
   user>/...`, shown as `server` in the probe). The script adds the generic facts itself (what was
   carried, what was not).
4. **Move**, as the last tool call of the turn, since transcript lines written after it stay on the
   laptop: `uv run $S move --note-file <note> [--extra <state file> ...] [--branch <other> ...]`.
   It installs missing Homebrew formulas (tmux, uv, rustup with the laptop's Rust version and
   cargo tools, bun, node/pnpm from the lockfiles), syncs branches (fast-forward only; a diverged
   branch stops it), applies the uncommitted changes, copies untracked files, skills, global
   `AGENTS.md`/rules (existing server files kept), extras (laptop home rewritten in text files),
   then the transcripts, and starts `omp --resume` in tmux. It prints the tmux pane after 20 s.
   `--dry-run` prints every remote command without running any.
5. **Hand over.** Check the pane shows the resumed session working (`uv run $S status`). Tell the
   user how to attach: `ssh <host> -t /opt/homebrew/bin/tmux attach -t <name>`. Then stop: do no
   further work in the laptop session, or both copies edit the same branch. The laptop session
   cannot kill itself; tell the user to close it and never resume it locally.
6. **When the server is unreachable.** `ssh <host>` timing out (`Operation timed out`) or the
   Tailscale SOCKS route down (`nc: connection failed, SOCKS error 1`) is a network fact, not a
   script bug: `tailscale status` can still list the peer as `active` while `tailscale ping` gets
   no reply (the Mac slept, or the route died). Do not start the move; report it and retry once
   `ssh -o BatchMode=yes <host> hostname` answers.

## Facts the script relies on

- A non-interactive ssh shell on the server has no Homebrew on `PATH`; every remote command and the
  launcher export `/opt/homebrew/bin`, rustup and `~/.cargo/bin` first. Plain `ssh host tmux ...`
  fails with "command not found".
- The session directory name is derived from the home-relative cwd, so it is identical on both
  machines; lock files (`.<name>.jsonl.lock*`) are never copied.
- A live session is an `omp` process holding its transcript open (`lsof -t -- <file>.jsonl`). The
  `.<name>.jsonl.lock.os` files stay behind after omp exits, so they prove nothing.
- Nothing is pushed: branches travel in a git bundle. Ignored files (build caches, `target/`,
  `node_modules/`, coverage) are not copied; the server rebuilds them.
- `probe` and `status` are read-only and safe to repeat. Run `move` exactly once per hand-off: a
  second run is a second copy, and both sessions then edit the same branch.
