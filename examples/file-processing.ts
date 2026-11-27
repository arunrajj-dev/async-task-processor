import { TaskProcessor, delay } from '../src/index.js';
export async function fileExample(wait: typeof delay = delay) {
  const processor = new TaskProcessor({ concurrency: 2 });
  const tasks = Array.from({ length: 5 }, (_, index) =>
    processor.addTask({
      id: `file-${index}`,
      execute: async ({ signal }) => {
        await wait(1, signal);
        if (index === 2) throw Error('Simulated invalid file');
        return `processed-${index}`;
      },
    }),
  );
  const outcomes = await Promise.all(tasks.map((task) => task.completion));
  await processor.shutdown();
  return {
    completed: outcomes.filter((task) => task.status === 'completed').length,
    failed: outcomes.filter((task) => task.status === 'failed').length,
  };
}
if (import.meta.main) console.log(JSON.stringify(await fileExample()));
