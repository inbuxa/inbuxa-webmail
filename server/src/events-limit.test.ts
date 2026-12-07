import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

/**
 * A live-update stream stays open for as long as its tab does, and holds a
 * socket here and usually a connection to the mail server. One session may
 * hold only so many at once; past that a new one is refused, and closing one
 * frees its slot.
 */

const PORT = 18839;
process.env.MOCK_PORT = String(PORT);
process.env.MOCK_USER = "streams@example.com";
process.env.MOCK_PASS = "streams-password";
process.env.MAIL_SERVER_URL = `http://127.0.0.1:${PORT}`;
process.env.APP_SECRET = "test-secret-for-events-limit";

const mock = await import("./mock/index.js");
const { createApp, MAX_STREAMS_PER_SESSION } = await import("./app.js");
const { InFlightLimit } = await import("./inflight.js");
const { serve } = await import("@hono/node-server");

const server = serve({ fetch: createApp().fetch, port: 0, hostname: "127.0.0.1" });
await new Promise<void>((resolve) => server.once("listening", () => resolve()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

after(() => {
  (server as unknown as { closeAllConnections(): void }).closeAllConnections();
  server.close();
  (mock as { server?: { close(): void } }).server?.close();
});

async function signIn(): Promise<string> {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-requested-with": "ihasmail" },
    body: JSON.stringify({ username: "streams@example.com", password: "streams-password" }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith("ihm_session="));
  assert.ok(cookie, "a session cookie");
  return cookie!;
}

// Held on to: a response nobody references any more has its body cancelled
// when it is collected, which would close the stream behind the test's back.
const held: Response[] = [];
const open = async (cookie: string, signal: AbortSignal) => {
  const res = await fetch(`${base}/api/events?types=*&closeafter=no&ping=30`, { headers: { cookie, "x-requested-with": "ihasmail" }, signal });
  held.push(res);
  return res;
};

/** Until `check` holds, or two seconds. */
async function eventually(check: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

test("one session can hold only so many live streams, and a closed one frees its slot", async () => {
  const cookie = await signIn();
  const tabs: AbortController[] = [];
  try {
    for (let i = 0; i < MAX_STREAMS_PER_SESSION; i++) {
      const tab = new AbortController();
      tabs.push(tab);
      const res = await open(cookie, tab.signal);
      assert.equal(res.status, 200, `stream ${i + 1}`);
    }
    const extra = new AbortController();
    tabs.push(extra);
    const refused = await open(cookie, extra.signal);
    assert.equal(refused.status, 429, "one past the cap is refused");
    assert.equal((await refused.json()).error, "too_many_streams");

    // Another session is not affected
    const other = new AbortController();
    tabs.push(other);
    assert.equal((await open(await signIn(), other.signal)).status, 200, "another session still gets its stream");

    // A tab closes; its slot comes back once the server sees it go
    tabs[0]!.abort();
    const reopened = await eventually(async () => {
      const tab = new AbortController();
      tabs.push(tab);
      const res = await open(cookie, tab.signal);
      if (res.status === 200) return true;
      await res.body?.cancel();
      return false;
    });
    assert.ok(reopened, "a slot frees when a stream closes");
  } finally {
    for (const tab of tabs) tab.abort();
  }
});

test("the limit gives a slot back once, however many ways the work ends", () => {
  const limit = new InFlightLimit(2);
  const a = limit.acquire("s")!;
  const b = limit.acquire("s")!;
  assert.ok(a && b);
  assert.equal(limit.acquire("s"), null);
  assert.ok(limit.acquire("other"), "keys are counted apart");
  a();
  a();
  assert.equal(limit.count("s"), 1, "released twice, given back once");
  assert.ok(limit.acquire("s"));
  assert.equal(limit.acquire("s"), null);
  b();
  assert.equal(limit.count("s"), 1);
});
