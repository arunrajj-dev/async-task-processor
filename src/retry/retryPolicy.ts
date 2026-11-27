import { validateDelay } from '../utils/delay.js';
export interface RetryOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  backoffMultiplier?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
}
export type RetryPolicy = Required<RetryOptions>;
export function retryPolicy(options: RetryOptions = {}): RetryPolicy {
  const policy = {
    maxAttempts: 1,
    initialDelayMs: 100,
    backoffMultiplier: 2,
    maxDelayMs: 30000,
    jitter: false,
    shouldRetry: () => true,
    ...options,
  };
  if (!Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1)
    throw new RangeError('maxAttempts must be a positive safe integer');
  validateDelay(policy.initialDelayMs, 'initialDelayMs');
  validateDelay(policy.maxDelayMs, 'maxDelayMs');
  if (
    !Number.isFinite(policy.backoffMultiplier) ||
    policy.backoffMultiplier < 1
  )
    throw new RangeError('backoffMultiplier must be finite and at least 1');
  if (
    typeof policy.jitter !== 'boolean' ||
    typeof policy.shouldRetry !== 'function'
  )
    throw new TypeError('Invalid retry policy');
  return Object.freeze(policy);
}
export function retryDelay(
  policy: RetryPolicy,
  failedAttempt: number,
  random: () => number = Math.random,
) {
  const exponential =
    policy.initialDelayMs === 0
      ? 0
      : policy.initialDelayMs * policy.backoffMultiplier ** (failedAttempt - 1);
  const capped = Math.min(policy.maxDelayMs, exponential);
  if (!policy.jitter) return capped;
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1)
    throw new RangeError('random must return a value in [0,1)');
  return Math.floor(capped * sample);
}
