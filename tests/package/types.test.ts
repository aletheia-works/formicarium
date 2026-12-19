import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const tsc = new URL('../../node_modules/typescript/bin/tsc', import.meta.url);
test('public declaration consumer compiles with strict NodeNext resolution', () => {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(tsc), '--project', 'tests/package/tsconfig.json'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
test('invalid declaration consumer rejects missing inode, guest text, bad code and wrong public import', () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(tsc),
      '--ignoreConfig',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      '--strict',
      '--noEmit',
      'tests/package/types-invalid.ts',
    ],
    { encoding: 'utf8' },
  );
  // tsc reports type errors with exit status 1 up to TypeScript 7.0 and with
  // 2 from 7.1; the messages below are what show each rejection.
  assert.ok(
    result.status === 1 || result.status === 2,
    `${result.status}\n${result.stdout}${result.stderr}`,
  );
  for (const expected of [
    'no exported member',
    'inodeId',
    'Promise<Session>',
    'Uint8Array',
    'UNKNOWN',
  ])
    assert.ok(result.stdout.includes(expected), result.stdout);
});
