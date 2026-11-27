import test from 'node:test';
import assert from 'node:assert/strict';
import { fundamentals } from '../examples/promise-fundamentals.js';
test('promise executor is synchronous; then and await are deferred', async () => {
  const result = await fundamentals();
  assert.deepEqual(result.trace, ['sync', 'executor', 'scheduled', 'await:6']);
  assert.equal(result.value, 6);
  assert.equal(result.syncError, 'sync');
  assert.equal(result.asyncError, 'rejected');
});
test('sequential and concurrent operations have distinct scheduling', async () => {
  const result = await fundamentals();
  assert.deepEqual(result.sequential, ['start:a', 'end:a', 'start:b', 'end:b']);
  assert.deepEqual(result.concurrent, ['start:a', 'start:b', 'end:a', 'end:b']);
  assert.deepEqual(result.all, ['a', 'b']);
});
test('combinators handle settlement without unhandled rejections', async () => {
  const result = await fundamentals();
  assert.deepEqual(result.settled, ['fulfilled', 'rejected']);
  assert.equal(result.race, 'first');
  assert.equal(result.any, 'success');
  await assert.rejects(
    Promise.any([Promise.reject(Error('a'))]),
    AggregateError,
  );
});
