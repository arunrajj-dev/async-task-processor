import type { TaskMetadata, SerializedError } from '../types/task.types.js';
export interface TaskEventMap {
  'task:queued': Readonly<TaskMetadata>;
  'task:started': Readonly<TaskMetadata>;
  'task:retrying': {
    readonly task: Readonly<TaskMetadata>;
    readonly nextAttempt: number;
    readonly delayMs: number;
    readonly error: Readonly<SerializedError>;
  };
  'task:completed': Readonly<TaskMetadata>;
  'task:failed': Readonly<TaskMetadata>;
  'task:cancelled': Readonly<TaskMetadata>;
}
export type TaskListener<K extends keyof TaskEventMap> = (
  payload: TaskEventMap[K],
) => void | Promise<void>;
export class TaskEvents {
  #listeners = new Map<
    keyof TaskEventMap,
    Set<(payload: TaskEventMap[keyof TaskEventMap]) => void | Promise<void>>
  >();
  constructor(
    private readonly report: (
      error: unknown,
    ) => void | Promise<void> = () => {},
  ) {}
  on<K extends keyof TaskEventMap>(
    event: K,
    listener: TaskListener<K>,
  ): () => void {
    const wrapped = (payload: TaskEventMap[keyof TaskEventMap]) =>
      listener(payload as TaskEventMap[K]);
    const listeners = this.#listeners.get(event) ?? new Set();
    listeners.add(wrapped);
    this.#listeners.set(event, listeners);
    return () => {
      listeners.delete(wrapped);
      if (listeners.size === 0 && this.#listeners.get(event) === listeners)
        this.#listeners.delete(event);
    };
  }
  emit<K extends keyof TaskEventMap>(event: K, payload: TaskEventMap[K]): void {
    for (const listener of [...(this.#listeners.get(event) ?? [])]) {
      try {
        void Promise.resolve(listener(payload)).catch((error) =>
          this.#report(error),
        );
      } catch (error) {
        this.#report(error);
      }
    }
  }
  #report(error: unknown) {
    try {
      void Promise.resolve(this.report(error)).catch(() => {});
    } catch {
      /* An observer must not break scheduling. */
    }
  }
  clear() {
    this.#listeners.clear();
  }
}
