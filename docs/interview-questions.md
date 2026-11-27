# Interview questions and model answers

These 15 answers describe the implementation in this repository. Rehearse the concise answer first, then explain the mechanics and limitation. Snippets import the built library and are executable independently: save one as `examples/interview-practice.ts`, add `import { TaskProcessor, delay } from "../src/index.js";`, run `npm run build`, then `node dist/examples/interview-practice.js`. Imports not used by a particular snippet may be omitted. Remove the temporary practice file afterward. Expected output is in each comment.

## 1. What is the JavaScript event loop?

**30-second answer:** The event loop coordinates callbacks for asynchronous work on Node?s JavaScript thread. Await yields an async function so other work can progress; it does not make a CPU loop non-blocking.

**Technical explanation:** TaskProcessor schedules its pump with queueMicrotask so addTask can return a handle before execute begins. Promise reactions and await continuations are microtask work. Timers and I/O callbacks are scheduled by the runtime; a timeout threshold is not a guaranteed deadline. A long synchronous callback delays the pump, timers, abort handling, and other jobs. The processor bounds outstanding async task functions but does not create threads. Even an async function blocks while executing synchronous code before its first await. Unbounded recursively scheduled microtasks can starve other loop work; keep jobs and observers short and isolate CPU work when required.

```typescript
const trace = ['sync'];
queueMicrotask(() => trace.push('microtask'));
trace.push('after');
await Promise.resolve();
console.log(trace.join(',')); // sync,after,microtask
```

**Use case:** Keep an API server responsive while waiting for independent upstream responses.

**Trade-offs:** More concurrent I/O can improve utilization, but CPU work needs a different execution strategy.

**Follow-up questions:** Why can a timeout fire late? What happens if an observer blocks?

## 2. What is the difference between concurrency and parallelism?

**30-second answer:** Concurrency means multiple operations can be in progress. Parallelism means work executes at the same instant on separate execution resources. This library provides I/O concurrency on one JavaScript thread.

**Technical explanation:** With concurrency 3, three execute functions may be awaiting I/O while their short JavaScript continuations run one at a time. The runtime or remote services may work in parallel, but this library itself does not create worker threads. Sequential await starts each operation only after the previous one settles. Starting a bounded number of independent operations overlaps waiting without an unbounded burst. A CPU-intensive loop still blocks all callbacks. Retry delays also reserve capacity in this implementation, so activeCount measures occupied task lifecycles rather than only network sockets.

```typescript
const p = new TaskProcessor({ concurrency: 2 });
const tasks = [1, 2].map((n) =>
  p.addTask({
    execute: async () => {
      await Promise.resolve();
      return n;
    },
  }),
);
console.log((await Promise.all(tasks.map((t) => t.completion))).length);
await p.shutdown(); // 2
```

**Use case:** Overlap independent lookups while respecting a downstream connection limit.

**Trade-offs:** Concurrency can increase memory and load; CPU parallelism adds coordination and isolation costs.

**Follow-up questions:** When would you use workers? Is concurrency 3 also three requests per second?

## 3. How does Promise scheduling work?

**30-second answer:** A new Promise executor runs immediately. then callbacks and await continuations run later as microtasks. Calling an async function starts it immediately until it returns or yields.

**Technical explanation:** The processor stores execute functions instead of creating all task promises up front. Its microtask pump invokes them only when slots are available. This distinction is essential: wrapping an already-started fetch promise does not retroactively limit its start time. A synchronous throw inside execute is caught by the same try/await boundary as a rejected return promise. Returning values from then chains them; throwing rejects the returned promise. An async function always exposes its eventual result as a promise, even when the thrown error occurs before the first await.

```typescript
const trace: string[] = [];
const value = new Promise<number>((resolve) => {
  trace.push('executor');
  resolve(1);
}).then((n) => {
  trace.push('then');
  return n;
});
trace.push('after');
await value;
console.log(trace.join(',')); // executor,after,then
```

**Use case:** Build a lazy job queue rather than eagerly launching every operation.

**Trade-offs:** Microtasks give consistent deferred continuation but can postpone I/O when used recursively.

**Follow-up questions:** Does Promise.all start functions? Can async code throw before the first await?

## 4. What happens when Promise.all() encounters a rejection?

