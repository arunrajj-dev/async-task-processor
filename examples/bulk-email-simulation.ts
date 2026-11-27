import { TaskProcessor, delay } from '../src/index.js';
export async function emailExample(wait: typeof delay = delay) {
  const processor = new TaskProcessor({ concurrency: 2 });
  const tasks = Array.from({ length: 8 }, (_, index) =>
    processor.addTask({
      id: `email-${index}`,
      execute: async ({ signal }) => {
        await wait(1, signal);
        return `simulated-email-${index}`;
      },
    }),
  );
  const outcomes = await Promise.all(tasks.map((task) => task.completion));
  await processor.shutdown();
  return {
    simulated: true,
    sent: outcomes.filter((task) => task.status === 'completed').length,
  };
}
if (import.meta.main) console.log(JSON.stringify(await emailExample()));
