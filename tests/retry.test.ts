import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor } from '../src/index.js';
import { retryPolicy, retryDelay } from '../src/retry/retryPolicy.js';
test('retry uses total attempts, exponential delays and cap', async () => {
  const waits: number[] = [],
    attempts: number[] = [];
  const p = new TaskProcessor({
    runtime: {
      delay: async (ms) => {
        waits.push(ms);
      },
    },
  });
  const task = p.addTask({
    retry: { maxAttempts: 4, initialDelayMs: 10, maxDelayMs: 25 },
    execute: async ({ attempt }) => {
      attempts.push(attempt);
      if (attempt < 4) throw Error('transient');
      return 'ok';
    },
  });
  assert.equal((await task.completion).status, 'completed');
  assert.deepEqual(attempts, [1, 2, 3, 4]);
  assert.deepEqual(waits, [10, 20, 25]);
});
test('final failure and non-retryable errors stop attempts', async () => {
  const p = new TaskProcessor({ runtime: { delay: async () => {} } });
  let calls = 0;
  const a = p.addTask({
    retry: { maxAttempts: 3 },
    execute: async () => {
      calls++;
      throw Error('final');
    },
  });
  assert.equal((await a.completion).status, 'failed');
  assert.equal(calls, 3);
  calls = 0;
  const b = p.addTask({
    retry: { maxAttempts: 5, shouldRetry: () => false },
    execute: async () => {
      calls++;
      throw Error('permanent');
    },
  });
  assert.equal((await b.completion).status, 'failed');
  assert.equal(calls, 1);
});
test('jitter is deterministic with injectable randomness', () => {
  const policy = retryPolicy({ initialDelayMs: 100, jitter: true });
  assert.equal(
    retryDelay(policy, 2, () => 0.5),
    100,
  );
  assert.equal(
    retryDelay(policy, 1, () => 0),
    0,
  );
  assert.throws(() => retryDelay(policy, 1, () => 1), RangeError);
});
test('retry policy rejects invalid configuration before enqueue', () => {
  const p = new TaskProcessor();
  for (const retry of [
    { maxAttempts: 0 },
    { initialDelayMs: -1 },
    { backoffMultiplier: 0.5 },
    { maxDelayMs: Infinity },
  ])
    assert.throws(
      () => p.addTask({ retry, execute: async () => 1 }),
      RangeError,
    );
  assert.equal(p.pendingCount, 0);
});
