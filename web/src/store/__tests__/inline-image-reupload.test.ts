import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildEmailObject, useCompose, type Draft } from "@/store/compose";
import { useMail } from "@/store/mail";
import { client } from "@/jmap/client";

/*
 * A pasted image was uploaded again on every draft autosave.
 *
 * The editor keeps a pasted or dropped image as a data: URL, and
 * buildEmailObject uploads it each time it builds the message, which every
 * autosave does. A 5 MB screenshot cost 5 MB per save, and each copy counted
 * against the server's upload quota. The upload is now reused per draft.
 */

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function draft(over: Partial<Draft> = {}): Draft {
  return {
    key: "k1", draftId: null, identityId: "i1",
    to: [{ name: null, email: "ann@example.com" }],
    cc: [], bcc: [], replyTo: [],
    subject: "Screenshot", html: `<p>Look:</p><p><img src="${PNG}"></p>`, text: "", format: "html",
    attachments: [], inReplyTo: null, references: null,
    relatedEmailId: null, relatedKeyword: null,
    requestReceipt: false, priority: "normal",
    showCc: false, showBcc: false, showReplyTo: false,
    minimized: false, maximized: false, dirty: false, savedAt: null,
    saving: false, sending: false, error: null, signatureHtml: "", replyMode: null, quoteHtml: "", quoteText: "", formatOffer: null, sendAt: null,
    ...over,
  };
}

const inlineBlobIds = (obj: Record<string, unknown>) =>
  JSON.stringify(obj).match(/"blobId":"(up-\d+)"/g)?.map((s) => s.slice(10, -1)) ?? [];

let uploads = 0;

beforeEach(() => {
  uploads = 0;
  useMail.setState({
    accountId: "a1",
    identities: [{ id: "i1", name: "John", email: "john@example.org", replyTo: null }] as never,
    mailboxes: { mb2: { id: "mb2", role: "drafts", name: "Drafts" } } as never,
  });
  vi.spyOn(client, "upload").mockImplementation((async () => ({ blobId: `up-${++uploads}`, type: "image/png", size: 70 })) as never);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Ends the draft, which also forgets its uploads between tests.
  useCompose.setState({ drafts: [draft()] });
  await useCompose.getState().close("k1", { discard: true });
});

describe("pasted images across autosaves", () => {
  it("uploads the image once, not once per save", async () => {
    const d = draft();
    const ids: string[][] = [];
    for (let i = 0; i < 5; i++) ids.push(inlineBlobIds(await buildEmailObject(d, { forSend: false })));
    expect(uploads).toBe(1);
    expect(ids.every((x) => x.length === 1 && x[0] === "up-1")).toBe(true);
  });

  it("uploads again for a different draft", async () => {
    await buildEmailObject(draft(), { forSend: false });
    await buildEmailObject(draft({ key: "k2" }), { forSend: false });
    expect(uploads).toBe(2);
    useCompose.setState({ drafts: [draft({ key: "k2" })] });
    await useCompose.getState().close("k2", { discard: true });
  });

  it("uploads again once the draft is closed and reopened", async () => {
    await buildEmailObject(draft(), { forSend: false });
    useCompose.setState({ drafts: [draft()] });
    await useCompose.getState().close("k1", { discard: true });
    await buildEmailObject(draft(), { forSend: false });
    expect(uploads).toBe(2);
  });

  it("uploads again before the server could have let the first upload expire", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await buildEmailObject(draft(), { forSend: false });
    vi.setSystemTime(Date.now() + 9 * 60_000);
    await buildEmailObject(draft(), { forSend: false });
    expect(uploads).toBe(1);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    const obj = await buildEmailObject(draft(), { forSend: false });
    expect(uploads).toBe(2);
    expect(inlineBlobIds(obj)).toEqual(["up-2"]);
  });

  it("uploads again for another account", async () => {
    await buildEmailObject(draft(), { forSend: false });
    useMail.setState({ accountId: "a2" });
    await buildEmailObject(draft(), { forSend: false });
    expect(uploads).toBe(2);
  });
});
