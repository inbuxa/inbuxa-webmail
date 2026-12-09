import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertImmutable, assertNoRenamedEnv } from "./config.js";

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "ihasmail-immutable-"));
}

test("IMMUTABLE refuses a configured SESSION_FILE", () => {
  const root = tempRoot();
  try {
    assert.throws(() => assertImmutable("/data/sessions.json", root), /SESSION_FILE is \/data\/sessions\.json/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("IMMUTABLE refuses a writable root, and leaves no probe behind", () => {
  const root = tempRoot();
  try {
    assert.throws(() => assertImmutable("", root), /is writable/);
    assert.equal(existsSync(join(root, ".immutable-probe")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("IMMUTABLE accepts a root it cannot write to", () => {
  const root = tempRoot();
  try {
    chmodSync(root, 0o555);
    assert.doesNotThrow(() => assertImmutable("", root));
  } finally {
    chmodSync(root, 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});

test("an old variable name refuses to start, naming the new one", () => {
  assert.throws(
    () => assertNoRenamedEnv({ STALWART_URL: "https://mail.example.org" }),
    /STALWART_URL is now MAIL_SERVER_URL/,
  );
});

test("every old name set is listed at once", () => {
  assert.throws(
    () => assertNoRenamedEnv({ STALWART_SERVERS_FILE: "/x.json", STALWART_ADMIN_URL: "", STALWART_FOLLOW_ADVERTISED_URLS: "1" }),
    (err: Error) =>
      /STALWART_SERVERS_FILE is now MAIL_SERVERS_FILE/.test(err.message) &&
      /STALWART_ADMIN_URL is now ADMIN_URL/.test(err.message) &&
      /STALWART_FOLLOW_ADVERTISED_URLS is now MAIL_SERVER_FOLLOW_ADVERTISED_URLS/.test(err.message),
  );
});

test("the new names alone start", () => {
  assert.doesNotThrow(() => assertNoRenamedEnv({ MAIL_SERVER_URL: "https://mail.example.org", ADMIN_URL: "https://admin.example.org" }));
});
