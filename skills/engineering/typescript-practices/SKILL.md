---
name: typescript-practices
description: >-
  Applies TypeScript and Node.js rules and toolchain gates (tsc, typescript-eslint, Prettier or
  Biome, tests with LCOV coverage, package audit, knip) when writing, fixing, reviewing or auditing
  TypeScript code. Covers compiler strictness, the TypeScript 6/7 config changes, type escape
  hatches, parsing at boundaries, exhaustive unions, promise and process safety, module and
  published-type hygiene, dangerous APIs and dead dependencies. Use when editing .ts/.tsx/.mts/.cts
  files, when asked to review or harden a TypeScript package, or when the sanitize pipeline detects
  TypeScript in a repository.
compatibility: >-
  Expects Node.js with the project's package manager (npm, pnpm, Yarn or Bun) and its installed
  devDependencies; gates use tsc, ESLint with typescript-eslint, Prettier or Biome, the project's
  test runner, knip, and the manager's audit command (network).
metadata:
  language: typescript
  extensions: ".ts .tsx .mts .cts"
  manifests: "tsconfig.json"
---

# TypeScript practices

Rules and gates for TypeScript (5.x through 7.0) compiled or checked by `tsc`, running on Node.js or
shipped through a bundler. Review React components, hooks and JSX typing separately against the
project's framework conventions and the documentation for its installed version. Plain `.js` files are out of scope
except where a gate checks them as part of a TypeScript package.

## Read the project first

The project's own configuration wins. Find every package root, then read each one before judging.

