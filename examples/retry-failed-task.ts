import { TaskProcessor, delay } from '../src/index.js';
export async function retryExample(wait: typeof delay = delay) {
  const processor = new TaskProcessor({ runtime: { delay: wait } }),
    delays: number[] = [];
  processor.on('task:retrying', (event) => {
    delays.push(event.delayMs);
  });
  const task = processor.addTask({
    id: 'third-party-api',
    retry: {
      maxAttempts: 3,
      initialDelayMs: 2,
      backoffMultiplier: 2,
      maxDelayMs: 10,
    },
    execute: async ({ attempt }) => {
      if (attempt < 3) throw Error('Temporary upstream failure');
      return 'available';
    },
  });
  const outcome = await task.completion;
  await processor.shutdown();
  return { outcome, attempts: processor.getTask(task.id)?.attempts, delays };
}
if (import.meta.main) console.log(JSON.stringify(await retryExample()));
