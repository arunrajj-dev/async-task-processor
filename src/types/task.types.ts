import type { SetTimer } from '../timeout/timeout.js';
import type { RetryOptions } from '../retry/retryPolicy.js';
export type TaskStatus =
  'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export interface SerializedError {
  name: string;
  message: string;
}
export interface TaskContext {
  readonly signal: AbortSignal;
  readonly attempt: number;
}
export interface TaskInput<T> {
  retry?: RetryOptions;
  timeoutMs?: number;
  signal?: AbortSignal;
  id?: string;
  name?: string;
  execute: (context: TaskContext) => Promise<T>;
}
export type TaskOutcome<T> =
  | { id: string; status: 'completed'; value: T }
  | { id: string; status: 'failed' | 'cancelled'; error: SerializedError };
export interface TaskHandle<T> {
  readonly id: string;
  cancel: (reason?: string) => boolean;
  readonly completion: Promise<TaskOutcome<T>>;
}
export interface TaskMetadata {
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  attempts: number;
  result?: unknown;
  error?: SerializedError;
  id: string;
  name?: string;
  status: TaskStatus;
}

export interface Runtime {
  now: () => number;
  setTimer: SetTimer;
  delay: (ms: number, signal: AbortSignal) => Promise<void>;
  random: () => number;
}
export interface ProcessorOptions {
  onListenerError?: (error: unknown) => void | Promise<void>;
  runtime?: Partial<Runtime>;
  concurrency?: number;
}

export interface ShutdownOptions {
  cancelPending?: boolean;
  deadlineMs?: number;
}
