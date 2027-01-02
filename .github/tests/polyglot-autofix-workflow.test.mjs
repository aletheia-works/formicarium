import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const workflow = readFileSync(
  new URL('../workflows/release.yml', import.meta.url),
  'utf8',
).replace(/\r\n/g, '\n');
const apply = workflow.split('\n  lint-autofix-apply:\n')[1];
const step = (name, key) => {
  const value = apply
    .split(`      - name: ${name}\n`)[1]
    .split('\n      - name: ')[0];
  const indent = key === 'run' ? 8 : 10;
  return value
    .split(`${' '.repeat(indent) + key}: |\n`)[1]
    .split('\n')
    .filter((line) => !line.trim() || line.startsWith(' '.repeat(indent + 2)))
    .map((line) => line.slice(indent + 2))
    .join('\n');
};
const authorize = new (Object.getPrototypeOf(async () => {}).constructor)(
  'context',
  'github',
  'core',
  step('Verify the live autofix PR', 'script'),
);

const sha = 'a'.repeat(40);
const repo = { id: 42, owner: { login: 'aletheia-works' } };
const run = {
  repository: repo,
  head_repository: repo,
  head_branch: 'fix',
  head_sha: sha,
};
const pr = {
  number: 7,
  base: { repo, ref: 'main' },
  head: { repo, ref: 'fix', sha },
};

async function candidate(workflowRun, prs) {
  const outputs = {};
  let queried = 0;
  await authorize(
    {
      payload: { repository: repo, workflow_run: workflowRun },
      repo: { owner: 'aletheia-works', repo: 'formicarium' },
    },
    {
      rest: {
        pulls: {
          list: async () => {
            queried++;
            return { data: prs };
          },
        },
      },
    },
    {
      notice() {},
      setOutput(name, value) {
        outputs[name] = value;
      },
    },
  );
  return { outputs, queried };
}

test('same repository exact live head is the only candidate', async () => {
  assert.deepEqual(await candidate(run, [pr]), {
    outputs: { number: '7' },
    queried: 1,
  });
  for (const bad of [
    { ...run, head_repository: { ...repo, id: 43 } },
    { ...run, head_branch: 'main' },
    { ...run, head_sha: 'bad' },
  ]) {
    assert.deepEqual(await candidate(bad, [pr]), { outputs: {}, queried: 0 });
  }
  assert.deepEqual(
    await candidate(run, [
      { ...pr, head: { ...pr.head, sha: 'b'.repeat(40) } },
    ]),
    { outputs: {}, queried: 1 },
  );
  assert.deepEqual(await candidate(run, [pr, pr]), { outputs: {}, queried: 1 });
});

function inspect(patch) {
  const dir = mkdtempSync(join(tmpdir(), 'polyglot-patch-'));
  const input = join(dir, 'autofix-in');
  const file = join(input, 'autofix.patch');
  const output = join(dir, 'output');
  mkdirSync(input);
  writeFileSync(file, patch);
  writeFileSync(output, '');
  try {
    const result = spawnSync('bash', ['-c', step('Inspect patch', 'run')], {
      cwd: dir,
      env: { ...process.env, GITHUB_OUTPUT: output.replaceAll('\\', '/') },
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    return { status: result.status, output: readFileSync(output, 'utf8') };
  } finally {
    unlinkSync(file);
    unlinkSync(output);
    rmdirSync(input);
    rmdirSync(dir);
  }
}

const patchFor = (path) =>
  'diff --git a/' +
  path +
  ' b/' +
  path +
  '\nindex 1234567..abcdef0 100644\n--- a/' +
  path +
  '\n+++ b/' +
  path +
  '\n@@ -1 +1 @@\n-a\n+b\n';

test('patch inspection accepts only edits of supported files', () => {
  assert.deepEqual(inspect(''), { status: 0, output: 'apply=false\n' });
  assert.deepEqual(inspect(patchFor('src/example.ts')), {
    status: 0,
    output: 'apply=true\n',
  });
  for (const path of [
    '.github/workflows/ci.yml',
    'package.json',
    'biome.json',
    'tsconfig.prod.json',
    '../outside.ts',
    'src/unsupported.bin',
  ]) {
    assert.notEqual(inspect(patchFor(path)).status, 0, path);
  }
  assert.notEqual(
    inspect(patchFor('src/example.ts').replace('100644', '120000')).status,
    0,
  );
  assert.notEqual(inspect('Binary files a/a.ts and b/a.ts differ\n').status, 0);
});

test('write token follows the prepared commit and exact PR recheck', () => {
  assert.ok(
    apply.indexOf('name: Prepare the signed commit request') <
      apply.indexOf('name: Recheck the PR'),
  );
  assert.ok(
    apply.indexOf('name: Recheck the PR') <
      apply.indexOf('name: Get an aletheia-works-bot token'),
  );
  assert.match(apply, /expectedHeadOid: \$head/);
  assert.match(apply, /persist-credentials: false/);
  assert.match(apply, /permission-contents: write/);
  assert.doesNotMatch(apply, /TF_TOKEN_GITHUB/);
});
