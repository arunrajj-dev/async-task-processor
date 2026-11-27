# Architecture

## Responsibilities and boundaries

A producer submits a lazy execute function and receives a handle. TaskProcessor owns admission, lifecycle, active slots, abort controllers, retry loops, records, and shutdown. TaskQueue is an insertion-ordered Map of eligible pending records; removing a cancelled entry does not leave queue tombstones. A consumer is an invocation of execute, not a worker thread. A microtask pump fills available slots, and a settling run releases its slot and requests another pump.

```mermaid
flowchart LR
  Producer -->|addTask| Records[Record map and handle]
  Records --> Pending[FIFO pending Map]
  Pending --> Pump[Microtask scheduling pump]
  Pump -->|active below limit| Execute[Execute async function]
  Execute --> Retry[Bounded retry and abort-aware delay]
  Retry --> Execute
  Execute --> Outcome[First terminal outcome]
  Outcome --> Events[Typed observers]
  Outcome --> Handle[Resolved completion Promise]
  Execute -->|physical settlement| Release[Release slot]
  Release --> Pump
```

Scheduling is intentionally part of TaskProcessor. A standalone scheduler would need callbacks into the same lifecycle and counters and would obscure their invariants. Retry policy, delay, timer adapter, event delivery, and queue storage are cohesive separate modules.

## Invariants and FIFO scheduling

At most concurrency slots are occupied. A task holds one slot from initial admission through retry waits until its execute/delay has physically settled. It never runs two attempts simultaneously. FIFO applies to tasks acquiring their first slot: retry attempts stay in their already occupied slot. Cancellation removes pending work. Tasks added by observers go behind existing pending work.

Promise.all observes already-created promises; it does not limit when work starts. Here the processor invokes a lazy function only after acquiring capacity. JavaScript callbacks run on a single thread; awaiting I/O allows progress on other jobs. CPU loops still block the thread and delay timers. [Node's event-loop guide](https://nodejs.org/en/learn/asynchronous-work/event-loop-timers-and-nexttick) and [blocking guidance](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop) explain those runtime constraints.

## Lifecycle and attempts

```mermaid
stateDiagram-v2
  [*] --> pending: accepted
  pending --> running: slot acquired
  pending --> cancelled: cancel or external abort
  running --> running: retry after backoff
  running --> completed: fulfillment
  running --> failed: final failure or timeout
  running --> cancelled: cancel or shutdown deadline
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

There is no extra retrying state; retries remain running and emit an event. A terminal transition is guarded centrally and cannot be replaced by late results. Attempts are announced immediately before invocation; a started observer may cancel before invocation. Metadata snapshots freeze the outer object, not user result graphs.

## Retry policy

maxAttempts counts the initial call. After failed attempt a, delay is capped exponential backoff: min(maxDelayMs, initialDelayMs multiplied by backoffMultiplier to the power a minus one). Optional full jitter chooses an integer floor(cappedDelay multiplied by random()). The default is one attempt. A synchronous shouldRetry predicate determines whether an ordinary rejection is eligible. Predicate/delay failures settle the task as failed. Delays are abort-aware; tests inject a delay function and randomness.

Retaining a slot during backoff reduces throughput while upstream services are unhealthy, but avoids overlapping attempts and a second delayed-job scheduler. A delayed queue could recover that capacity at the cost of more fairness, shutdown, and cancellation states. Retried side effects must be safe to repeat. See [BullMQ's idempotent-job guidance](https://docs.bullmq.io/patterns/idempotent-jobs) for the general requirement; BullMQ is not a dependency here.

## Logical outcome versus physical execution

A timeout covers the whole active lifecycle, excluding queue wait and including retry delays. The timer settles a failed outcome and aborts the task's controller. A cancellation settles cancelled and aborts the same controller. Internal timeouts are terminal and not retried. Both clean timer/external-signal subscriptions. The async run remains attached to the execute Promise, observing even a late rejection.

If execute ignores abort, the record may be terminal while activeCount is still positive. Its slot and record cannot be removed until the function settles. This avoids admitting additional functions beyond the configured physical limit. A never-settling function can block a slot and physical shutdown indefinitely without a deadline. Isolation in a worker thread/process would be a different design if forceful termination were necessary.

## Events and failure isolation

Completion always resolves with an outcome union, allowing a batch to retain successes alongside failures. Configuration errors throw before enqueue. Serialized errors retain name and message only; even pathological thrown values are serialized defensively. Messages can still contain sensitive information and need care at application boundaries.

Typed observers receive snapshots. Listener registration sets are copied during emission. Synchronous throws and returned rejected promises go to onListenerError; errors from that reporter are swallowed. Async observers are observed but not awaited and may outlive shutdown. Queued events occur before addTask returns; use the event ID to cancel rather than a handle that has not yet been assigned. Observers should not block the event loop or assume they form a transactional workflow.

## Graceful shutdown

shutdown closes admission immediately. By default pending work drains, active tasks and retries continue, and shutdown resolves only at physical idleness. cancelPending removes queued tasks without aborting active work. First-call options win, and repeated calls return the same Promise.

A deadline cancels nonterminal tasks, aborts their signals, clears subscriptions and its timer, and rejects shutdown. It does not guarantee that ignored I/O, promises, remote side effects, or CPU work has ended. Record cleanup remains explicit. The application owns process signal handlers and termination policy; the library does not exit the process. Tests use controlled promises and timer callbacks to exercise these states without wall-clock races.

## Memory retention

Records include execute closures, results, metadata, and retry callbacks while retained. Call removeTask or clearFinished to release processor references to terminal records after physical completion. IDs can then be reused; generation tokens stop old handles cancelling a new record. Handles retain their completion promises and access to the processor. Application-held outcomes/results can retain their own object graphs after cleanup.

The pending queue and record map have no automatic capacity cap; bounded concurrency alone does not bound memory. For thousands of tasks, submit in bounded batches, await capacity at an application boundary, and clear eligible records. Admission limits and automatic retention are future extensions. Do not retain raw request bodies or credentials unless necessary.

## When to move beyond this library

All state disappears if this process exits. Multiple processes cannot share IDs or capacity. There are no acknowledgements, recovery leases, persistence, or delivery guarantees. Concurrency limits protect simultaneously active operations, not requests per second. The thousand-task test is a correctness scenario, not a throughput benchmark.

Redis with BullMQ becomes appropriate when Node jobs need shared scheduling, delayed retries, or distributed workers with persisted queue state. RabbitMQ is an option when broker routing and acknowledgement-based consumers are required. SQS is an option for a managed decoupled queue. These introduce operational cost and different failure semantics; infrastructure alone does not provide exactly-once side effects. For example [SQS standard queues document at-least-once delivery](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/standard-queues-at-least-once-delivery.html), so consumers must account for duplicates. These are design alternatives, not integrations included in this repository.
