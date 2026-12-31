# TypeScript rules

Scope: rules an agent applies when it writes, fixes or reviews TypeScript (`.ts`, `.tsx`, `.mts`,
`.cts`) compiled or checked by `tsc`, running on Node.js or shipped through a bundler: compiler
configuration, type-system discipline, error handling, promise and process safety, module and API
hygiene, dangerous APIs. Framework rules (React components, hooks, JSX typing, Testing Library) and
generic design principles (naming, duplication, complexity) are out of scope for this rule set.
Lint ids are typescript-eslint (`@typescript-eslint/<rule>`)
unless written as ESLint core (`no-eval`) or a `tsc` option.

## Contents

- [Version baseline](#version-baseline)
- [Rules](#rules)
  - Compiler configuration: TS-01 to TS-03
  - Type-system discipline: TS-04 to TS-10
  - Errors and async: TS-11 to TS-16
  - Modules and API: TS-17 to TS-21
  - Dangerous APIs and footguns: TS-22 to TS-25
  - Dead code and dependencies: TS-26

## Version baseline

Read from the npm registry (`registry.npmjs.org/<pkg>`, `dist-tags.latest`) and the Node.js
release index on 2026-12-02.

| Tool / language | Current stable | Verified against |
|---|---|---|
| TypeScript (`typescript`) | 7.0.2 (2026-07-08); 7.1.0-beta on `beta` | [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/) [official]; npm registry |
| TypeScript 6 API (`@typescript/typescript6`, ships `tsc6`) | 6.0.2 | npm registry; microsoft/typescript-skills `typescript-update/6to7.md` [maintainer] |
| Node.js | 26.14.0 LTS "Lithium"; 24.23.0 and 22.23.5 maintained LTS | [nodejs.org/dist/index.json](https://nodejs.org/dist/index.json), [previous releases](https://nodejs.org/en/about/previous-releases) [official] |
| typescript-eslint | 8.74.0; supports TypeScript `>=4.8.4 <6.1.0` | [Dependency Versions](https://typescript-eslint.io/users/dependency-versions/) [official]; npm registry |
| ESLint | 10.16.0 | npm registry; [configuration files](https://eslint.org/docs/latest/use/configure/configuration-files) [official] |
| Prettier | 3.10.1 | npm registry; [CLI](https://prettier.io/docs/cli) [official] |
| Biome (`@biomejs/biome`) | 2.6.9 | npm registry; [CLI](https://biomejs.dev/reference/cli/) [official] |
| Vitest / `@vitest/coverage-v8` | 5.1.2 | npm registry; [coverage config](https://vitest.dev/config/coverage) [official] |
| Jest | 30.5.2 | npm registry; [configuration](https://jestjs.io/docs/configuration) [official] |
| c8 | 12.0.0 | npm registry |
| knip | 6.50.0 | npm registry; [CLI](https://knip.dev/reference/cli) [official] |
| npm / pnpm / Yarn (Berry) / Bun | 12.2.3 / 12.25.1 / 4.19.0 / 1.4.5 | npm registry |

TypeScript 7 is the native (Go) port. It keeps the 6.0 type checker and adopts the 6.0 defaults:
`strict: true`, `module: esnext`, `target` = latest stable ES, `noUncheckedSideEffectImports: true`,
`libReplacement: false`, `stableTypeOrdering: true` (cannot be turned off), `rootDir: "./"`,
`types: []`. Everything deprecated in 6.0 is a hard error and `ignoreDeprecations` is gone:
`target: es5`, `downlevelIteration`, `moduleResolution: node`/`node10`/`classic`,
`module: amd`/`umd`/`systemjs`/`none`, `baseUrl`, `esModuleInterop: false`,
`allowSyntheticDefaultImports: false`, `alwaysStrict: false`, `module` keyword for namespaces,
`asserts` import attributes. `tsc` with file paths inside a directory holding `tsconfig.json` needs
`--ignoreConfig`. New flags: `--checkers` (default 4), `--builders`, `--singleThreaded`. 7.0 ships no
programmatic API, so tools that `import "typescript"` (typescript-eslint, ts-jest, ts-node,
api-extractor, typedoc, vue-tsc, svelte-check, Angular) need TypeScript 6 installed side by side.

## Rules

### TS-01 — Keep `strict` on in every tsconfig, test configs included

**Since** `strict` TS 2.3; default `true` since TS 6.0

**Detection signals**
- `"strict": false`, or any member flag set to `false`: `noImplicitAny`, `strictNullChecks`,
  `strictFunctionTypes`, `strictBindCallApply`, `strictPropertyInitialization`,
  `useUnknownInCatchVariables`, `noImplicitThis`.
- A tsconfig on TS ≤5.x without `strict` (the old default was `false`).
- Test, script or build configs (`tsconfig.test.json`, `tsconfig.node.json`) that relax what the base
  enables, or `exclude` / narrowed `include` that drops files to get a clean build.
- Test runners that skip type checking (`transpileOnly`, `isolatedModules` mode) with no separate
  `tsc` step over the test files.

**Severity hint** Medium — null and `any` defects the compiler would catch reach runtime.

**Refactor direction** Set `"strict": true` in the shared base every config extends; fix the
diagnostics by modelling types (TS-04 to TS-10), never by adding opt-outs. Large codebases may enable
member flags one at a time, but the end state is `strict: true`.

**Counter-signals** A migration branch that enables member flags incrementally toward `strict`, with
the plan recorded; `.js` files checked only through `checkJs` in a mixed codebase.

**Sources** TypeScript, [TSConfig `strict`](https://www.typescriptlang.org/tsconfig/strict.html)
(5.x–7.0, 2026-12-02) [official]; Microsoft, [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
§Updates Since 5.x (7.0, 2026-07-08) [official]; microsoft/typescript-skills,
[`typescript-strict`](https://github.com/microsoft/typescript-skills) §2–3 (plugin 0.2.0,
2026-11-11) [maintainer].

### TS-02 — Turn on the checks `strict` leaves off where the code relies on them

**Since** `noUncheckedIndexedAccess` TS 4.1, `noPropertyAccessFromIndexSignature` TS 4.2,
`noImplicitOverride` TS 4.3, `exactOptionalPropertyTypes` TS 4.4

**Detection signals**
- `noUncheckedIndexedAccess` off while code reads `arr[i].x`, `record[key].y`, `map[id]` on
  `Record<string, T>` or index signatures without a check.
- `exactOptionalPropertyTypes` off while code distinguishes "absent" from `undefined`
  (`"key" in obj`, `Object.keys`, spreading partial updates).
- `noImplicitOverride` off in class hierarchies that override base methods.
- In audit mode: run `tsc --noEmit -p <config> --noUncheckedIndexedAccess` ad hoc; each new error is
  evidence of an unchecked read.

**Severity hint** Low as a config finding; Medium when the ad hoc run shows an actual unchecked read
on a reachable path.

**Refactor direction** Enable the flag in the base config when the project accepts it, then handle
`undefined` at each read; when the project declines the flag, fix the specific unchecked reads.

```ts
// before
const first = items[0].id;
// after
const first = items[0]?.id ?? fail("empty order");
```

**Counter-signals** Index reads guarded by a length or `in` check the compiler cannot see; tuple
types with fixed length; the project's documented decision to leave the flag off (report the reads,
not the config).

**Sources** TypeScript, TSConfig [`noUncheckedIndexedAccess`](https://www.typescriptlang.org/tsconfig/noUncheckedIndexedAccess.html),
[`exactOptionalPropertyTypes`](https://www.typescriptlang.org/tsconfig/exactOptionalPropertyTypes.html),
[`noPropertyAccessFromIndexSignature`](https://www.typescriptlang.org/tsconfig/noPropertyAccessFromIndexSignature.html),
[`noImplicitOverride`](https://www.typescriptlang.org/tsconfig/noImplicitOverride.html)
(2026-12-02) [official].

### TS-03 — Keep module settings aligned with the runtime and free of removed options

**Since** TS 6.0 (deprecations), TS 7.0 (hard errors)

**Detection signals**
- `moduleResolution: "node"`, `"node10"` or `"classic"`; `baseUrl`; `module: "amd"|"umd"|"system"`;
  `target: "es5"`; `downlevelIteration`; `esModuleInterop: false`; `ignoreDeprecations` (TS5101,
  TS5107, TS5108 diagnostics).
- `module: "esnext"` with `moduleResolution: "node16"`/`"nodenext"` (rejected since 6.0).
- Code run directly by Node.js under `moduleResolution: "bundler"`; extensionless relative imports in
  Node ESM output.
- No `types` entry while the code uses `process`, `Buffer` or test globals (TS 6+ default is `[]`);
  no `rootDir` while sources sit under `src/` (emit lands in `dist/src/`).
- Deep imports into a package's private files (`pkg/dist/internal/x.js`) that its `exports` map does
  not expose.

**Severity hint** Medium — the project fails to compile on TypeScript 7, or type checking models a
resolution the runtime does not perform.

**Refactor direction** Node.js targets: `module: "nodenext"` (implies the resolution). Bundled code:
`module: "esnext"` or `"preserve"` with `moduleResolution: "bundler"`. Rewrite `paths` relative to
the config instead of `baseUrl`; list globals in `types` (`["node"]`); set `rootDir` explicitly;
import through the package's public `exports`.

**Counter-signals** A framework that generates the tsconfig and owns these options (fix through the
framework's config hook, not the generated file); a project pinned to TS 5.x with a documented reason.

**Sources** Microsoft, [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
§Updates Since 5.x (7.0, 2026-07-08) [official]; TypeScript, [Modules — Reference](https://www.typescriptlang.org/docs/handbook/modules/reference.html)
(2026-12-02) [official]; microsoft/typescript-skills, `typescript-update/5to6.md` and `6to7.md`
(0.2.0, 2026-11-11) [maintainer].

### TS-04 — Do not use `any`, explicit or leaked

**Since** all

**Detection signals**
- `no-explicit-any`; `: any`, `as any`, `any[]`, `Record<string, any>`, `Promise<any>`.
- Leaks: `no-unsafe-assignment`, `no-unsafe-member-access`, `no-unsafe-call`, `no-unsafe-return`,
  `no-unsafe-argument` (values typed `any` by `JSON.parse`, `res.json()`, untyped libraries,
  `catch` on old configs).
- `noImplicitAny` errors (TS7005, TS7006, TS7031) in an ad hoc strict run.

**Severity hint** Medium — every `any` turns off checking for everything it flows into; High when it
carries external input into a sensitive sink.

**Refactor direction** Use `unknown` and narrow (TS-07), a precise interface, or a generic that keeps
the input/output relation. Type third-party gaps in one local declaration, not at every call site.

**Counter-signals** Generic constraints such as `T extends (...args: any[]) => unknown` where `any`
is required for variance; declaration files mirroring a genuinely untyped JS API with a comment; type
tests.

**Sources** typescript-eslint, [`no-explicit-any`](https://typescript-eslint.io/rules/no-explicit-any/),
[`no-unsafe-assignment`](https://typescript-eslint.io/rules/no-unsafe-assignment/),
[`no-unsafe-member-access`](https://typescript-eslint.io/rules/no-unsafe-member-access/),
[`no-unsafe-call`](https://typescript-eslint.io/rules/no-unsafe-call/),
[`no-unsafe-return`](https://typescript-eslint.io/rules/no-unsafe-return/),
[`no-unsafe-argument`](https://typescript-eslint.io/rules/no-unsafe-argument/) (8.74.0, 2026-12-02)
[official]; TypeScript, [Everyday Types §any](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#any)
[official].

### TS-05 — Do not assert types the code has not proven

**Since** all; `satisfies` TS 4.9

**Detection signals**
- `as unknown as T`, `<T>value`, `as T` on values from I/O, `JSON.parse`, `Object.keys`, DOM queries.
- `no-unsafe-type-assertion` (narrowing assertions), `consistent-type-assertions`
  (`assertionStyle`, `objectLiteralTypeAssertions: "never"`), `no-unnecessary-type-assertion`.
- `const cfg = {...} as Config` where `satisfies Config` or an annotation would check the literal.

**Severity hint** Medium — the compiler trusts the assertion, so a wrong one is an unchecked runtime
type error.

**Refactor direction** Annotate (`const x: T = …`) or use `satisfies T` for literals; narrow with a
type guard or schema for runtime data; keep a necessary assertion in one helper with the invariant
in a comment.

```ts
// before
const user = (await res.json()) as User;
// after
const user = parseUser(await res.json()); // returns User or throws
```

**Counter-signals** `as const`; assertions inside a type guard or parser after the checks ran;
branded-type constructors that validate before asserting.

**Sources** typescript-eslint, [`consistent-type-assertions`](https://typescript-eslint.io/rules/consistent-type-assertions/),
[`no-unsafe-type-assertion`](https://typescript-eslint.io/rules/no-unsafe-type-assertion/),
[`no-unnecessary-type-assertion`](https://typescript-eslint.io/rules/no-unnecessary-type-assertion/)
(8.74.0, 2026-12-02) [official]; TypeScript, [Everyday Types §Type Assertions](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#type-assertions),
[TS 4.9 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html)
(`satisfies`) [official].

### TS-06 — Do not use non-null assertions to silence `strictNullChecks`

**Since** all

**Detection signals**
- `no-non-null-assertion` (`value!`, `obj!.prop`), `no-non-null-asserted-optional-chain`
  (`a?.b!`).
- Definite-assignment assertions on fields (`private db!: Db`) outside framework-initialised classes.

**Severity hint** Medium — a `!` on a value that can be absent is a `TypeError` the compiler was
told to ignore.

**Refactor direction** Check and handle absence (early return, default, throw a named error); move
initialisation into the constructor; change the declared type when the value is never absent.

**Counter-signals** A documented invariant the compiler cannot see, immediately after the code that
establishes it (e.g. `map.get(k)!` right after `map.has(k)` or `set`), kept to one place.

**Sources** typescript-eslint, [`no-non-null-assertion`](https://typescript-eslint.io/rules/no-non-null-assertion/),
[`no-non-null-asserted-optional-chain`](https://typescript-eslint.io/rules/no-non-null-asserted-optional-chain/)
(8.74.0, 2026-12-02) [official]; TypeScript, [Everyday Types §Non-null Assertion Operator](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#non-null-assertion-operator-postfix-)
[official]; microsoft/typescript-skills, `typescript-strict` §3 (0.2.0, 2026-11-11) [maintainer].

### TS-07 — Parse external input from `unknown` at the boundary

**Since** `unknown` TS 3.0; all supported versions

**Detection signals**
- `JSON.parse(...)`, `await res.json()`, `process.env.X`, `req.body`, message payloads, file
  contents used as a domain type without a guard or schema (often paired with TS-04 or TS-05).
- Validation that returns `boolean` and is followed by an assertion, instead of a type predicate or a
  parser returning the typed value.
- The same field re-checked deep inside the domain because the boundary never established it.

**Severity hint** High when the input is untrusted (network, user, IPC); Medium for config files.

**Refactor direction** Type the raw value `unknown`; convert it once into a domain type with a
parser (hand-written type predicate `x is T`, assertion function, or the project's schema library);
pass only the parsed type inward.

```ts
function isOrder(v: unknown): v is Order {
  return typeof v === "object" && v !== null && "id" in v && typeof v.id === "string";
}
```

**Counter-signals** Data produced by the same process and typed at creation; generated clients whose
types derive from a schema the server validates.

**Sources** TypeScript, [Narrowing §Using type predicates](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#using-type-predicates),
[More on Functions §unknown](https://www.typescriptlang.org/docs/handbook/2/functions.html#unknown)
(2026-12-02) [official]; microsoft/typescript-skills, `typescript-strict` §3 "Narrow at boundaries"
(0.2.0, 2026-11-11) [maintainer].

### TS-08 — Make illegal states unrepresentable with discriminated unions

**Since** all

**Detection signals**
- Object types with several optional fields whose valid combinations depend on a `status`/`kind`
  string or boolean flags (`{ loading?: boolean; data?: T; error?: Error }`).
- Code checking `if (x.data && !x.error)` or asserting fields after checking a flag.
- `status: string` where only a fixed set of values is meaningful.

**Severity hint** Medium — impossible combinations type-check, and every consumer re-derives the
invariant by hand.

**Refactor direction** One variant per state with a literal discriminant; narrow on it.

```ts
type Load<T> =
  | { kind: "loading" }
  | { kind: "ok"; data: T }
  | { kind: "failed"; error: Error };
```

**Counter-signals** Wire formats fixed by an external schema (parse into a union at the boundary,
TS-07); genuinely independent optional fields.

**Sources** TypeScript, [Narrowing §Discriminated unions](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions)
(2026-12-02) [official].

### TS-09 — Match unions exhaustively

**Since** all

**Detection signals**
- `switch-exhaustiveness-check` (switch over a union or enum missing a case, with no `default`
  enforcing `never`).
- `default:` branches that return a fallback for a closed union, hiding new members.
- `noFallthroughCasesInSwitch` off with non-empty cases lacking `break`/`return`.

**Severity hint** Medium — adding a union member compiles silently and takes the wrong branch.

**Refactor direction** End the switch with a `never` check so a new member is a compile error.

```ts
default: {
  const unreachable: never = state;
  throw new Error(`unhandled state ${String(unreachable)}`);
}
```

**Counter-signals** Open-ended inputs (`string` from the wire) where a default branch is the
contract; unions intentionally handled by a lookup table typed `Record<Union, Handler>` (also
exhaustive).

**Sources** TypeScript, [Narrowing §Exhaustiveness checking](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#exhaustiveness-checking),
TSConfig [`noFallthroughCasesInSwitch`](https://www.typescriptlang.org/tsconfig/noFallthroughCasesInSwitch.html)
(2026-12-02) [official]; typescript-eslint, [`switch-exhaustiveness-check`](https://typescript-eslint.io/rules/switch-exhaustiveness-check/)
(8.74.0) [official].

### TS-10 — Avoid the unsafe built-in types `Function`, `Object`, `{}` and wrapper types

**Since** all

**Detection signals**
- `no-unsafe-function-type` (`Function`), `no-wrapper-object-types` (`String`, `Number`, `Boolean`,
  `Object`), `no-empty-object-type` (`{}`, empty interfaces).
- `object` or `Record<string, unknown>` used where a specific shape is known.

**Severity hint** Low — accepts almost any value and returns `any` on call; Medium when it types a
public API.

**Refactor direction** Write the call signature (`(input: Order) => Total`), the lowercase primitive,
`unknown`, or the concrete interface.

**Counter-signals** `{}` as a deliberate "non-nullish" constraint in a generic (`T extends {}`) with
a comment; declaration merging targets required by a library.

**Sources** typescript-eslint, [`no-unsafe-function-type`](https://typescript-eslint.io/rules/no-unsafe-function-type/),
[`no-wrapper-object-types`](https://typescript-eslint.io/rules/no-wrapper-object-types/),
[`no-empty-object-type`](https://typescript-eslint.io/rules/no-empty-object-type/) (8.74.0,
2026-12-02) [official].

### TS-11 — Throw and reject only `Error` objects, with the cause attached

**Since** `Error` `cause` ES2022 / Node.js 16.9; all TS versions with `lib` ≥ es2022

**Detection signals**
- `only-throw-error` (`throw "failed"`, `throw { code }`), `prefer-promise-reject-errors`
  (`reject("x")`, `Promise.reject(42)`).
- Wrapping errors without `{ cause }`, losing the original stack (`throw new Error(err.message)`).

**Severity hint** Medium — non-`Error` throws lose the stack and break `instanceof Error` handling
upstream.

**Refactor direction** Throw `Error` or a subclass with a stable `name`/`code`; wrap with
`new AppError("loading config", { cause: err })`.

**Counter-signals** Throwing a thenable or sentinel as a documented control-flow protocol of a
framework (e.g. Suspense-style APIs) — confined to that boundary.

**Sources** typescript-eslint, [`only-throw-error`](https://typescript-eslint.io/rules/only-throw-error/),
[`prefer-promise-reject-errors`](https://typescript-eslint.io/rules/prefer-promise-reject-errors/)
(8.74.0, 2026-12-02) [official]; Node.js, [Errors §error.cause](https://nodejs.org/api/errors.html)
(v26, 2026-12-02) [official].

### TS-12 — Treat caught values as `unknown` and never swallow them

**Since** `useUnknownInCatchVariables` TS 4.4 (in `strict`)

**Detection signals**
- `catch (e: any)`; `useUnknownInCatchVariables: false`; `use-unknown-in-catch-callback-variable`
  (`.catch((e) => …)` typed `any`).
- `e.message` read without narrowing (`e instanceof Error`).
- Empty `catch {}` (ESLint `no-empty`), `.catch(() => {})`, or catch blocks that only log and continue
  in library code, turning failures into silent wrong results.

**Severity hint** High for swallowed errors on data or I/O paths; Medium for unnarrowed access.

**Refactor direction** Narrow (`if (e instanceof NotFound) return null; throw e;`); handle only the
errors the code can recover from and rethrow the rest, adding context (TS-11).

**Counter-signals** Best-effort cleanup (`unlink` of a temp file) with a comment; top-level handlers
that report and exit.

**Sources** TypeScript, TSConfig [`useUnknownInCatchVariables`](https://www.typescriptlang.org/tsconfig/useUnknownInCatchVariables.html),
[TS 4.4 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-4.html)
[official]; typescript-eslint, [`use-unknown-in-catch-callback-variable`](https://typescript-eslint.io/rules/use-unknown-in-catch-callback-variable/)
(8.74.0) [official]; ESLint, [`no-empty`](https://eslint.org/docs/latest/rules/no-empty) (10.16.0)
[official].

### TS-13 — Handle every promise: no floating promises

**Since** all

**Detection signals**
- `no-floating-promises`: a promise-valued statement neither awaited, returned, `.catch`ed, nor
  `void`ed; arrays of promises not passed to `Promise.all`/`allSettled`.
- `void doWork()` without its own `.catch` on a path that can reject.

**Severity hint** High — the rejection is unhandled (Node.js terminates the process by default since
v15) or the work races the caller.

**Refactor direction** `await` it; return it; collect with `Promise.all`; for deliberate
fire-and-forget, attach `.catch(report)` and mark it `void` with a comment.

**Counter-signals** Promise types listed in the rule's `allowForKnownSafePromises`; test helpers the
runner awaits.

**Sources** typescript-eslint, [`no-floating-promises`](https://typescript-eslint.io/rules/no-floating-promises/)
(8.74.0, 2026-12-02) [official]; Node.js, [CLI §--unhandled-rejections](https://nodejs.org/api/cli.html)
(v26; default `throw` since v15.0.0) [official].

### TS-14 — Do not pass async functions where a callback's result is ignored

**Since** all

**Detection signals**
- `no-misused-promises`: `arr.forEach(async …)`, `emitter.on("x", async …)`,
  `setTimeout(async …)`, `onClick={async …}`, promises in `if` conditions or spread
  (`no-misused-spread`).
- `await-thenable`: `await` on a non-promise; `require-await` on `async` functions with no `await`.

**Severity hint** High for event handlers and iteration callbacks (rejections escape every handler,
order is lost); Low for `require-await`.

**Refactor direction** `for…of` with `await`, or `await Promise.all(items.map(async …))`; wrap
listener bodies in a function that catches; use `captureRejections` on `EventEmitter`.

**Counter-signals** APIs that accept and await a promise-returning callback (typed to return
`Promise`); `checksVoidReturn` options the project configured for such APIs.

**Sources** typescript-eslint, [`no-misused-promises`](https://typescript-eslint.io/rules/no-misused-promises/),
[`await-thenable`](https://typescript-eslint.io/rules/await-thenable/),
[`require-await`](https://typescript-eslint.io/rules/require-await/),
[`no-misused-spread`](https://typescript-eslint.io/rules/no-misused-spread/) (8.74.0, 2026-12-02)
[official]; Node.js, [Events §Capture rejections of promises](https://nodejs.org/api/events.html)
(v26) [official].

### TS-15 — Await inside `try`, and run independent work concurrently

**Since** all

**Detection signals**
- `return-await` (default `in-try-catch`): `return promise` inside `try` skips the `catch`/`finally`.
- ESLint `no-await-in-loop` on independent iterations (sequential latency).

**Severity hint** Medium for `return` without `await` in `try` (errors bypass the handler); Low for
sequential awaits.

**Refactor direction** `return await p` inside `try`; `await Promise.all(...)` for independent
calls, bounded when the fan-out is large.

**Counter-signals** Loops whose iterations depend on each other, rate-limited APIs, or ordered side
effects.

**Sources** typescript-eslint, [`return-await`](https://typescript-eslint.io/rules/return-await/)
(8.74.0, 2026-12-02) [official]; ESLint, [`no-await-in-loop`](https://eslint.org/docs/latest/rules/no-await-in-loop)
(10.16.0) [official].

### TS-16 — Let fatal errors end the process; release resources deterministically

**Since** `--unhandled-rejections=throw` default Node.js 15; `using` / `await using` TS 5.2

**Detection signals**
- `process.on("uncaughtException" | "unhandledRejection", …)` handlers that log and keep serving.
- `--unhandled-rejections=warn|none` in scripts, `NODE_OPTIONS` or Dockerfiles.
- File handles, sockets, locks or DB clients opened without `try/finally` or `using` / `await using`
  (`fs.promises.open` with `close()` only on the happy path).

**Severity hint** High — Node.js documents that resuming after `uncaughtException` is unsafe; leaked
handles exhaust descriptors or pools.

**Refactor direction** Handlers do synchronous cleanup and exit non-zero, leaving restarts to a
supervisor; close resources in `finally` or with `await using fh = await open(path)` (`FileHandle`
implements `Symbol.asyncDispose`).

**Counter-signals** Handlers that report then `process.exit(1)`; resources owned by a framework
lifecycle.

**Sources** Node.js, [Process §Warning: Using 'uncaughtException' correctly](https://nodejs.org/api/process.html),
[CLI §--unhandled-rejections](https://nodejs.org/api/cli.html), [fs §filehandle\[Symbol.asyncDispose\]](https://nodejs.org/api/fs.html)
(v26, 2026-12-02) [official]; TypeScript, [TS 5.2 release notes §using declarations](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-2.html#using-declarations-and-explicit-resource-management)
[official].

### TS-17 — Mark type-only imports and exports explicitly

**Since** `verbatimModuleSyntax` TS 5.0

**Detection signals**
- `verbatimModuleSyntax` off in a project compiled by per-file transpilers (esbuild, swc, Babel,
  Node.js type stripping) — errors such as TS1484 once enabled.
- `consistent-type-imports`: types imported without `type`; `no-import-type-side-effects`:
  `import { type A } from "x"` that keeps a side-effect import after elision.

**Severity hint** Low — usually a build break; Medium when elision changes which modules run.

**Refactor direction** Enable `verbatimModuleSyntax`; use `import type { A }` / `export type`.

**Counter-signals** Projects emitting with `tsc` alone and not using `isolatedModules`.

**Sources** TypeScript, TSConfig [`verbatimModuleSyntax`](https://www.typescriptlang.org/tsconfig/verbatimModuleSyntax.html),
[TS 5.0 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-0.html)
[official]; typescript-eslint, [`consistent-type-imports`](https://typescript-eslint.io/rules/consistent-type-imports/),
[`no-import-type-side-effects`](https://typescript-eslint.io/rules/no-import-type-side-effects/)
(8.74.0, 2026-12-02) [official].

### TS-18 — Write only erasable syntax in code Node.js runs directly

**Since** `erasableSyntaxOnly` TS 5.8; Node.js type stripping unflagged 22.18 / 23.6, stable
24.12 / 25.2

**Detection signals**
- `.ts` run with `node file.ts` (scripts, `"type": "module"` packages without a build) containing
  `enum`, runtime `namespace`, constructor parameter properties, `import x = require()`.
- `erasableSyntaxOnly` off in such projects; `no-namespace`; `paths` aliases relied on at runtime
  (Node.js ignores tsconfig).
- Relative imports without extensions in code Node runs; `rewriteRelativeImportExtensions` off
  when `tsc` emits that code.

**Severity hint** Medium — the file fails at startup with a syntax error under type stripping.

**Refactor direction** Replace `enum` with `as const` objects plus a union type; turn namespaces into
modules; assign fields explicitly. Use the tsconfig Node.js recommends: `erasableSyntaxOnly`,
`verbatimModuleSyntax`, `rewriteRelativeImportExtensions`, `module: "nodenext"`.

**Counter-signals** Code always compiled by `tsc` or a full transpiler before running; `.tsx` (not
supported by Node type stripping, so it is always built).

**Sources** Node.js, [Modules: TypeScript §Type stripping](https://nodejs.org/api/typescript.html)
(v26, 2026-12-02) [official]; TypeScript, TSConfig [`erasableSyntaxOnly`](https://www.typescriptlang.org/tsconfig/erasableSyntaxOnly.html),
[TS 5.8 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-8.html)
[official]; typescript-eslint, [`no-namespace`](https://typescript-eslint.io/rules/no-namespace/)
[official]; microsoft/typescript-skills, `typescript-project-setup` (0.2.0) [maintainer].

### TS-19 — Give exported functions explicit types; use `isolatedDeclarations` in libraries

**Since** `isolatedDeclarations` TS 5.5

**Detection signals**
- `explicit-module-boundary-types`: exported functions without return or parameter types.
- Inferred exported types that expand to large anonymous or `any`-containing shapes in the emitted
  `.d.ts`.
- Library packages with `declaration: true` but no `isolatedDeclarations` (TS9007 and related
  errors once enabled).

**Severity hint** Low — mostly API stability and build parallelism; Medium when an inferred `any`
reaches the public surface.

**Refactor direction** Annotate exported signatures with named types; enable `isolatedDeclarations`
in published packages so declarations are emitted per file.

**Counter-signals** Application code not consumed as a library; internal modules.

**Sources** TypeScript, TSConfig [`isolatedDeclarations`](https://www.typescriptlang.org/tsconfig/isolatedDeclarations.html),
[TS 5.5 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html)
[official]; typescript-eslint, [`explicit-module-boundary-types`](https://typescript-eslint.io/rules/explicit-module-boundary-types/)
(8.74.0, 2026-12-02) [official].

### TS-20 — Route every published entry point to its declaration file

**Since** all (`exports` conditions: Node.js 12.7+)

**Detection signals**
- `package.json` `exports` keys or conditions (`import`, `require`) with no matching `.d.ts` /
  `.d.mts` / `.d.cts`, or `types` pointing at a file missing from the tarball (`files`).
- A `types` condition placed after `default`; CJS `require` branches pointing at ESM declarations.
- `@arethetypeswrong/cli` reports on the packed tarball.

**Severity hint** Medium for published libraries — consumers get "Could not find a declaration file"
or the wrong module kind.

**Refactor direction** Emit declarations from the build that ships the JS; give each `exports`
branch its declaration matching the JS extension; verify with `npm pack` and a consumer check.

**Counter-signals** Private packages consumed only by source in a workspace.

**Sources** Node.js, [Packages §Conditional exports](https://nodejs.org/api/packages.html)
(v26, 2026-12-02) [official]; microsoft/typescript-skills, `typescript-publish-types` §1–4 (0.2.0,
2026-11-11) [maintainer]; TypeScript, [Modules — Reference](https://www.typescriptlang.org/docs/handbook/modules/reference.html)
[official].

### TS-21 — Avoid `enum`s that mix kinds and enums compared to raw values

**Since** all

**Detection signals**
- `no-mixed-enums`, `prefer-literal-enum-member` (computed members), `no-unsafe-enum-comparison`
  (comparing an enum to a number or string literal).
- Numeric enums accepting any number at call sites.

**Severity hint** Low — numeric enums are assignable from arbitrary numbers, hiding invalid values.

**Refactor direction** Prefer a union of string literals or an `as const` object (also erasable,
TS-18); compare to enum members, not raw values.

**Counter-signals** `const enum` in non-isolated builds with documented reasons; enums mirroring an
external protocol's numeric codes.

**Sources** typescript-eslint, [`no-mixed-enums`](https://typescript-eslint.io/rules/no-mixed-enums/),
[`prefer-literal-enum-member`](https://typescript-eslint.io/rules/prefer-literal-enum-member/),
[`no-unsafe-enum-comparison`](https://typescript-eslint.io/rules/no-unsafe-enum-comparison/)
(8.74.0, 2026-12-02) [official]; TypeScript, [Handbook: Enums](https://www.typescriptlang.org/docs/handbook/enums.html)
[official].

### TS-22 — Never evaluate strings as code

**Since** all

**Detection signals**
- ESLint `no-eval`, `no-new-func`; `no-implied-eval` (`setTimeout("code")`, `new Function(...)`).
- `vm.runInThisContext` / `vm.runInNewContext` on input-derived strings.

**Severity hint** High — code injection when any part of the string is influenced by input.

**Refactor direction** Dispatch through a lookup table or parsed data; for sandboxing, use a separate
process with restricted permissions, not `vm`.

**Counter-signals** Build-time code generation writing files that are then reviewed and compiled.

**Sources** ESLint, [`no-eval`](https://eslint.org/docs/latest/rules/no-eval),
[`no-new-func`](https://eslint.org/docs/latest/rules/no-new-func) (10.16.0, 2026-12-02) [official];
typescript-eslint, [`no-implied-eval`](https://typescript-eslint.io/rules/no-implied-eval/)
(8.74.0) [official].

### TS-23 — Run child processes with argument arrays, never shell strings built from input

**Since** all

**Detection signals**
- `exec(`…${x}…`)`, `execSync(cmd + arg)`, `spawn(cmd, { shell: true })` with interpolated values.
- User-controlled values reaching the command string or `cwd`/`env` of a child process.

**Severity hint** High — Node.js warns that shell metacharacters in input give arbitrary command
execution.

**Refactor direction** `execFile(file, [arg1, arg2])` or `spawn(file, args)` without `shell`;
validate arguments against an allow-list.

```ts
// before
exec(`git log ${branch}`);
// after
execFile("git", ["log", "--", branch]);
```

**Counter-signals** Constant command strings with no interpolation; build scripts on trusted input
only.

**Sources** Node.js, [Child process §child_process.exec](https://nodejs.org/api/child_process.html)
"Never pass unsanitized user input to this function" (v26, 2026-12-02) [official].

### TS-24 — Do not rely on truthiness for values where `0`, `""` or `false` are valid

**Since** `??` TS 3.7

**Detection signals**
- `prefer-nullish-coalescing` (`count || 10`, `name || "anon"`), `strict-boolean-expressions`
  (`if (count)` on `number`, `if (str)` on `string | undefined`).
- `no-unnecessary-condition`: conditions always true or false per the types, often a stale check.

**Severity hint** Medium when the value domain includes the falsy case (counts, prices, flags);
Low otherwise.

**Refactor direction** `??` / `??=`, explicit `!== undefined` / `!== null`, `.length > 0`.

**Counter-signals** Values whose types exclude the falsy members (object references); intentional
empty-string defaulting documented as such.

**Sources** typescript-eslint, [`prefer-nullish-coalescing`](https://typescript-eslint.io/rules/prefer-nullish-coalescing/),
[`strict-boolean-expressions`](https://typescript-eslint.io/rules/strict-boolean-expressions/),
[`no-unnecessary-condition`](https://typescript-eslint.io/rules/no-unnecessary-condition/) (8.74.0,
2026-12-02) [official]; TypeScript, [Narrowing §Truthiness narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#truthiness-narrowing)
[official].

### TS-25 — Avoid implicit-coercion and array footguns

**Since** all

**Detection signals**
- `restrict-template-expressions`, `no-base-to-string` (`[object Object]` in strings and logs).
- `no-for-in-array`, `no-array-delete`, `require-array-sort-compare` (`nums.sort()` sorts
  lexically), `no-dynamic-delete`.

**Severity hint** Low — wrong output rather than crashes; Medium for `sort()` on numbers feeding
business logic.

**Refactor direction** Format explicitly (`String(n)`, `JSON.stringify`); `for…of`; `splice` or
`filter`; `sort((a, b) => a - b)`; `Map` instead of dynamic `delete`.

**Counter-signals** `sort()` on string arrays where lexical order is intended (the rule's
`ignoreStringArrays`); objects with a meaningful `toString`.

**Sources** typescript-eslint, [`restrict-template-expressions`](https://typescript-eslint.io/rules/restrict-template-expressions/),
[`no-base-to-string`](https://typescript-eslint.io/rules/no-base-to-string/),
[`no-for-in-array`](https://typescript-eslint.io/rules/no-for-in-array/),
[`no-array-delete`](https://typescript-eslint.io/rules/no-array-delete/),
[`require-array-sort-compare`](https://typescript-eslint.io/rules/require-array-sort-compare/),
[`no-dynamic-delete`](https://typescript-eslint.io/rules/no-dynamic-delete/) (8.74.0, 2026-12-02)
[official].

### TS-26 — Remove dead code and keep dependencies declared, audited and locked

**Since** all

**Detection signals**
- knip: unused files, exports, types, dependencies, unlisted or unresolved imports.
- `no-unused-vars`, `noUnusedLocals` / `noUnusedParameters` (TS6133); `no-deprecated` on calls to
  `@deprecated` APIs.
- `npm audit` / `pnpm audit` / `yarn npm audit` / `bun audit` advisories in production
  dependencies; no committed lockfile; CI using `npm install` instead of `npm ci` or a frozen
  install.
- `@types/*`, test and build tools in `dependencies` of a published package; `require()` in ESM
  code (`no-require-imports`).

**Severity hint** High for a reachable advisory with a fix available; Medium for unlisted
dependencies; Low for unused exports.

**Refactor direction** Delete unused code and dependencies (`knip --fix` then review); upgrade or
replace vulnerable packages; commit the lockfile; install with the frozen command.

**Counter-signals** Public library exports consumed outside the repository (configure knip entry
points rather than deleting); advisories in dev-only tools not reachable at runtime (lower severity,
still report).

**Sources** knip, [CLI](https://knip.dev/reference/cli), [Handling issues](https://knip.dev/guides/handling-issues)
(6.50.0, 2026-12-02) [official]; npm, [npm audit](https://docs.npmjs.com/cli/v12/commands/npm-audit/),
[npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci) [official]; pnpm, [pnpm audit](https://pnpm.io/cli/audit)
[official]; typescript-eslint, [`no-unused-vars`](https://typescript-eslint.io/rules/no-unused-vars/),
[`no-deprecated`](https://typescript-eslint.io/rules/no-deprecated/),
[`no-require-imports`](https://typescript-eslint.io/rules/no-require-imports/) (8.74.0) [official];
TypeScript, TSConfig [`noUnusedLocals`](https://www.typescriptlang.org/tsconfig/noUnusedLocals.html)
[official].
