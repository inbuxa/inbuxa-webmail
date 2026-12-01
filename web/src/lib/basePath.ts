/**
 * The subpath this build is mounted at, as the browser sees it.
 *
 * `import.meta.env.BASE_URL` is Vite's own copy of the `base` it built with,
 * and `vite.config.ts` sets that from `BASE_PATH` through the shared
 * normalizer -- so this is the same answer the server reached, not a second
 * guess at it. Reading it here rather than re-deriving it from
 * `window.location` matters because the app is a SPA: at `/mail/inbox/abc`
 * there is nothing in the address that says how much of it is the mount.
 *
 * Vite guarantees the value ends in a slash, so the only conversion is
 * dropping it; `""` for the root, `/mail` otherwise, matching
 * `scripts/basePath.mjs`.
 */
export const BASE_PATH: string = import.meta.env.BASE_URL.replace(/\/+$/, "");

/**
 * Turn a root-absolute app path into one the server will answer.
 *
 * Every `/api/...`, `/img/...` and `/sw.js` in the app goes through here.
 * Router paths do not: wouter is given `BASE_PATH` as its base and strips and
 * re-adds the prefix itself, so `<Link href="/mail">` stays written that way.
 * Mixing the two would double the prefix, which is why this asserts nothing
 * and simply concatenates -- the discipline is at the call sites, and the
 * callers that need it are few and all in this repo.
 */
export function withBase(path: string): string {
  return BASE_PATH + path;
}

/**
 * `raw` as an address inside this app, or null when it would lead anywhere
 * else. For a destination that arrived in a URL someone could have written,
 * such as a notification's `next=`.
 *
 * A prefix check on the string is not enough: browsers read `\` as `/` and
 * drop tabs and newlines, so `/\evil.example` and `/<tab>/evil.example` are
 * both another host. So the address is resolved the way the browser would
 * resolve it, and only kept if that lands on this origin, under the mount.
 * The answer is the resolved absolute URL, not its path: a path can itself
 * start with `//` (`/.//evil.example` resolves to one), which handed back as
 * a string would be another host again.
 */
export function appUrl(raw: string, origin: string = window.location.origin, base: string = BASE_PATH): string | null {
  // A path on this host, written plainly: nothing protocol-relative, no
  // backslashes, no control characters for the parser to quietly drop.
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (base && url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return null;
  return url.href;
}
