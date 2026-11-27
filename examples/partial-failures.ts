import { TaskProcessor } from '../src/index.js';
export async function partialFailures() {
  const processor = new TaskProcessor({ concurrency: 3 });
  const tasks = Array.from({ length: 5 }, (_, n) =>
    processor.addTask({
      id: `batch-${n}`,
      execute: async () => {
        await Promise.resolve();
        if (n % 2) throw Error(`Simulated failure ${n}`);
        return n * 10;
      },
    }),
  );
  const outcomes = await Promise.all(tasks.map((task) => task.completion));
  await processor.shutdown();
  return {
    successful: outcomes.filter((task) => task.status === 'completed'),
    failed: outcomes.filter((task) => task.status === 'failed'),
  };
}
if (import.meta.main) console.log(JSON.stringify(await partialFailures()));
