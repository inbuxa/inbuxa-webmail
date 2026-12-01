import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ThreadView } from "../ThreadView";
import { useMail } from "@/store/mail";
import type { ListActions } from "../MessageList";
import type { Email } from "@/jmap/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

Element.prototype.scrollIntoView = () => {};
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

/*
 * Showing a message's remote images is recorded in the store as well as on
 * screen, so a reply's quote of it may load them too (#410). Clicking a blocked
 * image did both; the banner's "Show images" button, the main way to do it,
 * only flipped the screen, and the reply still blocked them.
 */

const email = {
  id: "m1", threadId: "t1", subject: "Pictures", mailboxIds: { inbox: true }, keywords: { $seen: true },
  from: [{ name: "Ann", email: "ann@example.com" }], to: [{ name: "Me", email: "me@example.org" }],
  receivedAt: "2026-10-01T10:00:00Z", size: 10, blobId: "b1", preview: "look",
  htmlBody: [{ partId: "1", type: "text/html" }], textBody: [],
  bodyValues: { "1": { value: '<p>look</p><img src="https://images.example.com/a.png">', isEncodingProblem: false, isTruncated: false } },
  attachments: [],
} as unknown as Email;

describe("the 'Show images' banner", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useMail.setState({
      accountId: "a1",
      loadingThreads: {} as never,
      mailboxes: { inbox: { id: "inbox", name: "Inbox", role: "inbox" } } as never,
      loadThread: (async () => undefined) as never,
      setOpenThread: (() => undefined) as never,
      markRead: (async () => undefined) as never,
      roleId: (() => null) as never,
      threads: { t1: { id: "t1", emailIds: ["m1"] } } as never,
      emails: { m1: email } as never,
      fullIds: { m1: true } as never,
      imagesShown: {},
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("records the choice for a reply's quote, as clicking an image does", async () => {
    await act(async () => {
      root.render(
        <ThreadView
          threadId="t1" mailboxId="inbox" messageId={null} actions={{} as unknown as ListActions}
          onBack={() => undefined} onNavigate={() => undefined} hasPrev={false} hasNext={false}
        />,
      );
    });
    const button = [...host.querySelectorAll(".remote-banner button")].find((b) => b.textContent === "Show images");
    expect(button, "the banner offers to show the images").toBeTruthy();
    await act(async () => {
      (button as HTMLButtonElement).click();
    });
    expect(host.querySelector(".remote-banner:not(.external-banner)")).toBeNull();
    expect(useMail.getState().imagesShown.m1).toBe(true);
  });
});
