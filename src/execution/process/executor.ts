import {
  DEFAULT_TIMEOUT_MS,
  ExecutionError,
  Fault,
  LOADED_LINE,
  type LogLevel,
  MAX_TIMEOUT_MS,
  runTimer,
  sandboxNotReady,
} from "../common.ts";
import { LOAD_TIMEOUT_MS } from "../load-timeout.ts";
import { RunCode } from "../../run-code.ts";
import { importHosts, trustedImports } from "../imports.ts";
import { childCommand } from "./command.ts";

const PER_WORKER_MEMORY_MB = Number(Deno.env.get("PER_WORKER_MEMORY_MB")) ||
  128; // Memory limit per worker in MB

export function execute(
  runCode: RunCode,
  {
    loadTimeoutMs = LOAD_TIMEOUT_MS,
    preload = trustedImports(runCode.script),
  }: { loadTimeoutMs?: number; preload?: string[] } = {},
): Promise<{
  result: unknown;
  logs: Array<{ ts: number; level: LogLevel; message: string }>;
}> {
  const requestedTimeout = runCode.timeout ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.min(requestedTimeout, MAX_TIMEOUT_MS);

  return new Promise((resolve, reject) => {
    // Spawn a separate Deno process with memory limit
    const process = new Deno.Command("deno", {
      ...childCommand({
        parentEnv: Deno.env.toObject(),
        importHosts: importHosts(),
        memoryMb: PER_WORKER_MEMORY_MB,
        child: new URL("./child.ts", import.meta.url).href,
      }),
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();

    let isResolved = false;

    // Starting the process and loading the script have their own limit;
    // the script's timeout starts once the child reports it loaded
    const timer = runTimer({
      loadMs: loadTimeoutMs,
      runMs: timeoutMs,
      onLoadTimeout: () => {
        if (!isResolved) {
          isResolved = true;
          process.kill("SIGKILL");
          reject(sandboxNotReady(loadTimeoutMs));
        }
      },
      onRunTimeout: () => {
        if (!isResolved) {
          isResolved = true;
          process.kill("SIGKILL");
          reject(
            new ExecutionError({
              message: "Execution timeout",
              code: "TIMEOUT_ERROR",
            }),
          );
        }
      },
    });

    // Write input to process stdin
    const writer = process.stdin.getWriter();
    writer.write(
      new TextEncoder().encode(JSON.stringify({ ...runCode, preload })),
    );
    writer.close();

    // Read output
    (async () => {
      try {
        const [output, errorOutput, { success }] = await Promise.all([
          readOutput(process.stdout, () => timer.loaded()),
          new Response(process.stderr).text(),
          process.status,
        ]);

        if (isResolved) return;
        isResolved = true;
        timer.clear();

        if (!success) {
          // Check if it was killed due to memory
          if (
            errorOutput.includes("out of memory") ||
            errorOutput.includes("OOM")
          ) {
            reject(
              new ExecutionError({
                message: "Memory limit exceeded",
                code: "MEMORY_LIMIT_ERROR",
                stack: errorOutput,
              }),
            );
            return;
          }

          reject(
            new ExecutionError({
              message: "Process failed",
              code: "PROCESS_CRASHED",
              stack: errorOutput,
            }),
          );
          return;
        }

        try {
          const result = JSON.parse(output);
          if (result.type === "success") {
            resolve({
              result: result.result,
              logs: result.logs || [],
            });
          } else {
            reject(
              new ExecutionError({
                message: result.error,
                stack: result.stack,
                code: result.code,
                logs: result.logs,
              }),
            );
          }
        } catch (e) {
          reject(
            new ExecutionError({
              message: "Failed to parse output",
              code: "INVALID_OUTPUT",
              stack: String(e),
            }),
          );
        }
      } catch (e) {
        if (!isResolved) {
          isResolved = true;
          timer.clear();
          // Reading the child's output failed: the service's fault, not
          // the script's
          reject(new Fault("Process error", "PROCESS_ERROR", { cause: e }));
        }
      }
    })();
  });
}

/**
 * Reads the child's stdout to the end, calling `onLoaded` as soon as its
 * first line says the script loaded. Returns the output without that line.
 */
export async function readOutput(
  stdout: ReadableStream<Uint8Array>,
  onLoaded: () => void,
): Promise<string> {
  const decoder = new TextDecoder();
  let output = "";
  let loaded = false;
  for await (const chunk of stdout) {
    output += decoder.decode(chunk, { stream: true });
    if (!loaded && output.startsWith(LOADED_LINE + "\n")) {
      loaded = true;
      output = output.slice(LOADED_LINE.length + 1);
      onLoaded();
    }
  }
  return output + decoder.decode();
}
