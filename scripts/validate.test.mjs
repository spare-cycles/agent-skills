import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const validator = fileURLToPath(new URL('./validate.mjs', import.meta.url));

function writeSkill(root, name, declaredName) {
  const dir = join(root, 'skills', 'communication', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${declaredName}\ndescription: Tests skill discovery.\n---\n\n# Skill\n`);
}

test('rejects a name already in another catalog even when quoted there', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'catalog-overlap-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'root');
  const other = join(temp, 'other');
  writeSkill(root, 'example-skill', 'example-skill');
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['-C', root, 'add', '--', 'skills']);

  const validate = () => spawnSync(process.execPath, [validator, '--root', root, '--also', other], { encoding: 'utf8' });
  writeSkill(other, 'example-skill', '"example-skill"');
  const duplicate = validate();
  assert.equal(duplicate.status, 1, duplicate.stderr || duplicate.stdout);
  assert.match(duplicate.stderr, /duplicate skill name "example-skill"/);

  rmSync(other, { recursive: true });
  writeSkill(other, 'another-skill', '"another-skill"');
  const distinct = validate();
  assert.equal(distinct.status, 0, distinct.stderr || distinct.stdout);
});