**Package roots.** A root is a directory holding a `tsconfig.json`. List them with
`git ls-files '*tsconfig.json'` (tracked files only, so `node_modules/`, `dist/`, `build/`,
`coverage/`, generated and vendored trees are excluded; also skip any directory that is another
language's build output, such as `target/` or `.venv/`). Treat workspace roots first: a
`package.json` with `workspaces`, a `pnpm-workspace.yaml`, or a tsconfig with `references` (then
`tsc -b` from that root builds its referenced projects). A TypeScript file belongs to the nearest
root above it. Run every gate per root; never assume the repository root is one.

For each root read:

- **Package manager:** the `packageManager` field of the nearest `package.json`, else the
  lockfile: `package-lock.json` → npm, `pnpm-lock.yaml` → pnpm, `yarn.lock` → Yarn (`.yarnrc.yml`
  means Berry), `bun.lock` / `bun.lockb` → Bun. Use only that manager. Run local binaries through it
  (`npm exec --no-install -- tsc`, `pnpm exec tsc`, `yarn tsc`, `bun run tsc`); never probe with bare
  `npx tsc`, which may fetch the unrelated `tsc` package. If `node_modules` is missing, restore with
  the frozen install (`npm ci`, `pnpm install --frozen-lockfile`, `yarn install --immutable`,
  `bun install --frozen-lockfile`); a failed restore is reported, not worked around.
- **Scripts:** `package.json` `scripts` (`typecheck`, `lint`, `format`, `test`, `coverage`); CI
  workflow files show which ones the project gates on.
- **Compiler:** the installed `typescript` version (`<pm> exec tsc -v`), every `tsconfig*.json`
  and its `extends` chain (`tsc --showConfig -p <file>` prints the resolved options), `references`,
  `types`, `rootDir`. A `typescript` alias to `@typescript/typescript6` plus `@typescript/native`
  means TypeScript 7 runs as `tsc` and the 6.0 API serves tools.
- **Lint and format:** `eslint.config.{js,mjs,cjs,ts}` (typed presets: `recommendedTypeChecked`,
  `strictTypeChecked`, `projectService`), `biome.json(c)`, `.prettierrc*`, `.editorconfig`.
- **Tests:** `vitest.config.*`, `jest.config.*`, `node --test` scripts, `c8` or `nyc` settings.
- **Runtime:** `engines.node`, `.nvmrc` / `.node-version`, `"type": "module"`, `exports`.
- **Dead code:** `knip.json` / `knip.config.*` / `knip` key in `package.json`.

Never change lint, type or test configuration to get green. A stricter flag may run ad hoc in audit
mode (`tsc --noEmit -p <config> --noUncheckedIndexedAccess`); its output is evidence, not a mandate.

## Gates

Run each gate inside each package root (`cd <root>`), in this order. `<pm>` is the root's package
manager; `<pm> exec <bin>` stands for its local-binary runner from "Read the project first"
(`npm exec --no-install --`, `pnpm exec`, `yarn`, `bun run`). Prefer the project script when one
exists (`<pm> run typecheck`, `<pm> run lint`, `<pm> run test`); the commands below are the
fallbacks. A missing tool or script is reported as "did not run" with the reason, never as a
finding.

**Tier** is the cheapest sanitize mode that runs the gate (`quick` < `regular` < `deep`): quick
gates are static and fast, regular adds the suites, coverage and network audits, deep adds
evidence-only strictness and slow tools. Outside sanitize, run every gate up to `regular`.

| Gate | Tier | Audit (read-only) | Fix | Failure means |
|---|---|---|---|---|
| Types | quick | `<pm> exec tsc --noEmit -p <config>` for every tsconfig in the root; when it uses `references`, `<pm> exec tsc -b` (no read-only form exists: `tsc -b --noEmit` fails with TS6310 "Referenced project … may not disable emit", and since 5.6 build mode writes outputs even with errors; delete the outputs and `.tsbuildinfo` that were not there before) | Edit code until the same command exits 0 | Type errors: defects, or a config that cannot compile on the installed TypeScript (TS-01 to TS-03) |
| Lint | quick | `<pm> exec eslint . --max-warnings=0` (typed config with `projectService`), or `<pm> exec biome lint .` | `<pm> exec eslint . --fix`, `<pm> exec biome lint --write .`, then fix the rest by hand | Rule violations; map each id to TS-04 to TS-26 |
| Format | quick | `<pm> exec prettier --check .` or `<pm> exec biome format .` (or `biome ci .`) | `<pm> exec prettier --write .` or `<pm> exec biome format --write .` | Unformatted files; style only, never a defect by itself |
| Tests | regular | `<pm> run test` | Fix code or test, never skip or loosen the test | Behaviour regression or broken test |
| Coverage | regular | Vitest: `<pm> exec vitest run --coverage --coverage.reporter=lcov --coverage.reportsDirectory=coverage`; Jest: `<pm> exec jest --ci --coverage --coverageDirectory=coverage` (lcov is a default reporter); `node:test`: `node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=coverage/lcov.info`; other runners: `<pm> exec c8 --reporter=lcov --reports-dir=coverage <pm> run test` | Same command | Writes `<root>/coverage/lcov.info` for crapper (it also reads `<root>/target/coverage/typescript/lcov.info`); a failure here is a test failure |
| Dependency audit | regular | `npm audit --omit=dev`, `pnpm audit --prod`, `yarn npm audit --environment production`, `bun audit` — needs network | Upgrade or replace the package; `npm audit fix` without `--force` | Known advisories in shipped dependencies (TS-26) |
| Dead code | regular | `<pm> exec knip` (use `--directory <root>` or `--workspace` in monorepos) | Delete what knip lists after review; `knip --fix` only on reviewed output | Unused files, exports, dependencies; unlisted imports (TS-26) |

Coverage must land in the root crapper scores: run the Coverage gate from the root, and when the
test runner runs from an outer `package.json` (a workspace script, a tsconfig in a subdirectory),
point its report directory at `<root>/coverage` with an absolute path. Findings use the lens name
`lang-typescript`.

TypeScript 7 note: it ships no programmatic API. If the root's ESLint uses typed rules,
typescript-eslint (supports TypeScript `<6.1`) must load the 6.0 API through the
`@typescript/typescript6` alias; a lint crash about the TypeScript version is a toolchain finding,
not code defects.

## Rules

Full rules, detection signals, counter-signals and sources: [references/rules.md](references/rules.md).

| Id | Rule | Severity hint |
|---|---|---|
| TS-01 | Keep `strict` on in every tsconfig, test configs included | Medium |
| TS-02 | Turn on the checks `strict` leaves off where the code relies on them | Low–Medium |
| TS-03 | Keep module settings aligned with the runtime and free of removed options | Medium |
| TS-04 | Do not use `any`, explicit or leaked | Medium–High |
| TS-05 | Do not assert types the code has not proven | Medium |
| TS-06 | Do not use non-null assertions to silence `strictNullChecks` | Medium |
| TS-07 | Parse external input from `unknown` at the boundary | High |
| TS-08 | Make illegal states unrepresentable with discriminated unions | Medium |
| TS-09 | Match unions exhaustively | Medium |
| TS-10 | Avoid `Function`, `Object`, `{}` and wrapper types | Low |
| TS-11 | Throw and reject only `Error` objects, with the cause attached | Medium |
| TS-12 | Treat caught values as `unknown` and never swallow them | High |
| TS-13 | Handle every promise: no floating promises | High |
| TS-14 | Do not pass async functions where a callback's result is ignored | High |
| TS-15 | Await inside `try`, and run independent work concurrently | Medium |
| TS-16 | Let fatal errors end the process; release resources deterministically | High |
| TS-17 | Mark type-only imports and exports explicitly | Low |
| TS-18 | Write only erasable syntax in code Node.js runs directly | Medium |
| TS-19 | Give exported functions explicit types; `isolatedDeclarations` in libraries | Low |
| TS-20 | Route every published entry point to its declaration file | Medium |
| TS-21 | Avoid mixed enums and enums compared to raw values | Low |
| TS-22 | Never evaluate strings as code | High |
| TS-23 | Run child processes with argument arrays, never input-built shell strings | High |
| TS-24 | Do not rely on truthiness where `0`, `""` or `false` are valid | Medium |
| TS-25 | Avoid implicit-coercion and array footguns | Low |
| TS-26 | Remove dead code; keep dependencies declared, audited and locked | Low–High |

## Audit mode

Report only: no edits, no installs beyond the frozen restore, no commits.

1. Scope: files with `.ts`, `.tsx`, `.mts`, `.cts` extensions in each package root. Files of other
   languages belong to their own lens; JSX framework rules belong to the React packs.
2. Run the gates per root (or read their results from the pipeline's baseline instead of rerunning
   them). Each compiler error and lint violation is candidate evidence; map it to the rule whose
   detection signals name it.
3. Walk the rules over the code for signals no gate covers (boundaries without parsing, swallowed
   errors, shell strings, process handlers).
4. Emit one finding per defect: `location` = `file:line symbol` relative to the repository root;
   `evidence` = the TS error code and message, the lint id (`@typescript-eslint/no-floating-promises`),
   or the quoted code; `severity` from the rule's hint, raised or lowered by the reachability the code
   shows; `suggested_fix` = the rule's refactor direction applied to that site.
5. A rule the project disabled or downgraded in its config is not a finding unless the rule says
   the opt-out is the defect (TS-01, TS-03). Check each rule's counter-signals before reporting;
   group repeated hits of one rule in one file into one finding listing the lines.

## Fix mode

- Fix the type, not the diagnostic. Never add `any`, `as any`, `as unknown as T`, a broad `!`,
  `// @ts-ignore`, `// @ts-nocheck`, an `eslint-disable` of a type-safety rule, an `exclude` entry or
  a relaxed tsconfig to pass a gate.
- When a diagnostic truly cannot be modelled (a wrong third-party declaration), use the narrowest
  escape: `// @ts-expect-error -- <reason and what removes it>` on one line, or one documented
  assertion in a single helper. List every such escape in the report.
- A type fix must not change emitted runtime behaviour. If it exposes a real bug, make the smallest
  correct fix and cover it with a test.
- Keep exported names and signatures unless the defect is the API itself; then change every caller in
  the repository in the same change.
- Before each commit, run the Types, Lint, Format and Tests gates in every package root the change
  touched, with the project's scripts and runner configuration, and compare against the baseline.

## Sources

Read 2026-12-02 unless noted.

- Microsoft, [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) (7.0, 2026-07-08) [official]: native port, new defaults, removed options, `--checkers`/`--builders`, no API, side-by-side 6.0.
- Microsoft, [TypeScript 5.6 release notes §Allow --build with Intermediate Errors](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-6.html) (5.6) [official]: build mode continues past errors and generates outputs "on a best-effort basis". Observed 2026-12-02 on 5.9.3, 6.0.3 and 7.0.2: `tsc -b --noEmit` over composite references fails with TS6310 and still writes `.tsbuildinfo`.
- Microsoft, [Announcing TypeScript 6.0](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/) [official]; [TypeScript 7.1 Beta](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-beta/) [official].
- TypeScript, [TSConfig reference](https://www.typescriptlang.org/tsconfig/) and [Handbook](https://www.typescriptlang.org/docs/handbook/2/narrowing.html) (site for 7.0) [official].
- npm registry, `typescript` 7.0.2, `@typescript/typescript6` 6.0.2, `typescript-eslint` 8.74.0, `eslint` 10.16.0, `prettier` 3.10.1, `@biomejs/biome` 2.6.9, `vitest` 5.1.2, `jest` 30.5.2, `c8` 12.0.0, `knip` 6.50.0 [official].
- typescript-eslint, [rules](https://typescript-eslint.io/rules/), [shared configs](https://typescript-eslint.io/users/configs/), [typed linting](https://typescript-eslint.io/getting-started/typed-linting/), [dependency versions](https://typescript-eslint.io/users/dependency-versions/) (8.74.0) [official].
- Node.js, [CLI](https://nodejs.org/api/cli.html), [process](https://nodejs.org/api/process.html), [TypeScript](https://nodejs.org/api/typescript.html), [child_process](https://nodejs.org/api/child_process.html), [packages](https://nodejs.org/api/packages.html), [test runner](https://nodejs.org/api/test.html) (v26.14.0 LTS) [official].
- Vitest, [coverage config](https://vitest.dev/config/coverage) (5.1.2) [official]; Jest, [configuration](https://jestjs.io/docs/configuration) and [CLI](https://jestjs.io/docs/cli) (30.5.2) [official]; c8, [README](https://github.com/bcoe/c8) (12.0.0) [official].
- npm, [npm audit](https://docs.npmjs.com/cli/v12/commands/npm-audit/), [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci) [official]; pnpm, [audit](https://pnpm.io/cli/audit) [official]; Yarn, [npm audit](https://yarnpkg.com/cli/npm/audit) [official]; Bun, [audit](https://bun.com/docs/pm/cli/audit) [official].
- Prettier, [CLI](https://prettier.io/docs/cli) (3.10.1) [official]; Biome, [CLI](https://biomejs.dev/reference/cli/) (2.6.9) [official]; knip, [CLI](https://knip.dev/reference/cli) (6.50.0) [official].
- microsoft/typescript-skills, [plugin `typescript`](https://github.com/microsoft/typescript-skills) skills `typescript-strict`, `typescript-update`, `typescript-publish-types`, `typescript-project-setup` (0.2.0, commit 2309204, 2026-11-11, MIT) [maintainer].
- unclebob, [crapper README](https://github.com/unclebob/crapper) (TypeScript coverage paths) [maintainer].
