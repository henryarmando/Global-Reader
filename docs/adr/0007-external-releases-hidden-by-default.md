# External Releases are hidden by default

Amends ADR 0006. Amended by ADR 0008: when nothing is readable in my languages, the Chapter List names the Official Platforms of my languages even while official links are hidden. Amended by ADR 0009: a Chapter only on an official platform in my languages but readable here in another language is an other-language row, not a Gap. At my request, the app is for reading here, not for links to official websites: on licensed MangaDex series (Ruri Dragon), the Chapter List chose "Read on VIZ ↗" and "Read on MANGA Plus ↗" Releases, with Download disabled, for Chapters that had readable scanlation Releases too, and marked "New group" for VIZ and MANGA Plus.

The newest-date rule was not the cause (a readable Release already beat a newer External one). The only way the rule chose an External Release over a readable Release in my languages was ADR 0006's exception: the preferred Scanlation Group's Release won even when it was the external one. A preferred group can be an official one (Other Releases offered "Choose MangaPlus"), and the group-change marker then followed the official Releases.

So:

- A Release readable here is always chosen over an External Release of the same Chapter, whatever the preferred group. An External Release is chosen only for a Chapter that has nothing readable here, or when I filter the list by that group. Choosing an External Release's group from Other Releases is no longer offered, and reading never makes an official group preferred.
- `groupChanged` compares readable rows only: rows only on an official platform are never marked, and don't start a new group for the row after them.
- External Releases are hidden unless the synced preference `showOfficialLinks` (off by default; "Show official links" in the Chapter List options) is on. While it is off they are left out of the Chapter List, Other Releases, the offered Scanlation Groups and languages, Gaps, next-Chapter and download counts; a Chapter that exists only on an official platform is a Gap, so the hole is shown honestly. Such a Gap says "Not readable here (official only)", naming no platform, as "No Source has this Chapter" would be false (the Gap is marked `officialOnly`); a Gap no Source has at all still says "No Source has this Chapter". While it is on, such a Chapter is a Gap-like row "Only on MANGA Plus ↗" that links out, without a Download button.

Everything else in ADR 0006 stands: External Releases are still modelled as Releases with an `external` link, and the server never fetches their content.

## Considered Options

- Dropping External Releases in the Connectors: the setting could then never show them, and a Title only on an official platform would look like it has no Chapters at all, with no way to learn where it is read.
- Only fixing the choice, keeping official links on by default: still shows links I asked not to see.
