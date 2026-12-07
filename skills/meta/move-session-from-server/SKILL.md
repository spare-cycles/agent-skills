---
name: move-session-from-server
description: >-
  Brings an omp session back from the coding server to the laptop: stops the server's omp once its
  turn has ended, carries the branches back by git bundle, the uncommitted and untracked files,
  extra files and the transcript with its subagent transcripts, then resumes the session on the
  laptop. The reverse of move-session-to-server. Use when the user says "bring the session back",
  "move it back to my laptop", "rapatrie la session", "continue locally", or wants to pick up on
  the laptop a run that was handed to the server.
compatibility: >-
  omp sessions (transcripts under ~/.omp/agent/sessions, resumed with `omp --resume`). Run on the
  macOS laptop; ssh alias to the server with key auth (default `coding-server`), omp and uv on the
  laptop, tmux only for --tmux. Never pushes to a git remote.
---

# Move session from server

One script does the work: `scripts/pull_session.py` (run with `uv run`, no dependencies). It runs
on the laptop and reaches the server over ssh; nothing has to reach back to the laptop.

```sh
S=~/.agents/skills/move-session-from-server/scripts/pull_session.py
uv run $S list   [--host coding-server]
uv run $S probe  [--host coding-server] [--session S] [--branch B ...] [--tmux NAME] [--force]
uv run $S pull   [same] [--extra PATH ...] [--note-file F] [--keep-tmux] [--dry-run]
```

`--session` takes the server tmux session name, the session id (or its tail), or the server
transcript path. Omitted, it picks the only omp session running on the server. The laptop layout
mirrors the server's under the laptop home: a worktree stays a worktree of the same main clone
(cloned from `origin` when absent).

## Steps

1. **Find the session.** `uv run $S list` shows the server's sessions written in the last two days:
   live ones with their omp pid and tmux session, then stopped ones.
2. **Probe.** `uv run $S probe --session <S>`. It changes nothing and prints the plan and any
   `BLOCKED` line:
   - server session mid-turn: its omp is still working. Wait for the turn to end (re-run `probe`)
     rather than `--force`, which cuts the turn and loses its unfinished tool calls. When the user
     wants it stopped now, attach to it first and ask it to stop and save its state.
   - a laptop omp holds the transcript: that session must be closed first, or the two diverge.
   - laptop worktree on another branch, or a diverged branch: ask the user.
   - no live session matches `--session`: `list` shows the stopped ones too; pass the exact stem or
     transcript path from it.
3. **Hand-off note** (optional) to a temp file: what the user wants next, anything the server
   session saved that matters. Server state files it wrote under `/tmp` or elsewhere travel with
   `--extra <server path>` (`~/` means the server home); text files get the server home rewritten.
4. **Pull.** `uv run $S pull --session <S> [--note-file F] [--extra P ...] [--tmux NAME]`.
   - Stops the server omp (SIGTERM, then SIGKILL after 20 s) and closes its tmux session unless
     `--keep-tmux`. Its subagents, background jobs and eval kernels end with it.
   - Bundles the branches on the server and fetches them; fast-forward only, a diverged branch
     stops it. Applies the uncommitted changes and extracts the untracked files.
   - Backs up the laptop's older copy of the transcript (printed in the resume prompt), then
     replaces it with the server's, lock files excluded.
   - Prints the `omp --resume` command, or with `--tmux NAME` starts it in a new local tmux
     session. `--dry-run` prints every step without running any.
5. **Hand over.** Give the user the resume command (run it in a terminal) or the tmux attach
   command. Do not resume the pulled session from inside the agent's own shell: omp kills every
   process carrying the agent's session variables when that agent session ends; the script's tmux
   launch strips them.
6. **When the server is unreachable.** A timed-out ssh or a dead SOCKS route is a network fact,
   not a script bug (see `move-session-to-server` step 6). `pull` needs the server; `list` and
   `probe` fail the same way. Report it and retry once the server answers.

## Facts the script relies on

- A live omp session is a process holding its transcript open (`lsof -t -- <file>.jsonl`);
  `.<name>.jsonl.lock.os` files stay behind after omp exits, so they prove nothing.
- A turn has ended when the transcript's last message is an assistant message whose `stopReason`
  is not `toolUse`, and the file has not been written for a few seconds.
- The session directory name is derived from the home-relative cwd, so it is identical on both
  machines. Paths inside the transcript keep the server home; the resume prompt says so.
- A non-interactive ssh shell on the server has no Homebrew on `PATH`; every server command exports
  it first. Files travel by `tar` over ssh, so neither side needs a matching rsync.
- The pull is destructive on the server (it stops that omp) but read-only on the laptop until the
  transcript is replaced, where the older copy is backed up first. Run `pull` once; a second run
  after the server omp is gone has nothing to stop and will refuse a stopped session unless you
  pass it explicitly.
