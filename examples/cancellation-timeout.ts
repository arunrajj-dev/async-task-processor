import { TaskProcessor, delay } from '../src/index.js';
export async function cancellationExample() {
  const processor = new TaskProcessor();
  const running = processor.addTask({
    id: 'timeout',
    timeoutMs: 2,
    execute: async ({ signal }) => {
      await delay(10000, signal);
      return 'too late';
    },
  });
  const pending = processor.addTask({
    id: 'pending',
    execute: async () => 'must never run',
  });
  pending.cancel('No longer required');
  const outcomes = await Promise.all([running.completion, pending.completion]);
  await processor.shutdown();
  return outcomes;
}
if (import.meta.main) console.log(JSON.stringify(await cancellationExample()));
