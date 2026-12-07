/**
 * Common types and utilities shared between executor implementations
 */

// the levels Piper expects; console.log is recorded as "info"
export type LogLevel = "debug" | "info" | "warn" | "error";

export class ExecutionError extends Error {
  code?: string;
  override stack: string;
  logs: Array<{ ts: number; level: LogLevel; message: string }>;

  constructor({
    message,
    stack,
    code,
    logs,
  }: {
    message?: string;
    stack?: string;
    code?: string;
    logs?: Array<{ ts: number; level: LogLevel; message: string }>;
  }) {
    super(message || "Unknown error");
    this.code = code;
    this.stack = stack || "";
    this.logs = logs || [];
  }
}

/**
 * An unexpected failure of the service itself, as opposed to an execution
 * error caused by the script. Reported as a fault, never returned as 422.
 */
export class Fault extends Error {
  code: string;

  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "Fault";
    this.code = code;
  }
}

export const DEFAULT_TIMEOUT_MS = 5000; // 5 seconds
export const MAX_TIMEOUT_MS = 300000; // 300 seconds (5 minutes)

export const SANDBOX_NOT_READY = "SANDBOX_NOT_READY";

// The line a child process writes once its script is loaded
export const LOADED_LINE = JSON.stringify({ type: "loaded" });

export function sandboxNotReady(loadTimeoutMs: number): ExecutionError {
  return new ExecutionError({
    message: `Sandbox not ready: loading the script took longer than ${
      loadTimeoutMs / 1000
    }s`,
    code: SANDBOX_NOT_READY,
  });
}

/**
 * The two limits of a run: `load` from the start until `loaded()` is called,
 * then the script's own `run` limit. Exactly one of the callbacks fires,
 * unless `clear()` comes first.
 */
export function runTimer(
  { loadMs, runMs, onLoadTimeout, onRunTimeout }: {
    loadMs: number;
    runMs: number;
    onLoadTimeout: () => void;
    onRunTimeout: () => void;
  },
): { loaded: () => void; clear: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(
    onLoadTimeout,
    loadMs,
  );
  let isLoaded = false;
  return {
    loaded(): void {
      if (isLoaded || timer === undefined) return;
      isLoaded = true;
      clearTimeout(timer);
      timer = setTimeout(onRunTimeout, runMs);
    },
    clear(): void {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
