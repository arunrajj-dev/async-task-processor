# Async Task Processor

[![CI](https://github.com/arunrajj-dev/async-task-processor/actions/workflows/ci.yml/badge.svg)](https://github.com/arunrajj-dev/async-task-processor/actions/workflows/ci.yml)

A small, strictly typed Node.js library for running independent asynchronous jobs with FIFO scheduling, bounded concurrency, retries, cooperative cancellation, and observable outcomes. It runs locally without Redis, databases, API credentials, or runtime dependencies.

## Problem and scope

Starting every request at once can overload a dependency. Running all requests sequentially can waste available I/O capacity. This processor admits a configurable number of jobs, isolates failures, and makes shutdown and retained results explicit. It is a single-process in-memory library, not a durable distributed job queue.

Features include generated or caller-supplied IDs, generic task handles, exponential backoff and optional full jitter, active-lifecycle timeouts, external AbortSignal support, lifecycle events, metadata snapshots, explicit result cleanup, and drain shutdown with an optional deadline.

## Installation

Use a current patched Node.js 24 LTS release and npm. `.nvmrc` selects major 24. Local verification used Node 24.13.0. The package is private and is not published to npm.

```sh
git clone https://github.com/arunrajj-dev/async-task-processor.git
cd async-task-processor
npm ci
npm run build
npm run check
```

In Windows PowerShell use `npm.cmd` if execution policy blocks `npm.ps1`. TypeScript compiles ESM with NodeNext resolution; run the compiled JavaScript rather than the source files with `.js` imports. All dependencies are development tools: TypeScript, Node types, ESLint, typescript-eslint, globals, and Prettier.

## Quick start

Save as `quick-start.mjs` in the repository root after building, then run `node quick-start.mjs`:

```js
import { TaskProcessor, delay } from './dist/src/index.js';

const processor = new TaskProcessor({ concurrency: 3 });
const task = processor.addTask({
  id: 'task-001',
  name: 'fetch-user-simulation',
  retry: { maxAttempts: 3, initialDelayMs: 10 },
  timeoutMs: 1000,
  execute: async ({ signal, attempt }) => {
    await delay(1, signal);
    return { userId: 1, attempt };
  },
});
const outcome = await task.completion;
if (outcome.status === 'completed') console.log(outcome.value);
else console.error(outcome.error);
await processor.shutdown();
processor.clearFinished();
```

`addTask()` returns an immutable **handle immediately**, not a completion Promise. Its generic `completion` Promise always resolves to a discriminated outcome: `{ id, status: 'completed', value }` or `{ id, status: 'failed' | 'cancelled', error: { name, message } }`. Task failures therefore do not reject a batch of handle completions. Configuration and duplicate-ID errors throw synchronously. Shutdown may reject and should be awaited or caught.

## Public API

| API                                                                  | Contract                                                                                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new TaskProcessor({ concurrency = 1, onListenerError?, runtime? })` | Positive safe-integer concurrency. Runtime hooks are for controlled tests.                                                                        |
| `addTask<T>({ id?, name?, execute, retry?, timeoutMs?, signal? })`   | Enqueue a snapshot of options; generated UUID when ID omitted. Returns `TaskHandle<T>`.                                                           |
| `handle.id`, `handle.completion`, `handle.cancel(reason?)`           | Cancel returns true only for the first accepted cancellation. An old handle cannot cancel a newer task reusing its ID.                            |
| `cancel(id, reason?)`                                                | Cancel pending, running, or retry-waiting work. False for unknown or terminal tasks.                                                              |
| `getTask(id)`                                                        | Frozen shallow metadata snapshot or undefined. Heterogeneous ID lookup has `unknown` result; generic handle preserves its result type.            |
| `activeCount`                                                        | Occupied slots, including retry waits and terminal tasks whose functions ignore abort.                                                            |
| `pendingCount`                                                       | Queued tasks that have not acquired a slot.                                                                                                       |
| `retainedCount`                                                      | All records still held in memory.                                                                                                                 |
| `on(event, listener)`                                                | Typed subscription; returns unsubscribe. Sync throws and returned rejected promises are isolated.                                                 |
| `onIdle()`                                                           | Resolves when no pending jobs or occupied slots remain. Does not close the processor.                                                             |
| `shutdown({ cancelPending = false, deadlineMs? })`                   | Stop new submissions; drain or cancel pending jobs and wait for occupied slots. First call's options win; repeated calls return the same Promise. |
| `removeTask(id)`                                                     | Remove a terminal record only after its physical slot is released. Allows ID reuse.                                                               |
| `clearFinished()`                                                    | Remove all eligible completed, failed, and cancelled records; return number removed.                                                              |

Metadata includes ID/name, status, attempts, Unix-millisecond created/started/completed timestamps, durationMs, result or serialized error. Duration excludes queue wait, includes retries and retry waits, and ends at logical settlement. An attempt is counted when `task:started` is announced; a listener can cancel before the function is invoked. Pending cancellation has no start timestamp and duration zero. Result values are shared references, not deep clones or frozen payloads. Error name/message are retained, but stack and custom error properties are not.

## Retry configuration

```typescript
retry: {
  maxAttempts: 3,
  initialDelayMs: 200,
  backoffMultiplier: 2,
  maxDelayMs: 5000,
  jitter: true,
  shouldRetry: (error, attempt) => isTransient(error, attempt),
}
```

The configuration above is a shape illustration: supply your own synchronous `isTransient` predicate. **maxAttempts includes the initial invocation.** Defaults are 1 total attempt, 100ms initial delay, multiplier 2, 30000ms cap, no jitter, and retry any ordinary task rejection when attempts remain.

After failed attempt `a`, delay is `min(maxDelayMs, initialDelayMs * backoffMultiplier ** (a - 1))`. Full jitter uses `floor(cappedDelay * random())` with a random sample in `[0, 1)`. Retry waits occupy the same slot; the task remains running and is never retried concurrently. Cancellation interrupts default retry waits. Exceptions from the predicate or delay hook become final failure. A processor-enforced timeout is terminal and does not retry.

The default retry predicate cannot identify application-specific transient errors. Classify validation/authentication failures explicitly. Retrying a non-idempotent side effect can duplicate it; use an upstream idempotency key or another durable deduplication mechanism. Task IDs only deduplicate submissions while the record is retained in this process.

## Cancellation and timeouts

Each execution receives a processor-owned AbortSignal and 1-based attempt number. Pass the signal into abort-aware I/O or check it in your own work. An external signal can cancel the whole task; already-aborted external signals prevent execution. The processor disposes its external-signal subscriptions at terminal settlement.

`timeoutMs` is a **single total active-lifecycle budget**, beginning when the first slot is acquired and including every attempt and retry wait. It excludes time spent pending. Timeout resolves completion as failed with TaskTimeoutError and aborts the signal. Manual/external cancellation resolves cancelled with TaskCancelledError. Cancellation is idempotent; terminal states never transition again. If completion and an abort race, the first terminal transition processed wins.

Neither cancellation nor a timer can forcibly terminate arbitrary JavaScript, Promises, remote side effects, or blocking loops. If execute ignores abort, completion settles but its slot stays occupied until execute actually settles. Late fulfillment/rejection is observed and cannot overwrite the outcome. This preserves the configured limit on simultaneously invoked functions. A never-settling task can occupy a slot forever. Timers cannot fire while synchronous JavaScript blocks the event loop.

## Events and shutdown

Events are `task:queued`, `task:started`, `task:retrying`, `task:completed`, `task:failed`, and `task:cancelled`. Queued fires synchronously inside addTask; started fires for each attempt. Retrying includes task metadata, nextAttempt, delayMs, and a serialized error. Other events contain metadata snapshots. Listeners run synchronously at emission but returned promises are observed, not awaited. `onListenerError` receives observer errors; failures in that reporter are swallowed. Avoid slow or blocking observers.

Shutdown rejects new work immediately with ProcessorClosedError. By default it processes all accepted work, including retries. cancelPending prevents pending jobs from starting without aborting active ones. If a deadline expires, all nonterminal jobs are cancelled, signals are aborted, shutdown rejects with ShutdownTimeoutError, and processor event subscriptions are cleared. Active functions that ignore abort may remain. Successful shutdown means physical idleness, not merely that all handles settled. Normal completion clears the shutdown deadline and event subscriptions; task records remain until explicit cleanup. Async observer work is not awaited by shutdown.

The library does not install process signal handlers or call process.exit. Applications should invoke and observe shutdown from their SIGTERM/SIGINT handlers and decide their own escalation policy. Do not equate a deadline with guaranteed process termination.

## Examples and checks

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run examples
npm run check
node dist/examples/concurrent-api-requests.js
node dist/examples/retry-failed-task.js
node dist/examples/cancellation-timeout.js
```

`npm test` builds first and runs Node's test runner with strict unhandled-rejection handling. `npm run examples` builds and executes all nine examples, each with a ten-second watchdog. `npm run format` applies formatting.

| Example                 | Demonstration                                              | Verified output summary                            |
| ----------------------- | ---------------------------------------------------------- | -------------------------------------------------- |
| promise-fundamentals    | Promise construction, errors, chaining, await, combinators | Sequential and concurrent start/end traces         |
| basic-queue             | Handles and FIFO outcomes                                  | Values 2, 4, 6                                     |
| concurrent-api-requests | 20 users, concurrency 3                                    | `{"requested":20,"completed":20,"peakActive":3}`   |
| retry-failed-task       | Transient upstream simulation                              | 3 attempts; retry delays `[2,4]`                   |
| bulk-email-simulation   | Eight simulated messages                                   | `{"simulated":true,"sent":8}`                      |
| file-processing         | Five simulated file jobs                                   | `{"completed":4,"failed":1}`                       |
| cancellation-timeout    | Cancel pending; timeout active                             | One TaskTimeoutError and one cancelled outcome     |
| partial-failures        | Mixed-result batch                                         | Successful values 0, 20, 40; two isolated failures |
| observe-tasks           | Typed observer                                             | queued, started attempt 1, completed               |

No real API requests, emails, or file writes occur in these simulations. Full output is in [execution flow](docs/execution-flow.md). See [verification](docs/verification.md) for actual checks.

## Architecture and project layout

```text
src/
  core/TaskProcessor.ts      # scheduler, lifecycle, shutdown
  core/TaskQueue.ts          # insertion-ordered pending Map
  retry/retryPolicy.ts
  timeout/timeout.ts
  errors/TaskErrors.ts
  events/TaskEvents.ts
  types/task.types.ts
  utils/delay.ts
  index.ts
examples/                   # nine independently runnable simulations
tests/                     # deterministic unit, race, and integration tests
scripts/run-examples.js
docs/                      # architecture, execution, interview, revision, progress
.github/workflows/ci.yml
```

[Architecture](docs/architecture.md) explains lifecycle and failure isolation with Mermaid diagrams. Scheduling stays inside TaskProcessor because a separate TaskScheduler class would split one set of concurrency/lifecycle invariants without adding reuse.

## Decisions, limits, and next steps

This library offers asynchronous I/O concurrency on one JavaScript thread; it does not parallelize CPU-bound work. Retries deliberately reserve slots for a simpler no-overlap invariant. A future design could use a separate delayed queue, admission backpressure, bounded automatic retention, or metrics integration.

The queue and retained records have no automatic capacity bound. Call removeTask/clearFinished regularly and avoid huge eager batches. Do not store secrets in names, results, error messages, or observer logs. Explicit cleanup removes processor references; retained handles/outcomes and application references can still retain data. Runtime injection is trusted test infrastructure: now and timer cleanup must not throw; timers must invoke asynchronously and delays must honor abort.

There is no persistence, crash recovery, cross-process coordination, delivery guarantee, priorities, rate limit, or global exactly-once behavior. A concurrency limit is not requests-per-second limiting. Use durable infrastructure when jobs must survive restarts or run across multiple consumers; see the [architecture guide](docs/architecture.md).

Practice with [15 interview questions](docs/interview-questions.md) and the [revision cheatsheet](docs/revision-cheatsheet.md). [Learning progress](docs/learning-progress.md) records implementation separately from personal mastery. No benchmark or production-use claims are made.
