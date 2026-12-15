# Titles are stored with stable ids

The server keeps every Title it has shown in SQLite (`titles`, `title_listings`) and gives it a random id that never changes. A Listing, once part of a Title, stays in it; a new Listing joins a Title only when it matches every Listing already in it (title, author and Media Type, see `search/titles.ts`); two known Titles join when all their Listings match, and the joined Title's id keeps working as another name for the one it joined (its Library Item and page order move over). The Library, Reading Position, preferred group, Reading Directions and downloads all name the Title by this id.

## Considered Options

- An id derived from the Title's Listings (`source:listing+…`), with no stored state, as first built. Dropped because the id changed whenever a Source was slow, down or filtered out of a search, or joined later, so the Library, the Reading Position and downloads stopped agreeing on which Title they meant.
- Keying everything by Listing and resolving the Title on each request: leaves the app with no stable name to link to, store downloads under, or put in a URL.

## Consequences

A Title id means nothing outside the server that gave it out, so tests and the app take ids from search answers and never build them. Library Items saved before this change kept their old Listing-made ids; a migration turned each into a known Title. Downloads on a device keep the id they were made under; if that Title later joins another, the app asks the server for the id it has now (`GET /api/title-ids?id=…`) when it next loads its downloads with a connection and moves them over, so the Library's Downloaded filter and the Downloads page keep finding them.
