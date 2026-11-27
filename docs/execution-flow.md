# Execution flow and runnable exercises

## Study sequence

| Module | Objective                                             | Source / exercise                                   | Tests                                           |
| ------ | ----------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------- |
| 01     | Predict Promise scheduling and choose combinators     | [fundamentals](../examples/promise-fundamentals.ts) | [promises](../tests/promises.test.ts)           |
| 02     | Submit lazy tasks and observe independent outcomes    | [basic queue](../examples/basic-queue.ts)           | [TaskProcessor](../tests/TaskProcessor.test.ts) |
| 03     | Prove bounded execution and FIFO starts               | [20 users](../examples/concurrent-api-requests.ts)  | [concurrency](../tests/concurrency.test.ts)     |
| 04     | Retry transient failures with capped backoff          | [retry](../examples/retry-failed-task.ts)           | [retry](../tests/retry.test.ts)                 |
| 05     | Separate timeout outcome from physical completion     | [timeout](../examples/cancellation-timeout.ts)      | [timeout](../tests/timeout.test.ts)             |
| 06     | Cancel pending, active, and retry-waiting tasks       | [processor](../src/core/TaskProcessor.ts)           | [cancellation](../tests/cancellation.test.ts)   |
| 07     | Track attempts, timestamps, results, and cleanup      | [types](../src/types/task.types.ts)                 | [lifecycle](../tests/lifecycle.test.ts)         |
| 08     | Observe events without corrupting execution           | [observer](../examples/observe-tasks.ts)            | [events](../tests/events.test.ts)               |
| 09     | Drain, cancel pending, and enforce shutdown deadlines | [processor](../src/core/TaskProcessor.ts)           | [shutdown](../tests/shutdown.test.ts)           |
| 10     | Preserve partial successes in backend simulations     | [partial failures](../examples/partial-failures.ts) | [examples](../tests/examples.test.ts)           |

Prerequisites: Promise values and rejection propagation, closures, native ESM, TypeScript unions/generics, and basic AbortSignal usage. Study the JavaScript Execution Lab first if these are unfamiliar. For each row, predict the outcome, run it, explain a failure case, then read the tests.

## Admission to completion

```mermaid
sequenceDiagram
  participant App
  participant Processor
  participant Queue
  participant Task
  App->>Processor: addTask(execute)
  Processor->>Queue: enqueue record
  Processor-->>App: handle immediately
  Note over Processor: microtask pump acquires slot
  Processor->>Queue: dequeue oldest eligible task
  Processor->>Task: execute(signal, attempt)
  Task-->>Processor: rejection
  Note over Processor: shouldRetry, bounded backoff in same slot
  Processor->>Task: execute(signal, next attempt)
  Task-->>Processor: fulfillment
  Processor-->>App: resolve completion outcome
  Note over Processor: release physical slot and schedule next
```

A normal fulfilled attempt records a completed outcome and releases its slot in the same async run. For cancellation or timeout, the handle can settle before physical release; see the architecture guide. Promise callbacks execute after synchronous statements, while the executor passed to new Promise runs immediately.

## Combinator selection

| Combinator | Use when                                          | Failure / edge case                                                                |
| ---------- | ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| all        | Every independent result is required              | First rejection rejects aggregate; other operations continue; empty array fulfills |
| allSettled | Every outcome matters, including partial failures | Waits for all; empty array fulfills                                                |
| race       | First settlement should decide result             | A rejection can win; empty iterable never settles                                  |
| any        | First successful alternative is sufficient        | All failures reject AggregateError; empty iterable rejects                         |

Calling functions to build input promises starts them before a combinator observes them. None imposes a concurrency limit or cancels losing operations. Our handle completions always fulfill, so Promise.all on them collects outcome unions even when jobs fail.

## Debugging exercises

1. Set a breakpoint in execute and inspect activeCount/pendingCount with concurrency 1, then 3.
2. Change retry maxAttempts to 1: the simulated upstream fails once and never emits retrying.
3. Change shouldRetry to return false: confirm the same immediate failure.
4. In a controlled test, ignore signal and hold a gate after cancellation. Explain why the handle settles while activeCount stays 1.
5. Call clearFinished while that gate remains closed. It must retain that physically active record.
6. Predict the shutdown result with cancelPending true and with an expired deadline. Explain why neither implies forced termination.

Compile with npm run build. Run a focused suite with `node --unhandled-rejections=strict --test dist/tests/concurrency.test.js`. To step through source maps, use `node --enable-source-maps --inspect-brk dist/examples/basic-queue.js` and attach a Node debugger. Keep debugger access local.

## Verified terminal output

Run `npm run examples` after installation. Individual commands are `node dist/examples/<name>.js` after building. The following output was captured from successful standalone executions.

### basic-queue.js

```text
[{"id":"task-1","status":"completed","value":2},{"id":"task-2","status":"completed","value":4},{"id":"task-3","status":"completed","value":6}]
```

### bulk-email-simulation.js

```text
{"simulated":true,"sent":8}
```

### cancellation-timeout.js

```text
[{"id":"timeout","status":"failed","error":{"name":"TaskTimeoutError","message":"Task exceeded 2ms active budget"}},{"id":"pending","status":"cancelled","error":{"name":"TaskCancelledError","message":"No longer required"}}]
```

### concurrent-api-requests.js

```text
{"requested":20,"completed":20,"peakActive":3}
```

### file-processing.js

```text
{"completed":4,"failed":1}
```

### observe-tasks.js

```text
queued observed
started observed attempt 1
completed observed
```

### partial-failures.js

```text
{"successful":[{"id":"batch-0","status":"completed","value":0},{"id":"batch-2","status":"completed","value":20},{"id":"batch-4","status":"completed","value":40}],"failed":[{"id":"batch-1","status":"failed","error":{"name":"Error","message":"Simulated failure 1"}},{"id":"batch-3","status":"failed","error":{"name":"Error","message":"Simulated failure 3"}}]}
```

### promise-fundamentals.js

```text
{
  "trace": [
    "sync",
    "executor",
    "scheduled",
    "await:6"
  ],
  "value": 6,
  "syncError": "sync",
  "asyncError": "rejected",
  "sequential": [
    "start:a",
    "end:a",
    "start:b",
    "end:b"
  ],
  "concurrent": [
    "start:a",
    "start:b",
    "end:a",
    "end:b"
  ],
  "all": [
    "a",
    "b"
  ],
  "settled": [
    "fulfilled",
    "rejected"
  ],
  "race": "first",
  "any": "success"
}
```

### retry-failed-task.js

```text
{"outcome":{"id":"third-party-api","status":"completed","value":"available"},"attempts":3,"delays":[2,4]}
```
