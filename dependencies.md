# Skill dependencies

Which skill reaches for which other one. Solid arrow: required. Dotted: recommended, or a pointer the
skill still runs without.

```mermaid
flowchart LR
  cbt-expert -.->|loads| cbt
  french-insurance-law-expert -.->|loads| french-insurance-law
  call-cbt-agent -->|dispatches| cbt-expert
  call-french-insurance-law-agent -->|dispatches| french-insurance-law-expert
```

The pipeline skills (`do`, `feature`, `campaign`, `bugfix`, `research`, `sanitize`) live in
`Les-Sherpas/agent-skills` and call skills from here (`write-plan`); their map is in that repo's
`dependencies.md`.
