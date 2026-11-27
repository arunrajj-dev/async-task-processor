import test from 'node:test';
import assert from 'node:assert/strict';
import { concurrentRequests } from '../examples/concurrent-api-requests.js';
import { retryExample } from '../examples/retry-failed-task.js';
import { emailExample } from '../examples/bulk-email-simulation.js';
import { fileExample } from '../examples/file-processing.js';
import { partialFailures } from '../examples/partial-failures.js';
const wait = async () => {
  await Promise.resolve();
};
test('20 simulated API requests use three slots', async () =>
  assert.deepEqual(await concurrentRequests(wait), {
    requested: 20,
    completed: 20,
    peakActive: 3,
  }));
test('third-party retry recovers on third attempt', async () => {
  const result = await retryExample(wait);
  assert.equal(result.outcome.status, 'completed');
  assert.equal(result.attempts, 3);
  assert.deepEqual(result.delays, [2, 4]);
});
test('email and file simulations have expected independent outcomes', async () => {
  assert.deepEqual(await emailExample(wait), { simulated: true, sent: 8 });
  assert.deepEqual(await fileExample(wait), { completed: 4, failed: 1 });
});
test('partial failure summary preserves successful values', async () => {
  const result = await partialFailures();
  assert.deepEqual(
    result.successful.map((task) => task.value),
    [0, 20, 40],
  );
  assert.equal(result.failed.length, 2);
});
