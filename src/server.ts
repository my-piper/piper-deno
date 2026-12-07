import { initErrorReporting, reportFault } from "./error-reporting.ts";
import { ExecutionError, MAX_TIMEOUT_MS } from "./execution/common.ts";
import { LOAD_TIMEOUT_MS } from "./execution/load-timeout.ts";
import { execute as executeInProcess } from "./execution/process/executor.ts";
import {
  execute as executeInWorker,
  warmUp,
} from "./execution/worker/executor.ts";
import { Lifecycle, warmUpImports } from "./lifecycle.ts";
import {
  measureRun,
  recordInvalidRequest,
  startMetricsServer,
} from "./metrics.ts";
import { type RunCode, RunCodeSchema } from "./run-code.ts";

const PER_WORKER_MEMORY_MB = +(Deno.env.get("PER_WORKER_MEMORY_MB") || 128);
// Unset or empty disables the metrics listener
const METRICS_PORT = Number(Deno.env.get("METRICS_PORT") || 0);

console.log(
  `🚀 Server starting with configurable isolation (default: process, ${PER_WORKER_MEMORY_MB}M per worker)`,
);

initErrorReporting();

if (METRICS_PORT) {
  startMetricsServer(METRICS_PORT);
}

const lifecycle = new Lifecycle();

// The longest a run can take: loading, then the longest script timeout
const DRAIN_TIMEOUT_MS = LOAD_TIMEOUT_MS + MAX_TIMEOUT_MS;

const server = Deno.serve(
  {
    hostname: "0.0.0.0",
    port: +(Deno.env.get("PORT") || 3333),
  },
  async (req: Request): Promise<Response> => {
    if (req.method === "GET") {
      switch (new URL(req.url).pathname) {
        case "/livez":
          return new Response("ok");
        case "/readyz":
          return lifecycle.ready
            ? new Response("ok")
            : new Response("not ready", { status: 503 });
      }
    }
    if (req.method !== "POST") {
      return new Response("Only POST", { status: 405 });
    }
    // A draining replica takes no new runs: Piper retries them elsewhere
    if (lifecycle.draining) {
      return Response.json(
        { error: "Sandbox is shutting down", code: "SANDBOX_DRAINING" },
        { status: 503 },
      );
    }
    return await lifecycle.track(() => run(req));
  },
);

// Loads the shared imports (WARMUP_IMPORTS, e.g. the core package from the
// registry, and sharp) in every pooled Worker before the replica takes
// traffic. A failed warm-up is reported, and the replica gets ready anyway:
// a slow first load fails with SANDBOX_NOT_READY, which Piper retries.
const imports = warmUpImports(Deno.env.get("WARMUP_IMPORTS"));
const warmUpStarted = performance.now();
warmUp(imports)
  .then(() =>
    console.log(
      `🔥 Warmed up ${imports.length} imports in ${
        Math.round(performance.now() - warmUpStarted)
      }ms`,
    )
  )
  .catch((e) => {
    console.error("Warm-up failed", e);
    reportFault(e, { code: "WARMUP_FAILED" });
  })
  .finally(() => lifecycle.warmedUp());

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  Deno.addSignalListener(signal, async () => {
    if (lifecycle.draining) return;
    console.log(
      `🛑 ${signal}: draining ${lifecycle.inFlight} runs in flight`,
    );
    await lifecycle.drain(DRAIN_TIMEOUT_MS);
    await server.shutdown();
    Deno.exit(0);
  });
}

async function run(req: Request): Promise<Response> {
  {
    let parsed: RunCode;
    try {
      parsed = RunCodeSchema.parse(await req.json());
    } catch (e: any) {
      recordInvalidRequest();
      return Response.json({ error: e.message }, { status: 400 });
    }

    // Process isolation is the default; "none" selects Worker isolation
    const isolation = parsed.isolation === "none" ? "worker" : "process";
    const execute = isolation === "process"
      ? executeInProcess
      : executeInWorker;

    try {
      const { result, logs } = await measureRun(
        isolation,
        () => execute(parsed),
      );

      return Response.json({ result, logs });
    } catch (e: any) {
      // If it's an ExecutionError (user code error), return 422 with stack trace and logs
      if (e instanceof ExecutionError) {
        const { message, stack, code, logs } = e;
        return Response.json(
          {
            message,
            stack,
            code,
            logs,
          },
          { status: 422 },
        );
      }
      // Anything else is a fault of the service itself: report it and
      // return 500, so the caller does not take it for an invalid request
      const code = errorCode(e);
      reportFault(e, { isolation, code });
      return Response.json({ error: e.message, code }, { status: 500 });
    }
  }
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
