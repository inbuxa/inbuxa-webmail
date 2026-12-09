import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppearanceSettings } from "../AppearanceSettings";
import { useSettings, DEFAULT_SETTINGS } from "@/store/settings";
import { TRANSLATION_ISSUE_URL } from "@/lib/languages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * No language here is Beta, so the Beta note and its report link never show.
 * A reader of any translation still needs somewhere to say a word is wrong.
 */
describe("translation report link", () => {
  let host: HTMLDivElement;
  let root: Root;

  const renderWith = async (uiLanguage: string) => {
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, uiLanguage } });
    await act(async () => {
      root.render(<AppearanceSettings />);
    });
  };
  const reportLinks = () =>
    Array.from(host.querySelectorAll<HTMLAnchorElement>("a")).filter((a) => a.href.startsWith(TRANSLATION_ISSUE_URL));

  beforeEach(() => {
    /* jsdom has no matchMedia. */
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as unknown as typeof window.matchMedia;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("is offered once for a translated language, naming it", async () => {
    await renderWith("de");
    const links = reportLinks();
    expect(links).toHaveLength(1);
    expect(links[0]?.href).toBe(`${TRANSLATION_ISSUE_URL}Deutsch`);
  });

  it("is not offered in English", async () => {
    await renderWith("en");
    expect(reportLinks()).toHaveLength(0);
  });

  it("goes to this webmail's own tracker", () => {
    expect(TRANSLATION_ISSUE_URL).toMatch(/^https:\/\/git\.coffeylabs\.org\/inbuxa\/inbuxa-webmail\/issues\/new\?/);
  });
});
