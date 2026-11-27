import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskProcessor } from '../src/index.js';
import { deferred, turn } from './helpers.js';
for (const concurrency of [1, 2, 3, 5])
  test(`concurrency ${concurrency} is respected with FIFO starts`, async () => {
    const p = new TaskProcessor({ concurrency }),
      gate = deferred(),
      order: number[] = [];
    let active = 0,
      peak = 0;
    const tasks = Array.from({ length: 12 }, (_, n) =>
      p.addTask({
        execute: async () => {
          active++;
          peak = Math.max(peak, active);
          order.push(n);
          await gate.promise;
          active--;
          return n;
        },
      }),
    );
    await turn();
    assert.equal(p.activeCount, concurrency);
    assert.equal(p.pendingCount, 12 - concurrency);
    assert.equal(peak, concurrency);
    gate.resolve();
    await Promise.all(tasks.map((t) => t.completion));
    await turn();
    assert.equal(peak, concurrency);
    assert.deepEqual(
      order,
      Array.from({ length: 12 }, (_, n) => n),
    );
    assert.equal(p.activeCount, 0);
  });
test('invalid concurrency is rejected', () => {
  for (const concurrency of [
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.throws(() => new TaskProcessor({ concurrency }), RangeError);
});
