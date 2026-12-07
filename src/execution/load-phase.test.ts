import { assertEquals, assertRejects } from "@std/assert";
import { ExecutionError, SANDBOX_NOT_READY } from "./common.ts";
import { execute as executeInProcess } from "./process/executor.ts";
import {
  execute as executeInWorker,
  warmUp,
  workerPoolSize,
} from "./worker/executor.ts";

// Top-level code runs while the module loads, standing in for slow imports
function slowLoading(loadMs: number): string {
  return `
    await new Promise((resolve) => setTimeout(resolve, ${loadMs}));
    export function run() { return "done"; }
  `;
}

const isolations = [
  ["Worker", executeInWorker],
  ["Process", executeInProcess],
] as const;

for (const [isolation, execute] of isolations) {
  Deno.test(`${isolation} isolation - loading does not count against the script's timeout`, async () => {
    const runCode = {
      script: slowLoading(1500),
      fn: "run",
      payload: {},
      timeout: 1000,
    };

    const { result } = await execute(runCode, { loadTimeoutMs: 10_000 });

    assertEquals(result, "done");
  });

  Deno.test(`${isolation} isolation - loading past its limit is SANDBOX_NOT_READY`, async () => {
    const runCode = {
      script: slowLoading(5000),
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
