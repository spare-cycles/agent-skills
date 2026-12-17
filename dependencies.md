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
  assess-true-quality -.->|routes to| cite-or-refuse
  assess-true-quality -.->|routes to| fact-check-document
  assess-true-quality -.->|routes to| call-french-insurance-law-agent
  cbt -.->|sourcing discipline| cite-or-refuse

  refine-document -->|pass 1| strip-legacy-content
  refine-document -.->|pass 2| cite-or-refuse
  refine-document -.->|pass 2| fact-check-document
  execute-autonomously -->|re-hardens a plan with| harden-plan
```

The pipeline skills (`do`, `feature`, `campaign`, `bugfix`, `research`, `sanitize`) live in
`Les-Sherpas/agent-skills` and call skills from here (`write-plan`, `harden-plan`,
`debug-systematically`, `scan-code-quality`, `refine-document`,
`fact-check-document` and every `<language>-practices`); their map is in that repo's
`dependencies.md`.

`orchestrate` briefs the agents it spawns to use `feature` or `bugfix` from that repo, and releases
through a release skill such as `ship-production` when the repo has one; it runs without them.

The Minecraft skills (`answer-minecraft`, `answer-create-mod`) live in `spare-cycles/copain-skills`;
`answer-minecraft` points to `cite-or-refuse` from here for sourcing discipline on other topics.
