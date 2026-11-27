import { TaskProcessor, delay } from '../src/index.js';
export async function concurrentRequests(wait: typeof delay = delay) {
  const processor = new TaskProcessor({ concurrency: 3 });
  let active = 0,
    peakActive = 0;
  const tasks = Array.from({ length: 20 }, (_, index) =>
    processor.addTask({
      id: `user-${index + 1}`,
      execute: async ({ signal }) => {
        active++;
        peakActive = Math.max(peakActive, active);
        try {
          await wait(1, signal);
          return { id: index + 1, name: `User ${index + 1}` };
        } finally {
          active--;
        }
      },
    }),
  );
  const outcomes = await Promise.all(tasks.map((task) => task.completion));
  await processor.shutdown();
  return {
    requested: 20,
    completed: outcomes.filter((task) => task.status === 'completed').length,
    peakActive,
  };
}
if (import.meta.main) console.log(JSON.stringify(await concurrentRequests()));
