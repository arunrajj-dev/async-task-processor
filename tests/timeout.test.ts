import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor } from '../src/index.js';
import { deferred, turn, fakeTimers } from './helpers.js';
test('timeout settles failure and propagates abort, retaining physical slot', async () => {
  const timers = fakeTimers(),
    gate = deferred<number>(),
    p = new TaskProcessor({ runtime: timers });
  let signal: AbortSignal | undefined;
  const task = p.addTask({
    timeoutMs: 10,
    retry: { maxAttempts: 3 },
    execute: async (context) => {
      signal = context.signal;
      return gate.promise;
    },
  });
  const next = p.addTask({ execute: async () => 2 });
  await turn();
  timers.fire();
  const result = await task.completion;
  assert.equal(result.status, 'failed');
  assert.equal(result.error.name, 'TaskTimeoutError');
  assert.equal(signal?.aborted, true);
  assert.equal(p.activeCount, 1);
  assert.equal(p.pendingCount, 1);
  gate.resolve(99);
  assert.equal((await next.completion).status, 'completed');
  await turn();
  assert.equal(p.activeCount, 0);
  assert.equal((await task.completion).status, 'failed');
  assert.equal(timers.size, 0);
});
test('fast task cleans up deadline without later settlement', async () => {
  const timers = fakeTimers(),
    p = new TaskProcessor({ runtime: timers });
  const task = p.addTask({ timeoutMs: 10, execute: async () => 1 });
  assert.equal((await task.completion).status, 'completed');
  assert.equal(timers.size, 0);
  timers.fire();
  assert.equal(p.getTask(task.id)?.status, 'completed');
});
test('cooperative timeout rejection is observed', async () => {
  const timers = fakeTimers(),
    p = new TaskProcessor({ runtime: timers });
  const task = p.addTask({
    timeoutMs: 1,
    execute: ({ signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        }),
      ),
  });
  await turn();
  timers.fire();
  await task.completion;
  await turn();
  assert.equal(p.activeCount, 0);
});
test('timeout validates timer range', () => {
  const p = new TaskProcessor();
  for (const timeoutMs of [-1, Infinity, 2147483648])
    assert.throws(
      () => p.addTask({ timeoutMs, execute: async () => 1 }),
      RangeError,
    );
});
