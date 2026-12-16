# Official chapters are External Releases that link out

Amended by ADR 0007: External Releases are hidden unless "Show official links" is on, and a Release readable here is always chosen over one.

Some legal Sources only point at an Official Platform (MANGA Plus, Webtoon, VIZ) whose terms don't let a third-party reader show or store its pages, and MangaDex lists such chapters of licensed series with an external URL and no pages. We model each one as an ordinary Release with an `external` link (`{ platform, url }`) rather than leaving it out or inventing a separate kind of row: it sits in the Chapter List, credits the platform and the Scanlation Group, and opens the platform's page in a new tab. The server never fetches its content: `getReleaseContent` throws `ExternalReleaseError` and the content and file routes answer 409 with the link. Downloads, Swift Reading and carrying on into the next Chapter skip it.

## Considered Options

- Leaving external chapters out (what the MangaDex Connector first did): licensed series then show mostly Gaps, and the reader never learns where to read them legally.
- A new `ReleaseContent` kind "external": every reader, download and file route would have to handle content that isn't content, and the app would only learn a Release is external after asking for it.
