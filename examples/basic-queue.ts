import { TaskProcessor } from '../src/index.js';
const processor = new TaskProcessor();
const tasks = [1, 2, 3].map((n) =>
  processor.addTask({ id: `task-${n}`, execute: async () => n * 2 }),
);
console.log(
  JSON.stringify(await Promise.all(tasks.map((task) => task.completion))),
);
