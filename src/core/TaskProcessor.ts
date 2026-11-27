import { randomUUID } from 'node:crypto';
import { TaskQueue } from './TaskQueue.js';
import { DuplicateTaskError, serializeError } from '../errors/TaskErrors.js';
import type {
  ProcessorOptions,
  TaskInput,
  TaskOutcome,
  TaskHandle,
  TaskMetadata,
} from '../types/task.types.js';
interface RecordEntry {
  id: string;
  input: TaskInput<unknown>;
  metadata: TaskMetadata;
  controller: AbortController;
  resolve: (outcome: TaskOutcome<unknown>) => void;
}
export class TaskProcessor {
  #records = new Map<string, RecordEntry>();
  #queue = new TaskQueue<RecordEntry>();
  readonly #concurrency: number;
  constructor(options: ProcessorOptions = {}) {
    const concurrency = options.concurrency ?? 1;
    if (!Number.isSafeInteger(concurrency) || concurrency < 1)
      throw new RangeError('concurrency must be a positive safe integer');
    this.#concurrency = concurrency;
  }
  #active = 0;
  #scheduled = false;
  get activeCount() {
    return this.#active;
  }
  get pendingCount() {
    return this.#queue.size;
  }
  addTask<T>(input: TaskInput<T>): TaskHandle<T> {
    const id = input.id ?? randomUUID();
    if (typeof id !== 'string' || !id.trim())
      throw new TypeError('id must be a nonempty string');
    if (typeof input.execute !== 'function')
      throw new TypeError('execute must be a function');
    if (this.#records.has(id))
      throw new DuplicateTaskError(`Task already exists: ${id}`);
    let resolve!: (value: TaskOutcome<unknown>) => void;
    const completion = new Promise<TaskOutcome<unknown>>((done) => {
      resolve = done;
    });
    const metadata: TaskMetadata = {
      id,
      status: 'pending',
      ...(input.name === undefined ? {} : { name: input.name }),
    };
    const record: RecordEntry = {
      id,
      input,
      metadata,
      controller: new AbortController(),
      resolve,
    };
    this.#records.set(id, record);
    this.#queue.enqueue(record);
    this.#schedule();
    return Object.freeze({
      id,
      completion: completion as Promise<TaskOutcome<T>>,
    });
  }
  getTask(id: string): Readonly<TaskMetadata> | undefined {
    const record = this.#records.get(id);
    return record ? Object.freeze({ ...record.metadata }) : undefined;
  }
  #schedule() {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      while (this.#active < this.#concurrency) {
        const record = this.#queue.dequeue();
        if (!record) break;
        this.#active++;
        record.metadata.status = 'running';
        void this.#run(record);
      }
    });
  }
  async #run(record: RecordEntry) {
    try {
      const value = await record.input.execute({
        signal: record.controller.signal,
        attempt: 1,
      });
      this.#finish(record, { id: record.id, status: 'completed', value });
    } catch (error) {
      this.#finish(record, {
        id: record.id,
        status: 'failed',
        error: serializeError(error),
      });
    } finally {
      this.#active--;
      this.#schedule();
    }
  }
  #finish(record: RecordEntry, outcome: TaskOutcome<unknown>) {
    record.metadata.status = outcome.status;
    record.resolve(outcome);
  }
}
