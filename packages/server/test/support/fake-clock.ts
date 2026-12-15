import type { Clock } from "../../src/index";

/** A clock that only moves when the code sleeps, so rate limits cost tests no time. */
export function fakeClock(): Clock & { sleeps: number[] } {
  let now = 1_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  };
}

/** A fetch that notes the clock time each request starts. */
export function timedFetch(clock: Clock, inner: typeof fetch): typeof fetch & { started: number[] } {
  const started: number[] = [];
  const timed = (input: string | URL | Request, init?: RequestInit) => {
    started.push(clock.now());
    return inner(input, init);
  };
  return Object.assign(timed, { started }) as typeof fetch & { started: number[] };
}
