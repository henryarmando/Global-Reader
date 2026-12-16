// What the Release cache and the details cache share: a Source's answers kept
// for a while by key, asked for once however many callers wait, and old ones
// standing in when asking again fails. A Listing the Source no longer has is
// forgotten, not stood in for.
import { ListingNotFoundError } from "./connectors/connector";
import type { Clock } from "./connectors/rate-limiter";

export interface KeptTiming {
  /** How long an answer is used without asking the Source again. */
  freshForMs: number;
  /** How long an old answer stands in when asking again fails (and, if asked to, answers while a fresh one loads). */
  keepForMs: number;
}

/** One key for an id on a Source (a Listing's or a Release's), for keeping things by it. */
export function sourceKey(sourceId: string, id: string): string {
  return `${sourceId}\u0000${id}`;
}

export class KeptAnswers<T> {
  readonly #kept = new Map<string, { fetchedAt: number; value: T }>();
  readonly #asking = new Map<string, Promise<T>>();

  constructor(
    private readonly clock: Clock,
    private readonly timing: KeptTiming,
    /** Past the fresh window, answer with the old value at once while the Source is asked in the background. */
    private readonly oldAnswersAtOnce: boolean,
  ) {}

  /**
   * The answer for `key`: a kept one while fresh; past that, a kept one at once
   * while `ask` runs in the background if `oldAnswersAtOnce`; else `ask`'s,
   * shared with every caller waiting on the same key. When asking fails, an
   * answer kept from before is used rather than none; with none kept, the
   * failure is the caller's.
   */
  get(key: string, ask: () => Promise<T>): Promise<T> {
    const kept = this.#kept.get(key);
    if (kept && this.#age(kept) < this.timing.freshForMs) return Promise.resolve(kept.value);
    if (kept && this.oldAnswersAtOnce && this.#age(kept) < this.timing.keepForMs) {
      // Old but usable: answer now; the refresh's failure keeps this.
      this.#ask(key, ask).catch(() => {});
      return Promise.resolve(kept.value);
    }
    return this.#ask(key, ask);
  }

  /** The answer kept for `key`, fresh or old but still usable, without asking; undefined when none is kept. */
  kept(key: string): T | undefined {
    const kept = this.#kept.get(key);
    return kept && this.#age(kept) < this.timing.keepForMs ? kept.value : undefined;
  }

  #age(kept: { fetchedAt: number }): number {
    return this.clock.now() - kept.fetchedAt;
  }

  #ask(key: string, ask: () => Promise<T>): Promise<T> {
    const asking = this.#asking.get(key);
    if (asking) return asking;

    const answer = ask()
      .then((value) => {
        this.#forgetOld();
        this.#kept.set(key, { fetchedAt: this.clock.now(), value });
        return value;
      })
      .catch((error: unknown) => {
        // A Listing the Source no longer has is gone, not just slow to answer.
        if (error instanceof ListingNotFoundError) {
          this.#kept.delete(key);
          throw error;
        }
        const old = this.kept(key);
        if (old !== undefined) return old;
        throw error;
      })
      .finally(() => this.#asking.delete(key));
    this.#asking.set(key, answer);
    return answer;
  }

  #forgetOld(): void {
    for (const [key, kept] of this.#kept) if (this.#age(kept) >= this.timing.keepForMs) this.#kept.delete(key);
  }
}
