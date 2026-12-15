// Retry with backoff. Pure apart from the injected sleep, so it is unit-tested.

/** Backoff for reading a goal the RPC may not have indexed yet (~15 s in all). Goal page and home list share it. */
export const GOAL_RETRY_DELAYS = [1000, 1500, 2500, 4000, 6000];

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run `fn`; while it throws an error `shouldRetry` accepts, wait the next delay and try again.
 * After the last delay the last error is thrown. `onRetry(attempt, error)` runs before each wait.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: {
    delays: number[];
    shouldRetry: (e: unknown) => boolean;
    onRetry?: (attempt: number, e: unknown) => void;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<T> {
  const wait = opts.wait ?? sleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= opts.delays.length || !opts.shouldRetry(e)) throw e;
      opts.onRetry?.(attempt + 1, e);
      await wait(opts.delays[attempt]);
    }
  }
}