**30-second answer:** Its aggregate promise rejects when an input rejection is processed. Other operations continue unless separately cancelled. It does not discard their actual work or impose a concurrency limit.

**Technical explanation:** Promise.all returns input-order values when every input fulfills. Its internal handlers observe each supplied promise, but unrelated detached asynchronous work still needs its own handlers. For independent successes that must be retained, allSettled collects every result. In this library handle.completion always fulfills with an outcome union, so Promise.all over handles collects failed outcomes rather than rejecting for job failures. Submission itself can still throw synchronously for invalid options or duplicate IDs, and shutdown can reject at a deadline. Those errors need a different boundary than the job outcome union.

```typescript
try {
  await Promise.all([Promise.resolve('ok'), Promise.reject(Error('bad'))]);
} catch (error) {
  console.log((error as Error).message);
} // bad
console.log(
  (await Promise.allSettled([Promise.resolve(1), Promise.reject(Error('x'))]))
    .map((x) => x.status)
    .join(','),
); // fulfilled,rejected
```

**Use case:** Choose between fail-fast required dependencies and a partial batch summary.

**Trade-offs:** Fail-fast notification saves waiting by the caller, but does not cancel running side effects.

**Follow-up questions:** What does any do? What happens for empty race?

## 5. How would you limit concurrent API calls?

**30-second answer:** Queue lazy functions and invoke only while active slots are below a validated limit. Release each slot in finally, then admit the oldest eligible pending task.

**Technical explanation:** TaskQueue keeps insertion order in a Map. A single microtask pump checks activeCount against concurrency and marks the record running before invoking execute. JavaScript run-to-completion makes these counter changes atomic with respect to other callbacks on this thread. The async run owns that slot through retries and default abort-aware delay. Cancellation or timeout may settle the handle, but the run does not release capacity until the actual function settles. Otherwise an abort-ignoring function plus newly admitted work could exceed the advertised limit. Tests use deferred gates to measure peak invoked work at limits 1, 2, 3, and 5.

```typescript
const p = new TaskProcessor({ concurrency: 2 });
const handles = [1, 2, 3].map((n) => p.addTask({ execute: async () => n * 2 }));
console.log(
  (await Promise.all(handles.map((h) => h.completion)))
    .map((x) => x.status)
    .join(','),
);
await p.shutdown(); // completed,completed,completed
```

**Use case:** Protect an upstream service or a limited local resource pool.

**Trade-offs:** A concurrency bound does not implement requests-per-second rate limiting or bound queue memory.

**Follow-up questions:** How does FIFO interact with retries? What if a cancelled function ignores abort?

## 6. How would you implement exponential backoff?

**30-second answer:** After failed attempt a, wait min(cap, initialDelay multiplied by multiplier to power a minus one). Bound total attempts and classify whether the failure is retryable.

**Technical explanation:** maxAttempts includes the first invocation and defaults to one. The policy validates nonnegative finite timer delays and a finite multiplier at least one. retryDelay caps the exponential value before applying optional jitter; zero initial delay stays zero even if a huge exponent would overflow. The loop awaits each attempt and delay, preventing overlapping retries. A failed synchronous shouldRetry predicate or delay hook becomes final failure instead of escaping the scheduler. Default delay supports abort; tests inject immediate waits and record the exact requested milliseconds. A processor-enforced total-budget timeout ends the lifecycle rather than resetting its budget for another attempt.

```typescript
const waits: number[] = [];
const p = new TaskProcessor({
  runtime: {
    delay: async (ms) => {
      waits.push(ms);
    },
  },
});
await p.addTask({
  retry: { maxAttempts: 3, initialDelayMs: 10 },
  execute: async ({ attempt }) => {
    if (attempt < 3) throw Error('temporary');
    return 'ok';
  },
}).completion;
console.log(waits.join(','));
await p.shutdown(); // 10,20
```

**Use case:** Give a temporarily unavailable dependency time to recover.

**Trade-offs:** Waiting reserves a task slot here, simplifying invariants while reducing utilization during failures.

**Follow-up questions:** Why cap delays? What does maxAttempts count?

## 7. What is the purpose of jitter?

**30-second answer:** Jitter randomizes retry timing so many failing clients do not all retry at the same instant. This library optionally uses full jitter between zero and the capped exponential delay.

