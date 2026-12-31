# Skill dependencies

Which skill reaches for which other one. Solid arrow: required. Dotted: recommended, or a pointer the
skill still runs without.

```mermaid
flowchart LR
  cbt-expert -.->|loads| cbt
  french-insurance-law-expert -.->|loads| french-insurance-law
  quality-scout -.->|loads| assess-true-quality
  call-cbt-agent -->|dispatches| cbt-expert
  call-french-insurance-law-agent -->|dispatches| french-insurance-law-expert

  assess-true-quality -.->|routes to| call-cbt-agent
  assess-true-quality -.->|routes to| call-french-insurance-law-agent
```

`Les-Sherpas/agent-skills` is a separate catalog. Install public prerequisites from this catalog
when using Sherpas workflows that call them: `write-plan` for planning, `strip-legacy-content`
for the first pass of document refinement, and `typescript-practices` for the TypeScript lens
in `sanitize`. Its `dependencies.md` maps those workflows.

`orchestrate` briefs the agents it spawns to use `feature` or `bugfix` when installed. It follows
the target repo's documented release workflow and does not require either skill.
