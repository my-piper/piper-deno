// How long a run may take to load its script (start the Worker or process,
// fetch and evaluate its imports) before its own timeout starts. Loading is
// the service's work, not the script's: a run that loads too slowly fails
// with SANDBOX_NOT_READY, which Piper retries without using an attempt.
// Read only by the service: a script's Worker or process has no env access.
export const LOAD_TIMEOUT_MS = Number(Deno.env.get("LOAD_TIMEOUT_MS")) ||
  30000;
