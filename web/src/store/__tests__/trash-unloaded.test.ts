import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAP, client } from "@/jmap/client";
import { useMail } from "@/store/mail";
import { useToasts } from "@/ui/toast";
import type { JmapSession } from "@/jmap/types";

/*
 * Deleting "all matching" in Deleted Items or Junk left most of the folder
 * behind.
 *
 * trash() decided what was already in the bin from loaded messages alone, and
 * "select all matching" hands it every id in the folder, most never loaded.
 * Those were "moved" to Deleted Items: nothing happened to the ones already
 * there, and unloaded Junk went to Deleted Items instead of being deleted.
 * Their folders are now asked of the server before deciding.
 */

const INBOX = "mbInbox";
const TRASH = "mbTrash";
const JUNK = "mbJunk";

function server(folders: Record<string, string>) {
  const destroyed: string[] = [];
  const moved: string[] = [];
  const gets: string[][] = [];
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as { methodCalls: [string, Record<string, unknown>, string][] };
    const methodResponses = body.methodCalls.map(([name, args, id]) => {
      if (name === "Email/get" && Array.isArray(args.ids)) {
        const ids = args.ids as string[];
        gets.push(ids);
        const list = ids.filter((e) => folders[e]).map((e) => ({ id: e, mailboxIds: { [folders[e]!]: true } }));
        return [name, { accountId: "a1", state: "1", list, notFound: ids.filter((e) => !folders[e]) }, id];
      }
      if (name === "Email/set") {
        if (args.destroy) destroyed.push(...(args.destroy as string[]));
        if (args.update) moved.push(...Object.keys(args.update as object));
        return [name, { accountId: "a1", oldState: "1", newState: "2", updated: {}, notUpdated: {}, destroyed: args.destroy ?? [], notDestroyed: {} }, id];
      }
      return [name, { accountId: "a1", state: "1", list: [], notFound: [], ids: [], total: 0, queryState: "q", position: 0, canCalculateChanges: false }, id];
    });
    return { ok: true, status: 200, json: async () => ({ methodResponses, sessionState: "1" }) } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return { destroyed, moved, gets };
}

const email = (id: string, box: string) => ({ id, threadId: `t-${id}`, mailboxIds: { [box]: true }, keywords: {} });

function showing(box: string, loaded: Record<string, string>) {
  useMail.setState({
    accountId: "a1",
    mailboxes: {
      [INBOX]: { id: INBOX, role: "inbox", name: "Inbox", parentId: null },
      [TRASH]: { id: TRASH, role: "trash", name: "Deleted Items", parentId: null },
      [JUNK]: { id: JUNK, role: "junk", name: "Junk", parentId: null },
    } as never,
    emails: Object.fromEntries(Object.entries(loaded).map(([id, b]) => [id, email(id, b)])) as never,
    selected: {},
    selectedAll: true,
    list: {
      key: "k", filter: { inMailbox: box }, sort: [], collapseThreads: false, mailboxId: box,
      ids: Object.keys(loaded), total: 5, queryState: "q", loading: false, loadingMore: false, error: null, exhausted: false,
    } as never,
  });
}

beforeEach(() => {
  client.session = {
    capabilities: { [CAP.core]: { maxObjectsInGet: 500, maxObjectsInSet: 500 }, [CAP.mail]: {} },
    accounts: {},
    primaryAccounts: {},
    state: "s1",
  } as unknown as JmapSession;
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("deleting everything in a folder, loaded or not", () => {
  it("deletes all of Deleted Items, not just the loaded rows", async () => {
    showing(TRASH, { e1: TRASH, e2: TRASH, e3: TRASH });
    const s = server({ e1: TRASH, e2: TRASH, e3: TRASH, e4: TRASH, e5: TRASH });
    await useMail.getState().trash(["e1", "e2", "e3", "e4", "e5"]);
    expect(s.destroyed.sort()).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(s.moved).toEqual([]);
    // Only the unloaded ones are looked up, and only once.
    expect(s.gets).toEqual([["e4", "e5"]]);
  });

  it("deletes all of Junk rather than moving the unloaded part to Deleted Items", async () => {
    showing(JUNK, { e1: JUNK });
    const s = server({ e1: JUNK, e2: JUNK, e3: JUNK });
    await useMail.getState().trash(["e1", "e2", "e3"]);
    expect(s.destroyed.sort()).toEqual(["e1", "e2", "e3"]);
    expect(s.moved).toEqual([]);
  });

  it("still moves unloaded mail from elsewhere to Deleted Items while Deleted Items is open", async () => {
    // A filter's discard applied from settings passes ids that were never
    // loaded, whatever folder the list last showed. Guessing from the folder on
    // screen would destroy them; they are in the Inbox and belong in the bin.
    showing(TRASH, {});
    const s = server({ i1: INBOX, i2: INBOX });
    await useMail.getState().trash(["i1", "i2"]);
    expect(s.destroyed).toEqual([]);
    expect(s.moved.sort()).toEqual(["i1", "i2"]);
  });

  it("looks nothing up when every message is loaded", async () => {
    showing(INBOX, { e1: INBOX, e2: TRASH });
    const s = server({ e1: INBOX, e2: TRASH });
    await useMail.getState().trash(["e1", "e2"]);
    expect(s.gets).toEqual([]);
    expect(s.destroyed).toEqual(["e2"]);
    expect(s.moved).toEqual(["e1"]);
  });
});
