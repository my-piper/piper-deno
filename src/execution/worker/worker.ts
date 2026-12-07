/// <reference lib="deno.worker" />

import { type LogLevel } from "../common.ts";
import { RunCode } from "../../run-code.ts";

interface WorkerMessage {
  type: "execute";
  data: RunCode;
  // trusted imports loaded before the script's timeout starts
  preload?: string[];
}

interface WorkerResponse {
  type: "loaded" | "success" | "error";
  result?: unknown;
  logs?: Array<{ ts: number; level: LogLevel; message: string }>;
  error?: string;
  name?: string;
  stack?: string;
}

// Listen for messages from the main thread
self.onmessage = async (e: MessageEvent<WorkerMessage>) => {
  if (e.data.type === "execute") {
    const { script, fn, payload } = e.data.data;
    const preload = e.data.preload ?? [];

    const logs: Array<{ ts: number; level: LogLevel; message: string }> = [];

    const log = (level: LogLevel, ...a: unknown[]) => {
      logs.push({ ts: Date.now(), level, message: a.join(" ") });
    };

    // Override console to capture logs
    const originalConsole = globalThis.console;
    globalThis.console = {
      debug: (...a: unknown[]) => log("debug", ...a),
      log: (...a: unknown[]) => log("info", ...a),
      info: (...a: unknown[]) => log("info", ...a),
      warn: (...a: unknown[]) => log("warn", ...a),
      error: (...a: unknown[]) => log("error", ...a),
    } as Console;

    let blobUrl: string | null = null;

    try {
      // Loading: only the service's own modules, so that nobody else's code
      // runs before the script's timeout starts
      await Promise.all(preload.map((specifier) => import(specifier)));
      self.postMessage({ type: "loaded" });

      // Check if script is a URL or code string
      const isUrl = script.startsWith("http://") ||
        script.startsWith("https://") ||
        script.startsWith("file://");

      let moduleUrl: string;

      if (isUrl) {
        // Use the URL directly
        moduleUrl = script;
      } else {
        // Create a blob URL from the user script code
        const blob = new Blob([script], { type: "application/javascript" });
        blobUrl = URL.createObjectURL(blob);
        moduleUrl = blobUrl;
      }

      // Import the user's code
      const mod = await import(moduleUrl);

      const action = mod[fn];

      if (typeof action !== "function") {
        throw new Error(`Code must export function ${fn}`);
      }

      // Execute the user's function
      const result = await action(payload);

      // Send success response back to main thread
      const response: WorkerResponse = {
        type: "success",
        result,
        logs,
      };
      self.postMessage(response);
    } catch (error: any) {
      // Send error response back to main thread
      const response: WorkerResponse = {
        type: "error",
        ...(error instanceof Error
          ? {
            message: error.message,
            stack: error.stack,
          }
          : { message: String(error) }),
        ...("code" in error ? { code: error.code } : {}),
        logs,
      };
      self.postMessage(response);
    } finally {
      // Cleanup
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
      globalThis.console = originalConsole;
    }
  }
};
