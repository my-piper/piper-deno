/**
 * The service's readiness: not ready until the warm-up is done, and not
 * ready again once it drains on SIGTERM. Swarm sends traffic only to a ready
 * replica, and waits for a draining one to finish its runs.
 */
export class Lifecycle {
  #warm = false;
  #draining = false;
  #inFlight = 0;
  #idle: Array<() => void> = [];

  get ready(): boolean {
    return this.#warm && !this.#draining;
  }

  get draining(): boolean {
    return this.#draining;
  }

  get inFlight(): number {
    return this.#inFlight;
  }

  warmedUp(): void {
    this.#warm = true;
  }

  /** Counts `run` as in flight while it runs. */
  async track<T>(run: () => Promise<T>): Promise<T> {
    this.#inFlight++;
    try {
      return await run();
    } finally {
      this.#inFlight--;
      if (this.#inFlight === 0) {
        this.#idle.splice(0).forEach((resolve) => resolve());
      }
    }
  }

  /**
   * Stops taking runs and resolves once the runs in flight finished, or
   * after `timeoutMs`, whichever comes first.
   */
  drain(timeoutMs: number): Promise<void> {
    this.#draining = true;
    if (this.#inFlight === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.#idle.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

/** The URLs WARMUP_IMPORTS lists, comma-separated. */
export function warmUpImports(value: string | undefined): string[] {
  return (value ?? "").split(",").map((url) => url.trim()).filter(Boolean);
}
