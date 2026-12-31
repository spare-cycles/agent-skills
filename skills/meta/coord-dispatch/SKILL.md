---
name: coord-dispatch
description: >-
  Assigns a task to an attached worker or launches a new worker from a Coordinate MAIN.
  Use only when the user explicitly invokes `/coord-dispatch` with a task.
compatibility: Requires the coordinate skill and the do meta-skill in each new worker's environment.
---

# Dispatch a coordinated worker

Run `/coord-dispatch <task>` in the MAIN session that should own the work. If the task is
missing, ask for it before changing anything.

Load `coordinate`. Verify that the current OMP session is the recorded MAIN before assigning
work. If it is not, tell the user to run the command in the intended MAIN, or to run
`/coordinate` first to start a new one. Do not select or create a MAIN implicitly.

Follow `coordinate`'s “Assign work and prevent collisions” procedure, including launch
verification. Give work in an existing owner's area to that worker. For a new worker, reserve
the assignment before launch and use `/do` as the first token of its initial prompt, before
the brief. Never launch with a bare brief. Verify the worker before reporting it started.
If the launch is pending, report it as pending. Do not perform the task yourself.