**Technical explanation:** Without jitter, clients with the same initial delay and multiplier can synchronize after an outage. Full jitter computes floor(cappedDelay times random()), using a sample in [0,1). Tests inject a fixed random value so they can assert the exact requested delay. A sample of zero permits an immediate retry; that is part of full-jitter behavior. Jitter is not a rate limiter, admission controller, or guarantee against overload. It is one tool alongside bounded attempts, concurrency, error classification, and upstream guidance. Jitter defaults off so educational traces and basic examples remain easy to predict.

```typescript
const waits: number[] = [];
const p = new TaskProcessor({
  runtime: {
    random: () => 0.5,
    delay: async (ms) => {
      waits.push(ms);
    },
  },
});
await p.addTask({
  retry: { maxAttempts: 2, initialDelayMs: 100, jitter: true },
  execute: async () => {
    throw Error('temporary');
  },
}).completion;
console.log(waits[0]);
await p.shutdown(); // 50
```

**Use case:** Spread recovery traffic across clients after a transient shared outage.

**Trade-offs:** Random delays reduce synchronization but make real execution timing less reproducible.

**Follow-up questions:** How do you test randomness? How does full jitter differ from adding a fixed random offset?

## 8. How do timeouts work with Promises?

**30-second answer:** A timer can settle a separate logical outcome and signal abort. It cannot forcibly stop an arbitrary promise or synchronous function. The underlying work needs to cooperate.

**Technical explanation:** This implementation starts one timeout when the task first acquires a slot. It covers every attempt and retry delay, excluding pending queue time. Expiry settles a failed TaskTimeoutError and aborts the controller. The timer is cleared on any terminal outcome. The run still observes the original execute promise, so late rejections are handled and late values cannot overwrite the terminal status. Its slot remains occupied until physical settlement; this preserves the concurrency invariant. A blocked event loop can delay the timer. A never-settling promise can keep a slot indefinitely even after timeout; use isolation for stronger termination guarantees.

```typescript
const p = new TaskProcessor();
const h = p.addTask({
  timeoutMs: 1,
  execute: async ({ signal }) => {
    await delay(10000, signal);
  },
});
const outcome = await h.completion;
console.log(outcome.status);
await p.shutdown(); // failed
```

**Use case:** Bound how long an application waits for a cooperative upstream operation.

**Trade-offs:** Logical deadlines provide response control, but are weaker than isolated process termination.

**Follow-up questions:** Does Promise.race cancel a loser? Does retry reset this timeout?

## 9. What does AbortController actually cancel?

**30-second answer:** It marks its signal aborted and notifies listeners. APIs that honor the signal can stop their work; an arbitrary promise or remote side effect is not cancelled automatically.

**Technical explanation:** Every task receives a processor-owned controller signal. An optional external signal is bridged into task cancellation; already-aborted input signals prevent execution. addAbortListener is used for that bridge, and its disposable is released at terminal settlement. Manual cancellation is idempotent and settles the handle as cancelled before ignored work necessarily ends. Default retry waits and delay support the signal, so cancellation can stop them without another attempt. User functions must pass the signal to their I/O or check it themselves. Successful/failed terminal tasks cannot be changed by later cancellation. The task result, abort signal, and physical slot have related but different lifetimes.

```typescript
const p = new TaskProcessor();
const controller = new AbortController();
let announce!: () => void;
const started = new Promise<void>((resolve) => {
  announce = resolve;
});
const h = p.addTask({
  signal: controller.signal,
  execute: async ({ signal }) => {
    announce();
    await delay(10000, signal);
  },
});
await started;
controller.abort();
console.log((await h.completion).status);
await p.shutdown(); // cancelled
```

**Use case:** Stop work after a request is abandoned or an application shuts down.

**Trade-offs:** Cooperation preserves control without isolation, but cannot guarantee termination or rollback.

**Follow-up questions:** What if abort happens during retry delay? What if a completed task is cancelled?

## 10. How do you prevent unhandled Promise rejections?

**30-second answer:** Observe every promise whose work you start. Convert job failures into explicit outcomes, attach handlers to returned observer promises, and await or catch shutdown rejection.

