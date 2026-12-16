# Say where a Title is readable when nothing is in my languages

Amends ADR 0007. On a licensed MangaDex Title such as Ruri Dragon, English is only on official platforms (MANGA Plus, VIZ) while Vietnamese, French and others are readable here. With official links hidden, the Chapter List was simply empty ("No Chapters in these languages."): I couldn't tell whether the Title had nothing at all, or something in a language I could add, or an official English edition.

So, when the Chapter List has no Chapter readable in my languages:

- It says so ("No English Chapters readable here.") and names every other language with Chapters readable here, most first, with their counts ("Readable in: Vietnamese (4), French (2)"). One click adds a language to my synced languages, and the list fills in.
- It names the Official Platforms my languages are read on ("Official in English on MANGA Plus / VIZ"), **even while official links are hidden**. This is the one place ADR 0007's "left out" doesn't hold: the note names platforms only. It carries no link (nor a link arrow, which would promise one) and no Release, offers nothing to read or download, and the Chapter List, Other Releases, offered groups and languages, Gaps, next-Chapter and downloads still leave External Releases out exactly as ADR 0007 says.
- The counts follow "Show official links": a Chapter only on an official platform counts in its language only while official links are shown, as it is then a row of the Chapter List.

The Chapter List answer carries `chaptersByLanguage` (`{ language, chapters, officialPlatforms }` per language, from `chaptersByLanguage` in the domain package), worked out from every Release whatever languages or Scanlation Group the list is filtered by.

## Considered Options

- Keeping the platforms hidden too, as ADR 0007 reads: the reader of a Title only official in English never learns a legal English edition exists, the thing ADR 0006 set out to avoid.
- Turning official links on automatically when nothing else is readable: shows links I asked not to see.
