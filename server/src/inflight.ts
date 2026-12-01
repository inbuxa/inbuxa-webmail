/**
 * How many of something each key -- a session -- has open at once, refused
 * past a cap. For work that is held rather than done in a moment: a live
 * stream, or a fetch that buffers a remote body. A rate limit counts starts,
 * so it cannot bound these; only counting what is still open can.
 */
export class InFlightLimit {
  private readonly held = new Map<string, number>();

  constructor(readonly perKey: number) {}

  /**
   * Take a slot for `key`: the function that gives it back, or null when the
   * key already holds `perKey`. Giving back twice gives back once, so the
   * caller can hang it on every way the work can end.
   */
  acquire(key: string): (() => void) | null {
    const n = this.held.get(key) ?? 0;
    if (n >= this.perKey) return null;
    this.held.set(key, n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (this.held.get(key) ?? 1) - 1;
      if (left > 0) this.held.set(key, left);
      else this.held.delete(key);
    };
  }

  /** What `key` holds now. */
  count(key: string): number {
    return this.held.get(key) ?? 0;
  }
}
