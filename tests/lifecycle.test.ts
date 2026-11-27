import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor } from '../src/index.js';
import { deferred, turn } from './helpers.js';
test('metadata records attempts, lifecycle timestamps, duration and result', async () => {
  let now = 10;
  const gate = deferred<number>(),
    p = new TaskProcessor({ runtime: { now: () => now } });
  const task = p.addTask({ name: 'count', execute: () => gate.promise });
  assert.equal(p.getTask(task.id)?.createdAt, 10);
  assert.equal(p.getTask(task.id)?.attempts, 0);
  now = 20;
  await turn();
  assert.equal(p.getTask(task.id)?.startedAt, 20);
  assert.equal(p.getTask(task.id)?.attempts, 1);
  now = 35;
  gate.resolve(42);
  await task.completion;
  const snapshot = p.getTask(task.id);
  assert.equal(snapshot?.completedAt, 35);
  assert.equal(snapshot?.durationMs, 15);
  assert.equal(snapshot?.result, 42);
  assert.ok(Object.isFrozen(snapshot));
});
test('errors omit stack and arbitrary custom properties', async () => {
  const p = new TaskProcessor();
  const error = Object.assign(Error('bad'), { secret: 'not retained' });
  const task = p.addTask({
    execute: async () => {
      throw error;
    },
  });
  await task.completion;
  assert.deepEqual(p.getTask(task.id)?.error, {
    name: 'Error',
    message: 'bad',
  });
  assert.ok(Object.isFrozen(p.getTask(task.id)?.error));
});
test('cleanup removes terminal records and permits safe ID reuse', async () => {
  const p = new TaskProcessor();
  const old = p.addTask({ id: 'reuse', execute: async () => 1 });
  assert.equal(p.removeTask(old.id), false);
  await old.completion;
  await turn();
  assert.equal(p.removeTask(old.id), true);
  const current = p.addTask({ id: 'reuse', execute: async () => 2 });
  assert.equal(old.cancel(), false);
  assert.equal((await current.completion).status, 'completed');
  await turn();
  assert.equal(p.clearFinished(), 1);
  assert.equal(p.retainedCount, 0);
  assert.equal(p.getTask('reuse'), undefined);
});
test('abort-ignoring task record cannot be removed while holding slot', async () => {
  const p = new TaskProcessor(),
    gate = deferred();
  const task = p.addTask({ execute: () => gate.promise });
  await turn();
  task.cancel();
  assert.equal(p.removeTask(task.id), false);
  gate.resolve();
  await turn();
  assert.equal(p.removeTask(task.id), true);
});
test('pending cancellation has zero execution duration', async () => {
  const p = new TaskProcessor();
  const task = p.addTask({ execute: async () => 1 });
  task.cancel();
  await task.completion;
  assert.equal(p.getTask(task.id)?.durationMs, 0);
  assert.equal(p.getTask(task.id)?.startedAt, undefined);
  assert.equal(p.getTask(task.id)?.attempts, 0);
});
