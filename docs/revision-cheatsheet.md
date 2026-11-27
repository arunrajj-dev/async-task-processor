# Revision cheatsheet

- **Handle:** addTask returns immediately; completion always resolves to a completed/failed/cancelled union. Invalid configuration throws synchronously.
- **Lazy execution:** queue the function, not an already-started Promise.
- **Concurrency:** active functions never exceed the configured limit. Await overlaps I/O, not JavaScript CPU loops.
- **FIFO:** new tasks acquire slots in insertion order. Retried tasks keep their original slot.
- **Retry:** maxAttempts includes the first invocation. Default 1. Delay after failed attempt a is min(cap, initial times multiplier to power a minus one).
- **Full jitter:** floor(cappedDelay times random()). No jitter unless configured. Random sample must be in [0,1).
- **Safety:** shouldRetry classifies failures; use idempotency for repeatable side effects. IDs are local submission deduplication, not durable exactly-once execution.
- **Timeout:** total active budget across attempts and retry waits, excluding pending time. Terminal failed outcome, no retry.
- **Cancellation:** pending never starts; running/retry waiting gets an abort signal; repeated/terminal cancellation returns false.
- **Physical slot:** ignore abort and the handle can settle while the slot stays occupied. Late rejections remain observed.
- **Metadata:** timestamps in Unix milliseconds, attempts announced before execute; duration excludes queue wait. Snapshots are shallow.
- **Events:** typed, synchronous emission; returned listener promises observed but not awaited. Observer/reporting errors cannot change task outcomes.
- **Shutdown:** stop admission, drain by default. cancelPending preserves active work. Deadline cancels and rejects; it cannot force termination. First call's options win.
- **Retention:** call removeTask/clearFinished after physical completion. No automatic queue or record capacity cap.
- **Tests:** injected clocks, timers, delay, random; deferred gates control ordering. No critical wall-clock sleep assertions.
- **Infrastructure:** all state is local and lost on restart. Distributed consumers and durable delivery require a different queue.

| Promise combinator | Rule                                                     |
| ------------------ | -------------------------------------------------------- |
| all                | Input-order values, first rejection; does not cancel     |
| allSettled         | Every outcome, including failures                        |
| race               | First fulfillment or rejection; empty stays pending      |
| any                | First fulfillment; AggregateError if every input rejects |

```sh
npm ci
npm run check
node dist/examples/concurrent-api-requests.js
node dist/examples/cancellation-timeout.js
```

In an interview, explain a precise contract, identify a limitation, and point to the test that protects it. See [model answers](interview-questions.md) for longer explanations.
