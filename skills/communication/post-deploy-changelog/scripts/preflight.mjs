#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const ALIAS = /^[a-z][a-z0-9-]{0,62}$/;
const REPO = /^[a-z\d][a-z\d-]*\/(?!\.{1,2}$)[a-z\d_.-]+$/i;
const SHA = /^[a-f0-9]{40}$/;
const AGE_RECIPIENT = /^age1[023456789acdefghjklmnpqrstuvwxyz]{58}$/;
const AGE_IDENTITY = /^AGE-SECRET-KEY-1[023456789ACDEFGHJKLMNPQRSTUVWXYZ]{58}$/;
const GITHUB_TOKEN = /^(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,250}$/;
const PAGE_FILTER = '{status,ahead_by,behind_by,commits:[.commits[] | {sha,message:.commit.message}]} | @json';
const MAX_PRIVATE_BYTES = 64 * 1024;
const CHILD_AGE_IDENTITY_FD = 3;

class SetupError extends Error {}

function stop(message) {
  // Every diagnostic is authored here. Never forward a parser or client error.
  throw new SetupError(message);
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, names) => record(value) && Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key));
const text = (value, max) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const isSha = value => typeof value === 'string' && value.length === 40 && SHA.test(value);

function privateFile(path, label, consume = fd => readFileSync(fd)) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    stop(`${label} is missing, unreadable, or a symbolic link. Check the setup instructions.`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077) !== 0 || st.size < 1 || st.size > MAX_PRIVATE_BYTES) {
      stop(`${label} must be a nonempty regular file owned by you and accessible only to you (chmod 600).`);
    }
    return consume(fd, st.size);
  } finally {
    closeSync(fd);
  }
}

function checkNativeIdentity(fd, size) {
  const identity = Buffer.alloc(size);
  const invalid = 'Age identity file must contain only native age-keygen identities and comments.';
  try {
    // Positional reads leave the validated descriptor at byte zero for SOPS.
    for (let offset = 0; offset < size;) {
      const count = readSync(fd, identity, offset, size - offset, offset);
      if (count === 0) stop(invalid);
      offset += count;
    }
    let hasKey = false;
    for (const rawLine of identity.toString('utf8').split('\n')) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line || line.startsWith('#')) continue;
      if (!AGE_IDENTITY.test(line)) stop(invalid);
      hasKey = true;
    }
    if (!hasKey) stop(invalid);
  } finally {
    identity.fill(0);
  }
}

function parse(input, error) {
  try { return JSON.parse(input); } catch { stop(error); }
}

