export class RateLimiter {
  private nextAvailableAt = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly minIntervalMs: number) {}

  async schedule<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const now = Date.now();
      const waitMs = Math.max(0, this.nextAvailableAt - now);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.nextAvailableAt = Date.now() + this.minIntervalMs;
      return operation();
    });

    this.queue = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  }
}
