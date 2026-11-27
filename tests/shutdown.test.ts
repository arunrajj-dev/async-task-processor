import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TaskProcessor,
  ProcessorClosedError,
  ShutdownTimeoutError,
} from '../src/index.js';
import { deferred, turn, fakeTimers } from './helpers.js';
test('shutdown drains existing tasks and rejects new submissions', async () => {
  const p = new TaskProcessor(),
    gate = deferred(),
    order: number[] = [];
  const first = p.addTask({
      execute: async () => {
        await gate.promise;
        order.push(1);
      },
    }),
    second = p.addTask({
      execute: async () => {
        order.push(2);
      },
    });
  await turn();
  let done = false;
  const shutdown = p.shutdown().then(() => {
    done = true;
  });
  assert.equal(p.isAccepting, false);
  assert.throws(
    () => p.addTask({ execute: async () => 1 }),
    ProcessorClosedError,
  );
  await turn();
  assert.equal(done, false);
  gate.resolve();
  await shutdown;
  await Promise.all([first.completion, second.completion]);
  assert.deepEqual(order, [1, 2]);
  assert.equal(p.activeCount, 0);
});
test('cancelPending does not abort running work and shutdown is idempotent', async () => {
  const p = new TaskProcessor(),
    gate = deferred();
  let signal: AbortSignal | undefined;
  const first = p.addTask({
      execute: async (context) => {
        signal = context.signal;
        await gate.promise;
      },
    }),
    second = p.addTask({ execute: async () => assert.fail('must not run') });
  await turn();
  const shutdown = p.shutdown({ cancelPending: true });
  assert.equal(p.shutdown(), shutdown);
  assert.equal((await second.completion).status, 'cancelled');
  assert.equal(signal?.aborted, false);
  gate.resolve();
  await first.completion;
  await shutdown;
});
test('shutdown deadline aborts tasks and rejects without promising physical termination', async () => {
  const timers = fakeTimers(),
    p = new TaskProcessor({ runtime: timers }),
    gate = deferred();
  const task = p.addTask({ execute: () => gate.promise });
  await turn();
  const shutdown = p.shutdown({ deadlineMs: 10 });
  const rejection = assert.rejects(shutdown, ShutdownTimeoutError);
  timers.fire();
  await rejection;
  assert.equal((await task.completion).status, 'cancelled');
  assert.equal(p.activeCount, 1);
  assert.equal(timers.size, 0);
  gate.resolve();
  await p.onIdle();
  assert.equal(p.activeCount, 0);
});
test('successful shutdown cleans deadline and event subscriptions', async () => {
  const timers = fakeTimers(),
    p = new TaskProcessor({ runtime: timers });
  let queued = 0;
  p.on('task:queued', () => {
    queued++;
  });
  await p.addTask({ execute: async () => 1 }).completion;
  await p.shutdown({ deadlineMs: 10 });
  assert.equal(timers.size, 0);
  assert.equal(queued, 1);
});
test('invalid deadline leaves processor accepting tasks', () => {
  const p = new TaskProcessor();
  assert.throws(() => p.shutdown({ deadlineMs: -1 }), RangeError);
  assert.equal(p.isAccepting, true);
});
