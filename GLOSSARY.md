# Global Reader

A personal reading hub that finds books, light novels, manga, manhwa, manhua and comics across many free sources, keeps them in one library, and lets you read them in one place.

## Works and where they come from

**Title**:
One work in one **Media Type**, such as the *Ancient Magus' Bride* manga. An adaptation in another **Media Type** is a separate **Title**.
_Avoid_: Series, book (for the work itself), manga (for the work itself)

**Media Type**:
The kind of a **Title**: Book, Light Novel, Manga, Manhwa, Manhua or Comic.
_Avoid_: Category, format

**Comic**:
A **Media Type**: a Western comic, such as a public-domain golden-age comic book or a webcomic that is not manhwa or manhua. Its **Chapters** are **Image Chapters** read left-to-right.
_Avoid_: Comic book (for the **Media Type**), graphic novel, strip

**Source**:
A site or repository that offers **Titles**, such as MangaDex or Project Gutenberg, or your own imported files.
_Avoid_: Repository, provider, site

**Connector**:
The part of the app that knows how to search and fetch from one **Source**.
_Avoid_: Plugin, extension, scraper

**Genre**:
A label from the app's one shared list (Action, Romance, Mystery…); each **Source**'s own tags are mapped onto it.
_Avoid_: Tag, category

**Publication Status**:
Whether a **Title** is still coming out: Ongoing, Completed, Hiatus, Cancelled or Unknown.
_Avoid_: Reading Status (that is yours, not the **Title**'s), state

**Content Rating**:
A **Title**'s maturity level: Safe, Suggestive, Erotica or Pornographic.
_Avoid_: Age rating, NSFW flag

**Listing**:
One **Title**'s entry on one **Source**. A **Title** found on three **Sources** has three **Listings**.
_Avoid_: Result, entry

## Chapters and releases

**Chapter**:
A numbered part of a **Title**; numbers may be decimals such as 45.5.
_Avoid_: Episode, issue

**Image Chapter**:
A **Chapter** made of fixed pages: scanned or drawn images, or a PDF without selectable text.
_Avoid_: Comic chapter, scan

**Text Chapter**:
A **Chapter** made of flowing text that reflows to any screen, such as EPUB, plain text or a PDF with selectable text.
_Avoid_: Prose chapter, novel chapter

**Volume**:
A numbered group of **Chapters**.
_Avoid_: Tome, book

**Release**:
One **Chapter** as published by one **Scanlation Group**, in one language, on one **Source**. A **Chapter** can have many **Releases**.
_Avoid_: Upload, version, scan

**External Release**:
A **Release** that can only be read on an official platform (such as MANGA Plus or Webtoon), not in Global Reader: it links to the platform's page for the **Chapter**, credits the platform, and can't be downloaded.
_Avoid_: Link-out, official chapter, external chapter

**Official Platform**:
A publisher's own site or app where its **Titles** are read free and legally, such as MANGA Plus or Webtoon. Global Reader only links to it.
_Avoid_: Publisher site, licensed source

**Scanlation Group**:
A fan team that translates and publishes **Releases**.
_Avoid_: Scanning group, scanner, translator

**Chapter List**:
The ordered list of a **Title**'s **Chapters**, merged across all its **Listings**, with one chosen **Release** per **Chapter** readable in my languages, an **Other-language Row** for each **Chapter** readable only in other languages (ADR 0009), and a **Gap** for each **Chapter** no **Source** has. A **Release** readable here is always chosen over an **External Release**, whatever the **Preferred Group**; **External Releases** are left out entirely unless official links are shown (ADR 0007).
_Avoid_: Chapter feed, episode list

**Other-language Row**:
A row of the **Chapter List** for a **Chapter** with no **Release** in my languages but **Releases** in others: it names those languages and adds one to mine in one click ("Chapter 5 · Only in Spanish · Add Spanish"). It is never read, downloaded or offered as the next **Chapter** (ADR 0009).
_Avoid_: Foreign chapter, missing translation

**Preferred Group**:
The **Scanlation Group** whose **Release** the **Chapter List** chooses for a **Chapter** whenever it has one. It follows the last **Release** you read until you pick a group yourself.
_Avoid_: Favourite group, default group

**Gap**:
A **Chapter** in the **Chapter List** that no **Source** has a **Release** for, in any language. A **Chapter** with **Releases** only in languages other than mine is not a **Gap**: it is an **Other-language Row** naming those languages, one click from mine (ADR 0009). While official links are hidden, a **Chapter** only on an **Official Platform** is a **Gap** too, marked "Not readable here (official only)" (ADR 0007).
_Avoid_: Missing chapter, hole

## Reading

**Library**:
The **Titles** you have saved.
_Avoid_: Collection, shelf, bookmarks

**Library Item**:
One **Title** in your **Library**, with its **Reading Status** and **Reading Position**.
_Avoid_: Entry, saved title

**Swift Reading**:
A reading mode that flashes a text **Chapter** one word or one sentence at a time at a pace you set, silently.
_Avoid_: Speed reading, RSVP, read-aloud

**Reading Position**:
Where you are in a **Title**: the **Chapter**, the **Release** you read it in, and the spot in it (its location): the page in an **Image Chapter**, or a spot in the text of a **Text Chapter**, shown as a page for the current layout.
_Avoid_: Bookmark, progress, page (for text)

**Reading Status**:
Your state for a **Title** in your **Library**: Reading, Plan to Read, Completed, On Hold or Dropped.
_Avoid_: Shelf, list

**Reading Direction**:
The order an **Image Chapter**'s pages turn in: right-to-left or left-to-right. Manga read right-to-left unless you choose otherwise for a **Title**.
_Avoid_: Page order, RTL mode

**Image Layout**:
How the reader shows an **Image Chapter**'s pages: one page, a two-page spread, or one vertical scroll.
_Avoid_: View mode, reading mode

**Page Fit**:
Whether an **Image Chapter**'s pages fill the reader's width or its height.
_Avoid_: Zoom, scale

**Preferences**:
Your reading settings, kept on the server so every device shares them: languages, adult content, **Image Layout**, **Page Fit**, **Reading Directions**, text reader and **Swift Reading** settings.
_Avoid_: Options, config
