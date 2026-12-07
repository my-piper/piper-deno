/**
 * Reports faults (unexpected failures of the service itself) to Sentry.
 * Script execution errors are never reported: they are the caller's.
 * This is the only module that imports the Sentry SDK.
 */
import * as Sentry from "@sentry/deno";

export type FaultTags = Record<string, string | undefined>;

const EXCLUDED_INTEGRATIONS = new Set(["DenoServe", "RequestData"]);

let enabled = false;

/**
 * Starts the SDK when `SENTRY_DSN` is set; unset or empty leaves reporting
 * off. Also captures uncaught errors and unhandled rejections.
 */
export function initErrorReporting(): void {
  const dsn = Deno.env.get("SENTRY_DSN");
  if (!dsn) {
    return;
  }
  Sentry.init({
    dsn,
    environment: Deno.env.get("SENTRY_ENVIRONMENT") || undefined,
    release: Deno.env.get("SENTRY_RELEASE") || undefined,
    // Traces belong to OpenTelemetry (ADR 0003)
    tracesSampleRate: 0,
    // Events carry the error and its tags only, never caller content. These
    // two attach the incoming request, whose body is the script and payload.
    integrations: (defaults) =>
      defaults.filter(({ name }) => !EXCLUDED_INTEGRATIONS.has(name)),
  });
  enabled = true;
  console.log("🛰️ Error reporting to Sentry enabled");
}

/** Reports one fault; does nothing when reporting is off. */
export function reportFault(error: unknown, tags: FaultTags = {}): void {
  if (!enabled) {
    return;
  }
  const definedTags = Object.fromEntries(
    Object.entries(tags).filter(([, value]) => value !== undefined),
  );
  Sentry.captureException(error, { tags: definedTags });
}
