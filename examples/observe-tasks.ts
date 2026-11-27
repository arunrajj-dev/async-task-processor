import { TaskProcessor } from '../src/index.js';
const processor = new TaskProcessor();
processor.on('task:queued', (task) => {
  console.log('queued', task.id);
});
processor.on('task:started', (task) => {
  console.log('started', task.id, 'attempt', task.attempts);
});
processor.on('task:completed', (task) => {
  console.log('completed', task.id);
});
await processor.addTask({ id: 'observed', execute: async () => 42 }).completion;
