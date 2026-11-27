import {
  ProcessorClosedError,
  ShutdownTimeoutError,
} from '../errors/TaskErrors.js';
import type { ShutdownOptions } from '../types/task.types.js';
import { TaskEvents } from '../events/TaskEvents.js';
import type { TaskEventMap, TaskListener } from '../events/TaskEvents.js';
import { addAbortListener } from 'node:events';
import { TaskCancelledError } from '../errors/TaskErrors.js';
import { setTimer } from '../timeout/timeout.js';
import { validateDelay } from '../utils/delay.js';
import { TaskTimeoutError } from '../errors/TaskErrors.js';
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
  token: symbol;
  disposeExternal: () => void;
  cancelTimeout: () => void;
  slotHeld: boolean;
  policy: RetryPolicy;
  id: string;
  input: TaskInput<unknown>;
  metadata: TaskMetadata;
  controller: AbortController;
  resolve: (outcome: TaskOutcome<unknown>) => void;
}
export class TaskProcessor {
  #accepting = true;
  #shutdownPromise: Promise<void> | undefined;
  #idleWaiters = new Set<() => void>();
  #records = new Map<string, RecordEntry>();
  #queue = new TaskQueue<RecordEntry>();
  readonly #concurrency: number;
  readonly #runtime: Runtime;
  readonly #events: TaskEvents;
  constructor(options: ProcessorOptions = {}) {
    const concurrency = options.concurrency ?? 1;
    if (!Number.isSafeInteger(concurrency) || concurrency < 1)
      throw new RangeError('concurrency must be a positive safe integer');
    this.#concurrency = concurrency;
    this.#events = new TaskEvents(options.onListenerError);
    this.#runtime = {
      delay,
      setTimer,
      random: Math.random,
      now: Date.now,
      ...options.runtime,
    };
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
    if (!this.#accepting)
      throw new ProcessorClosedError('Processor is shutting down');
    const id = input.id ?? randomUUID();
    if (typeof id !== 'string' || !id.trim())
      throw new TypeError('id must be a nonempty string');
    if (typeof input.execute !== 'function')
      throw new TypeError('execute must be a function');
    if (this.#records.has(id))
      throw new DuplicateTaskError(`Task already exists: ${id}`);
    if (input.timeoutMs !== undefined)
      validateDelay(input.timeoutMs, 'timeoutMs');
    let resolve!: (value: TaskOutcome<unknown>) => void;
    const completion = new Promise<TaskOutcome<unknown>>((done) => {
      resolve = done;
    });
    const metadata: TaskMetadata = {
      id,
      status: 'pending',
      createdAt: this.#runtime.now(),
      attempts: 0,
      ...(input.name === undefined ? {} : { name: input.name }),
    };
    const token = Symbol(id);
    const record: RecordEntry = {
      token,
      disposeExternal: () => {},
      cancelTimeout: () => {},
      slotHeld: false,
      policy: retryPolicy(input.retry),
      id,
      input: Object.freeze({ ...input }),
      metadata,
      controller: new AbortController(),
      resolve,
    };
    this.#records.set(id, record);
    this.#queue.enqueue(record);
    this.#events.emit('task:queued', this.#snapshot(record));
    if (input.signal && !this.#terminal(record)) {
      if (input.signal.aborted) this.cancel(id, 'External signal aborted');
      else {
        const listener = addAbortListener(input.signal, () => {
          this.cancel(id, 'External signal aborted');
        });
        record.disposeExternal = () => listener[Symbol.dispose]();
      }
    }
    this.#schedule();
    return Object.freeze({
      id,
      completion: completion as Promise<TaskOutcome<T>>,
      cancel: (reason?: string) =>
        this.#records.get(id)?.token === token
          ? this.cancel(id, reason)
          : false,
    });
  }
  on<K extends keyof TaskEventMap>(
    event: K,
    listener: TaskListener<K>,
  ): () => void {
    return this.#events.on(event, listener);
  }
  #snapshot(record: RecordEntry): Readonly<TaskMetadata> {
    return Object.freeze({ ...record.metadata });
  }
  cancel(id: string, reason = 'Task cancelled'): boolean {
    const record = this.#records.get(id);
    if (!record || this.#terminal(record)) return false;
    this.#queue.remove(id);
    const error = new TaskCancelledError(reason);
    this.#finish(record, {
      id,
      status: 'cancelled',
      error: serializeError(error),
    });
    record.controller.abort(error);
    this.#schedule();
    return true;
  }
  getTask(id: string): Readonly<TaskMetadata> | undefined {
    const record = this.#records.get(id);
    return record ? this.#snapshot(record) : undefined;
  }
  removeTask(id: string): boolean {
    const record = this.#records.get(id);
    if (!record || !this.#terminal(record) || record.slotHeld) return false;
    return this.#records.delete(id);
  }
  clearFinished(): number {
    let removed = 0;
    for (const id of this.#records.keys()) if (this.removeTask(id)) removed++;
    return removed;
  }
  get retainedCount() {
    return this.#records.size;
  }
  get isAccepting() {
    return this.#accepting;
  }
  onIdle(): Promise<void> {
    if (this.#active === 0 && this.#queue.size === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.#idleWaiters.add(resolve);
    });
  }
  #notifyIdle() {
    if (this.#active !== 0 || this.#queue.size !== 0) return;
    const waiters = [...this.#idleWaiters];
    this.#idleWaiters.clear();
    for (const waiter of waiters) waiter();
  }
  shutdown(options: ShutdownOptions = {}): Promise<void> {
    if (this.#shutdownPromise) return this.#shutdownPromise;
    if (options.deadlineMs !== undefined)
      validateDelay(options.deadlineMs, 'deadlineMs');
    let resolve!: () => void, reject!: (error: Error) => void;
    const completion = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    this.#shutdownPromise = completion;
    this.#accepting = false;
    let settled = false;
    let cancelDeadline = () => {};
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cancelDeadline();
      this.#idleWaiters.delete(idle);
      this.#events.clear();
      if (error) reject(error);
      else resolve();
    };
    const idle = () => finish();
    if (options.deadlineMs !== undefined)
      cancelDeadline = this.#runtime.setTimer(() => {
        for (const record of this.#records.values())
          this.cancel(record.id, 'Shutdown deadline exceeded');
        finish(
          new ShutdownTimeoutError(
            'Shutdown deadline exceeded; task functions may still be running',
          ),
        );
      }, options.deadlineMs);
    this.#idleWaiters.add(idle);
    if (options.cancelPending)
      for (const record of this.#records.values())
        if (record.metadata.status === 'pending')
          this.cancel(record.id, 'Pending task cancelled by shutdown');
    this.#notifyIdle();
    this.#schedule();
    return completion;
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
        record.slotHeld = true;
        record.metadata.status = 'running';
        record.metadata.startedAt = this.#runtime.now();
        void this.#run(record);
      }
      this.#notifyIdle();
    });
  }
  async #run(record: RecordEntry) {
    try {
      if (record.input.timeoutMs !== undefined) {
        record.cancelTimeout = this.#runtime.setTimer(() => {
          const error = new TaskTimeoutError(
            `Task exceeded ${record.input.timeoutMs}ms active budget`,
          );
          this.#finish(record, {
            id: record.id,
            status: 'failed',
            error: serializeError(error),
          });
          record.controller.abort(error);
        }, record.input.timeoutMs);
      }
      for (let attempt = 1; attempt <= record.policy.maxAttempts; attempt++) {
        if (this.#terminal(record)) return;
        record.metadata.attempts = attempt;
        this.#events.emit('task:started', this.#snapshot(record));
        if (this.#terminal(record)) return;
        try {
          const value = await record.input.execute({
            signal: record.controller.signal,
            attempt,
          });
          this.#finish(record, { id: record.id, status: 'completed', value });
          return;
        } catch (error) {
          if (this.#terminal(record)) return;
          if (
            attempt === record.policy.maxAttempts ||
            !record.policy.shouldRetry(error, attempt)
          )
            throw error;
          if (this.#terminal(record)) return;
          const delayMs = retryDelay(
            record.policy,
            attempt,
            this.#runtime.random,
          );
          this.#events.emit(
            'task:retrying',
            Object.freeze({
              task: this.#snapshot(record),
              nextAttempt: attempt + 1,
              delayMs,
              error: Object.freeze(serializeError(error)),
            }),
          );
          if (this.#terminal(record)) return;
          await this.#runtime.delay(delayMs, record.controller.signal);
        }
      }
    } catch (error) {
      this.#finish(record, {
        id: record.id,
        status: 'failed',
        error: serializeError(error),
      });
    } finally {
      record.cancelTimeout();
      record.slotHeld = false;
      this.#active--;
      this.#schedule();
      this.#notifyIdle();
    }
  }
  #terminal(record: RecordEntry) {
    return (
      record.metadata.status !== 'pending' &&
      record.metadata.status !== 'running'
    );
  }
  #finish(record: RecordEntry, outcome: TaskOutcome<unknown>) {
    if (this.#terminal(record)) return;
    record.cancelTimeout();
    record.disposeExternal();
    record.metadata.status = outcome.status;
    const completedAt = this.#runtime.now();
    record.metadata.completedAt = completedAt;
    record.metadata.durationMs =
      record.metadata.startedAt === undefined
        ? 0
        : Math.max(0, completedAt - record.metadata.startedAt);
    if (outcome.status === 'completed') record.metadata.result = outcome.value;
    else {
      Object.freeze(outcome.error);
      record.metadata.error = outcome.error;
    }
    record.resolve(Object.freeze(outcome));
    this.#events.emit(`task:${outcome.status}`, this.#snapshot(record));
  }
}
