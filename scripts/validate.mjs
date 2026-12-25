#!/usr/bin/env node
// Validate the skill catalog against the Agent Skills specification, plus the
// portability rules this repo adds on top of it.
//
// Two failure modes motivate every check here. The first is silent: an agent that
// cannot parse a skill's frontmatter skips it with a one-line warning, and a broken
// relative path only surfaces when an agent tries to run it, halfway through a task.
// The second is portability rot: a skill picks up a habit that only works in the
// harness it was written in, and nobody notices until it is installed somewhere else.
//
// Sources for the spec limits:
//   https://agentskills.io/specification
//   https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
//
// Usage: node scripts/validate.mjs [--quiet] [--root <catalog>] [--also <catalog>]...
//
// --root checks another catalog instead of this one. --also loads a second catalog's skill
// names without checking it: both install into one flat store, so a name in both is an error.
//
// The marketplace rules below apply to this catalog alone; they are skipped under --root.
//
// A tracked .claude-plugin/marketplace.json lists each skill as its own Claude Code plugin, so the skills are
// installable without the skills CLI. Claude Code reads that file at install time and nothing else cross-checks it
// against the tree: a skill added without an entry is silently not installable that way, and an entry whose
// source drifted fails only on someone's machine. A skill folder holding a top-level directory Claude Code treats
// as a plugin component (hooks, agents, ...) would also start loading it as one, so those names are refused.
//
// Only files git tracks are checked, since only those ship: `git add` a new file to have it checked.

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';


const flag = (name) =>
  process.argv.flatMap((a, i) => (a === name && process.argv[i + 1] ? [resolve(process.argv[i + 1])] : []));
// Piped through stdin, node names the module `[eval1]` in the cwd: default to the cwd itself.
const self = fileURLToPath(import.meta.url);
const ROOT = flag('--root')[0] ?? (/\[eval\d*\]$/.test(self) ? process.cwd() : join(dirname(self), '..'));
const SKILLS = join(ROOT, 'skills');
const QUIET = process.argv.includes('--quiet');
const ALSO = flag('--also');

// Categories organise this repo only; installed skills are flat. The set is
// deliberate — a new one is a decision, not a side effect of `mkdir`.
const CATEGORIES = [
  'communication',
  'engineering',
  'family',
  'finance',
  'games',
  'health',
  'helpers',
  'legal',
  'meta',
  'pipelines',
  'research',
  'toolbox',
];

// Spec: `name` and `description` are required; `license`, `compatibility`,
// `metadata` and `allowed-tools` are the only other standard fields.
const SPEC_FIELDS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

// Client extensions are allowed only when they are inert everywhere else: an agent
// that does not know the key ignores it and still behaves correctly, because the
// intent is also stated in the body prose. Each entry needs that justification.
const ALLOWED_EXTENSIONS = new Map([
  // Claude Code: suppresses autonomous loading. Elsewhere the skill stays
  // model-invocable, which the description already discourages in prose.
  ['disable-model-invocation', 'Claude Code invocation control; inert elsewhere'],
]);

const MAX_NAME = 64;
const MAX_DESCRIPTION = 1024;
const MAX_COMPATIBILITY = 500;
const MAX_BODY_LINES = 500; // progressive disclosure: split past this
const TOC_THRESHOLD = 100; // reference files longer than this need a contents list
const MAX_FILE_BYTES = 1024 * 1024;

// Habits that only resolve inside one harness. A skill whose *subject* is a
// particular product declares it in `compatibility` and is exempt — that is what
// the spec's `compatibility` field is for.
const COUPLING = [
  [/\$\{?CLAUDE_(PLUGIN_ROOT|SKILL_DIR|PROJECT_DIR|CONFIG_DIR|SESSION_ID|EFFORT)\}?/, 'harness-only variable — use $SKILL_DIR notation, the repo root, or an XDG path'],
  [/(^|[^.\w])~\/\.claude/, 'hard-coded Claude Code config directory'],
  [/\bclaude[ -]?code\b|\bclaude\.ai\b/i, 'names one harness — describe the capability instead'],
  // Claude model aliases only: these are the ones used as harness model selectors.
  // Case-sensitive on purpose — an all-caps OPUS is an institutional repository,
  // and other vendors' model names appear in research corpora as citations.
  [/\b(Opus|Sonnet|Haiku)\b/, 'model brand/version — name the capability tier instead'],
  [/\b(AskUserQuestion|TodoWrite|SendMessage|NotebookEdit|ExitPlanMode|WebFetch|WebSearch)\b/, 'harness-specific tool name — describe the capability instead'],
  [/\bsubagent_type\b|`Agent` calls?|\bAgent tool\b|\bTask tool\b/, 'harness-specific dispatch API — describe the capability instead'],
  [/[a-z0-9]+-perso:[a-z0-9-]|\bsuperpowers:[a-z-]+/, 'plugin-namespaced skill reference — skills install flat, use the bare name'],
];

