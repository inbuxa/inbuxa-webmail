import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFiles } from "@/store/files";
import { useContacts } from "@/store/contacts";
import { useSession } from "@/store/session";
import { CAP, client, JmapMethodError } from "@/jmap/client";
import type { JmapSession } from "@/jmap/types";

/*
 * A folder with more than 500 entries would not open, and an organization with
 * more than 500 users had no directory suggestions.
 *
 * Files and the directory chain a query into a back-referenced /get. The query
 * asked for up to 1000 ids, but the server refuses a /get for more ids than the
 * session's maxObjectsInGet (500 by default) with requestTooLarge, and that
 * takes the whole request with it. The query limit has to stay within what the
 * /get may receive; the mail list already clamps its queries the same way.
 */

const MAX_GET = 500;
const STORED = 600;

const session = {
  capabilities: { [CAP.core]: { maxObjectsInGet: MAX_GET }, [CAP.principals]: {} },
  accounts: { c: { name: "alice@example.com", isPersonal: true, accountCapabilities: { [CAP.principals]: {} } } },
  primaryAccounts: { [CAP.principals]: "c" },
  state: "s",
} as unknown as JmapSession;

/** A server holding STORED objects that enforces maxObjectsInGet on the chained /get. */
function serverWith(make: (i: number) => Record<string, unknown>) {
  return vi.spyOn(client, "chain").mockImplementation((async (calls: [string, Record<string, unknown>, string][]) => {
    const qArgs = calls[0]![1];
    const limit = (qArgs.limit as number | undefined) ?? STORED;
    const ids = Array.from({ length: Math.min(limit, STORED) }, (_, i) => `n${i}`);
    const getName = calls[1]![0];
    if (ids.length > MAX_GET) throw new JmapMethodError(getName, { type: "requestTooLarge" });
    return new Map<string, unknown[]>([
      ["q", [{ ids, queryState: "q1", position: 0, total: STORED }]],
      ["g", [{ list: ids.map((id, i) => ({ id, ...make(i) })), state: "s1", notFound: [] }]],
    ]) as never;
  }) as never);
}

beforeEach(() => {
  client.session = session;
  useSession.setState({ status: "authenticated", session, accountId: "c" });
  useFiles.setState({ accountId: "c", nodes: {}, children: {}, dirIds: [], treeLoaded: false, error: null, loading: false });
  useContacts.setState({ accountId: "c", principals: [], principalsLoaded: false, directoryPrivate: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("queries chained into a /get stay within maxObjectsInGet", () => {
  it("opens a folder with more entries than the server will get at once", async () => {
    const chain = serverWith((i) => ({ name: `file-${i}.txt`, parentId: "d1", nodeType: "file" }));
    await useFiles.getState().loadChildren("d1");
    const s = useFiles.getState();
    expect(s.error).toBeNull();
    expect(s.children.d1).toHaveLength(MAX_GET);
    expect(chain.mock.calls[0]![0][0]![1].limit).toBeLessThanOrEqual(MAX_GET);
  });

  it("loads the folder tree when there are more folders than that", async () => {
    serverWith((i) => ({ name: `dir-${i}`, parentId: null, nodeType: "directory" }));
    await useFiles.getState().loadTree();
    const s = useFiles.getState();
    expect(s.error).toBeNull();
    expect(s.dirIds).toHaveLength(MAX_GET);
  });

  it("loads the directory when the organization has more users than that", async () => {
    serverWith((i) => ({ type: "individual", name: `User ${i}` }));
    await useContacts.getState().loadPrincipals();
    expect(useContacts.getState().principals).toHaveLength(MAX_GET);
  });

  it("uses a larger server limit when the session advertises one", async () => {
    client.session = { ...session, capabilities: { ...session.capabilities, [CAP.core]: { maxObjectsInGet: 2000 } } } as JmapSession;
    const chain = vi.spyOn(client, "chain").mockResolvedValue(new Map([["q", [{ ids: [] }]], ["g", [{ list: [] }]]]) as never);
    await useFiles.getState().loadChildren("d1");
    // Never more than the 1000 the query asked for before.
    expect(chain.mock.calls[0]![0][0]![1].limit).toBe(1000);
  });
});
