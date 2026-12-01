import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThreadView } from "../ThreadView";
import { useMail } from "@/store/mail";
import { useSettings } from "@/store/settings";
import type { ListActions } from "../MessageList";
import type { Email } from "@/jmap/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

Element.prototype.scrollIntoView = () => {};
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

/*
 * With the external-link warning on, the link handler handed to a plain-text
 * body was a new function on every render, and the body's one effect both
 * wrote the shadow root and attached that handler. So every re-render --
 * marking as read hands back a new email object -- threw the rendered text
 * away and wrote it again, losing the reader's selection. #100 fixed the same
 * for HTML bodies.
 */

const email = (seen: boolean) =>
  ({
    id: "m1", threadId: "t1", subject: "Plain", mailboxIds: { inbox: true }, keywords: seen ? { $seen: true } : {},
    from: [{ name: "Ann", email: "ann@example.com" }], to: [{ name: "Me", email: "me@example.org" }],
    receivedAt: "2026-10-01T10:00:00Z", size: 10, blobId: "b1", preview: "see",
    htmlBody: [], textBody: [{ partId: "1", type: "text/plain" }],
    bodyValues: { "1": { value: "See https://example.com/page for details.", isEncodingProblem: false, isTruncated: false } },
    attachments: [],
  }) as unknown as Email;

describe("a plain-text body with the link warning on", () => {
  let host: HTMLDivElement;
  let root: Root;
  let warning: boolean;
  let warningTrusted: string[];

  beforeEach(() => {
    warning = useSettings.getState().settings.externalLinkWarning;
    warningTrusted = useSettings.getState().settings.trustedLinkDomains;
    // Trusted, so a click opens straight away rather than through the dialog.
    useSettings.setState((s) => ({ settings: { ...s.settings, externalLinkWarning: true, trustedLinkDomains: ["example.com"] } }));
    useMail.setState({
      accountId: "a1",
      loadingThreads: {} as never,
      mailboxes: { inbox: { id: "inbox", name: "Inbox", role: "inbox" } } as never,
      loadThread: (async () => undefined) as never,
      setOpenThread: (() => undefined) as never,
      markRead: (async () => undefined) as never,
      roleId: (() => null) as never,
      threads: { t1: { id: "t1", emailIds: ["m1"] } } as never,
      emails: { m1: email(true) } as never,
      fullIds: { m1: true } as never,
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useSettings.setState((s) => ({ settings: { ...s.settings, externalLinkWarning: warning, trustedLinkDomains: warningTrusted } }));
    vi.restoreAllMocks();
  });

  it("is written once, not again on every re-render", async () => {
    await act(async () => {
      root.render(
        <ThreadView
          threadId="t1" mailboxId="inbox" messageId={null} actions={{} as unknown as ListActions}
          onBack={() => undefined} onNavigate={() => undefined} hasPrev={false} hasNext={false}
        />,
      );
    });
    const shadow = host.querySelector(".body-host")?.shadowRoot;
    const before = shadow?.querySelector(".ihm-text-root");
    expect(before, "the text body rendered").toBeTruthy();
    expect(before!.querySelector("a")?.getAttribute("href")).toBe("https://example.com/page");

    // What marking as read does to the store: a new email object, same content.
    await act(async () => {
      useMail.setState({ emails: { m1: email(false) } as never });
    });
    await act(async () => {
      useMail.setState({ emails: { m1: email(true) } as never });
    });
    expect(shadow!.querySelector(".ihm-text-root")).toBe(before);

    // And a link in it still goes through the warning's handler.
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await act(async () => {
      before!.querySelector("a")!.click();
    });
    expect(open).toHaveBeenCalledWith("https://example.com/page", "_blank", "noopener,noreferrer");
  });
});
