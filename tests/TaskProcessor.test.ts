import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor, DuplicateTaskError } from '../src/index.js';
import { deferred, turn } from './helpers.js';
test('task handle completion resolves with a generic value', async () => {
  const p = new TaskProcessor();
  const task = p.addTask({ name: 'answer', execute: async () => 42 });
  assert.equal(p.getTask(task.id)?.status, 'pending');
  assert.deepEqual(await task.completion, {
    id: task.id,
    status: 'completed',
    value: 42,
  });
  assert.equal(p.getTask(task.id)?.status, 'completed');
});
test('individual failures do not block FIFO queue', async () => {
  const p = new TaskProcessor(),
    order: number[] = [];
  const tasks = [0, 1, 2].map((n) =>
    p.addTask({
      execute: async () => {
        order.push(n);
        if (n === 1) throw Error('bad');
        return n;
      },
    }),
  );
  assert.deepEqual(
    (await Promise.all(tasks.map((t) => t.completion))).map((x) => x.status),
    ['completed', 'failed', 'completed'],
  );
  assert.deepEqual(order, [0, 1, 2]);
});
test('duplicates reject synchronously and generated IDs are unique', async () => {
  const p = new TaskProcessor();
  const a = p.addTask({ id: 'same', execute: async () => 1 });
  assert.throws(
    () => p.addTask({ id: 'same', execute: async () => 2 }),
    DuplicateTaskError,
  );
  const b = p.addTask({ execute: async () => 2 });
  assert.notEqual(a.id, b.id);
  await Promise.all([a.completion, b.completion]);
});
test('active and pending counts track real execution', async () => {
  const p = new TaskProcessor(),
    gate = deferred();
  const a = p.addTask({ execute: () => gate.promise }),
    b = p.addTask({ execute: async () => 2 });
  assert.equal(p.pendingCount, 2);
  await turn();
  assert.equal(p.activeCount, 1);
  assert.equal(p.pendingCount, 1);
  gate.resolve();
  await Promise.all([a.completion, b.completion]);
  await turn();
  assert.equal(p.activeCount, 0);
  assert.equal(p.pendingCount, 0);
});
