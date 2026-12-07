import { afterEach, describe, expect, it, vi } from "vitest";
import { appUrl } from "@/lib/basePath";

/**
 * inbuxa MA-8: a notification for an account not in front opens
 * `?account=<session>&next=<where>`, and the app goes to `next` once the
 * signed-in accounts load. Anyone can write such a link, so `next` must only
 * ever lead somewhere inside the app.
 */

const ORIGIN = "https://mail.example.test";

describe("where a notification link may lead", () => {
  it("keeps a path inside the app", () => {
    expect(appUrl("/mail/m1/t1?m=e1", ORIGIN, "")).toBe(`${ORIGIN}/mail/m1/t1?m=e1`);
    expect(appUrl("/webmail/mail#x", ORIGIN, "/webmail")).toBe(`${ORIGIN}/webmail/mail#x`);
    expect(appUrl("/webmail", ORIGIN, "/webmail")).toBe(`${ORIGIN}/webmail`);
  });

  it("refuses anything that resolves to another host", () => {
    for (const raw of [
      "//evil.example/",
      "/\\evil.example",
      "/\\/evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "\\/evil.example",
      "https://evil.example/",
      "javascript:alert(1)",
      "data:text/html,x",
      "evil.example",
      "",
    ]) {
      expect(appUrl(raw, ORIGIN, ""), JSON.stringify(raw)).toBeNull();
    }
  });

  it("never hands back an address that reads as protocol-relative", () => {
    // Resolves to the path `//evil.example` on this host; as a bare path
    // string that would be another host
    const got = appUrl("/.//evil.example", ORIGIN, "");
    expect(got === null || new URL(got).origin === ORIGIN).toBe(true);
    expect(got?.startsWith("//")).not.toBe(true);
  });

  it("keeps percent-encoded separators as path text on this host", () => {
    for (const raw of ["/%2F%2Fevil.example", "/%5Cevil.example"]) {
      const got = appUrl(raw, ORIGIN, "");
      expect(got === null || new URL(got).origin === ORIGIN, raw).toBe(true);
    }
  });

  it("refuses a path outside the app's mount", () => {
    expect(appUrl("/other-app/", ORIGIN, "/webmail")).toBeNull();
    expect(appUrl("/webmailx/", ORIGIN, "/webmail")).toBeNull();
    expect(appUrl("/webmail/../admin", ORIGIN, "/webmail")).toBeNull();
  });
});

describe("opening the app from a notification link", () => {
  const realLocation = window.location;
  const APP = "http://localhost:3000";

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  /** Start the app at a notification link; where it then sends the browser. */
  async function openWith(next: string): Promise<string | undefined> {
    const at = new URL(`/?account=b&next=${encodeURIComponent(next)}`, APP);
    const replace = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: at.href, origin: at.origin, protocol: at.protocol, host: at.host, pathname: at.pathname, search: at.search, hash: at.hash, replace, reload: vi.fn() },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const body = { accounts: [{ id: "a", username: "me@example.com", front: true }], canAdd: false };
        return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response;
      }),
    );
    // The link is read as the module loads
    vi.resetModules();
    const { useSession } = await import("@/store/session");
    await useSession.getState().loadSignedIn();
    return replace.mock.calls[0]?.[0] as string | undefined;
  }

  it("goes to a path inside the app", async () => {
    const to = await openWith("/mail/m1/t1");
    expect(new URL(to!, APP).href).toBe(`${APP}/mail/m1/t1`);
  });

  it("does not follow a link off to another site", async () => {
    for (const next of ["/\\evil.example", "/\t/evil.example", "//evil.example", "https://evil.example/"]) {
      const to = await openWith(next);
      expect(to, JSON.stringify(next)).toBeDefined();
      expect(new URL(to!, APP).origin, JSON.stringify(next)).toBe(APP);
    }
  });
});
