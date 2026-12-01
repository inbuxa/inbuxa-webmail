import { beforeEach, describe, expect, it } from "vitest";
import type { Email, Mailbox } from "@/jmap/types";
import { useSession } from "@/store/session";
import { useMail } from "@/store/mail";
import { useContacts } from "@/store/contacts";

/**
 * Recipients of mail in Sent become the reader's recent addresses, which feed
 * their own suggestions. That is only true of the reader's own Sent: a
 * delegated (AL-7) or shared (MA-A) mailbox in view holds someone else's
 * correspondence, and none of it belongs in the reader's autocomplete.
 */

const sent = { id: "sent", name: "Sent", role: "sent" } as unknown as Mailbox;
const message = (id: string, to: string) =>
  ({ id, threadId: id, mailboxIds: { sent: true }, keywords: {}, to: [{ name: null, email: to }], cc: [] }) as unknown as Email;

beforeEach(() => {
  localStorage.clear();
  useSession.setState({ accountId: "own", viewing: null });
  useContacts.setState({ accountId: "own", recent: [] });
});

/** Show `account`'s mail with its Sent folder, then let one new sent message arrive. */
function sendSeenIn(account: string, to: string) {
  useMail.setState({ accountId: account, mailboxes: { sent }, emails: {} });
  useMail.setState({ emails: { m1: message("m1", to) } });
}

describe("recent addresses from Sent", () => {
  it("come from the reader's own Sent", () => {
    sendSeenIn("own", "friend@example.com");
    expect(useContacts.getState().recent.map((r) => r.email)).toEqual(["friend@example.com"]);
  });

  it("never come from a delegated or shared mailbox in view", () => {
    useSession.setState({ viewing: "locked" });
    sendSeenIn("locked", "their-contact@example.com");
    expect(useContacts.getState().recent).toEqual([]);
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain("their-contact@example.com");
  });
});