const errors = [];
const warnings = [];
const fail = (file, msg) => errors.push(`${relative(ROOT, file)}: ${msg}`);

/**
 * Minimal YAML frontmatter reader. Indentation-aware so a nested `metadata:` map
 * cannot masquerade as a set of top-level keys.
 */
function parseFrontmatter(content) {
  if (!content.startsWith('---\n')) return null;
  const end = content.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = content.slice(4, end + 1);

  const data = {};
  const keys = [];
  let key = null;
  let folded = null;

  for (const line of block.split('\n')) {
    if (folded !== null) {
      // Inside a `>-` / `|` block: keep consuming while indented or blank.
      if (line.trim() === '' || /^\s/.test(line)) {
        folded.push(line.trim());
        continue;
      }
      data[key] = folded.join(' ').trim();
      folded = null;
    }
    if (/^\s/.test(line)) continue; // nested mapping entry, not a top-level key
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    key = m[1];
    keys.push(key);
    const value = m[2];
    if (value === '>-' || value === '>' || value === '|' || value === '|-') {
      folded = [];
    } else {
      data[key] = value.replace(/^["']|["']$/g, '');
    }
  }
  if (folded !== null) data[key] = folded.join(' ').trim();
  return { data, keys, body: content.slice(end + 4) };
}

// Tracked files under skills/, as absolute paths. Deleted-but-unstaged files are dropped:
// they no longer exist to read, and the next commit does not ship them either.
function trackedFiles() {
  const ls = (...args) =>
    execFileSync('git', ['-C', ROOT, 'ls-files', '-z', ...args, '--', 'skills'], { encoding: 'utf-8' })
      .split('\0')
      .filter(Boolean);
  const deleted = new Set(ls('--deleted'));
  return ls().filter((f) => !deleted.has(f)).map((f) => join(ROOT, f));
}

const TRACKED = trackedFiles();
const TRACKED_SET = new Set(TRACKED);
const isTracked = (path) => TRACKED_SET.has(path) || TRACKED.some((f) => f.startsWith(path + sep));

const found = new Map(); // skill name -> path, for the uniqueness check

async function checkSkill(category, slug) {
  const dir = join(SKILLS, category, slug);
  const skillMd = join(dir, 'SKILL.md');

  if (!TRACKED_SET.has(skillMd)) return fail(dir, 'no tracked SKILL.md');
  const content = await readFile(skillMd, 'utf-8');

  const parsed = parseFrontmatter(content);
  if (!parsed) return fail(skillMd, 'no parseable YAML frontmatter');
  const { data, keys, body } = parsed;

  // ---- Frontmatter: the spec's field set, plus justified client extensions ----
  for (const k of keys) {
    if (SPEC_FIELDS.has(k) || ALLOWED_EXTENSIONS.has(k)) continue;
    fail(skillMd, `frontmatter key \`${k}\` is neither an Agent Skills field nor a declared extension`);
  }

  // ---- name ----
  if (!data.name) {
    fail(skillMd, 'frontmatter missing `name`');
  } else {
    if (data.name.length > MAX_NAME) fail(skillMd, `name is ${data.name.length} chars, over the ${MAX_NAME} limit`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.name)) {
      fail(skillMd, `name "${data.name}" must be lowercase alphanumeric with single internal hyphens`);
    }
    // Installs flatten to one directory per name, so a collision silently overwrites.
    if (data.name !== slug) fail(skillMd, `frontmatter name "${data.name}" != directory "${slug}"`);
    if (found.has(data.name)) {
      const where = found.get(data.name);
      fail(skillMd, `duplicate skill name "${data.name}" (also ${where.startsWith(ROOT) ? relative(ROOT, where) : where})`);
    }
    found.set(data.name, skillMd);
  }

  // ---- description ----
  if (!data.description) {
    fail(skillMd, 'frontmatter missing `description`');
  } else {
    const d = data.description;
    if (d.length > MAX_DESCRIPTION) fail(skillMd, `description is ${d.length} chars, over the ${MAX_DESCRIPTION} limit`);
    if (/<[A-Za-z/][^>]*>/.test(d)) fail(skillMd, 'description contains an XML/HTML tag');
    // The description is injected into a system prompt; a first- or second-person
    // opening reads as the agent talking and hurts discovery.
    if (/^\s*(I |I'|You can |You should |We )/.test(d)) {
      fail(skillMd, 'description must be third person (starts with a first/second-person pronoun)');
    }
  }

  // ---- compatibility ----
  const declaresProduct = Boolean(data.compatibility);
  if (declaresProduct && data.compatibility.length > MAX_COMPATIBILITY) {
    fail(skillMd, `compatibility is ${data.compatibility.length} chars, over the ${MAX_COMPATIBILITY} limit`);
  }

  // ---- body length: progressive disclosure ----
  const bodyLines = body.split('\n').length;
  if (bodyLines > MAX_BODY_LINES) {
    fail(skillMd, `body is ${bodyLines} lines, over the ${MAX_BODY_LINES} limit — move detail into references/`);
  }

  const files = TRACKED.filter((f) => f.startsWith(dir + sep));
  // Extensionless files under scripts/ are executables with a shebang; they were
  // invisible to an extension-only filter and drifted.
  const textFiles = files.filter(
    (f) => /\.(md|py|sh|mjs|js|json|yaml|yml|txt)$/.test(f) || /\/scripts\/[A-Za-z0-9_-]+$/.test(f),
  );

  for (const file of files) {
    const rel = relative(ROOT, file);
    if (rel.includes('__pycache__') || file.endsWith('.pyc')) fail(file, 'compiled Python artifact');
    const { size } = await stat(file);
    if (size > MAX_FILE_BYTES) fail(file, `${(size / 1024 / 1024).toFixed(1)} MiB exceeds the 1 MiB cap`);
  }

  for (const file of textFiles) {
    const text = await readFile(file, 'utf-8');
    const lines = text.split('\n');

    lines.forEach((line, i) => {
      const at = `line ${i + 1}`;
      // `/Users/<username>` and friends are illustrative placeholders, not real paths.
      if (/\/(Users|home)\/(?!<)[A-Za-z0-9._-]+\//.test(line)) {
        fail(file, `absolute home path at ${at}: ${line.trim().slice(0, 80)}`);
      }
      // An instruction file must be named alongside its equivalents in other agents,
      // never on its own — otherwise the skill only finds standards in one harness.
      if (/\bCLAUDE\.md\b/.test(line) && !/\bAGENTS\.md\b/.test(line)) {
        fail(file, `bare CLAUDE.md at ${at} — name AGENTS.md alongside it`);
      }
      if (declaresProduct) return; // the skill's subject is a named product
      for (const [pattern, why] of COUPLING) {
        if (pattern.test(line)) fail(file, `${why} (${at}: ${line.trim().slice(0, 70)})`);
      }
    });

    // Reference files are read on demand and may be previewed rather than read
    // whole; a contents list keeps the full scope visible either way. A file with
    // fewer than two sections — a single copy-paste template, typically — has
    // nothing to tabulate, and its opening line already states its whole scope.
    if (/\/references\/.*\.md$/.test(file) && lines.length > TOC_THRESHOLD) {
      let fenced = false;
      const sections = lines.filter((l) => {
        if (/^\s*```/.test(l)) fenced = !fenced;
        return !fenced && /^## /.test(l);
      }).length;
      if (sections >= 2 && !/^##+\s+(Contents|Table of contents)/im.test(text)) {
        fail(file, `${lines.length} lines with ${sections} sections and no "## Contents"`);
      }
    }
  }

  // ---- bundled paths: every one mentioned exists, every reference is reachable ----
  const mentioned = new Set();
  for (const m of content.matchAll(/(?:\$SKILL_DIR\/|\]\(|`)((?:scripts|references|assets)\/[A-Za-z0-9._/-]+)/g)) {
    mentioned.add(m[1]);
  }
  for (const ref of mentioned) {
    if (ref.endsWith('/')) continue; // a directory reference, e.g. `scripts/`
    if (ref.includes('/.venv')) continue; // created at runtime, gitignored
    if (!isTracked(join(dir, ref))) fail(skillMd, `references missing or untracked file \`${ref}\``);
  }

  // Keep reference chains one level deep: an agent following a reference from
  // inside another reference may preview rather than read it. Every reference file
  // must therefore be reachable directly from SKILL.md.
  for (const file of files) {
    if (!/\/references\/.*\.md$/.test(file)) continue;
    const rel = relative(dir, file);
    if (!mentioned.has(rel)) fail(skillMd, `\`${rel}\` is not linked from SKILL.md (reference chains must be one level deep)`);
  }

  // `$SKILL_DIR` is notation for the skill's own directory, not an exported
  // variable. A skill that uses it has to say so, once.
  if (content.includes('$SKILL_DIR') && !/\$SKILL_DIR.{0,120}notation/s.test(content)) {
    fail(skillMd, 'uses $SKILL_DIR without explaining the notation');
  }

  if (slug.endsWith('-practices')) await checkPractices(dir, skillMd, content, body);
}

// A `<language>-practices` skill is a plug-in: the sanitize pipeline discovers it by
// name, finds its files through `metadata`, and reads its sections by heading. Adding
// a language is adding one more skill of this shape, so the shape is checked here.
const PRACTICES_METADATA = ['language', 'extensions', 'manifests'];
const PRACTICES_SECTIONS = ['Read the project first', 'Gates', 'Rules', 'Audit mode', 'Fix mode', 'Sources'];
const PRACTICES_RULES_SECTIONS = ['Contents', 'Version baseline', 'Rules'];
const PRACTICES_RULE_FIELDS = ['Since', 'Detection signals', 'Severity hint', 'Refactor direction', 'Counter-signals', 'Sources'];
const GATES_HEADER = /^\|\s*Gate\s*\|\s*Tier\s*\|\s*Audit \(read-only\)\s*\|\s*Fix\s*\|\s*Failure means\s*\|\s*$/m;
const GATE_TIERS = ['quick', 'regular', 'deep'];
// sanitize names these two gates: Tests feeds mutator and the fix stage, Coverage feeds crapper.
const REQUIRED_GATES = ['Tests', 'Coverage'];

const headings = (text, level) => {
  let fenced = false;
  const out = [];
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const m = !fenced && line.match(new RegExp(`^#{${level}} (.+?)\\s*$`));
    if (m) out.push(m[1]);
  }
  return out;
};

async function checkPractices(dir, skillMd, content, body) {
  const block = content.slice(4, content.indexOf('\n---', 3) + 1);
  const metadata = block.match(/^metadata:\s*\n((?:[ \t]+.*\n?)+)/m)?.[1] ?? '';
  for (const key of PRACTICES_METADATA) {
    if (!new RegExp(`^[ \\t]+${key}:\\s*\\S`, 'm').test(metadata)) fail(skillMd, `practices skill needs \`metadata.${key}\``);
  }
  // The lens name and discovery both key on the language, so it must match the directory.
  const language = metadata.match(/^[ \t]+language:\s*["']?([^"'\s]+)/m)?.[1];
  const expected = dir.split(sep).pop().replace(/-practices$/, '');
  if (language && language !== expected) {
    fail(skillMd, `metadata.language "${language}" != "${expected}" (the directory name without -practices)`);
  }
  const sections = headings(body, 2);
  if (sections.join('|') !== PRACTICES_SECTIONS.join('|')) {
    fail(skillMd, `practices skill sections must be exactly: ${PRACTICES_SECTIONS.join(', ')} (found: ${sections.join(', ')})`);
  }
  checkGates(skillMd, body);

  const rulesPath = join(dir, 'references', 'rules.md');
  if (!TRACKED_SET.has(rulesPath)) return fail(skillMd, 'practices skill needs a tracked references/rules.md');
  const rules = await readFile(rulesPath, 'utf-8');
  const rulesSections = headings(rules, 2);
  if (rulesSections.join('|') !== PRACTICES_RULES_SECTIONS.join('|')) {
    fail(rulesPath, `sections must be exactly: ${PRACTICES_RULES_SECTIONS.join(', ')} (found: ${rulesSections.join(', ')})`);
  }
  const ruleBlocks = rules.split(/^### /m).slice(1);
  if (ruleBlocks.length === 0) fail(rulesPath, 'no `### <ID>-NN — <rule>` entries');
  for (const ruleBlock of ruleBlocks) {
    const title = ruleBlock.split('\n')[0];
    if (!/^[A-Z]{2,4}-\d{2,3} — \S/.test(title)) {
      fail(rulesPath, `rule heading "${title.slice(0, 60)}" must read "<ID>-NN — <rule>"`);
      continue;
    }
    const fields = [...ruleBlock.matchAll(/^\*\*([^*]+)\*\*/gm)].map((m) => m[1]);
    if (fields.join('|') !== PRACTICES_RULE_FIELDS.join('|')) {
      fail(rulesPath, `${title.split(' ')[0]} fields must be, in order: ${PRACTICES_RULE_FIELDS.join(', ')}`);
    }
  }
}

// The Gates table drives sanitize's --mode: each row's Tier is the cheapest mode that runs it.
function checkGates(skillMd, body) {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => GATES_HEADER.test(l));
  if (start === -1) return fail(skillMd, 'practices skill needs a `| Gate | Tier | Audit (read-only) | Fix | Failure means |` table');
  const rows = new Map();
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break;
    const [gate, tier] = line.split('|').slice(1, 3).map((c) => c.trim());
    rows.set(gate, tier);
    if (!GATE_TIERS.includes(tier)) fail(skillMd, `gate "${gate}" has tier "${tier}", not one of ${GATE_TIERS.join('|')}`);
  }
  for (const gate of REQUIRED_GATES) {
    if (!rows.has(gate)) fail(skillMd, `practices skill needs a gate named exactly "${gate}"`);
  }
  if (![...rows.values()].includes('quick')) {
    fail(skillMd, 'practices skill needs at least one `quick` gate, or --mode=quick checks nothing');
  }
}

// ---- Claude Code plugin marketplace: one entry per skill, no manifest keys that change what loads ----
const MARKETPLACE = '.claude-plugin/marketplace.json';
const PLUGIN_JSON = '.claude-plugin/plugin.json';
// The install id in the README (`<skill>@spare-cycles-agent-skills`); agent-skills alone is reserved by Claude Code.
const MARKETPLACE_NAME = 'spare-cycles-agent-skills';
// Entries keep only what one skill per plugin and commit-based updates need: version would pin an entry to a stale
// copy (the commit is the version), and the component keys would add components. Display-only fields such as
// description are left out on purpose, not because they change loading.
const ENTRY_KEYS = new Set(['name', 'source', 'category', 'dependencies']);
// Top-level names inside a skill folder that Claude Code would load as plugin components, or that would replace
// root-skill discovery (skills/) or the manifest (.claude-plugin/).
const COMPONENT_NAMES = [
  'agents', 'commands', 'hooks', 'bin', 'output-styles', 'workflows', 'themes', 'monitors', '.mcp.json',
  '.lsp.json', 'settings.json', 'skills', '.claude-plugin',
];

function trackedRepoFiles(...paths) {
  return execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', ...paths], { encoding: 'utf-8' })
    .split('\0')
    .filter(Boolean);
}

async function checkMarketplace(skillDirs) {
  const manifest = join(ROOT, MARKETPLACE);
  if (trackedRepoFiles(`:(icase)${PLUGIN_JSON}`).length) {
    fail(join(ROOT, PLUGIN_JSON), 'a root plugin.json would make the whole repository one plugin next to the per-skill entries');
  }
  let json;
  try {
    json = JSON.parse(await readFile(manifest, 'utf-8'));
  } catch (e) {
    return fail(manifest, `not valid JSON: ${e.message}`);
  }
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(json)) return fail(manifest, 'must be a JSON object');
  if (!isObject(json.owner) || typeof json.owner.name !== 'string' || !json.owner.name.trim()) {
    fail(manifest, 'owner.name must be a non-empty string');
  }
  if (json.name !== MARKETPLACE_NAME) fail(manifest, `name must be "${MARKETPLACE_NAME}", the id the README installs from`);
  if (!Array.isArray(json.plugins)) return fail(manifest, '`plugins` must be an array');
  const plugins = json.plugins;

  const names = new Set(plugins.map((p) => p?.name));
  const matched = new Map(); // skill dir -> entries pointing at it
  for (const entry of plugins) {
    if (!isObject(entry)) {
      fail(manifest, `plugins entry ${JSON.stringify(entry)} must be an object`);
      continue;
    }
    const label = `entry "${entry.name}"`;
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.has(key)) fail(manifest, `${label} sets \`${key}\`, which this catalog never uses`);
    }
    const dir = skillDirs.find((d) => `./${d.rel}` === entry.source);
    if (!dir) {
      fail(manifest, `${label} has source "${entry.source}", which is not a tracked skill folder`);
      continue;
    }
    if (entry.name !== dir.slug) fail(manifest, `${label} must be named "${dir.slug}" after its folder ${dir.rel}`);
    if (entry.category !== dir.category) fail(manifest, `${label} has category "${entry.category}", expected "${dir.category}"`);
    matched.set(dir.rel, (matched.get(dir.rel) ?? 0) + 1);
    if (entry.dependencies !== undefined && !Array.isArray(entry.dependencies)) {
      fail(manifest, `${label} \`dependencies\` must be an array`);
      continue;
    }
    for (const dep of entry.dependencies ?? []) {
      // A bare name or {name, marketplace}: only this marketplace's entries are checked here, so another one is refused.
      const depName = typeof dep === 'string' ? dep : dep?.name;
      const depMarketplace = isObject(dep) ? dep.marketplace : undefined;
      if (depMarketplace !== undefined && depMarketplace !== MARKETPLACE_NAME) {
        fail(manifest, `${label} depends on "${depName}" in marketplace "${depMarketplace}", outside this catalog`);
      } else if (!names.has(depName)) {
        fail(manifest, `${label} depends on "${depName}", which has no entry`);
      }
    }
  }
  for (const dir of skillDirs) {
    const n = matched.get(dir.rel) ?? 0;
    if (n !== 1) fail(manifest, `skill "${dir.slug}" has ${n} entries with source ./${dir.rel}, expected exactly one`);
    for (const f of TRACKED) {
      const inner = relative(join(ROOT, dir.rel), f).split(sep);
      if (!inner[0].startsWith('..') && COMPONENT_NAMES.includes(inner[0].toLowerCase())) {
        fail(f, `skill "${dir.slug}" holds top-level \`${inner[0]}\`, which Claude Code would load as a plugin component`);
      }
    }
  }
}

async function main() {
  // skills/<category>/<slug>/…: the tree as git tracks it, never the working directory's.
  const parts = TRACKED.map((f) => relative(SKILLS, f).split(sep)).filter((p) => p.length >= 3);
  const categories = [...new Set(parts.map((p) => p[0]))];

  for (const c of categories) {
    if (!CATEGORIES.includes(c)) fail(join(SKILLS, c), 'undeclared category (add it to CATEGORIES + README)');
  }

  // Names only: the other catalog runs its own validation.
  let also = 0;
  for (const other of ALSO) {
    for (const c of await readdir(join(other, 'skills'), { withFileTypes: true })) {
      if (!c.isDirectory()) continue;
      for (const s of await readdir(join(other, 'skills', c.name), { withFileTypes: true })) {
        const md = join(other, 'skills', c.name, s.name, 'SKILL.md');
        const name = /^name:\s*(\S+)/m.exec(await readFile(md, 'utf-8').catch(() => ''))?.[1];
        if (name) found.set(name, md), also++;
      }
    }
  }

  for (const category of categories.filter((c) => CATEGORIES.includes(c))) {
    const slugs = [...new Set(parts.filter((p) => p[0] === category).map((p) => p[1]))];
    for (const slug of slugs) await checkSkill(category, slug);
  }

  // Marketplace rules are this catalog's own: a catalog checked with --root has its own plugin layout.
  if (!flag('--root').length && trackedRepoFiles(MARKETPLACE).length) {
    const skillDirs = [...new Set(parts.map((p) => p.slice(0, 2).join('/')))]
      .filter((d) => CATEGORIES.includes(d.split('/')[0]))
      .map((d) => ({ rel: `skills/${d}`, category: d.split('/')[0], slug: d.split('/')[1] }));
    await checkMarketplace(skillDirs);
  }

  for (const w of warnings) console.warn(`  ! ${w}`);
  if (errors.length) {
    console.error(`\n✗ ${errors.length} problem(s):\n`);
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  if (!QUIET) {
    console.log(`✓ ${found.size - also} skills across ${categories.length} categories, no problems`);
  }
}

await main();
