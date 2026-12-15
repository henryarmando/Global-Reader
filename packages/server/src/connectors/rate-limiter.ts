// Every Connector that calls a Source over the network keeps to that Source's
// rate limit with these: a throttled fetch, or a RateLimiter where it needs more
// (MangaDex pauses on a 429 and has a separate @Home limit).

/** Lets at most `requests` calls start in any `perMs` window, in arrival order. */
export class RateLimiter {
  readonly #requests: number;
  readonly #perMs: number;
  readonly #clock: Clock;
  readonly #starts: number[] = [];
  #queue: Promise<void> = Promise.resolve();
  #pausedUntil = 0;

  constructor(limit: { requests: number; perMs: number }, clock: Clock) {
    this.#requests = limit.requests;
    this.#perMs = limit.perMs;
    this.#clock = clock;
  }

  /** Resolves when the caller may start its request. */
  acquire(): Promise<void> {
    const turn = this.#queue.then(async () => {
      for (;;) {
        const now = this.#clock.now();
        while (this.#starts.length && this.#starts[0]! <= now - this.#perMs) this.#starts.shift();
        const wait = Math.max(
          this.#pausedUntil - now,
          this.#starts.length >= this.#requests ? this.#starts[0]! + this.#perMs - now : 0,
        );
        if (wait <= 0) break;
        await this.#clock.sleep(wait);
      }
      this.#starts.push(this.#clock.now());
    });
    this.#queue = turn;
    return turn;
  }

  /** Lets no call start before `until` (ms since the epoch on the clock). */
  pauseUntil(until: number): void {
    this.#pausedUntil = Math.max(this.#pausedUntil, until);
  }
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** How often a Connector may call its Source: at most `requests` calls per `perMs` milliseconds. */
export interface RateLimit {
  requests: number;
  perMs: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** A fetch that starts no more requests than the Source's rate limit allows. */
export function throttledFetch(fetch: Fetch, limit: RateLimit, clock: Clock = systemClock): Fetch {
  const limiter = new RateLimiter(limit, clock);
  return async (url, init) => {
    await limiter.acquire();
    return fetch(url, init);
  };
}
