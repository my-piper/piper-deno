import { assertEquals, assertRejects } from "@std/assert";
import { ExecutionError, SANDBOX_NOT_READY } from "./common.ts";
import { execute as executeInProcess } from "./process/executor.ts";
import {
  execute as executeInWorker,
  warmUp,
  workerPoolSize,
} from "./worker/executor.ts";

// One server for the file, standing in for a cold Package Registry: it
// answers /<delay ms>/<name>.js after that delay. A pooled Worker keeps the
// import hosts it was created with, so the host stays the same throughout.
// Each test imports its own path: Deno caches a module by its URL.
const registry = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
  const delayMs = Number(new URL(req.url).pathname.split("/")[1]);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return new Response("export const value = 'loaded';", {
    headers: { "content-type": "application/javascript" },
  });
});
const registryHost = `localhost:${registry.addr.port}`;
Deno.env.set(
  "ALLOW_IMPORT_HOSTS",
  [Deno.env.get("ALLOW_IMPORT_HOSTS"), registryHost].filter(Boolean).join(","),
);

function slowModule(delayMs: number): string {
  return `http://${registryHost}/${delayMs}/${crypto.randomUUID()}.js`;
}

function importing(url: string): string {
  return `
    import { value } from "${url}";
    export function run() { return value; }
  `;
}

const isolations = [
  ["Worker", executeInWorker],
  ["Process", executeInProcess],
] as const;

for (const [isolation, execute] of isolations) {
  Deno.test(`${isolation} isolation - a slow import from the registry does not count against the timeout`, async () => {
    const runCode = {
      script: importing(slowModule(1500)),
      fn: "run",
      payload: {},
      timeout: 1000,
    };

    const { result } = await execute(runCode, { loadTimeoutMs: 10_000 });

    assertEquals(result, "loaded");
  });

  Deno.test(`${isolation} isolation - a registry import past the load limit is SANDBOX_NOT_READY`, async () => {
    const runCode = {
      script: importing(slowModule(3000)),
      fn: "run",
      payload: {},
      timeout: 60_000,
    };

    const error = await assertRejects(
      () => execute(runCode, { loadTimeoutMs: 500 }),
      ExecutionError,
    );

    assertEquals(error.code, SANDBOX_NOT_READY);
  });

  Deno.test(`${isolation} isolation - the script's top-level code counts against its timeout`, async () => {
    const runCode = {
      script: `
        await new Promise((resolve) => setTimeout(resolve, 3000));
        export function run() { return "done"; }
      `,
      fn: "run",
      payload: {},
      timeout: 500,
    };

    const error = await assertRejects(
      () => execute(runCode, { loadTimeoutMs: 10_000 }),
      ExecutionError,
    );

    assertEquals(error.code, "TIMEOUT_ERROR");
  });

  Deno.test(`${isolation} isolation - the script's own time still times out`, async () => {
    const runCode = {
      script: `export async function run() {
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }`,
      fn: "run",
      payload: {},
      timeout: 500,
    };

    const error = await assertRejects(
      () => execute(runCode, { loadTimeoutMs: 10_000 }),
      ExecutionError,
    );

    assertEquals(error.code, "TIMEOUT_ERROR");
  });
}

Deno.test("warmUp - fills the Worker pool with the imports loaded", async () => {
  await warmUp(["sharp"]);

  assertEquals(workerPoolSize(), 5);
});

Deno.test("load phase - stop the stand-in registry", async () => {
  await registry.shutdown();
});
