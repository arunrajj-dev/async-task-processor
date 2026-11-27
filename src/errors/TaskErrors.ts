import type { SerializedError } from '../types/task.types.js';
export class DuplicateTaskError extends Error {
  override name = 'DuplicateTaskError';
}
export function serializeError(error: unknown): SerializedError {
  try {
    return error instanceof Error
      ? { name: error.name, message: error.message }
      : { name: 'Error', message: String(error) };
  } catch {
    return { name: 'Error', message: 'Unserializable error' };
  }
}

export class TaskTimeoutError extends Error {
  override name = 'TaskTimeoutError';
}

export class TaskCancelledError extends Error {
  override name = 'TaskCancelledError';
}

export class ProcessorClosedError extends Error {
  override name = 'ProcessorClosedError';
}
export class ShutdownTimeoutError extends Error {
  override name = 'ShutdownTimeoutError';
}
