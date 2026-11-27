import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { TaskProcessor, delay } from '../src/index.js';
import { deferred, turn } from './helpers.js';
test('pending cancellation is idempotent and prevents execution', async () => {
  const p = new TaskProcessor();
  let called = false;
  const task = p.addTask({
    execute: async () => {
      called = true;
    },
  });
  assert.equal(task.cancel(), true);
  assert.equal(task.cancel(), false);
  assert.equal((await task.completion).status, 'cancelled');
  await turn();
  assert.equal(called, false);
  assert.equal(p.activeCount, 0);
  assert.equal(p.pendingCount, 0);
});
test('running cancellation aborts signal but holds slot until function settles', async () => {
  const p = new TaskProcessor(),
    gate = deferred();
  let signal: AbortSignal | undefined;
  const task = p.addTask({
    execute: async (context) => {
      signal = context.signal;
      await gate.promise;
      return 42;
    },
  });
  const next = p.addTask({ execute: async () => 2 });
  await turn();
  task.cancel();
  assert.equal((await task.completion).status, 'cancelled');
  assert.equal(signal?.aborted, true);
  assert.equal(p.activeCount, 1);
  assert.equal(p.pendingCount, 1);
  gate.resolve();
  await next.completion;
  assert.equal((await task.completion).status, 'cancelled');
});
test('cancellation interrupts retry delay and prevents next attempt', async () => {
  const entered = deferred(),
    p = new TaskProcessor({
      runtime: {
        delay: async (ms, signal) => {
          entered.resolve();
          await delay(ms, signal);
        },
      },
    });
  let attempts = 0;
  const task = p.addTask({
    retry: { maxAttempts: 3, initialDelayMs: 10000 },
    execute: async () => {
      attempts++;
      throw Error('transient');
    },
  });
  await entered.promise;
  task.cancel();
  await task.completion;
  await turn();
  assert.equal(attempts, 1);
  assert.equal(p.activeCount, 0);
});
test('completed and failed tasks cannot be cancelled', async () => {
  const p = new TaskProcessor();
  for (const execute of [
    async () => 1,
    async () => {
      throw Error('bad');
    },
  ]) {
    const task = p.addTask({ execute });
    await task.completion;
    assert.equal(task.cancel(), false);
  }
  assert.equal(p.cancel('missing'), false);
});
test('external abort works before enqueue execution and disposes listeners', async () => {
  const controller = new AbortController(),
    p = new TaskProcessor();
  controller.abort();
  const cancelled = p.addTask({
    signal: controller.signal,
    execute: async () => assert.fail('must not start'),
  });
  assert.equal((await cancelled.completion).status, 'cancelled');
  const active = new AbortController();
  const task = p.addTask({ signal: active.signal, execute: async () => 1 });
  assert.equal(getEventListeners(active.signal, 'abort').length, 1);
  await task.completion;
  assert.equal(getEventListeners(active.signal, 'abort').length, 0);
});
