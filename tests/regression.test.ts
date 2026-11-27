import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { TaskProcessor } from '../src/index.js';
import { deferred, turn, fakeTimers } from './helpers.js';
test('first terminal outcome wins cancellation/timeout races and late rejection is observed', async () => {
  for (const first of ['cancel', 'timeout']) {
    const timers = fakeTimers(),
      gate = deferred<number>(),
      p = new TaskProcessor({ runtime: timers });
    let terminals = 0;
    p.on('task:failed', () => {
      terminals++;
    });
    p.on('task:cancelled', () => {
      terminals++;
    });
    const task = p.addTask({ timeoutMs: 1, execute: () => gate.promise });
    await turn();
    if (first === 'cancel') {
      task.cancel();
      timers.fire();
    } else {
      timers.fire();
      assert.equal(task.cancel(), false);
    }
    const outcome = await task.completion;
    assert.equal(outcome.status, first === 'cancel' ? 'cancelled' : 'failed');
    gate.reject(Error('late failure'));
    await p.onIdle();
    assert.equal(terminals, 1);
    assert.equal(p.activeCount, 0);
    await p.shutdown();
  }
});
test('completion before deadline cancels timer and cannot be overwritten', async () => {
  const timers = fakeTimers(),
    p = new TaskProcessor({ runtime: timers }),
    gate = deferred<number>();
  const task = p.addTask({ timeoutMs: 1, execute: () => gate.promise });
  await turn();
  gate.resolve(42);
  assert.equal((await task.completion).status, 'completed');
  timers.fire();
  assert.equal(task.cancel(), false);
  assert.equal(p.getTask(task.id)?.result, 42);
});
test('retry observer cancellation prevents delay and further invocation', async () => {
  let delays = 0,
    calls = 0;
  const p = new TaskProcessor({
    runtime: {
      delay: async () => {
        delays++;
      },
    },
  });
  p.on('task:retrying', (event) => {
    p.cancel(event.task.id);
  });
  const result = await p.addTask({
    retry: { maxAttempts: 3 },
    execute: async () => {
      calls++;
      throw Error('fail');
    },
  }).completion;
  assert.equal(result.status, 'cancelled');
  assert.equal(delays, 0);
  assert.equal(calls, 1);
});
test('queued observer cancellation does not attach external signal listener', async () => {
  const p = new TaskProcessor(),
    controller = new AbortController();
  p.on('task:queued', (task) => {
    p.cancel(task.id);
  });
  const task = p.addTask({ signal: controller.signal, execute: async () => 1 });
  await task.completion;
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
test('submission snapshot prevents later mutation of execution function', async () => {
  const p = new TaskProcessor();
  const input = { execute: async () => 1 };
  const task = p.addTask(input);
  input.execute = async () => 2;
  const outcome = await task.completion;
  assert.equal(outcome.status, 'completed');
  if (outcome.status === 'completed') assert.equal(outcome.value, 1);
});
test('reentrant completion observers preserve FIFO eligibility', async () => {
  const p = new TaskProcessor(),
    starts: string[] = [];
  let added: Promise<unknown> | undefined;
  p.on('task:completed', (task) => {
    if (task.id === 'a')
      added = p.addTask({
        id: 'c',
        execute: async () => {
          starts.push('c');
        },
      }).completion;
  });
  const a = p.addTask({
      id: 'a',
      execute: async () => {
        starts.push('a');
      },
    }),
    b = p.addTask({
      id: 'b',
      execute: async () => {
        starts.push('b');
      },
    });
  await Promise.all([a.completion, b.completion]);
  await added;
  assert.deepEqual(starts, ['a', 'b', 'c']);
});
test('one thousand mixed outcomes isolate failures and release all slots', async () => {
  const p = new TaskProcessor({ concurrency: 5 });
  const tasks = Array.from({ length: 1000 }, (_, n) =>
    p.addTask({
      execute: async () => {
        await Promise.resolve();
        if (n % 10 === 0) throw Error('simulated');
        return n;
      },
    }),
  );
  const outcomes = await Promise.all(tasks.map((task) => task.completion));
  await p.shutdown();
  assert.equal(outcomes.filter((task) => task.status === 'failed').length, 100);
  assert.equal(
    outcomes.filter((task) => task.status === 'completed').length,
    900,
  );
  assert.equal(p.activeCount, 0);
  assert.equal(p.clearFinished(), 1000);
});
test('idle waits for physical completion after cancellation', async () => {
  const p = new TaskProcessor(),
    gate = deferred();
  const task = p.addTask({ execute: () => gate.promise });
  await turn();
  task.cancel();
  let idle = false;
  const waiting = p.onIdle().then(() => {
    idle = true;
  });
  await turn();
  assert.equal(idle, false);
  gate.resolve();
  await waiting;
  assert.equal(idle, true);
});
test('exotic thrown values serialize without breaking queue', async () => {
  const p = new TaskProcessor();
  const bad = new Proxy(new Error('hidden'), {
    get() {
      throw Error('getter');
    },
  });
  const first = p.addTask({
      execute: async () => {
        throw bad;
      },
    }),
    second = p.addTask({ execute: async () => 2 });
  const result = await first.completion;
  assert.equal(result.status, 'failed');
  if (result.status === 'failed')
    assert.equal(result.error.message, 'Unserializable error');
  assert.equal((await second.completion).status, 'completed');
});
