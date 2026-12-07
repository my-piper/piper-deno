# Report faults, and only faults, to Sentry with `@sentry/deno`

Unexpected failures of the service went unnoticed: they were returned to the
caller and recorded nowhere but the `internal_error` outcome. Report these
faults to Sentry, as the Piper backend already does with `captureException`.
Reporting is on only when `SENTRY_DSN` is set, like `METRICS_PORT`.

Only faults are reported. Execution errors (the script throws, times out or
runs out of memory) are the caller's: reporting them would bury real faults,
and their rate is already in the run metrics by outcome. Run logs and the
service's console output are not sent as Sentry Logs either. Because the
service runs code it is given, no event carries the script, payload, logs or
request body. The SDK's `DenoServe` and `RequestData` integrations are removed
for this reason: they attach the incoming request, body included.

A fault must be told apart from an execution error. Process isolation used to
wrap every child failure in an `ExecutionError` without a code; failing to read
the child's output is now a `Fault` (`PROCESS_ERROR`), while a crash
(`PROCESS_CRASHED`) or unparseable output (`INVALID_OUTPUT`) stays an execution
error, as a script can exit or write to stdout itself. A fault is returned as
500 `{ error, code }`, not 400, so callers do not take it for an invalid
request (my-piper/piper-deno#14). A Worker's `error`
event, usually the script's own uncaught async throw, is an execution error
(`WORKER_ERROR`) and no longer propagates to and terminates the service.

We use `@sentry/deno` rather than `@sentry/node` under Deno's Node
compatibility: it hooks Deno's own global error events and needs no Node-only
integrations. Tracing stays off (`tracesSampleRate: 0`): traces belong to
OpenTelemetry (ADR 0003), and two tracing systems would split the picture.
`src/error-reporting.ts` is the only module that imports the SDK, as
`src/metrics.ts` is for OpenTelemetry.
