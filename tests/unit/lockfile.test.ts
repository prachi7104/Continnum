// Covers the portable lockfile guard, including the npm 11.6.1 pruning defect that broke hosted CI.
import assert from 'node:assert/strict';
import { test } from '../test.ts';
import { missingFromLock } from '../../scripts/check-lockfile.ts';

test('the lockfile guard follows nested resolution and reports pruned platform dependencies', () => {
  const wasi = { dependencies: { '@emnapi/core': '2.0.0-beta.2' } };
  const complete = {
    '': { dependencies: { bundler: '1.0.0' } },
    'node_modules/bundler': { optionalDependencies: { '@scope/binding-wasm32-wasi': '1.0.0' }, dependencies: { helper: '^1.0.0' } },
    'node_modules/bundler/node_modules/helper': { dependencies: { shared: '^1.0.0' } },
    'node_modules/shared': {},
    'node_modules/@scope/binding-wasm32-wasi': wasi,
    'node_modules/@emnapi/core': {},
  };
  assert.deepEqual(missingFromLock(complete), []);
  const pruned: Parameters<typeof missingFromLock>[0] = { ...complete };
  delete pruned['node_modules/@emnapi/core'];
  assert.deepEqual(missingFromLock(pruned), ['@emnapi/core@2.0.0-beta.2 needed by node_modules/@scope/binding-wasm32-wasi']);
  // A copy nested under an unrelated package does not satisfy the dependency.
  assert.equal(missingFromLock({ ...pruned, 'node_modules/shared/node_modules/@emnapi/core': {} }).length, 1);
});
