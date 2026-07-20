// Automatic route capture for History-based apps (Next.js, React Router, plain
// SPAs). We patch `pushState`/`replaceState` and listen for `popstate`/
// `hashchange`, so navigations are captured without any router integration —
// the SDK works from a single <script> tag.

/** Collapse dynamic segments (ids, uuids, hashes) so a route has one stable fingerprint. */
export function normalizePath(pathname: string): string {
  const clean = pathname.split("?")[0]!.split("#")[0]!;
  const segments = clean
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      if (/^\d+$/.test(seg)) return ":id";
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ":id";
      if (/^[0-9a-f]{16,}$/i.test(seg)) return ":id";
      return seg;
    });
  return "/" + segments.join("/");
}

/** A readable name derived from the path only — never from page content. */
export function nameFromPath(pathname: string): string {
  const segments = normalizePath(pathname)
    .split("/")
    .filter((s) => s && s !== ":id");
  if (segments.length === 0) return "Home";
  const last = segments[segments.length - 1]!;
  return last.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Patch History + listen for navigations. Returns an uninstall function. */
export function installRouteTracking(onChange: (pathname: string) => void): () => void {
  if (typeof window === "undefined" || typeof history === "undefined") return () => {};

  const fire = (): void => onChange(location.pathname);

  const origPush = history.pushState;
  const origReplace = history.replaceState;

  history.pushState = function (data: unknown, unused: string, url?: string | URL | null) {
    const ret = origPush.call(this, data, unused, url);
    fire();
    return ret;
  };
  history.replaceState = function (data: unknown, unused: string, url?: string | URL | null) {
    const ret = origReplace.call(this, data, unused, url);
    fire();
    return ret;
  };
  window.addEventListener("popstate", fire);
  window.addEventListener("hashchange", fire);

  fire(); // initial page view

  return () => {
    history.pushState = origPush;
    history.replaceState = origReplace;
    window.removeEventListener("popstate", fire);
    window.removeEventListener("hashchange", fire);
  };
}
