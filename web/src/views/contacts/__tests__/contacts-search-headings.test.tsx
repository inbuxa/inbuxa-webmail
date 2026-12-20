import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactsView } from "../ContactsView";
import { useContacts } from "@/store/contacts";
import type { ContactCard, Id } from "@/jmap/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Searching the contacts list, then clearing the search, then searching again
 * (inbuxa-webmail#202).
 *
 * The list sorts "Ärztehaus" in with the A's, but the letter headings used to
 * file it under "#", so the list read A, #, A. The two "A" headings shared a
 * React key, and every time the list changed React lost track of one of them:
 * rows that didn't match stayed on screen, one more copy each round.
 */

const card = (id: string, full: string) => ({
  id, uid: `uid-${id}`, name: { full }, emails: {}, kind: "individual",
  addressBookIds: { book1: true },
}) as unknown as ContactCard;

const PEOPLE = ["Anna Schmidt", "Ärztehaus Nord", "Axel Weber", "Bernd Koch", "Stefan Müller", "Stefanie Braun", "Zoe Klein"]
  .map((n, i) => card(`c${i}`, n));

describe("searching the contacts list", () => {
  let host: HTMLDivElement;
  let root: Root;

  const rows = () => [...host.querySelectorAll(".contact-row")].map((r) => PEOPLE.find((p) => r.textContent?.includes(p.name!.full!))?.name?.full);
  const headings = () => [...host.querySelectorAll(".contact-letter")].map((h) => h.textContent);
  const search = async (text: string) => {
    const box = host.querySelector<HTMLInputElement>(".list-search input")!;
    await act(async () => {
      // React tracks the value itself; going through the prototype's setter
      // is what makes it see the change as typing.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  beforeEach(async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    useContacts.setState({
      accountId: "a1", available: true, loaded: true, loading: false,
      books: {}, sharedCards: {},
      cards: Object.fromEntries(PEOPLE.map((c) => [c.id, c])) as Record<Id, ContactCard>,
      selection: { accountId: null, bookId: "all" },
    });
    await act(async () => { root.render(<ContactsView />); });
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("files the accented name under A, with one heading per letter", () => {
    expect(headings()).toEqual(["A", "B", "S", "Z"]);
    expect(rows()).toEqual(["Anna Schmidt", "Ärztehaus Nord", "Axel Weber", "Bernd Koch", "Stefan Müller", "Stefanie Braun", "Zoe Klein"]);
  });

  it("shows only the matches, however often the search is cleared and typed again", async () => {
    // The steps from the report: type, clear, type, clear, type.
    for (let round = 0; round < 3; round++) {
      await search("stefan");
      expect(rows()).toEqual(["Stefan Müller", "Stefanie Braun"]);
      expect(headings()).toEqual(["S"]);
      await search("");
      expect(rows()).toHaveLength(PEOPLE.length);
    }
  });
});
