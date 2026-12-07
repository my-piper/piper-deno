import { assertEquals } from "@std/assert";

// Starts its own server, as it stops it
const PORT = 3400 + Math.floor(Math.random() * 500);
const BASE_URL = `http://127.0.0.1:${PORT}`;

function startServer(): Deno.ChildProcess {
  return new Deno.Command("deno", {
    args: ["task", "start"],
    env: { PORT: String(PORT), METRICS_PORT: "", WARMUP_IMPORTS: "sharp" },
    stdout: "null",
    stderr: "null",
  }).spawn();
}

async function waitUntilReady(): Promise<void> {
  for (let i = 0; i < 300; i++) {
    try {
      const response = await fetch(`${BASE_URL}/readyz`);
      await response.body?.cancel();
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Server did not get ready");
}

function post(script: string): Promise<Response> {
  return fetch(BASE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      script,
      fn: "run",
      payload: {},
      isolation: "none",
    }),
  });
}

Deno.test({
  name: "server - SIGTERM drains the runs in flight, then exits",
  async fn() {
    const server = startServer();
    await waitUntilReady();
    const running = post(`export async function run() {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return "finished";
    }`);
    await new Promise((resolve) => setTimeout(resolve, 300));

    server.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 100));
    const readyz = await fetch(`${BASE_URL}/readyz`);
    await readyz.body?.cancel();
    const refused = await post(`export function run() { return 1; }`);
    const refusedBody = await refused.json();
    const response = await running;
    const body = await response.json();
    const status = await server.status;

    assertEquals(readyz.status, 503);
    assertEquals(refused.status, 503);
    assertEquals(refusedBody.code, "SANDBOX_DRAINING");
    assertEquals(response.status, 200);
    assertEquals(body.result, "finished");
    assertEquals(status.code, 0);
  },
});
