import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor } from '../src/index.js';
import { turn } from './helpers.js';
test('lifecycle event snapshots preserve transition order and attempts', async () => {
  const p = new TaskProcessor({ runtime: { delay: async () => {} } }),
    events: string[] = [];
  p.on('task:queued', (task) => {
    events.push(`queued:${task.status}`);
  });
  p.on('task:started', (task) => {
    events.push(`started:${task.attempts}`);
  });
  p.on('task:retrying', (event) => {
    events.push(`retry:${event.nextAttempt}:${event.delayMs}`);
  });
  p.on('task:completed', (task) => {
    events.push(`completed:${task.status}`);
  });
  await p.addTask({
    retry: { maxAttempts: 2, initialDelayMs: 5 },
    execute: async ({ attempt }) => {
      if (attempt === 1) throw Error('transient');
      return 42;
    },
  }).completion;
  assert.deepEqual(events, [
    'queued:pending',
    'started:1',
    'retry:2:5',
    'started:2',
    'completed:completed',
  ]);
});
test('throwing and rejected listeners cannot corrupt task execution', async () => {
  const errors: unknown[] = [],
    p = new TaskProcessor({
      onListenerError: (error) => {
        errors.push(error);
      },
    });
  p.on('task:started', () => {
    throw Error('sync observer');
  });
  p.on('task:completed', async () => {
    throw Error('async observer');
  });
  assert.equal(
    (await p.addTask({ execute: async () => 1 }).completion).status,
    'completed',
  );
  await turn();
  assert.equal(errors.length, 2);
  assert.equal(p.activeCount, 0);
});
test('unsubscribe works and error reporter failures are isolated', async () => {
  const p = new TaskProcessor({
    onListenerError: async () => {
      throw Error('reporter');
    },
  });
  let calls = 0;
  const off = p.on('task:queued', () => {
    calls++;
  });
  off();
  p.on('task:started', () => {
    throw Error('listener');
  });
  await p.addTask({ execute: async () => 1 }).completion;
  await turn();
  assert.equal(calls, 0);
});
test('started listener may cancel before execute is invoked', async () => {
  const p = new TaskProcessor();
  let calls = 0;
  p.on('task:started', (task) => {
    p.cancel(task.id);
  });
  const result = await p.addTask({
    execute: async () => {
      calls++;
    },
  }).completion;
  assert.equal(result.status, 'cancelled');
  assert.equal(calls, 0);
});

test('old unsubscribe cannot delete a replacement event subscription', async () => {
  const p = new TaskProcessor();
  const off = p.on('task:queued', () => {});
  await p.shutdown();
  // shutdown clears the old listener set; registering afterward creates a new set.
  let calls = 0;
  p.on('task:queued', () => {
    calls++;
  });
  off();
  off();
  // Exercise the same event container directly because a closed processor rejects producers.
  const { TaskEvents } = await import('../src/events/TaskEvents.js');
  const events = new TaskEvents();
  const stale = events.on('task:queued', () => {});
  events.clear();
  events.on('task:queued', () => {
    calls++;
  });
  stale();
  stale();
  events.emit('task:queued', {
    id: 'new',
    status: 'pending',
    attempts: 0,
    createdAt: 0,
  });
  assert.equal(calls, 1);
});
