// Known Titles: every Title the server has shown, with a stable id and the
// Listings combined into it (ADR 0005). A Title keeps its id however many of
// its Sources answer a search, so the Library, Reading Position, preferred
// group and downloads all name the same Title.
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Listing, MediaType, Title } from "@global-reader/domain";
import { matchKeys, sameTitle, titleOf, type ListingNames, type MatchKeys } from "./search/titles";

/** One Listing of a Title, by its Source and its id on that Source. */
export interface ListingRef {
  sourceId: string;
  listingId: string;
}

/** A Title being put together from one search answer. */
interface Group {
  id?: string;
  /** Match keys of every Listing in the Title: those stored and those answering now. */
  members: MatchKeys[];
  listings: Listing[];
  /** Listings answering now that the Title does not know yet. */
  fresh: Listing[];
  first: number;
}

export class KnownTitles {
  /** Called when one Title joins another, so stores keyed by Title id can follow. */
  private readonly joinListeners: ((from: string, into: string) => void)[] = [];

  constructor(private readonly db: DatabaseSync) {}

  onJoin(listener: (from: string, into: string) => void): void {
    this.joinListeners.push(listener);
  }

  /**
   * Groups the Listings answering a search into Titles and remembers them.
   * A known Listing stays in its Title. A new Listing joins the first Title
   * whose every Listing it matches, else starts a new one. Two known Titles
   * whose Listings all match each other become one.
   */
  combine(listings: Listing[]): Title[] {
    this.db.exec("BEGIN");
    try {
      const titles = this.group(listings).map((g) => this.remember(g));
      this.db.exec("COMMIT");
      return titles;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** The id a Title is known by now: itself, or the Title it joined. Undefined for an id never given out. */
  resolve(titleId: string): string | undefined {
    const row = this.db.prepare("SELECT id, joined_into FROM titles WHERE id = ?").get(titleId) as
      | { id: string; joined_into: string | null }
      | undefined;
    return row ? (row.joined_into ?? row.id) : undefined;
  }

  /** Every Listing of a Title, or undefined for an id never given out. */
  listingsOf(titleId: string): ListingRef[] | undefined {
    const id = this.resolve(titleId);
    if (!id) return undefined;
    const rows = this.db
      .prepare("SELECT source_id, listing_id FROM title_listings WHERE title_id = ? ORDER BY rowid")
      .all(id) as { source_id: string; listing_id: string }[];
    return rows.map((r) => ({ sourceId: r.source_id, listingId: r.listing_id }));
  }

  /**
   * A Title's Media Type, as its Listings were stored, without asking any Source; undefined
   * for an id never given out. Listings combine only when their Media Types agree.
   */
  mediaTypeOf(titleId: string): MediaType | undefined {
    const id = this.resolve(titleId);
    if (!id) return undefined;
    const row = this.db.prepare("SELECT names FROM title_listings WHERE title_id = ? ORDER BY rowid LIMIT 1").get(id) as
      | { names: string }
      | undefined;
    return row ? (JSON.parse(row.names) as ListingNames).mediaType : undefined;
  }

  private group(listings: Listing[]): Group[] {
    const groups: Group[] = [];
    const unknown: [Listing, number][] = [];
    const titleOfListing = this.db.prepare(
      `SELECT COALESCE(t.joined_into, t.id) AS id FROM title_listings l JOIN titles t ON t.id = l.title_id
       WHERE l.source_id = ? AND l.listing_id = ?`,
    );
    listings.forEach((listing, i) => {
      const known = titleOfListing.get(listing.sourceId, listing.id) as { id: string } | undefined;
      if (!known) return unknown.push([listing, i]);
      let group = groups.find((g) => g.id === known.id);
      if (!group) groups.push((group = { id: known.id, members: this.storedKeys(known.id), listings: [], fresh: [], first: i }));
      group.listings.push(listing);
    });

    // Titles first found apart (a Source was down) become one when everything in them matches.
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const [a, b] = [groups[i]!, groups[j]!];
        if (a.members.every((x) => b.members.every((y) => sameTitle(x, y)))) {
          const [keep, gone] = this.seq(a.id!) <= this.seq(b.id!) ? [a, b] : [b, a];
          this.join(gone.id!, keep.id!);
          Object.assign(a, { id: keep.id, members: [...a.members, ...b.members], listings: [...a.listings, ...b.listings] });
          groups.splice(j--, 1);
        }
      }
    }

    for (const [listing, i] of unknown) {
      const keys = matchKeys(listing);
      let group = groups.find((g) => g.members.every((m) => sameTitle(m, keys)));
      if (!group) groups.push((group = { members: [], listings: [], fresh: [], first: i }));
      group.members.push(keys);
      group.listings.push(listing);
      group.fresh.push(listing);
    }
    return groups.sort((a, b) => a.first - b.first);
  }

  private remember(group: Group): Title {
    let id = group.id;
    if (!id) {
      id = randomBytes(9).toString("base64url");
      this.db.prepare("INSERT INTO titles (id) VALUES (?)").run(id);
    }
    const add = this.db.prepare("INSERT INTO title_listings (source_id, listing_id, title_id, names) VALUES (?, ?, ?, ?)");
    for (const l of group.fresh) add.run(l.sourceId, l.id, id, JSON.stringify(namesOf(l)));
    return titleOf(id, group.listings);
  }

  private storedKeys(titleId: string): MatchKeys[] {
    const rows = this.db.prepare("SELECT names FROM title_listings WHERE title_id = ?").all(titleId) as { names: string }[];
    return rows.map((r) => matchKeys(JSON.parse(r.names) as ListingNames));
  }

  private seq(titleId: string): number {
    return (this.db.prepare("SELECT seq FROM titles WHERE id = ?").get(titleId) as { seq: number }).seq;
  }

  /** Makes `from` part of `into`; `from` keeps working as another name for it. */
  private join(from: string, into: string): void {
    this.db.prepare("UPDATE title_listings SET title_id = ? WHERE title_id = ?").run(into, from);
    this.db.prepare("UPDATE titles SET joined_into = ? WHERE id = ? OR joined_into = ?").run(into, from, from);
    for (const listener of this.joinListeners) listener(from, into);
  }
}

function namesOf({ title, alternateTitles, authors, mediaType }: Listing): ListingNames {
  return { title, alternateTitles, authors, mediaType };
}
