/**
 * Runs background jobs inside this process, at most `concurrency` at a time, so a burst of
 * saved URLs cannot open unlimited outbound connections. Nothing here is durable: the item
 * row in SQLite is the job record, and pending items are re-queued at startup.
 */
export class JobQueue {
  private readonly waiting: Array<() => Promise<void>> = [];
  private running = 0;
  private idleResolvers: Array<() => void> = [];

  constructor(private readonly concurrency: number) {}

  /** Jobs must handle their own errors; a rejection here would be an unhandled one. */
  add(job: () => Promise<void>): void {
    this.waiting.push(job);
    this.startNext();
  }

  /** Resolves when nothing is running or waiting. Used by tests and the evaluation script. */
  onIdle(): Promise<void> {
    if (this.running === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  private startNext(): void {
    while (this.running < this.concurrency) {
      const job = this.waiting.shift();
      if (!job) break;
      this.running += 1;
      void job().finally(() => {
        this.running -= 1;
        this.startNext();
        if (this.running === 0 && this.waiting.length === 0) {
          this.idleResolvers.forEach((resolve) => resolve());
          this.idleResolvers = [];
        }
      });
    }
  }
}
