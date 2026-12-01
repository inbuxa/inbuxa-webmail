import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "../RichEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

/*
 * Insert link (Ctrl+K) with nothing selected writes the typed address into the
 * draft as markup. It went in unescaped, so an address with a `"` closed the
 * href early and one with a `<` opened a tag in the draft. jsdom does no
 * editing, so this checks the markup the editor hands to insertHTML.
 */
describe("inserting a typed link", () => {
  let host: HTMLDivElement;
  let root: Root;
  let exec: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    exec = vi.fn(() => true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await act(async () => {
      root.render(<RichEditor html="<p>see here</p>" onChange={() => {}} showToolbar={false} />);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const editor = () => host.querySelector<HTMLElement>('[contenteditable="true"]')!;

  const insertLink = async (typed: string) => {
    // A caret, not a selection: the address itself becomes the link text.
    const text = editor().querySelector("p")!.firstChild!;
    const r = document.createRange();
    r.setStart(text, 3);
    r.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    await act(async () => {
      editor().dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    });
    const input = document.querySelector<HTMLInputElement>(".link-popup input")!;
    expect(input, "the link popup opened").toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, typed);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.form!.requestSubmit();
    });
    const call = exec.mock.calls.find((c) => c[0] === "insertHTML");
    expect(call, "the link was inserted as markup").toBeTruthy();
    return call![2] as string;
  };

  it("escapes a quote and angle brackets in the address", async () => {
    const html = await insertLink(`example.com/a"b<i>c`);
    const parsed = document.createElement("div");
    parsed.innerHTML = html;
    const links = parsed.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(parsed.querySelector("i")).toBeNull();
    expect(links[0]!.getAttribute("href")).toBe(`https://example.com/a"b<i>c`);
    expect(links[0]!.textContent).toBe(`https://example.com/a"b<i>c`);
  });

  it("leaves an ordinary address as it was", async () => {
    const html = await insertLink("https://example.com/docs?a=1&b=2");
    const parsed = document.createElement("div");
    parsed.innerHTML = html;
    expect(parsed.querySelector("a")!.getAttribute("href")).toBe("https://example.com/docs?a=1&b=2");
  });

  it("still escapes pasted lines of plain text, keeping the line breaks", async () => {
    const ev = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "clipboardData", {
      value: { items: [], getData: (t: string) => (t === "text/plain" ? `a < b & "c"\n<i>d</i>` : "") },
    });
    await act(async () => editor().dispatchEvent(ev));
    expect(exec).toHaveBeenCalledWith("insertHTML", false, "a &lt; b &amp; &quot;c&quot;<br>&lt;i&gt;d&lt;/i&gt;");
  });
});
