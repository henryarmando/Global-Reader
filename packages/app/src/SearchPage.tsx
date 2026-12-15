import type { Listing } from "@global-reader/domain";
import { useState, type FormEvent } from "react";
import { listingRef, search, UnauthorizedError } from "./api";
import { followLink, titleHref } from "./router";

type State =
  | { kind: "idle" }
  | { kind: "searching" }
  | { kind: "done"; listings: Listing[] }
  | { kind: "failed"; message: string };

export function SearchPage({ onLocked }: { onLocked: () => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setState({ kind: "searching" });
    try {
      setState({ kind: "done", listings: await search(text) });
    } catch (e) {
      if (e instanceof UnauthorizedError) return onLocked();
      setState({ kind: "failed", message: "Search failed. Check your connection and try again." });
    }
  }

  return (
    <section>
      <form role="search" className="search" onSubmit={submit}>
        <input
          type="search"
          aria-label="Search"
          placeholder="Search books, manga, novels…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit">Search</button>
      </form>
      {state.kind === "searching" && <p className="status">Searching…</p>}
      {state.kind === "failed" && (
        <p role="alert" className="error">
          {state.message}
        </p>
      )}
      {state.kind === "done" &&
        (state.listings.length === 0 ? (
          <p className="status">Nothing found.</p>
        ) : (
          <ul className="results" aria-label="Results">
            {state.listings.map((listing) => (
              <ResultCard key={`${listing.sourceId}/${listing.id}`} listing={listing} />
            ))}
          </ul>
        ))}
    </section>
  );
}

function ResultCard({ listing }: { listing: Listing }) {
  return (
    <li className="result">
      {listing.coverUrl ? (
        <img className="cover" src={listing.coverUrl} alt={`Cover of ${listing.title}`} loading="lazy" />
      ) : (
        <div className="cover cover-missing" aria-hidden="true" />
      )}
      <div className="result-text">
        <h2 className="title-name">
          <a href={titleHref([listingRef(listing)])} onClick={followLink}>
            {listing.title}
          </a>
        </h2>
        <p className="meta">
          <span className="media-type">{listing.mediaType}</span>
          {listing.authors.length > 0 && <span> · {listing.authors.join(", ")}</span>}
        </p>
      </div>
    </li>
  );
}
