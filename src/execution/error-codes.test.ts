import { assertEquals, assertRejects } from "@std/assert";
import { classifyError } from "../metrics.ts";
import { ExecutionError, Fault } from "./common.ts";
import { execute as executeInProcess } from "./process/executor.ts";
import { execute as executeInWorker } from "./worker/executor.ts";

Deno.test({
  name: "worker isolation - an uncaught async error is a WORKER_ERROR",
  async fn() {
    // Arrange
    const script = `
      export function run() {
        setTimeout(() => { throw new Error("late"); }, 0);
        return new Promise(() => {});
      }
    `;

    // Act
    const error = await assertRejects(
      () => executeInWorker({ script, fn: "run", payload: {}, timeout: 3000 }),
      ExecutionError,
    );

    // Assert
    assertEquals(error.code, "WORKER_ERROR");
    assertEquals(classifyError(error), "script_error");
  },
  sanitizeResources: false,
  sanitizeOps: false,
});

Deno.test("process isolation - a script that exits is PROCESS_CRASHED", async () => {
  // Arrange
  const script = "export function run() { Deno.exit(1); }";

  // Act
  const error = await assertRejects(
    () => executeInProcess({ script, fn: "run", payload: {} }),
    ExecutionError,
  );

  // Assert
  assertEquals(error.code, "PROCESS_CRASHED");
  assertEquals(classifyError(error), "script_error");
});

Deno.test("process isolation - a script that writes to stdout is INVALID_OUTPUT", async () => {
  // Arrange
  const script = `
    export function run() {
      Deno.stdout.writeSync(new TextEncoder().encode("not json"));
      return 1;
    }
  `;

  // Act
  const error = await assertRejects(
    () => executeInProcess({ script, fn: "run", payload: {} }),
    ExecutionError,
  );

  // Assert
  assertEquals(error.code, "INVALID_OUTPUT");
  assertEquals(classifyError(error), "script_error");
});

Deno.test("a Fault is an internal error, not an execution error", () => {
  // Arrange
  const fault = new Fault("Process error", "PROCESS_ERROR");

  // Act
  const outcome = classifyError(fault);

  // Assert
  assertEquals(outcome, "internal_error");
  assertEquals(fault instanceof ExecutionError, false);
});