**Technical explanation:** The async run wraps execute and retry waits in try/catch/finally. Completion promises resolve unions rather than rejecting for task failure. The event dispatcher catches synchronous listener errors and attaches rejection handlers to returned promises; failures in the reporting callback are also observed. None of this can observe a detached promise created inside user code and neither returned nor handled. A timeout does not detach the execute promise, so its later rejection remains observed. Tests run Node with strict unhandled-rejection handling. Configuration errors are synchronous and shutdown deadlines reject their own promise, so callers still need ordinary error boundaries.

```typescript
const errors: unknown[] = [];
const p = new TaskProcessor({
  onListenerError: (error) => {
    errors.push(error);
  },
});
p.on('task:completed', async () => {
  throw Error('observer');
});
await p.addTask({ execute: async () => 1 }).completion;
await new Promise<void>((resolve) => setImmediate(resolve));
console.log(errors.length);
await p.shutdown(); // 1
```

**Use case:** Keep a batch worker healthy while individual jobs and monitoring callbacks fail.

**Trade-offs:** Outcome unions require explicit status inspection instead of try/catch for ordinary job failure.

**Follow-up questions:** Can the processor handle a detached promise inside execute? Who observes shutdown?

## 11. How would you make retrying API calls safe?

**30-second answer:** Classify transient failures and ensure repeated attempts do not duplicate side effects. Use an upstream idempotency key or durable deduplication when a request may have succeeded before its response was lost.

**Technical explanation:** A timeout or connection error does not prove that the remote side effect failed. Retrying a charge, email, or order creation can duplicate it. The same stable idempotency key must identify the logical operation across retries and restarts; our local task ID does not provide that guarantee. shouldRetry is a synchronous application policy, not a universal error classifier. Prefer retrying transient failures, with bounded attempts, backoff, and optional jitter. Validation or permission errors usually need caller intervention. The following local Map illustrates an idempotent operation but disappears on restart, so it is an educational simulation rather than durable payment safety.

```typescript
const stored = new Map<string, string>();
let writes = 0;
const p = new TaskProcessor({ runtime: { delay: async () => {} } });
await p.addTask({
  retry: { maxAttempts: 2 },
  execute: async ({ attempt }) => {
    if (stored.has('operation')) return stored.get('operation');
    stored.set('operation', 'done');
    writes++;
    if (attempt === 1) throw Error('response lost');
    return 'done';
  },
}).completion;
console.log(writes);
await p.shutdown(); // 1
```

**Use case:** Retry an upstream write when a response was lost without duplicating the logical operation.

**Trade-offs:** Durable deduplication needs storage and a clear key lifetime; bounded local retries cannot replace it.

**Follow-up questions:** Why is a task UUID insufficient? What if the first attempt succeeded remotely?

## 12. How would you process thousands of background tasks?

**30-second answer:** Limit active work, bound admission and retention, and use durable infrastructure when work must survive restarts or span processes. Concurrency alone does not bound queued memory.

**Technical explanation:** The library can schedule many small tasks, and its thousand-task regression checks isolation and counter correctness. That is not a throughput claim. A real producer should avoid eagerly retaining an unbounded batch. Submit a bounded chunk, observe outcomes, wait for physical idleness where needed, and clear eligible records. Note that a timed-out handle can settle while its slot still runs, so completion alone is insufficient for memory-safe physical cleanup. Larger systems need admission backpressure, durable job descriptions instead of captured closures, visibility into queue age, and a restart/recovery strategy. CPU-heavy tasks require execution isolation rather than merely increasing concurrency.

```typescript
const p = new TaskProcessor({ concurrency: 3 });
for (let batch = 0; batch < 3; batch++) {
  const tasks = Array.from({ length: 4 }, () =>
    p.addTask({ execute: async () => 1 }),
  );
  await Promise.all(tasks.map((t) => t.completion));
  await p.onIdle();
  p.clearFinished();
}
console.log(p.retainedCount);
await p.shutdown(); // 0
```

**Use case:** Process an import in bounded batches without retaining every completed payload.

**Trade-offs:** Batching is simple but can leave capacity unused at chunk boundaries; a streaming admission API is a future extension.

**Follow-up questions:** How would you implement backpressure? What metrics would reveal queue starvation?

## 13. How would you implement graceful shutdown?

**30-second answer:** Stop admission, decide whether to drain or cancel pending jobs, wait for physical active work, and enforce an optional deadline. Report deadline failure honestly rather than claiming all work terminated.

