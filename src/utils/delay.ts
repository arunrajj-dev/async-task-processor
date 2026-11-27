import { setTimeout as timer } from 'node:timers/promises';
export const MAX_TIMER_MS = 2_147_483_647;
export function validateDelay(ms: number, label = 'delay') {
  if (!Number.isFinite(ms) || ms < 0 || ms > MAX_TIMER_MS)
    throw new RangeError(`${label} must be between 0 and ${MAX_TIMER_MS}`);
}
export async function delay(ms: number, signal?: AbortSignal): Promise<void> {
  validateDelay(ms);
  signal?.throwIfAborted();
  try {
    await timer(ms, undefined, signal ? { signal } : {});
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}
