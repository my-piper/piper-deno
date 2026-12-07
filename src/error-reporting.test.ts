import { assert, assertEquals } from "@std/assert";

// Runs the real server with the real SDK against a fake Sentry ingest. An
// empty PATH makes spawning the child `deno` fail, which is a fault; a script
// that throws is an execution error and must not be reported.

const MARKER = "caller-content-marker";
const SERVER_PORT = 3399;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;

type Ingest = { events: string[]; server: Deno.HttpServer<Deno.NetAddr> };

function startIngest(): Ingest {
  const events: string[] = [];
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (req) => {
      const body = await req.text();
      // An envelope is newline-delimited JSON: one header, then item pairs
      if (body.split("\n").some((line) => line.includes('"type":"event"'))) {
        events.push(body);
      }
      return new Response("{}");
    },
  );
  return { events, server };
}

function startServer(dsn: string): Deno.ChildProcess {
  return new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-net",
      "--allow-read",
      "--allow-env",
      "--allow-ffi",
      "--allow-sys",
      "--allow-run",
      "--allow-import",
      "--unstable-worker-options",
      "--no-lock",
      new URL("./server.ts", import.meta.url).pathname,
    ],
    env: { PATH: "", PORT: String(SERVER_PORT), SENTRY_DSN: dsn },
    stdout: "null",
    stderr: "null",
  }).spawn();
}

async function waitUntilUp(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(SERVER_URL);
      await response.body?.cancel();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("server did not start");
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function run(isolation: "none" | "process", script: string) {
  const response = await fetch(SERVER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      script,
      fn: "run",
      payload: { secret: MARKER },
      isolation,
    }),
  });
  return { status: response.status, body: await response.json() };
}

Deno.test({
  name: "error reporting - reports a fault once, without caller content",
  async fn() {
    // Arrange
    const ingest = startIngest();
    const dsn = `http://public@127.0.0.1:${ingest.server.addr.port}/1`;
    const server = startServer(dsn);
    try {
      await waitUntilUp();

      // Act
      const scriptError = await run(
        "none",
        `export function run() { throw new Error("${MARKER}"); }`,
      );
      const fault = await run(
        "process",
        `export function run() { return "${MARKER}"; }`,
      );
      await waitFor(() => ingest.events.length > 0);
      // Leave time for a second, unwanted event to arrive
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Assert
      assertEquals(scriptError.status, 422);
      assertEquals(fault.status, 500);
      // Spawning fails before the child runs: Deno's own error passes
      // through with its code
      assertEquals(fault.body.code, "ENOENT");
      assert(typeof fault.body.error === "string" && fault.body.error);
      assertEquals(ingest.events.length, 1);
      const [event] = ingest.events;
      assert(event.includes('"isolation":"process"'));
      assert(!event.includes(MARKER), "event must not carry caller content");
    } finally {
      server.kill();
      await server.status;
      await ingest.server.shutdown();
    }
  },
});
