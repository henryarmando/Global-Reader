// The app's few pages live at plain URLs so reloads and the back button work.
import { useEffect, useState, type MouseEvent } from "react";
import type { Release, Title } from "@global-reader/domain";

export type Route =
  | { page: "search" }
  | { page: "library" }
  | { page: "downloads" }
  | { page: "title"; titleId: Title["id"] }
  | { page: "reader"; titleId: Title["id"]; sourceId: Release["sourceId"]; releaseId: Release["id"] };

export function titleHref(titleId: Title["id"]): string {
  return `/titles/${encodeURIComponent(titleId)}`;
}

/** Where a Release of a Title is read. */
export function readerHref(titleId: Title["id"], release: Pick<Release, "sourceId" | "id">): string {
  return `${titleHref(titleId)}/read/${encodeURIComponent(release.sourceId)}/${encodeURIComponent(release.id)}`;
}

function currentRoute(): Route {
  try {
    const path = window.location.pathname;
    const reader = /^\/titles\/([^/]+)\/read\/([^/]+)\/([^/]+)$/.exec(path);
    if (reader) {
      const [titleId, sourceId, releaseId] = reader.slice(1).map((part) => decodeURIComponent(part!));
      return { page: "reader", titleId: titleId!, sourceId: sourceId!, releaseId: releaseId! };
    }
    if (path === "/library") return { page: "library" };
    if (path === "/downloads") return { page: "downloads" };
    const title = /^\/titles\/([^/]+)$/.exec(path);
    if (title) return { page: "title", titleId: decodeURIComponent(title[1]!) };
  } catch {
    // A malformed address: fall back to search.
  }
  return { page: "search" };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const update = () => setRoute(currentRoute());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  return route;
}

/** Click handler for in-app links: changes page without reloading. */
export function followLink(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(event.currentTarget.href);
}

/** Goes to an app page without reloading. */
export function navigate(href: string): void {
  window.history.pushState(null, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
