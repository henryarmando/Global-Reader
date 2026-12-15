// The app's few pages live at plain URLs so reloads and the back button work.
import { useEffect, useState, type MouseEvent } from "react";
import type { Title } from "@global-reader/domain";

export type Route = { page: "search" } | { page: "title"; titleId: Title["id"] };

export function titleHref(titleId: Title["id"]): string {
  return `/titles/${encodeURIComponent(titleId)}`;
}

function currentRoute(): Route {
  const match = /^\/titles\/([^/]+)$/.exec(window.location.pathname);
  if (match) {
    try {
      return { page: "title", titleId: decodeURIComponent(match[1]!) };
    } catch {
      // A malformed address: fall back to search.
    }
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
  window.history.pushState(null, "", event.currentTarget.href);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
