// The app's few pages live at plain URLs so reloads and the back button work.
import { useEffect, useState, type MouseEvent } from "react";
import type { ListingRef } from "./api";

export type Route = { page: "search" } | { page: "title"; listings: ListingRef[] };

export function titleHref(listings: ListingRef[]): string {
  const params = new URLSearchParams();
  for (const ref of listings) params.append("listing", ref);
  return `/title?${params}`;
}

function currentRoute(): Route {
  const { pathname, search } = window.location;
  if (pathname === "/title") {
    const listings = new URLSearchParams(search).getAll("listing").filter((v): v is ListingRef => v.includes(":"));
    if (listings.length > 0) return { page: "title", listings };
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
