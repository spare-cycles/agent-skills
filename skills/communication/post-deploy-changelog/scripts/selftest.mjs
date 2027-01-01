import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./preflight.mjs', import.meta.url));
const base = '1'.repeat(40);
const middle = '2'.repeat(40);
const head = '3'.repeat(40);
const fakeToken = `ghp_${'Synthetic'.repeat(4)}`;
const fakeIdentity = `# Fictitious format fixture\nAGE-SECRET-KEY-1${'Q'.repeat(58)}\n`;
const leak = 'raw-child-stderr-must-not-escape';
const defaultCiphertext = { github_token: 'ENC[fake]', sops: { age: [{ recipient: `age1${'q'.repeat(58)}`, enc: 'fake' }], mac: 'ENC[fake]', version: '3.13.3' } };
const samplePages = [
  { status: 'ahead', behind_by: 0, ahead_by: 2, commits: [{ sha: middle, message: 'Paint controls\nwith accessible labels' }] },
  { status: 'ahead', behind_by: 0, ahead_by: 2, commits: [{ sha: head, message: 'Improve keyboard focus' }] },
];

function put(path, content) { writeFileSync(path, content, { mode: 0o600 }); }
function available(program) {
  return (process.env.PATH ?? '').split(':').filter(Boolean).some(path => {
    try { accessSync(join(path, program), constants.X_OK); return true; } catch { return false; }
  });
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'changelog-pilot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  const xdg = join(root, 'settings');
  const config = join(xdg, 'post-deploy-changelog', 'config.json');
  const secrets = join(root, 'secrets.sops.json');
  const identity = join(root, 'key.txt');
  const ghSeen = join(root, 'gh-called');
  const ghConfigSeen = join(root, 'gh-config');
  const ambientGh = join(xdg, 'gh');
  const sopsSeen = join(root, 'sops-called');
  const pages = join(root, 'pages');
  const decrypted = join(root, 'decrypted');
  const profile = {
    version: 1, repositories: { app: 'example-org/example-app' }, style: { language: 'English', instructions: ['Use short headings.'] },
    slack: { channel_id: 'C0123456789' }, secrets_file: secrets, age_identity_file: identity,
  };
  mkdirSync(bin);
  mkdirSync(join(xdg, 'post-deploy-changelog'), { recursive: true, mode: 0o700 });
  put(config, JSON.stringify(profile));
  put(secrets, JSON.stringify(defaultCiphertext));
  put(identity, fakeIdentity);
  mkdirSync(ambientGh);
  put(join(ambientGh, 'hosts.yml'), 'github.com:\n    api_host: unused.example.invalid\n');
  put(decrypted, fakeToken);
  put(pages, samplePages.map(page => JSON.stringify(page)).join('\n'));
  const repl = script => script.replaceAll('$FIXTURE$', JSON.stringify(root)).replaceAll('$TOKEN$', JSON.stringify(fakeToken))
    .replaceAll('$IDENTITY$', JSON.stringify(fakeIdentity)).replaceAll('$ERROR$', JSON.stringify(leak));
  writeFileSync(join(bin, 'sops'), `#!${process.execPath}\n${repl(`
const fs = require('node:fs');
const root = $FIXTURE$;
fs.writeFileSync(root+'/sops-called', 'yes');
if (process.env.SOPS_AGE_KEY_FILE !== '/dev/fd/3' || process.env.SOPS_AGE_KEY || process.env.SOPS_AGE_KEY_CMD || process.env.GH_TOKEN || process.env.HOME !== '/dev/null') process.exit(41);
const identity = fs.fstatSync(3);
const selected = fs.statSync(root+'/key.txt');
if (identity.dev !== selected.dev || identity.ino !== selected.ino || fs.readFileSync(process.env.SOPS_AGE_KEY_FILE, 'utf8') !== $IDENTITY$) process.exit(44);
if (process.argv.at(-1) !== 'secrets.sops.json' || !process.argv.includes('["github_token"]') || !fs.readFileSync(0,'utf8').includes('ENC[')) process.exit(42);
const value = fs.readFileSync(root+'/decrypted', 'utf8');
if (value === 'bad-decryption') { console.error($TOKEN$, $ERROR$); process.exit(4); }
process.stdout.write(value);
`)}`, { mode: 0o700 });
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\n${repl(`
const fs = require('node:fs');
const root = $FIXTURE$;
const args = process.argv.slice(2);
fs.writeFileSync(root+'/gh-called', JSON.stringify(args));
if (process.env.GH_TOKEN !== $TOKEN$ || process.env.GH_DEBUG || process.env.SOPS_AGE_KEY_FILE || args.includes($TOKEN$)) process.exit(43);
const config = process.env.GH_CONFIG_DIR;
if (process.env.HOME !== '/dev/null' || process.env.XDG_CONFIG_HOME !== '/dev/null' || !config || fs.readdirSync(config).length) process.exit(45);
fs.writeFileSync(root+'/gh-config', config);
const value = fs.readFileSync(root+'/pages', 'utf8');
if (value === 'denied') { console.error($TOKEN$, $ERROR$); process.exit(5); }
console.error($TOKEN$, $ERROR$);
process.stdout.write(value);
`)}`, { mode: 0o700 });
  const env = { HOME: root, XDG_CONFIG_HOME: xdg, PATH: `${bin}:${process.env.PATH}`, GH_CONFIG_DIR: ambientGh, GH_TOKEN: 'untrusted-ambient', GH_DEBUG: 'api', SOPS_AGE_KEY: 'untrusted-ambient', SOPS_AGE_KEY_CMD: 'not-an-allowed-command' };
  return { root, xdg, config, secrets, identity, ghSeen, ghConfigSeen, ambientGh, sopsSeen, pages, decrypted, profile, env,
    call: (args, override = {}) => spawnSync(process.execPath, [runner, ...args], { cwd: root, env: { ...env, ...override }, encoding: 'utf8', timeout: 5000 }) };
}

function unusable(result, diagnostic) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, diagnostic);
  assert.ok(!result.stderr.includes(fakeToken) && !result.stderr.includes(leak), 'must not forward subprocess diagnostics or data');
}

test('preflight returns settings, never credential values or file paths; does not contact GitHub', t => {
  const f = fixture(t);
  const result = f.call(['preflight']);
  assert.equal(result.status, 0, result.stderr);
  const { repositories, style, slack } = f.profile;
  assert.deepEqual(JSON.parse(result.stdout), { repositories, style, slack });
  assert.ok(!existsSync(f.ghSeen));
});

test('invalid local inputs stop before any credential or network command', async t => {
  for (const [name, change, error] of [
    ['missing profile (do not fall back to working directory)', f => { rmSync(f.config); put(join(f.root, 'config.json'), JSON.stringify(f.profile)); }, /Config file is missing/],
    ['broken JSON', f => put(f.config, 'bad input'), /valid JSON/],
    ['nonlocal repo', f => put(f.config, JSON.stringify({ ...f.profile, repositories: { app: 'evil.test/path?escaped=true' } })), /owner\/repo/],
    ['relative secrets path', f => put(f.config, JSON.stringify({ ...f.profile, secrets_file: 'secrets.sops.json' })), /absolute secrets_file/],
    ['missing key', f => rmSync(f.identity), /Age identity file is missing/],
    ['insecure key', f => chmodSync(f.identity, 0o644), /accessible only to you/],
    ['symlink key', f => { rmSync(f.identity); symlinkSync(f.secrets, f.identity); }, /symbolic link/],
    ['non-native identity mixed into a native file', f => put(f.identity, `${fakeIdentity}AGE-PLUGIN-FIXTURE-1FAKE\n`), /only native age-keygen identities/],
    ['comments without an identity', f => put(f.identity, '# No identity\n'), /only native age-keygen identities/],
    ['plaintext secrets', f => put(f.secrets, JSON.stringify({ github_token: fakeToken })), /native age recipients/],
    ['mixed backends', f => put(f.secrets, JSON.stringify({ ...defaultCiphertext, sops: { ...defaultCiphertext.sops, kms: [{ arn: 'example' }] } })), /native age recipients/],
  ]) {
    await t.test(name, t => {
      const f = fixture(t);
      change(f);
      unusable(f.call(['commits', 'app', base, head]), error);
      assert.ok(!existsSync(f.sopsSeen) && !existsSync(f.ghSeen));
    });
  }
});

test('failed, empty or unresolved decrypt never reaches GitHub', async t => {
  const numberedMarker = '$$' + 'SEC0' + '$$';
  const namedMarker = '@' + 's:' + 'fixture';
  for (const value of ['bad-decryption', '', numberedMarker, namedMarker, '${GITHUB_TOKEN}']) {
    await t.test(value || 'empty', t => {
      const f = fixture(t);
      put(f.decrypted, value);
      unusable(f.call(['commits', 'app', base, head]), /could not decrypt|not a recognized GitHub token/);
      assert.ok(!existsSync(f.ghSeen));
    });
  }
});

test('debugging, unknown repository alias and non-SHA refs never call GitHub', t => {
  const f = fixture(t);
  unusable(f.call(['commits', 'app', base, head], { NODE_DEBUG: 'child_process' }), /Unset NODE_DEBUG/);
  assert.equal(f.call(['commits', 'app', 'main', head]).status, 2);
  unusable(f.call(['commits', 'other', base, head]), /not in the private config/);
  assert.ok(!existsSync(f.ghSeen));
});

test('combines all pages in order using a GET and isolated GitHub CLI configuration', t => {
  const f = fixture(t);
  const result = f.call(['commits', 'app', base, head]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), samplePages.flatMap(page => page.commits));
  const args = JSON.parse(readFileSync(f.ghSeen));
  assert.deepEqual(args.slice(0, 7), ['api', '--hostname', 'github.com', '--method', 'GET', '--paginate', '--jq']);
  assert.equal(args.at(-1), `repos/example-org/example-app/compare/${base}...${head}?per_page=100`);
  const usedConfig = readFileSync(f.ghConfigSeen, 'utf8');
  assert.notEqual(usedConfig, f.ambientGh);
  assert.ok(!existsSync(usedConfig), 'ephemeral gh config must be removed after comparison');
});

test('redacts the configured token in settings and successful GitHub payloads, and suppresses child diagnostics', t => {
  const f = fixture(t);
  f.profile.style.instructions.push(`Do not paste ${fakeToken}.`);
  put(f.config, JSON.stringify(f.profile));
  const preflight = f.call(['preflight']);
  assert.equal(preflight.status, 0, preflight.stderr);
  assert.equal(preflight.stderr, '');
  assert.ok(!preflight.stdout.includes(fakeToken));
  assert.deepEqual(JSON.parse(preflight.stdout).style.instructions, ['Use short headings.', 'Do not paste [redacted].']);

  const message = `Fixture example: ${fakeToken}\nRepeated: ${fakeToken}`;
  put(f.pages, JSON.stringify({ status: 'ahead', behind_by: 0, ahead_by: 1, commits: [{ sha: head, message }] }));
  const commits = f.call(['commits', 'app', base, head]);
  assert.equal(commits.status, 0, commits.stderr);
  assert.equal(commits.stderr, '');
  assert.ok(!commits.stdout.includes(fakeToken));
  assert.deepEqual(JSON.parse(commits.stdout), [{ sha: head, message: 'Fixture example: [redacted]\nRepeated: [redacted]' }]);
});

test('empty identical range succeeds; denied, diverged, truncated and duplicated ranges fail', t => {
  const f = fixture(t);
  put(f.pages, JSON.stringify({ status: 'identical', behind_by: 0, ahead_by: 0, commits: [] }));
  const same = f.call(['commits', 'app', head, head]);
  assert.equal(same.status, 0, same.stderr);
  assert.deepEqual(JSON.parse(same.stdout), []);
  put(f.pages, 'denied');
  unusable(f.call(['commits', 'app', base, head]), /could not read/);
  put(f.pages, JSON.stringify({ ...samplePages[0], status: 'diverged', behind_by: 1 }));
  unusable(f.call(['commits', 'app', base, head]), /not an ancestor/);
  put(f.pages, JSON.stringify(samplePages[0]));
  unusable(f.call(['commits', 'app', base, head]), /incomplete or invalid/);
  put(f.pages, [samplePages[0], samplePages[0]].map(page => JSON.stringify(page)).join('\n'));
  unusable(f.call(['commits', 'app', base, head]), /incomplete or invalid/);
});

test('real SOPS accepts the pinned age identity and not one in the ambient store', { skip: !(available('sops') && available('age-keygen')) }, t => {
  const f = fixture(t);
  const env = { HOME: f.root, XDG_CONFIG_HOME: f.xdg, PATH: process.env.PATH };
  rmSync(f.identity);
  for (const key of [f.identity, join(f.root, 'wrong.txt')]) {
    const generated = spawnSync('age-keygen', ['-o', key], { env, encoding: 'utf8' });
    assert.equal(generated.status, 0, 'synthetic identity generation failed');
  }
  const publicKey = spawnSync('age-keygen', ['-y', f.identity], { env, encoding: 'utf8' });
  assert.equal(publicKey.status, 0, 'synthetic recipient generation failed');
  put(join(f.root, '.sops.yaml'), 'creation_rules:\n  - encrypted_regex: "^unrelated_field$"\n');
  const editor = join(f.root, 'fixture-editor');
  writeFileSync(editor, `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.argv[2], ${JSON.stringify(JSON.stringify({ github_token: fakeToken }))});\n`, { mode: 0o700 });
  rmSync(f.secrets);
  const created = spawnSync('sh', ['-c', 'umask 077; exec "$@"', '_', 'sops', '--config', '/dev/null', '--age', publicKey.stdout.trim(), f.secrets],
    { cwd: f.root, env: { ...env, EDITOR: editor, SOPS_AGE_KEY_FILE: f.identity }, encoding: 'utf8' });
  assert.equal(created.status, 0, 'synthetic fixture creation failed');
  assert.ok(JSON.parse(readFileSync(f.secrets)).github_token.startsWith('ENC['), 'explicit editor setup must ignore ambient encryption rules');
  const verify = f.call(['preflight'], { PATH: process.env.PATH });
  assert.equal(verify.status, 0, verify.stderr);
  assert.deepEqual(JSON.parse(verify.stdout).repositories, f.profile.repositories);
  const ambient = join(f.xdg, 'sops', 'age');
  mkdirSync(ambient, { recursive: true });
  copyFileSync(f.identity, join(ambient, 'keys.txt'));
  copyFileSync(join(f.root, 'wrong.txt'), f.identity);
  unusable(f.call(['preflight'], { PATH: process.env.PATH }), /could not decrypt with the configured age identity/);
});
