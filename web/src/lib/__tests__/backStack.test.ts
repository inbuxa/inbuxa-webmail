import { describe, expect, it } from "vitest";
import { homeIsBehind, inboxIdOf, isHome, messageMoveReplaces, sidewaysReplaces, stepsBackHome, stepsBackTo, withBehind } from "../backStack";

describe("Back in the installed app (#96)", () => {
  it("treats the inbox, by path or by id, as home", () => {
    expect(isHome("/mail", "inbox1")).toBe(true);
    expect(isHome("/mail/", "inbox1")).toBe(true);
    expect(isHome("/mail/inbox1", "inbox1")).toBe(true);
    expect(isHome("/mail/inbox1/thread9", "inbox1")).toBe(false);
    expect(isHome("/mail/archive2", "inbox1")).toBe(false);
    expect(isHome("/calendar", "inbox1")).toBe(false);
  });

  it("keeps the inbox in the history when leaving it, and replaces every other page", () => {
    expect(sidewaysReplaces("/mail/inbox1", "inbox1", true)).toBe(false);
    expect(sidewaysReplaces("/mail/archive2", "inbox1", true)).toBe(true);
    expect(sidewaysReplaces("/calendar", "inbox1", true)).toBe(true);
    expect(sidewaysReplaces("/mail/archive2/thread9", "inbox1", true)).toBe(true);
  });

  it("leaves a browser tab's history alone", () => {
    expect(sidewaysReplaces("/mail/archive2", "inbox1", false)).toBe(false);
    expect(sidewaysReplaces("/calendar", "inbox1", false)).toBe(false);
  });
});

describe("going to the inbox steps back to it (#142)", () => {
  const start = {};
  // Inbox -> folder pushes, recording that the inbox is behind
  const folder = withBehind({}, start, false, true, null);
  // folder -> another folder replaces, keeping what is behind
  const other = withBehind({}, folder, true, false, null);

  it("records the inbox behind a page pushed from it, and keeps it through replaces", () => {
    expect(homeIsBehind(folder, null)).toBe(true);
    expect(homeIsBehind(other, null)).toBe(true);
    expect(homeIsBehind(withBehind({}, folder, false, false, null), null)).toBe(false);
  });

  it("steps back instead of replacing the folder with a second inbox", () => {
    expect(stepsBackHome("/mail/archive2", "/mail/inbox1", "inbox1", true, true, other, null)).toBe(true);
    expect(stepsBackHome("/calendar", "/mail", "inbox1", true, true, other, null)).toBe(true);
  });

  it("doesn't step back from the inbox, to anywhere else, or without the inbox behind", () => {
    expect(stepsBackHome("/mail/inbox1", "/mail", "inbox1", true, true, other, null)).toBe(false);
    expect(stepsBackHome("/mail/archive2", "/mail/sent3", "inbox1", true, true, other, null)).toBe(false);
    expect(stepsBackHome("/mail/archive2", "/mail/inbox1", "inbox1", true, true, {}, null)).toBe(false);
    expect(stepsBackHome("/mail/archive2", "/mail/inbox1", "inbox1", true, true, null, null)).toBe(false);
  });

  it("doesn't step back into another account's inbox", () => {
    // Your own inbox, then a group: the group's folder has your inbox behind it
    const groupFolder = withBehind({}, {}, false, true, null);
    expect(stepsBackHome("/mail/g-archive", "/mail/g-inbox", "g-inbox", true, true, groupFolder, "group")).toBe(false);
  });

  it("leaves a browser tab's history alone", () => {
    expect(stepsBackHome("/mail/archive2", "/mail/inbox1", "inbox1", false, true, other, null)).toBe(false);
    expect(stepsBackHome("/mail/archive2", "/mail/inbox1", "inbox1", true, false, other, null)).toBe(false);
  });

  it("finds the inbox among the folders", () => {
    expect(inboxIdOf({ a: { id: "a", role: "sent" }, b: { id: "b", role: "inbox" } })).toBe("b");
    expect(inboxIdOf({})).toBeUndefined();
  });
});

describe("leaving a message steps back to its list (#188)", () => {
  // Inbox -> Archive folder (replaces), then the folder opens a message (pushes)
  const folder = withBehind({}, {}, true, false, null, "/mail/inbox1");
  const message = withBehind({}, folder, false, false, null, "/mail/archive2");
  // The next message replaces the first, keeping the folder behind
  const nextMessage = withBehind({}, message, true, false, null, "/mail/archive2/thread9");

  it("records the address of the page a message was opened from", () => {
    expect(stepsBackTo("/mail/archive2", true, message, null)).toBe(true);
    expect(stepsBackTo("/mail/archive2", true, nextMessage, null)).toBe(true);
  });

  it("matches with or without a trailing slash, and keeps the query", () => {
    expect(stepsBackTo("/mail/archive2/", true, message, null)).toBe(true);
    const fromSearch = withBehind({}, {}, false, false, null, "/search?q=invoice");
    expect(stepsBackTo("/search?q=invoice", true, fromSearch, null)).toBe(true);
    expect(stepsBackTo("/search?q=receipt", true, fromSearch, null)).toBe(false);
  });

  it("doesn't step back to anywhere but the page behind", () => {
    expect(stepsBackTo("/mail/sent3", true, message, null)).toBe(false);
    expect(stepsBackTo("/mail/archive2/thread9", true, message, null)).toBe(false);
  });

  it("doesn't step back without an address behind, or into another account", () => {
    expect(stepsBackTo("/mail/archive2", true, withBehind({}, folder, false, false, null), null)).toBe(false);
    expect(stepsBackTo("/mail/archive2", true, {}, null)).toBe(false);
    expect(stepsBackTo("/mail/archive2", true, null, null)).toBe(false);
    expect(stepsBackTo("/mail/archive2", true, message, "group")).toBe(false);
    const inGroup = withBehind({}, {}, false, false, "group", "/mail/g-archive");
    expect(stepsBackTo("/mail/g-archive", true, inGroup, "group")).toBe(true);
    expect(stepsBackTo("/mail/g-archive", true, inGroup, null)).toBe(false);
  });

  it("leaves a browser tab's history alone", () => {
    expect(stepsBackTo("/mail/archive2", false, message, null)).toBe(false);
    expect(messageMoveReplaces(false, true)).toBe(false);
  });

  it("replaces one message with the next, or with its list, only once a message is open", () => {
    expect(messageMoveReplaces(true, true)).toBe(true);
    expect(messageMoveReplaces(true, false)).toBe(false);
  });
});
