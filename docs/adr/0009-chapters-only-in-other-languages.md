# Show Chapters that exist only in other languages

Amends ADR 0007. The Chapter List was built only from Releases in my languages, while Gaps counted Releases in every language. A Chapter with no Release in my languages but readable Releases in others was then neither a row nor a Gap: it vanished. On Ruri Dragon read in Vietnamese, a Chapter only in Spanish simply wasn't there, and I couldn't tell the list had skipped one.

So:

- Such a Chapter is its own row, `kind: "other-language"` with its `languages` ("Chapter 5 · Only in Spanish · Add Spanish"). One click adds a language to my synced languages, and the row becomes a Chapter readable here.
- A Gap ("No Source has this Chapter") is only a Chapter no Source has a Release for, readable here, in any language. ADR 0007's "a Chapter that exists only on an official platform is a Gap" (saying "Not readable here (official only)") still holds while official links are hidden, unless the Chapter is readable here in another language: then it is an other-language row. While official links are shown, a Chapter only on an official platform in another language is an other-language row too, as it would be a row of the Chapter List once that language is mine.
- Other-language rows are never read, downloaded or offered as the next Chapter: next Chapter, carrying on past the last page, Swift Reading, auto-download and Download unread, range and Volume all use rows of kind `chapter` only. Filtering by a Scanlation Group leaves them out, as it leaves out other groups' Chapters.
- When no Chapter is readable in my languages, the Chapter List says so as ADR 0008 describes, and still lists the other-language rows.

## Considered Options

- Showing such a Chapter as a Gap: says no Source has it, which is false, and hides the one-click fix.
- Choosing a Release in another language for the row: offers to read, download or carry on into a language I didn't ask for.
