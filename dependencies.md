# Skill dependencies

Which skill reaches for which other one. Solid arrow: required. Dotted: recommended, or a pointer the
skill still runs without.

```mermaid
flowchart LR
  subgraph separate["Separately installed specialists and corpus skills"]
    cbt-expert -->|loads| cbt
    french-insurance-law-expert -->|loads| french-insurance-law
  end

  quality-scout -.->|loads| assess-true-quality
  call-cbt-agent -.->|dispatches if available| cbt-expert
  call-cbt-agent -->|uses directly if not delegated| cbt
  call-french-insurance-law-agent -.->|dispatches if available| french-insurance-law-expert
  call-french-insurance-law-agent -->|uses directly if not delegated| french-insurance-law

  assess-true-quality -.->|routes to| call-cbt-agent
  assess-true-quality -.->|routes to| call-french-insurance-law-agent
```

With no corpus installed, the wrapper reports that specialist coverage is unavailable.

`Les-Sherpas/agent-skills` is a separate catalog. Install `strip-legacy-content` from this catalog
for the first pass of document refinement and `typescript-practices` for the TypeScript lens
in `sanitize`. The Sherpas catalog's `dependencies.md` maps those workflows.

`orchestrate` briefs the agents it spawns to use `feature` or `bugfix` when installed. It follows
the target repo's documented release workflow and does not require either skill.
