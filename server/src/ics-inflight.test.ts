import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import type { IncomingMessage } from "node:http";
import { Hono } from "hono";

process.env.MAIL_SERVER_URL = "http://127.0.0.1:1";
process.env.APP_SECRET = "test-secret-for-ics-inflight";

const { icsProxy, MAX_ICS_PER_SESSION } = await import("./icsproxy.js");

/**
 * Each calendar fetch reads the whole remote body into memory and can take its
 * full timeout doing it, so one session -- or several together -- must not be
 * able to keep enough of them in flight to run the process out of memory.
 */

/** A remote calendar the test writes by hand, never finishing on its own. */
function remote() {
  const res = new PassThrough() as PassThrough & Partial<IncomingMessage>;
  res.statusCode = 200;
  res.headers = { "content-type": "text/calendar" };
  return res;
}

function harness(budget?: number) {
  const fetched: ReturnType<typeof remote>[] = [];
  const fetcher = async () => {
    const res = remote();
    fetched.push(res);
    return { res: res as unknown as IncomingMessage, url: new URL("https://cal.example/c.ics"), done: () => {} };
  };
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("session" as never, { id: c.req.header("x-session") } as never);
    await next();
  });
  app.get("/ics", icsProxy(fetcher, budget));
  const get = (session: string) => app.request("/ics?url=https%3A%2F%2Fcal.example%2Fc.ics", { headers: { "x-session": session } });
  return { fetched, get };
}

const tick = () => new Promise((r) => setTimeout(r, 10));
/** `p`, or a failure after a second: a fetch let through would wait on the remote forever. */
const within = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("still waiting on the remote server")), 1000).unref())]);

test("one session may have only so many calendar fetches in flight", async () => {
  const { fetched, get } = harness();
  const pending = Array.from({ length: MAX_ICS_PER_SESSION }, () => get("a"));
  await tick();
  assert.equal(fetched.length, MAX_ICS_PER_SESSION);

  const refused = await within(get("a"));
  assert.equal(refused.status, 429, "one past the cap is refused");
  assert.equal(fetched.length, MAX_ICS_PER_SESSION, "and never reaches the remote server");

  // Another session is counted apart
  const other = get("b");
  await tick();
  assert.equal(fetched.length, MAX_ICS_PER_SESSION + 1);

  // One finishes, and its slot is free again
  fetched[0]!.end("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
  assert.equal((await pending[0]!).status, 200);
  const again = get("a");
  await tick();
  assert.equal(fetched.length, MAX_ICS_PER_SESSION + 2, "a finished fetch frees its slot");

  for (const res of fetched) res.end();
  await Promise.all([...pending, other, again]);
});

test("all fetches together hold no more than the budget", async () => {
  const { fetched, get } = harness(1000);
  const first = get("a");
  const second = get("b");
  await tick();
  fetched[0]!.write(Buffer.alloc(600, "a"));
  await tick();
  fetched[1]!.write(Buffer.alloc(600, "b"));
  const busy = await within(second);
  assert.equal(busy.status, 503, "the fetch that would pass the budget is dropped");
  assert.equal((await busy.json()).error, "busy");

  fetched[0]!.end();
  assert.equal((await first).status, 200);

  // What the finished fetches held is given back
  const third = get("c");
  await tick();
  fetched[2]!.end(Buffer.alloc(600, "c"));
  assert.equal((await third).status, 200);
});