function run(program, args, env, error, input, identityFd) {
  const stdio = [input ? 'pipe' : 'ignore', 'pipe', 'pipe'];
  if (identityFd !== undefined) stdio[CHILD_AGE_IDENTITY_FD] = identityFd;
  try {
    return execFileSync(program, args, { cwd: '/', env, input, stdio, encoding: 'utf8', timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  } catch {
    stop(error);
  }
}

function loadProfile() {
  const root = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  if (!isAbsolute(root)) stop('XDG_CONFIG_HOME must be absolute.');
  const profile = parse(privateFile(join(root, 'post-deploy-changelog', 'config.json'), 'Config file'), 'Config file must be valid JSON.');
  if (!exact(profile, ['version', 'repositories', 'style', 'slack', 'secrets_file', 'age_identity_file']) || profile.version !== 1) {
    stop('Config file must match schema version 1. See the example config.');
  }
  const { repositories, style, slack, secrets_file, age_identity_file } = profile;
  if (!record(repositories) || Object.keys(repositories).length === 0 ||
      Object.entries(repositories).some(([alias, repo]) => !text(alias, 63) || !ALIAS.test(alias) || !text(repo, 150) || !REPO.test(repo))) {
    stop('Config repositories must map lowercase aliases to GitHub owner/repo names.');
  }
  if (!exact(style, ['language', 'instructions']) || !text(style.language, 60) || !Array.isArray(style.instructions) ||
      style.instructions.length > 20 || style.instructions.some(rule => !text(rule, 500))) {
    stop('Config style must specify a language and at most 20 short editorial rules.');
  }
  if (!exact(slack, ['channel_id']) || !text(slack.channel_id, 32) || !/^[CG][A-Z0-9]{8,31}$/.test(slack.channel_id)) {
    stop('Config Slack destination must be one channel ID (C… or G…).');
  }
  if (![secrets_file, age_identity_file].every(path => text(path, 4096) && isAbsolute(path) && !/[\u0000-\u001f]/u.test(path)) || secrets_file === age_identity_file) {
    stop('Config must point at separate, absolute secrets_file and age_identity_file paths.');
  }
  const ciphertext = privateFile(secrets_file, 'Encrypted secrets file');
  const encrypted = parse(ciphertext, 'Encrypted secrets file must be valid SOPS JSON.');
  const metadata = encrypted?.sops;
  const onlyEmpty = new Set(['kms', 'gcp_kms', 'azure_kv', 'hc_vault', 'pgp']);
  const known = new Set(['age', 'lastmodified', 'mac', 'unencrypted_suffix', 'version', 'mac_only_encrypted']);
  if (!exact(encrypted, ['github_token', 'sops']) || typeof encrypted.github_token !== 'string' || !encrypted.github_token.startsWith('ENC[') ||
      !record(metadata) || !Array.isArray(metadata.age) || metadata.age.length === 0 ||
      metadata.age.some(key => !exact(key, ['recipient', 'enc']) || !text(key.recipient, 62) || !AGE_RECIPIENT.test(key.recipient)) ||
      Object.entries(metadata).some(([key, value]) => !known.has(key) && !(onlyEmpty.has(key) && Array.isArray(value) && value.length === 0))) {
    stop('Encrypted secrets must contain only an encrypted github_token and native age recipients. Re-encrypt using the setup instructions.');
  }
  // Use only the validated fd, never reopen the configured path or fall back to default identities.
  const decrypted = privateFile(age_identity_file, 'Age identity file', (fd, size) => {
    checkNativeIdentity(fd, size);
    return run('sops', ['decrypt', '--input-type', 'json', '--output-type', 'json', '--extract', '["github_token"]', '--filename-override', 'secrets.sops.json'],
      { PATH: process.env.PATH, HOME: '/dev/null', XDG_CONFIG_HOME: '/dev/null', SOPS_AGE_KEY_FILE: `/dev/fd/${CHILD_AGE_IDENTITY_FD}` },
      'SOPS could not decrypt with the configured age identity. Check the identity, recipient, SOPS installation, and /dev/fd support.', ciphertext, fd);
  }).trim();
  if (!GITHUB_TOKEN.test(decrypted)) stop('Decrypted github_token is missing or not a recognized GitHub token.');
  return { settings: { repositories, style, slack }, token: decrypted };
}

function compare(repo, base, head, token) {
  // Do not let the normal gh configuration redirect github.com API requests.
  const configDir = mkdtempSync(join(tmpdir(), 'changelog-gh-'));
  try {
    return run('gh', ['api', '--hostname', 'github.com', '--method', 'GET', '--paginate', '--jq', PAGE_FILTER,
      `repos/${repo}/compare/${base}...${head}?per_page=100`],
      { PATH: process.env.PATH, HOME: '/dev/null', XDG_CONFIG_HOME: '/dev/null', GH_CONFIG_DIR: configDir, GH_TOKEN: token, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      'GitHub could not read this comparison. Check the token scope, repository access, and deployment SHAs.');
  } finally {
    rmSync(configDir, { recursive: true, force: true });
  }
}

function getCommits(repo, base, head, token) {
  const pages = compare(repo, base, head, token).trim().split('\n');
  const invalid = 'GitHub returned an incomplete or invalid comparison; no change list was produced.';
  const commits = [];
  const seen = new Set();
  let expected;
  for (const page of pages) {
    const data = parse(page, invalid);
    if (!record(data) || !Number.isSafeInteger(data.ahead_by) || data.ahead_by < 0 || !Array.isArray(data.commits)) stop(invalid);
    if (data.behind_by !== 0 || data.status !== (data.ahead_by ? 'ahead' : 'identical')) {
      stop('The previous deployment is not an ancestor of the new deployment. Supply verified changes explicitly.');
    }
    expected ??= data.ahead_by;
    if (data.ahead_by !== expected) stop(invalid);
    for (const item of data.commits) {
      if (!exact(item, ['sha', 'message']) || !isSha(item.sha) ||
          typeof item.message !== 'string' || seen.has(item.sha)) stop(invalid);
      seen.add(item.sha);
      commits.push(item);
    }
  }
  if (commits.length !== expected || (commits.length ? !seen.has(head) : head !== base)) stop(invalid);
  return commits;
}

function printResult(value, token) {
  // The token format uses only unescaped JSON characters; cover values and keys at the output boundary.
  console.log(JSON.stringify(value).replaceAll(token, '[redacted]'));
}

const args = process.argv.slice(2);
try {
  // Node's child-process debugging can print the entire child environment.
  if (process.env.NODE_DEBUG) stop('Unset NODE_DEBUG before using the connected workflow.');
  if (args.length === 1 && args[0] === 'preflight') {
    const { settings, token } = loadProfile();
    printResult(settings, token);
  } else if (args.length === 4 && args[0] === 'commits' && text(args[1], 63) && ALIAS.test(args[1]) && isSha(args[2]) && isSha(args[3])) {
    const [, alias, base, head] = args;
    const { settings, token } = loadProfile();
    if (!Object.hasOwn(settings.repositories, alias)) stop('The requested repository alias is not in the private config.');
    printResult(getCommits(settings.repositories[alias], base, head, token), token);
  } else {
    console.error('Usage: node preflight.mjs preflight | commits <alias> <full-base-sha> <full-head-sha>');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof SetupError ? error.message : 'Local setup check failed. Check the profile files and permissions.');
  process.exitCode = 1;
}
