# Verification record

Verified locally on 28 November 2026 with Windows, Node.js v24.13.0, and the committed npm lockfile.

| Check                      | Actual result                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| Clean `npm.cmd ci`         | Passed; 101 development packages installed, 102 audited; 0 reported vulnerabilities      |
| `npm.cmd run typecheck`    | Passed strict TypeScript, exact optional properties, and unchecked indexed access checks |
| `npm.cmd run lint`         | Passed ESLint and TypeScript lint rules                                                  |
| `npm.cmd run format:check` | Passed Prettier                                                                          |
| `npm.cmd test`             | 53 passed, 0 failed, 0 skipped                                                           |
| `npm.cmd run examples`     | All 9 examples exited successfully                                                       |
| `npm.cmd run check`        | Passed combined typecheck, lint, formatting, tests, and examples                         |
| README quick start         | Executed successfully; printed `{ userId: 1, attempt: 1 }`                               |
| Interview snippets         | All 15 snippets compiled and executed individually; expected results printed             |

The tests run Node with `--unhandled-rejections=strict`. They include controlled timer callbacks, injected delays/randomness/clocks, deferred gates, concurrency limits 1/2/3/5, FIFO order, rejection isolation, cancellation/timeout races, late rejection handling, cleanup, observer failures, and shutdown deadlines. The 1,000-task scenario verified 900 successes and 100 isolated failures; it is not a benchmark.

Standalone examples use small real timers to demonstrate behavior. Critical ordering and deadline assertions use controlled scheduling and do not depend on arbitrary elapsed-time sleeps. The full captured example output is in [execution flow](execution-flow.md).

GitHub Actions is validated separately and runs the same locked install and combined checks on Linux and Windows. Check the repository Actions page for remote run results after pushing. Local verification is not a claim that a remote run has succeeded.

Known boundaries: cooperative abort cannot terminate arbitrary promises or CPU loops; queued/retained memory has no automatic cap; retention cleanup is explicit; state is lost on restart; retry safety requires application idempotency. Dependency audits and credential-pattern scans are bounded checks, not exhaustive security assessments. Personal mastery remains unchecked in learning-progress.md.
