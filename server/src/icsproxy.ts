import type { Context } from "hono";
import { safeFetch, safeFetchStatus } from "./imageproxy.js";
import { InFlightLimit } from "./inflight.js";

/**
 * Fetching a calendar somebody has subscribed to.
 *
 * The browser cannot do this itself: a calendar URL belongs to whoever
 * published it and almost none of them send CORS headers, so the request has
 * to be made from here. That makes it the second place ihasmail reaches out to
 * an address a stranger chose, and it goes through exactly the same guard as
 * the first — `safeFetch` resolves the name, refuses private space on every
 * answer, pins the connection to the address it checked, and re-checks each
 * redirect. There is deliberately no second implementation of that.
 *
 * **Nothing is stored.** The text goes straight back to the browser, which
 * parses it and holds the result in memory for as long as the tab is open. The
 * server keeps no copy, no cache and no schedule, which is what lets an
 * immutable container serve this at all.
 */

/** Generous for a calendar, small enough that nobody can post a film through it. */
const MAX_ICS_BYTES = 4 * 1024 * 1024;

/**
 * Types a calendar is served as in practice. `text/plain` and the octet-stream
 * are here because a great many servers get this wrong, and refusing a real
 * calendar over a header the publisher chose badly helps nobody -- the parser
 * checks the content itself, which is the claim that actually matters.
 */
const ACCEPTABLE = new Set(["text/calendar", "text/plain", "application/octet-stream", "application/ics", ""]);

/*
 * Each fetch reads its whole body into memory and can take up to its timeout
 * doing it, and the request rate limit counts starts, not what is still in
 * flight. So two more bounds, as the JMAP administration check has
 * (`GATED_BUDGET` in app.ts):
 *
 * - how many one session may have in flight at once. The calendar view
 *   fetches its subscriptions one after another, so this is a handful of tabs
 *   refreshing together; past it the answer is 429.
 * - the bytes all of them together may hold, counted as they arrive, so a
 *   slow body that has sent little holds little. Past it the fetch is dropped
 *   with a 503 rather than the process running out of memory.
 */
export const MAX_ICS_PER_SESSION = 4;
export const ICS_BUDGET = 32 * 1024 * 1024;

export function icsProxy(fetcher: typeof safeFetch = safeFetch, budget = ICS_BUDGET) {
  const inFlight = new InFlightLimit(MAX_ICS_PER_SESSION);
  let heldBytes = 0;

  return async function icsProxyHandler(c: Context) {
    // Behind requireSession, so there always is one
    const session = c.get("session") as { id: string } | undefined;
    const release = inFlight.acquire(session?.id ?? "");
    if (!release) {
      c.header("Retry-After", "5");
      return c.json({ error: "rate_limited" }, 429);
    }
    let mine = 0;
    try {
      const got = await fetcher(c.req.query("url") ?? "", 20_000);
      if (typeof got === "string") return c.json({ error: got }, safeFetchStatus(got) as 400);
      const { res, done } = got;

      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        done();
        res.resume();
        return c.json({ error: "fetch_failed", status: res.statusCode ?? 0 }, 502);
      }
      const type = (res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
      if (!ACCEPTABLE.has(type)) {
        done();
        res.resume();
        return c.json({ error: "not_calendar", type }, 415);
      }
      const declared = Number(res.headers["content-length"] ?? "0");
      if (declared > MAX_ICS_BYTES) {
        done();
        res.resume();
        return c.json({ error: "too_large" }, 413);
      }

      // Read it here rather than streaming: the browser needs the whole document
      // to parse it, and the cap has to hold whether or not a length was declared.
      const chunks: Buffer[] = [];
      try {
        await new Promise<void>((resolve, reject) => {
          res.on("data", (chunk: Buffer) => {
            mine += chunk.byteLength;
            heldBytes += chunk.byteLength;
            if (mine > MAX_ICS_BYTES || heldBytes > budget) {
              res.destroy();
              reject(new Error(mine > MAX_ICS_BYTES ? "too_large" : "busy"));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => resolve());
          res.on("error", reject);
        });
      } catch (err) {
        done();
        const why = (err as Error).message;
        if (why === "busy") {
          c.header("Retry-After", "5");
          return c.json({ error: "busy" }, 503);
        }
        return c.json({ error: why === "too_large" ? "too_large" : "fetch_failed" }, 502);
      }
      done();

      return c.body(Buffer.concat(chunks).toString("utf8"), 200, {
        "Content-Type": "text/calendar; charset=utf-8",
        // Never stored on disk, and never held by anything in between either.
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
    } finally {
      heldBytes -= mine;
      release();
    }
  };
}

export const icsProxyHandler = icsProxy();
