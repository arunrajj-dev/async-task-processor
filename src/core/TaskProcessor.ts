import { delay } from '../utils/delay.js';
import { retryPolicy, retryDelay } from '../retry/retryPolicy.js';
import type { RetryPolicy } from '../retry/retryPolicy.js';
import { randomUUID } from 'node:crypto';
import { TaskQueue } from './TaskQueue.js';
import { DuplicateTaskError, serializeError } from '../errors/TaskErrors.js';
import type {
  ProcessorOptions,
  Runtime,
  TaskInput,
  TaskOutcome,
  TaskHandle,
  TaskMetadata,
} from '../types/task.types.js';
interface RecordEntry {
  policy: RetryPolicy;
  attempt: number;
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
  readonly #runtime: Runtime;
  constructor(options: ProcessorOptions = {}) {
    const concurrency = options.concurrency ?? 1;
    if (!Number.isSafeInteger(concurrency) || concurrency < 1)
      throw new RangeError('concurrency must be a positive safe integer');
    this.#concurrency = concurrency;
    this.#runtime = { delay, random: Math.random, ...options.runtime };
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
      policy: retryPolicy(input.retry),
      attempt: 0,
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
      for (let attempt = 1; attempt <= record.policy.maxAttempts; attempt++) {
        record.attempt = attempt;
        try {
          const value = await record.input.execute({
            signal: record.controller.signal,
            attempt,
          });
          this.#finish(record, { id: record.id, status: 'completed', value });
          return;
        } catch (error) {
          if (
            attempt === record.policy.maxAttempts ||
            !record.policy.shouldRetry(error, attempt)
          )
            throw error;
          await this.#runtime.delay(
            retryDelay(record.policy, attempt, this.#runtime.random),
            record.controller.signal,
          );
        }
      }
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