**Technical explanation:** The first shutdown call closes admission and caches its completion promise; later calls return the same promise and cannot change options. Default behavior drains accepted tasks including retries. cancelPending prevents queued functions from starting without aborting active work. A deadline cancels nonterminal tasks, signals abort, clears deadline/event subscriptions, and rejects with ShutdownTimeoutError. Abort-ignoring functions can still run. Successful resolution means no queued or physically active jobs remain, but async observer callbacks are not part of that barrier. The library leaves SIGTERM/SIGINT handlers and process exit policy to the application. Await shutdown or attach a catch because deadline errors are promise rejections.

```typescript
const p = new TaskProcessor();
await p.addTask({ execute: async () => 1 }).completion;
await p.shutdown({ cancelPending: true, deadlineMs: 100 });
try {
  p.addTask({ execute: async () => 2 });
} catch (error) {
  console.log((error as Error).name);
} // ProcessorClosedError
```

**Use case:** Give a service a bounded drain period during deployment.

**Trade-offs:** A deadline improves lifecycle control but cannot force arbitrary local or remote work to stop.

**Follow-up questions:** Do ignored aborts prevent resolution? Does shutdown clear result records?

## 14. When should you use Redis-backed queues?

**30-second answer:** Use shared queue infrastructure when jobs need persistence across application restarts, coordination across workers, or durable scheduling. This in-memory library deliberately provides none of those guarantees.

**Technical explanation:** BullMQ with Redis can provide shared job management and retry scheduling across workers, while RabbitMQ or SQS may fit different routing and operational requirements. Durable job systems generally need serializable job descriptions, acknowledgement/recovery semantics, idempotent consumers, and operational monitoring. Merely storing a promise or function closure is not durable. This library?s explicit task lifecycle helps explain those responsibilities but does not implement them. The example below only shows a local batch and cleanup; moving it to a broker would require replacing captured functions with named handlers and payloads and defining how duplicate delivery is handled.

```typescript
const p = new TaskProcessor();
const h = p.addTask({
  id: 'local-only',
  execute: async () => ({ kind: 'simulation' }),
});
await h.completion;
await p.shutdown();
console.log(p.clearFinished()); // 1 (local cleanup, no persistence)
```

**Use case:** Run background jobs across multiple service instances with restart recovery.

**Trade-offs:** A broker adds infrastructure and failure modes; it does not automatically make side effects exactly once.

**Follow-up questions:** What would you serialize? How would you recover a worker that dies after performing a side effect?

## 15. What are the limitations of an in-memory job queue?

**30-second answer:** It loses queued and retained state on process exit, has no cross-process coordination, and needs explicit memory limits and cleanup. It cannot guarantee durable delivery or force arbitrary work to stop.

**Technical explanation:** This queue stores closures and results in Maps. A second processor has independent IDs and records, so duplicate checks are local and end when records are removed. Pending work and retained outcomes have no automatic cap; application batching and clearFinished are necessary. Cancellation and timeouts are cooperative, timers depend on event-loop availability, and retries can duplicate external effects without idempotency. Metadata snapshots are shallow and application-held results may retain memory after processor cleanup. These limits are acceptable for a focused local tool or controlled library workload but are material for user-facing durable background processing.

```typescript
const first = new TaskProcessor();
await first.addTask({ id: 'only-here', execute: async () => 1 }).completion;
const second = new TaskProcessor();
console.log(second.getTask('only-here'));
await Promise.all([first.shutdown(), second.shutdown()]); // undefined
```

**Use case:** Choose intentionally between a local batch helper and a durable production work system.

**Trade-offs:** Simplicity avoids infrastructure but shifts reliability, admission, and lifecycle responsibility to the caller.

**Follow-up questions:** What happens on restart? Can two processor instances share a global concurrency limit?

## Primary references

- [Node event loop](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick)
- [Node AbortSignal](https://nodejs.org/docs/latest-v24.x/api/globals.html#class-abortsignal)
- [Node addAbortListener](https://nodejs.org/docs/latest-v24.x/api/events.html#eventsaddabortlistenersignal-listener)
- [BullMQ idempotent jobs](https://docs.bullmq.io/patterns/idempotent-jobs)
- [SQS standard queue delivery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html)

The runtime references support the scheduling and cancellation explanations above. Broker references describe alternatives; no broker is installed or required by this project.
