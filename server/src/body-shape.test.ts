import { test, after } from "node:test";
import assert from "node:assert/strict";

/**
 * A request body is JSON of any shape until something checks it. The handlers
 * cast it to the type they expected and read fields straight off it, so
 * `null`, an array, or `{"username": 1}` threw a TypeError on the way in and
 * came back as a 500 with a stack trace in the log. Each of these is the
 * caller's mistake, and a 400.
 */

const PORT = 18833;
process.env.MOCK_PORT = String(PORT);
process.env.MOCK_USER = "first@example.com";
process.env.MOCK_PASS = "first-password";
process.env.MOCK_SECOND_USER = "second@example.com";
process.env.MOCK_SECOND_PASS = "second-password";
process.env.MAIL_SERVER_URL = `http://127.0.0.1:${PORT}`;
process.env.APP_SECRET = "test-secret-for-body-shape";
// Every test here signs in from one address
process.env.LOGIN_RATE_LIMIT = "100";

const mock = await import("./mock/index.js");
const { createApp } = await import("./app.js");

const app = createApp();
const logged: unknown[] = [];
const consoleError = console.error;
console.error = (...args: unknown[]) => void logged.push(args);

after(() => {
  console.error = consoleError;
  (mock as { server?: { close(): void } }).server?.close();
});

const jar = new Map<string, string>();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
async function post(path: string, raw: string): Promise<{ status: number; body: any }> {
  const res = await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-requested-with": "ihasmail", ...(jar.size ? { cookie: cookieHeader() } : {}) },
    body: raw,
  });
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0]!;
    const at = pair.indexOf("=");
    const value = pair.slice(at + 1).trim();
    if (value) jar.set(pair.slice(0, at).trim(), value);
    else jar.delete(pair.slice(0, at).trim());
  }
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const refused = async (path: string, raw: string) => {
  const res = await post(path, raw);
  assert.equal(res.status, 400, `${path} ${raw}: ${JSON.stringify(res.body)}`);
};

test("sign-in refuses a body that is not an object, or a field of the wrong type", async () => {
  for (const raw of ["null", "[]", "1", `"x"`, `{"username":1,"password":"x"}`, `{"username":"a@b.c","password":["x"]}`, `{"username":"a@b.c","password":"x","totp":123456}`]) {
    await refused("/api/auth/login", raw);
  }
  // Null fields still read as absent, as they always did.
  const res = await post("/api/auth/login", `{"username":null,"password":"x"}`);
  assert.equal(res.status, 400);
  assert.equal(res.body.error, "missing_credentials");
});

test("the account routes refuse the same", async () => {
  const ok = await post("/api/auth/login", JSON.stringify({ username: "first@example.com", password: "first-password" }));
  assert.equal(ok.status, 200);
  for (const [path, raws] of [
    ["/api/account/password", ["null", `{"current":"first-password","next":"n","otpCode":5}`]],
    ["/api/account/app-passwords", ["null", `{"description":7,"current":"first-password"}`]],
    ["/api/account/app-passwords/revoke", ["null", `{"id":7}`]],
    ["/api/account/2fa/enable", ["null", `{"url":"u","code":123456,"current":"first-password"}`]],
    ["/api/account/2fa/disable", ["null", `{"current":"first-password","code":123456}`]],
  ] as const) {
    for (const raw of raws) await refused(path, raw);
  }
});

test("so does the route to an account not in front", async () => {
  const added = await post("/api/auth/login", JSON.stringify({ username: "second@example.com", password: "second-password", add: true }));
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const res = await app.request("/api/auth/accounts", { headers: { "x-requested-with": "ihasmail", cookie: cookieHeader() } });
  const other = ((await res.json()) as { accounts: { id: string; front: boolean }[] }).accounts.find((a) => !a.front);
  assert.ok(other, "a second account is signed in");
  await refused(`/api/auth/accounts/${other.id}/jmap`, "null");
});

test("and nothing was logged as an error", () => {
  assert.deepEqual(logged, []);
});
