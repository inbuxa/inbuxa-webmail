import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { saveLastUser } from "@/lib/storage";
import { LoginPage } from "../Login";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * With site data blocked (Firefox with dom.storage off, or a browser told to
 * block all site data) touching `localStorage` throws. The sign-in page read
 * the remembered address with no guard, so its state initializer threw and the
 * form never rendered -- the one page that has to work before anything else.
 */
describe("Sign-in page with site storage blocked", () => {
  let host: HTMLDivElement;
  let root: Root;
  const real = Object.getOwnPropertyDescriptor(window, "localStorage")!;

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))));
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    Object.defineProperty(window, "localStorage", real);
    vi.unstubAllGlobals();
  });

  it("still renders the form, with the address empty", async () => {
    await act(async () => {
      root.render(<LoginPage />);
    });
    const user = host.querySelector<HTMLInputElement>("input#u");
    expect(host.querySelector("form")).not.toBeNull();
    expect(user).not.toBeNull();
    expect(user!.value).toBe("");
  });

  it("remembering the address on a trusted device is skipped, not thrown", () => {
    expect(() => saveLastUser("someone@example.com")).not.toThrow();
  });
});
