import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { client } from "@/jmap/client";
import { useSieve } from "@/store/sieve";
import { useMail } from "@/store/mail";
import { includedScript, newRule, rulesToSieve } from "@/lib/sieve/sieve";
import type { SieveScript } from "@/jmap/types";

/**
 * Saving filters switched out of office off, and turning out of office on
 * switched the filters off. Both are one active Sieve script, and the
 * server's `vacation` script and ours took turns being it.
 */

const rules = [newRule({ name: "Newsletters" })];
const s = (id: string, name: string, isActive: boolean): SieveScript => ({ id, name, isActive, blobId: `blob-${id}` }) as SieveScript;

/** A server with these scripts, recording what gets written. */
function server(scripts: SieveScript[], contents: Record<string, string>) {
  const written: Array<{ content: string; activate: unknown }> = [];
  let pending = "";
  vi.spyOn(client, "upload").mockImplementation(async (_a, blob: Blob) => {
    pending = await blob.text();
    return { blobId: "up", type: "application/sieve", size: pending.length } as never;
  });
  vi.spyOn(client, "fetchBlobText").mockImplementation(async (_a, blobId: string) => contents[blobId.slice(5)] ?? "");
  vi.spyOn(client, "call").mockImplementation(async (method: string, args: Record<string, unknown>) => {
    if (method === "SieveScript/get") return { list: scripts } as never;
    if (method === "SieveScript/set") {
      written.push({ content: pending, activate: args.onSuccessActivateScript });
      const id = (args.update ? Object.keys(args.update as object)[0] : "new")!;
      contents[id] = pending;
      for (const x of scripts) x.isActive = x.id === (args.onSuccessActivateScript === "#s" ? "new" : args.onSuccessActivateScript);
      if (!args.update) scripts.push(s("new", "ihasmail", true));
      return (args.update ? { updated: { [id]: null } } : { created: { s: { id: "new" } } }) as never;
    }
    throw new Error(`unexpected ${method}`);
  });
  return written;
}

beforeEach(() => {
  useSieve.setState({ accountId: "a1", shared: null, forbidden: false, sortOnly: false, available: true, scripts: [], contents: {}, loading: false, error: null });
});
afterEach(() => vi.restoreAllMocks());

describe("the rule editor", () => {
  it("does not mistake the server's out of office script for a hand-written one", () => {
    useSieve.setState({ scripts: [s("v", "vacation", true)], contents: { v: 'require ["vacation"];\nvacation "away";\n' } });
    const { script, rules } = useSieve.getState().rules();
    expect(script).toBeNull();
    expect(rules).toEqual([]);
  });

  it("saves filters that run the server's script while out of office is on", async () => {
    const written = server([s("v", "vacation", true)], { v: "" });
    await useSieve.getState().load();
    await useSieve.getState().saveRules(rules);
    expect(includedScript(written[0]!.content)).toBe("vacation");
  });

  it("saves filters without it while out of office is off", async () => {
    const written = server([s("v", "vacation", false)], { v: "" });
    await useSieve.getState().load();
    await useSieve.getState().saveRules(rules);
    expect(includedScript(written[0]!.content)).toBeNull();
  });

  it("says when the server's script took over from ours", () => {
    useSieve.setState({ scripts: [s("v", "vacation", true), s("i", "ihasmail", false)] });
    expect(useSieve.getState().filtersSwitchedOff()).toBe(true);
    useSieve.setState({ scripts: [s("v", "vacation", false), s("i", "ihasmail", true)] });
    expect(useSieve.getState().filtersSwitchedOff()).toBe(false);
  });
});

describe("after out of office changes", () => {
  it("puts the filters back on, running out of office", async () => {
    // What turning it on does: the server's script becomes the active one.
    const written = server([s("v", "vacation", true), s("i", "ihasmail", false)], { v: "", i: rulesToSieve(rules) });
    await useSieve.getState().keepFiltersOn(true, true);
    expect(written).toHaveLength(1);
    expect(written[0]!.activate).toBe("i");
    expect(includedScript(written[0]!.content)).toBe("vacation");
    expect(useSieve.getState().vacationRunsThroughFilters()).toBe(true);
  });

  it("stops running it when out of office is turned off", async () => {
    const written = server([s("v", "vacation", false), s("i", "ihasmail", true)], { v: "", i: rulesToSieve(rules, "vacation") });
    await useSieve.getState().keepFiltersOn(false, true);
    expect(includedScript(written[0]!.content)).toBeNull();
    expect(useSieve.getState().vacationRunsThroughFilters()).toBe(false);
  });

  it("leaves filters someone switched off themselves alone", async () => {
    const written = server([s("v", "vacation", true), s("i", "ihasmail", false)], { v: "", i: rulesToSieve(rules) });
    await useSieve.getState().keepFiltersOn(true, false);
    expect(written).toHaveLength(0);
  });

  it("refuses to rewrite a filter script it could not read whole", async () => {
    const written = server([s("v", "vacation", true), s("i", "ihasmail", false)], { v: "", i: rulesToSieve(rules).slice(0, 120) });
    await expect(useSieve.getState().keepFiltersOn(true, true)).rejects.toThrow(/could not be read/);
    expect(written).toHaveLength(0);
  });
});

describe("saving out of office", () => {
  it("leaves a shared mailbox's filters alone when the reader's own out of office changes", async () => {
    useMail.setState({ accountId: "own" });
    useSieve.setState({ accountId: "shared-1", scripts: [s("i", "ihasmail", true)] });
    const calls: string[] = [];
    vi.spyOn(client, "call").mockImplementation(async (method: string) => {
      calls.push(method);
      if (method === "VacationResponse/set") return { updated: { singleton: null } } as never;
      if (method === "VacationResponse/get") return { list: [] } as never;
      throw new Error(`unexpected ${method}`);
    });
    await useMail.getState().saveVacation({ isEnabled: true });
    expect(calls).toEqual(["VacationResponse/set", "VacationResponse/get"]);
  });
});
