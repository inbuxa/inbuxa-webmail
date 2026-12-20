import { describe, expect, it } from "vitest";
import { contactFromAddress, contactLetter, contactPhoto, groupByLetter, nameParts, sortKey, withPhoto } from "../contacts";
import type { ContactCard } from "@/jmap/types";

const parts = (name: string | null, email = "a@b.io") =>
  nameParts(contactFromAddress({ name, email }) as ContactCard);

describe("contactFromAddress", () => {
  it("keeps the address as the preferred email", () => {
    const card = contactFromAddress({ name: "Ada Lovelace", email: "ada@example.org" });
    const emails = Object.values(card.emails ?? {});
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ address: "ada@example.org", pref: 1 });
    expect(card.kind).toBe("individual");
  });

  it("splits a display name into components", () => {
    expect(parts("Ada Lovelace")).toMatchObject({ given: "Ada", surname: "Lovelace" });
    expect(parts("Ada King Lovelace")).toMatchObject({ given: "Ada", middle: "King", surname: "Lovelace" });
    expect(parts("Prince")).toMatchObject({ given: "Prince", surname: "" });
  });

  it("unpicks the surname-first form", () => {
    expect(parts("Lovelace, Ada")).toMatchObject({ given: "Ada", surname: "Lovelace" });
  });

  it("strips surrounding quotes", () => {
    expect(parts('"Ada Lovelace"')).toMatchObject({ given: "Ada", surname: "Lovelace" });
  });

  it("leaves the name empty when the header carries an address, not a name", () => {
    expect(contactFromAddress({ name: "ada@example.org", email: "ada@example.org" }).name).toBeUndefined();
    expect(contactFromAddress({ name: null, email: "ada@example.org" }).name).toBeUndefined();
    expect(contactFromAddress({ name: "   ", email: "ada@example.org" }).name).toBeUndefined();
  });
});

/**
 * #376: a photo saved as a `blobId` was refused by Stalwart, which only takes
 * the `uri` form. Saving one must also leave a card's other media alone.
 */
describe("withPhoto", () => {
  const photo = { dataUrl: "data:image/jpeg;base64,AAAA", type: "image/jpeg" };

  it("puts the photo in as a data URI, never a blob id", () => {
    const media = withPhoto(undefined, photo)!;
    const [m] = Object.values(media);
    expect(m).toEqual({ "@type": "Media", kind: "photo", uri: photo.dataUrl, mediaType: "image/jpeg" });
    expect(m).not.toHaveProperty("blobId");
  });

  it("replaces an existing photo and keeps a logo", () => {
    const media = withPhoto({ old: { kind: "photo", blobId: "b1" }, l: { kind: "logo", uri: "data:image/png;base64,BB" } }, photo)!;
    expect(Object.values(media).filter((m) => m.kind === "photo")).toHaveLength(1);
    expect(media.old).toBeUndefined();
    expect(media.l).toEqual({ kind: "logo", uri: "data:image/png;base64,BB" });
  });

  it("removes only the photo, and clears media when nothing is left", () => {
    expect(withPhoto({ p: { kind: "photo", uri: "data:x" }, s: { kind: "sound", uri: "data:y" } }, null)).toEqual({ s: { kind: "sound", uri: "data:y" } });
    expect(withPhoto({ p: { kind: "photo", uri: "data:x" } }, null)).toBeNull();
  });

  it("is read back by contactPhoto", () => {
    const card = { id: "c1", media: withPhoto(undefined, photo) } as unknown as ContactCard;
    expect(contactPhoto(card, "a1")).toBe(photo.dataUrl);
  });
});

describe("contact letter headings (inbuxa-webmail#202)", () => {
  const card = (name: string) => contactFromAddress({ name, email: `${name.length}@example.org` }) as ContactCard;
  // The same order the contacts store hands the list in.
  const sorted = (names: string[]) => names.map(card).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  it("files an accented letter under its base letter", () => {
    expect(contactLetter(card("Ärzte Nord"))).toBe("A");
    expect(contactLetter(card("Ångström Lab"))).toBe("A");
    expect(contactLetter(card("Émile Zola"))).toBe("E");
    expect(contactLetter(card("Øystein Berg"))).toBe("O");
    expect(contactLetter(card("Łukasz Nowak"))).toBe("L");
    expect(contactLetter(card("Šárka Malá"))).toBe("S");
  });

  it("puts anything that is not a Latin letter under #", () => {
    expect(contactLetter(card("1st Floor Desk"))).toBe("#");
    expect(contactLetter(card("Ольга Петрова"))).toBe("#");
    expect(contactLetter(card("山田 太郎"))).toBe("#");
  });

  it("gives each letter one heading, even where the sort splits it", () => {
    // localeCompare puts "ärzte" between "anna" and "axel".
    const groups = groupByLetter(sorted(["Axel", "Bob", "Ärzte", "Anna", "Ольга", "1st Floor", "Émile", "Eve"]));
    const letters = groups.map((g) => g.letter);
    expect(new Set(letters).size).toBe(letters.length);
    expect(letters).toEqual(["#", "A", "B", "E"]);
    const a = groups.find((g) => g.letter === "A")!.items.map((c) => c.name?.full);
    expect(a).toEqual(["Anna", "Ärzte", "Axel"]);
    expect(groups.find((g) => g.letter === "#")!.items.map((c) => c.name?.full)).toEqual(["1st Floor", "Ольга"]);
  });
});
