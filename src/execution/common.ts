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
