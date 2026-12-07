# Glossary

**Run request**: A request to execute one script: the script source, the
entry function to call, the payload to pass it, and optionally a timeout and an
isolation mode.

**Script**: A JavaScript/TypeScript module supplied by the caller,
either as source text or as a URL. It must export the entry function. Scripts
using Worker isolation must be trusted to run with the service’s access.

**Entry function** (`fn`): The exported function of the script that is invoked
with the payload. Its return value becomes the result.

**Payload**: The JSON object passed as the single argument to the entry
function.

**Result**: The value returned by the entry function. Binary values in it are
returned as `data:` URIs.

**Logs**: The console output captured from a script during one run, each entry
with a timestamp and a level (`debug`, `info`, `warn`, `error`; `console.log`
is recorded as `info`).

**Loading**: The first phase of a run, the service's own work: starting its
Worker or process and importing the script's trusted imports, those that
come from the service's infrastructure (import-map names such as `sharp`, and
modules on the hosts in `ALLOW_IMPORT_HOSTS`, such as the Package Registry).
It has its own limit, the load limit (`LOAD_TIMEOUT_MS`, 30 s). The script's
timeout starts once loading is done, and counts everything else: the
script's own module with its top-level code, and its imports from public
hosts, `npm:` and `jsr:`.

**Sandbox not ready**: A run whose loading took longer than the load limit,
returned as an execution error with the code `SANDBOX_NOT_READY`. It is the
service's slowness, not the script's: Piper retries it without counting an
attempt.

**Warm-up**: What a replica does before it reports ready: it fills the Worker
pool and imports the modules in `WARMUP_IMPORTS` in each Worker, so its first
runs do not load them cold.

**Draining**: A replica that got SIGTERM: not ready, refusing new runs with
503 (`SANDBOX_DRAINING`), and exiting once its runs in flight finish.

**Execution error**: A run that fails after the script started: the script
throws, or the run is cut off by its timeout or memory limit, or its loading
by the load limit. As opposed to an
invalid run request. Returned together with the logs captured so far.

**Fault**: An unexpected failure of the service itself, not caused by the
script or the run request: for example, the child process cannot be spawned or
its output cannot be read. As opposed to an execution error and an invalid run
request. Faults are returned as 500 and reported to Sentry; execution errors
(422) never are.

**Isolation mode**: How strongly one run is separated from other runs and from
the service. There are two: worker isolation and process isolation.

**Worker isolation**: The script runs in a Web Worker inside the service
process. Workers are usually reused across runs and share the service's memory.
Selected in the API by `isolation: "none"`.
_Avoid_: "no isolation" (the script is still isolated, only more weakly).

**Process isolation**: The script runs in its own short-lived operating system
process with its own memory limit, killed if it exceeds its timeout.
The default. Selected in the API by `isolation: "process"`.
